import { NOME_TIPO, RECEITAS, type ItemReceita, type Registro, type TipoDocumento } from "../dominio/tipos";

/**
 * O que o próprio paciente vê (página do paciente, dr-clientes): só leitura, só as receitas dele.
 * O paciente é a pasta dele no consultório (externo_id = slug), sempre junto com o médico dono do cadastro. Quem chama
 * manda o slug da sessão e os apelidos dele (cadastros unificados); nada disso vem do navegador.
 * O código de acesso de 6 dígitos NÃO sai daqui: ele é da farmácia (validação do documento), e o paciente
 * logado não digita código nenhum para ver a própria receita.
 */

/** Um item da receita, com os campos que já estão gravados no registro (registro_json). Campo ausente vem null. */
export interface ItemDoPaciente {
  descricao: string;
  /** Nome comercial (marca), quando o registro o traz separado da substância; null em receita pelo genérico. */
  nome_comercial: string | null;
  /** Princípio ativo, sem o nome comercial repetido. */
  substancia: string | null;
  concentracao: string | null;
  /** Forma/apresentação (comprimido, cápsula, solução injetável...), quando gravada. */
  forma: string | null;
  via: string | null;
  dose: string | null;
  frequencia: string | null;
  duracao_dias: number | null;
  quantidade: string | null;
  instrucoes: string | null;
}

export interface ReceitaDoPaciente { codigo: string; tipo: string; data: string; itens: ItemDoPaciente[] }

const VALIDOS = ["assinado", "entregue", "dispensado"];
const marcas = (n: number) => Array.from({ length: n }, () => "?").join(",");
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Nome comercial e substância de um item gravado. Não há campo próprio para a marca: na montagem
 * (src/agentes/montagem.ts) ela entra no fim de `substancia`, entre parênteses — "ingrediente (MARCA)" —
 * e no fim de `descricao`. É a mesma separação que o PDF faz em nomeEAtivo (src/render/modelo-anvisa.ts),
 * sem importar o renderizador aqui. Parêntese com dígito ou "+" é concentração, não marca.
 */
function nomeESubstancia(it: ItemReceita): { nome_comercial: string | null; substancia: string | null } {
  const substancia = texto(it.substancia);
  const fonte = substancia ?? texto(it.descricao);
  if (!fonte) return { nome_comercial: null, substancia: null };
  const dentro = /\(([^()]*)\)\s*$/.exec(fonte)?.[1]?.trim() ?? "";
  const marca = dentro && !/[\d+]/.test(dentro) ? dentro : "";
  let base = marca ? fonte.slice(0, fonte.lastIndexOf("(")).trim() : fonte;
  // Nome comercial repetido solto no fim da substância também sai.
  if (marca && base.toLowerCase().endsWith(marca.toLowerCase()))
    base = base.slice(0, base.length - marca.length).replace(/[\s,;·+-]+$/, "").trim();
  const mesmo = marca && base.toLowerCase() === marca.toLowerCase();
  return {
    nome_comercial: marca && !mesmo ? marca : null,
    // Sem `substancia` gravada, a descrição mistura concentração e forma: não inventar o princípio ativo a partir dela.
    substancia: substancia ? base || null : null,
  };
}

function itemDoPaciente(it: ItemReceita): ItemDoPaciente | null {
  const descricao = texto(it?.descricao) ?? texto(it?.substancia);
  if (!descricao) return null;
  const { nome_comercial, substancia } = it.texto_livre ? { nome_comercial: null, substancia: null } : nomeESubstancia(it);
  return {
    descricao, nome_comercial, substancia,
    concentracao: texto(it.concentracao), forma: texto(it.forma), via: texto(it.via),
    dose: texto(it.dose), frequencia: texto(it.frequencia),
    duracao_dias: typeof it.duracao_dias === "number" && Number.isFinite(it.duracao_dias) ? it.duracao_dias : null,
    quantidade: texto(it.quantidade), instrucoes: texto(it.instrucoes),
  };
}

/** Slugs bem formados, sem repetição (no máximo 50). */
export function slugsLimpos(slugs: unknown): string[] {
  if (!Array.isArray(slugs)) return [];
  return [...new Set(slugs.filter((s): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,119}$/.test(s)))].slice(0, 50);
}

/** Receitas válidas do paciente (mais nova primeiro) e os códigos dos documentos dele que foram cancelados ou substituídos. */
export async function documentosDoPaciente(db: D1Database, medico_id: string, pedidos: unknown): Promise<{ receitas: ReceitaDoPaciente[]; invalidos: string[] }> {
  const slugs = slugsLimpos(pedidos);
  if (!medico_id || !slugs.length) return { receitas: [], invalidos: [] };
  const dono = `FROM documentos d JOIN pacientes p ON p.id = d.paciente_id WHERE d.medico_id = ? AND p.medico_id = ? AND p.externo_id IN (${marcas(slugs.length)})`;
  const [validas, fora] = await Promise.all([
    db.prepare(`SELECT d.codigo, d.tipo, d.registro_json, d.criado_em ${dono} AND d.pdf_key IS NOT NULL AND d.estado IN (${marcas(VALIDOS.length)}) AND d.tipo IN (${marcas(RECEITAS.length)}) ORDER BY d.criado_em DESC LIMIT 200`)
      .bind(medico_id, medico_id, ...slugs, ...VALIDOS, ...RECEITAS).all<{ codigo: string; tipo: TipoDocumento; registro_json: string; criado_em: string }>(),
    db.prepare(`SELECT d.codigo ${dono} AND d.estado IN ('cancelado','substituido')`).bind(medico_id, medico_id, ...slugs).all<{ codigo: string }>(),
  ]);
  const receitas = validas.results.map((d) => {
    let reg: Partial<Registro> = {};
    try { reg = JSON.parse(d.registro_json) as Registro; } catch { /* sem registro legível */ }
    const itens = (Array.isArray(reg.itens) ? reg.itens : []).map(itemDoPaciente).filter((i): i is ItemDoPaciente => i !== null);
    return { codigo: d.codigo, tipo: NOME_TIPO[d.tipo] ?? d.tipo, data: d.criado_em, itens };
  });
  return { receitas, invalidos: fora.results.map((d) => d.codigo) };
}

/** Chave do PDF de uma receita válida, só se ela for deste paciente; null em qualquer outro caso. O código aceita minúsculas. */
export async function pdfDoPaciente(db: D1Database, medico_id: string, pedidos: unknown, codigo: unknown): Promise<{ chave: string; nome: string } | null> {
  const slugs = slugsLimpos(pedidos);
  const cod = typeof codigo === "string" ? codigo.trim().toUpperCase() : "";
  if (!medico_id || !slugs.length || !/^[A-Z0-9]{6,16}$/.test(cod)) return null;
  const d = await db.prepare(
    `SELECT d.pdf_key, d.tipo FROM documentos d JOIN pacientes p ON p.id = d.paciente_id
     WHERE d.codigo = ? AND d.medico_id = ? AND p.medico_id = ? AND p.externo_id IN (${marcas(slugs.length)}) AND d.pdf_key IS NOT NULL
       AND d.estado IN (${marcas(VALIDOS.length)}) AND d.tipo IN (${marcas(RECEITAS.length)})`,
  ).bind(cod, medico_id, medico_id, ...slugs, ...VALIDOS, ...RECEITAS).first<{ pdf_key: string; tipo: string }>();
  return d ? { chave: d.pdf_key, nome: `${d.tipo.toLowerCase()}-${cod}.pdf` } : null;
}

/**
 * O PDF da receita do paciente como resposta HTTP: inline para ler na tela, attachment com `baixar`.
 * 404 igual para receita de outro paciente, cancelada, substituída ou que não é receita.
 */
export async function respostaPdfDoPaciente(db: D1Database, docs: R2Bucket, medico_id: string, pedidos: unknown, codigo: unknown, baixar = false): Promise<Response> {
  const d = await pdfDoPaciente(db, medico_id, pedidos, codigo);
  const obj = d ? await docs.get(d.chave) : null;
  if (!d || !obj) return new Response("não encontrado", { status: 404 });
  return new Response(obj.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${baixar ? "attachment" : "inline"}; filename="${d.nome}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
