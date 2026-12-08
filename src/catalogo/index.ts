import type { Env } from "../env";
import { clef } from "../ia/clef";
import type { TipoDocumento } from "../dominio/tipos";

export interface Apresentacao {
  apresentacao_id: string; ingrediente_id: string; ingrediente: string; marca: string;
  concentracao: string; forma: string; via: string; embalagem: string; lista_344: string | null;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Lista 344 → tipo de receita (Portaria SVS/MS 344/1998, RDC 1.000/2025). */
export function tipoPorLista(lista: string | null, extras?: { ret?: boolean }): TipoDocumento {
  switch (lista) {
    case "A1": case "A2": case "A3": return "NRA";
    case "B1": return "NRB";
    case "B2": return "NRB2";
    case "C2": return "NRR";
    case "C3": return "NRT";
    case "C1": case "C4": case "C5": return "RCE";
    default: return extras?.ret ? "RET" : "RECEITA_SIMPLES";
  }
}

export async function listaDoIngrediente(env: Env, ingrediente_id: string): Promise<string | null> {
  const r = await env.CT.prepare(
    `SELECT cl.code FROM substance_classifications sc JOIN controlled_lists cl ON cl.id = sc.controlled_list_id
     WHERE sc.ingredient_id IN (?1, (SELECT id FROM drug_ingredients WHERE name_norm = (SELECT base_moiety FROM drug_ingredients WHERE id = ?1)))
     ORDER BY cl.code LIMIT 1`).bind(ingrediente_id).first<{ code: string }>();
  return r?.code ?? null;
}

export async function ehRet(env: Env, ingrediente: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT incluir FROM regras_ret WHERE ingrediente_norm = ?").bind(norm(ingrediente)).first<{ incluir: number }>();
  if (r) return r.incluir === 1;
  const t = await env.CT.prepare(
    `SELECT 1 FROM drug_ingredients di WHERE di.name_norm = ?1 AND (di.atc LIKE 'J01%' OR di.atc LIKE 'J02%' OR di.atc LIKE 'J04%' OR di.atc LIKE 'J05%' OR di.atc LIKE 'P01%' OR di.atc LIKE 'A10BJ%') LIMIT 1`)
    .bind(norm(ingrediente)).first();
  return !!t;
}

/** Busca apresentações pelo nome (princípio ativo ou marca) no clinical-terminology. */
export async function buscar(env: Env, termo: string, limite = 20): Promise<Apresentacao[]> {
  const t = norm(termo).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (!t.length) return [];
  const nome = t.filter((x) => !/^\d/.test(x) && !["mg", "ml", "mcg", "g", "comprimido", "capsula", "gotas"].includes(x)).join(" ");
  const dose = t.find((x) => /^\d/.test(x));
  const { results } = await env.CT.prepare(
    `SELECT pr.id apresentacao_id, di.id ingrediente_id, di.name ingrediente, p.brand_name marca, pr.strength concentracao,
            pr.dose_form forma, pr.route via, pr.package_desc embalagem
     FROM drug_ingredients di
     JOIN drug_product_ingredients dpi ON dpi.ingredient_id = di.id
     JOIN drug_products p ON p.id = dpi.product_id
     JOIN drug_presentations pr ON pr.product_id = p.id
     WHERE (di.name_norm = ?1 OR di.base_moiety = ?1 OR di.name_norm LIKE ?2 OR p.brand_norm = ?1)
       AND (pr.valid_to IS NULL OR pr.valid_to >= date('now'))
       AND (?3 IS NULL OR replace(lower(pr.strength),' ','') LIKE ?3)
     ORDER BY (p.brand_norm = ?1) DESC, (di.name_norm = ?1) DESC, pr.strength
     LIMIT ?4`).bind(nome, `%${nome}%`, dose ? `%${dose.replace(/\s/g, "")}%` : null, limite).all<Omit<Apresentacao, "lista_344">>();
  const listas = new Map<string, string | null>();
  const out: Apresentacao[] = [];
  for (const a of results) {
    if (!listas.has(a.ingrediente_id)) listas.set(a.ingrediente_id, await listaDoIngrediente(env, a.ingrediente_id));
    out.push({ ...a, lista_344: listas.get(a.ingrediente_id) ?? null });
  }
  return out;
}

/** Escolhe a apresentação que corresponde ao que o médico disse; usa o Clef quando há mais de uma. */
export async function resolver(env: Env, item: { medicamento: string; concentracao?: string; forma?: string }): Promise<Apresentacao | { candidatos: Apresentacao[] }> {
  const termo = [item.medicamento, item.concentracao].filter(Boolean).join(" ");
  let cands = await buscar(env, termo, 12);
  if (!cands.length) cands = await buscar(env, item.medicamento, 12);
  if (!cands.length) return { candidatos: [] };
  if (cands.length === 1) return cands[0];
  const criteria: Record<string, string> = {};
  cands.forEach((c, i) => (criteria[`op${i}`] = `${c.marca} — ${c.ingrediente} ${c.concentracao} ${c.forma} ${c.via}`));
  criteria.nenhuma = "Nenhuma corresponde ao que o médico pediu";
  const a = await clef(env.AI, { pedido: item }, {
    escolha: { type: "choice", instructions: "Qual apresentação corresponde ao medicamento pedido pelo médico (princípio ativo, concentração e forma)? Prefira a genérica quando o médico não citou marca.", criteria },
  });
  const r = a.escolha;
  if (r?.type === "choice" && r.choice !== "nenhuma" && r.confidence >= 0.6) return cands[Number(r.choice.slice(2))];
  return { candidatos: cands };
}

/** Classifica o tipo de receita a partir da apresentação escolhida. */
export async function classificar(env: Env, a: Apresentacao): Promise<TipoDocumento> {
  if (a.lista_344) return tipoPorLista(a.lista_344);
  return tipoPorLista(null, { ret: await ehRet(env, a.ingrediente) });
}

export async function cid(env: Env, termo: string) {
  const t = norm(termo);
  const r = await env.CT.prepare("SELECT codigo, descricao FROM cid10 WHERE codigo = ?1 OR descricao_norm LIKE ?2 ORDER BY (codigo = ?1) DESC, eh_categoria LIMIT 10")
    .bind(termo.toUpperCase().replace(".", ""), `%${t}%`).all<{ codigo: string; descricao: string }>();
  return r.results;
}
