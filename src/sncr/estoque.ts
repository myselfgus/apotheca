import { novoId } from "../dados/documentos";

/** Limiares de reposição: RCE/RET em blocos de 1.000; NR em lotes diários. */
export const LIMIAR: Record<string, number> = { RCE: 100, RET: 100, NRA: 3, NRB: 3, NRB2: 3, NRR: 3, NRT: 3 };
/** Notificações: 10 números por pedido (mínimo do SNCR). O limite diário de 50 por tipo é dividido com as outras plataformas do médico. */
export const LOTE_NOTIFICACAO = 10;

export async function receberLote(db: D1Database, medico_id: string, tipo: string, numeros: string[]) {
  if (!numeros.length) return 0;
  const stmts = numeros.map((n) => db.prepare("INSERT OR IGNORE INTO numeracoes (id, medico_id, tipo, numero) VALUES (?,?,?,?)").bind(novoId("num"), medico_id, tipo, n));
  const r = await db.batch(stmts);
  return r.reduce((s, x) => s + (x.meta.changes ?? 0), 0);
}

/** Reserva um número livre para o documento; idempotente por documento. */
export async function reservar(db: D1Database, medico_id: string, tipo: string, documento_id: string): Promise<string | null> {
  const ja = await db.prepare("SELECT numero FROM numeracoes WHERE documento_id = ? AND tipo = ? AND estado IN ('reservado','usado')").bind(documento_id, tipo).first<{ numero: string }>();
  if (ja) return ja.numero;
  const r = await db.prepare(
    `UPDATE numeracoes SET estado = 'reservado', documento_id = ?3
     WHERE id = (SELECT id FROM numeracoes WHERE medico_id = ?1 AND tipo = ?2 AND estado = 'livre' ORDER BY numero LIMIT 1) AND estado = 'livre'
     RETURNING numero`).bind(medico_id, tipo, documento_id).first<{ numero: string }>();
  return r?.numero ?? null;
}

export async function marcarUsado(db: D1Database, tipo: string, numero: string) {
  await db.prepare("UPDATE numeracoes SET estado = 'usado' WHERE tipo = ? AND numero = ? AND estado = 'reservado'").bind(tipo, numero).run();
}
export async function inutilizar(db: D1Database, tipo: string, numero: string) {
  await db.prepare("UPDATE numeracoes SET estado = 'inutilizado' WHERE tipo = ? AND numero = ? AND estado IN ('livre','reservado')").bind(tipo, numero).run();
}
export async function saldo(db: D1Database, medico_id: string): Promise<Record<string, number>> {
  const r = await db.prepare("SELECT tipo, COUNT(*) n FROM numeracoes WHERE medico_id = ? AND estado = 'livre' GROUP BY tipo").bind(medico_id).all<{ tipo: string; n: number }>();
  return Object.fromEntries(r.results.map((x) => [x.tipo, x.n]));
}
export async function precisaRepor(db: D1Database, medico_id: string, tipo: string) {
  const s = await saldo(db, medico_id);
  return (s[tipo] ?? 0) < (LIMIAR[tipo] ?? 10);
}
