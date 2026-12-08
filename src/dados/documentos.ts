import { transicao } from "../dominio/estados";
import type { Estado, Recusa, Registro, TipoDocumento } from "../dominio/tipos";
import { registrarEvento } from "./eventos";

const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function novoCodigo(n = 10): string {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => ALFABETO[x % ALFABETO.length]).join("");
}
/** 6 dígitos, distribuição uniforme (descarta valores acima do maior múltiplo de 10^6). */
export function novoAcesso(): string {
  const limite = Math.floor(0x100000000 / 1e6) * 1e6;
  for (;;) {
    const [x] = crypto.getRandomValues(new Uint32Array(1));
    if (x < limite) return String(x % 1e6).padStart(6, "0");
  }
}
export const novoId = (prefixo: string) => `${prefixo}_${crypto.randomUUID().replace(/-/g, "")}`;

export interface LinhaDocumento {
  id: string; codigo: string; medico_id: string; paciente_id: string; pedido_id: string; tipo: TipoDocumento;
  estado: Estado; registro_json: string; numero_sncr: string | null; pdf_key: string | null;
  substitui_id: string | null; recusas_json: string | null; criado_em: string; atualizado_em: string;
}

export async function pedidoPorChave(db: D1Database, chave: string) {
  return db.prepare("SELECT * FROM pedidos WHERE chave_idempotencia = ?").bind(chave)
    .first<{ id: string; medico_id: string; paciente_id: string | null; estruturado_json: string | null }>();
}

export async function criarPedido(db: D1Database, p: { medico_id: string; paciente_id?: string | null; origem: string; texto: string; chave: string; estruturado?: unknown }) {
  const existente = await pedidoPorChave(db, p.chave);
  if (existente) return { id: existente.id, novo: false };
  const id = novoId("ped");
  await db.prepare("INSERT INTO pedidos (id, medico_id, paciente_id, origem, texto, chave_idempotencia, estruturado_json) VALUES (?,?,?,?,?,?,?)")
    .bind(id, p.medico_id, p.paciente_id ?? null, p.origem, p.texto, p.chave, p.estruturado ? JSON.stringify(p.estruturado) : null).run();
  return { id, novo: true };
}

export async function criarDocumento(db: D1Database, d: { medico_id: string; paciente_id: string; pedido_id: string; tipo: TipoDocumento; registro: Omit<Registro, "documento_id" | "codigo"> }) {
  const id = novoId("doc");
  const codigo = novoCodigo();
  const registro: Registro = { ...d.registro, documento_id: id, codigo, acesso: novoAcesso() } as Registro;
  await db.prepare("INSERT INTO documentos (id, codigo, medico_id, paciente_id, pedido_id, tipo, registro_json) VALUES (?,?,?,?,?,?,?)")
    .bind(id, codigo, d.medico_id, d.paciente_id, d.pedido_id, d.tipo, JSON.stringify(registro)).run();
  if (registro.itens?.length) {
    const stmts = registro.itens.map((it, i) =>
      db.prepare("INSERT INTO documento_itens (id, documento_id, ordem, apresentacao_id, ingrediente_id, descricao, lista_344, via, dose, frequencia, duracao_dias, quantidade, instrucoes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(novoId("it"), id, i, it.apresentacao_id ?? null, it.ingrediente_id ?? null, it.descricao, it.lista_344 ?? null, it.via ?? null, it.dose ?? null, it.frequencia ?? null, it.duracao_dias ?? null, it.quantidade ?? null, it.instrucoes ?? null));
    await db.batch(stmts);
  }
  await registrarEvento(db, { documento_id: id, quem: d.medico_id, tipo: "criado", dados: { tipo: d.tipo, pedido_id: d.pedido_id } });
  return { id, codigo, registro };
}

export async function obterDocumento(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM documentos WHERE id = ?").bind(id).first<LinhaDocumento>();
}
export async function documentoPorCodigo(db: D1Database, codigo: string) {
  return db.prepare("SELECT * FROM documentos WHERE codigo = ?").bind(codigo).first<LinhaDocumento>();
}
export async function documentosDoPedido(db: D1Database, pedido_id: string) {
  const r = await db.prepare("SELECT id, tipo, estado, codigo, recusas_json FROM documentos WHERE pedido_id = ? ORDER BY criado_em").bind(pedido_id)
    .all<{ id: string; tipo: TipoDocumento; estado: Estado; codigo: string; recusas_json: string | null }>();
  return r.results;
}

export async function mudarEstado(db: D1Database, id: string, proximo: Estado, quem: string, dados?: unknown) {
  const doc = await obterDocumento(db, id);
  if (!doc) throw new Error(`documento não encontrado: ${id}`);
  if (doc.estado === proximo) return doc.estado;
  const novo = transicao(doc.estado, proximo);
  const r = await db.prepare("UPDATE documentos SET estado = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND estado = ?")
    .bind(novo, id, doc.estado).run();
  if (!r.meta.changes) throw new Error(`documento ${id} mudou de estado durante a operação`);
  await registrarEvento(db, { documento_id: id, quem, tipo: `estado:${novo}`, dados });
  return novo;
}

export async function gravarRegistro(db: D1Database, id: string, registro: Registro) {
  await db.prepare("UPDATE documentos SET registro_json = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
    .bind(JSON.stringify(registro), id).run();
}
export async function gravarRecusas(db: D1Database, id: string, recusas: Recusa[] | null) {
  await db.prepare("UPDATE documentos SET recusas_json = ? WHERE id = ?").bind(recusas ? JSON.stringify(recusas) : null, id).run();
}
