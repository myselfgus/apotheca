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

const normDose = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(/,0+(?=[a-zµ%])/g, "").replace(/\.0+(?=[a-zµ%])/g, "").replace(",", ".");

/** Busca apresentações pelo nome (princípio ativo ou marca) no clinical-terminology. Monofármacos vêm antes das associações. */
export async function buscar(env: Env, termo: string, limite = 20): Promise<Apresentacao[]> {
  const t = norm(termo).replace(/[^a-z0-9,. ]/g, " ").split(/\s+/).filter(Boolean);
  if (!t.length) return [];
  const UNIDADES = ["mg", "ml", "mcg", "g", "ui", "%"];
  const FORMAS = ["comprimido", "comprimidos", "capsula", "capsulas", "gotas", "solucao", "xarope", "cp", "cps"];
  const nome = t.filter((x) => !/^\d/.test(x) && !UNIDADES.includes(x) && !FORMAS.includes(x)).join(" ");
  const iDose = t.findIndex((x) => /^\d/.test(x));
  const dose = iDose >= 0 ? normDose(/[a-z%]$/.test(t[iDose]) ? t[iDose] : `${t[iDose]}${UNIDADES.includes(t[iDose + 1] ?? "") ? t[iDose + 1] : "mg"}`) : null;
  const { results } = await env.CT.prepare(
    `SELECT pr.id apresentacao_id, di.id ingrediente_id, di.name ingrediente, p.brand_name marca, pr.strength concentracao,
            pr.dose_form forma, pr.route via, pr.package_desc embalagem,
            (SELECT COUNT(*) FROM drug_product_ingredients x WHERE x.product_id = p.id) n_ingredientes
     FROM drug_ingredients di
     JOIN drug_product_ingredients dpi ON dpi.ingredient_id = di.id
     JOIN drug_products p ON p.id = dpi.product_id
     JOIN drug_presentations pr ON pr.product_id = p.id
     WHERE (di.name_norm = ?1 OR di.base_moiety = ?1 OR di.name_norm LIKE ?2 OR p.brand_norm = ?1)
       AND (pr.valid_to IS NULL OR pr.valid_to >= date('now'))
     ORDER BY (p.brand_norm = ?1) DESC, n_ingredientes, (di.name_norm = ?1 OR di.base_moiety = ?1) DESC, pr.strength
     LIMIT 400`).bind(nome, `%${nome}%`).all<Omit<Apresentacao, "lista_344"> & { n_ingredientes: number }>();
  const marcaPedida = results.some((r) => norm(r.marca) === nome);
  let filtrados = results.filter((r) => marcaPedida || r.n_ingredientes === 1 || nome.includes(" "));
  if (!filtrados.length) filtrados = results;
  if (dose) { const comDose = filtrados.filter((r) => normDose(r.concentracao ?? "") === dose); if (comDose.length) filtrados = comDose; }
  const listas = new Map<string, string | null>();
  const out: Apresentacao[] = [];
  for (const a of filtrados.slice(0, limite)) {
    if (!listas.has(a.ingrediente_id)) listas.set(a.ingrediente_id, await listaDoIngrediente(env, a.ingrediente_id));
    const { n_ingredientes: _n, ...resto } = a;
    out.push({ ...resto, lista_344: listas.get(a.ingrediente_id) ?? null });
  }
  return out;
}

/** Lista da Portaria 344 pelo nome do princípio ativo, quando a apresentação não pôde ser escolhida. */
export async function listaPorNome(env: Env, nome: string): Promise<{ lista: string | null; ingrediente?: string }> {
  const n = norm(nome).split(/\s+/).filter((x) => !/^\d/.test(x)).join(" ");
  const r = await env.CT.prepare("SELECT id, name FROM drug_ingredients WHERE name_norm = ?1 OR base_moiety = ?1 ORDER BY (name_norm = ?1) DESC LIMIT 1").bind(n).first<{ id: string; name: string }>();
  if (!r) return { lista: null };
  return { lista: await listaDoIngrediente(env, r.id), ingrediente: r.name };
}

/** Escolhe a apresentação que corresponde ao que o médico disse; usa o Clef quando sobram opções realmente diferentes. */
export async function resolver(env: Env, item: { medicamento: string; concentracao?: string; forma?: string }): Promise<Apresentacao | { candidatos: Apresentacao[] }> {
  const termo = [item.medicamento, item.concentracao].filter(Boolean).join(" ");
  let cands = await buscar(env, termo, 40);
  if (!cands.length) cands = await buscar(env, item.medicamento, 40);
  if (!cands.length) return { candidatos: [] };
  // Embalagens e marcas da mesma substância, dose e forma são a mesma escolha: fica a genérica.
  // A mesma substância em forma hidratada ou anidra (ex.: dipirona e dipirona monoidratada) também é a mesma escolha.
  const semHidrato = (s: string) => norm(s).replace(/\b(mono|di|tri|hemi|sesqui|penta|hexa|hepta)?-?\s?h?idratad[oa]s?\b|\banidr[oa]s?\b/g, "").replace(/\s+/g, " ").trim();
  const chave = (c: Apresentacao) => `${semHidrato(c.ingrediente)}|${normDose(c.concentracao ?? "")}|${norm(c.forma ?? "")}`;
  const grupos = new Map<string, Apresentacao>();
  for (const c of cands) {
    const k = chave(c);
    const atual = grupos.get(k);
    const generica = norm(c.marca).includes(norm(c.ingrediente));
    if (!atual || (generica && !norm(atual.marca).includes(norm(atual.ingrediente)))) grupos.set(k, c);
  }
  let distintos = [...grupos.values()];
  if (item.forma) { const f = distintos.filter((c) => norm(c.forma ?? "").startsWith(norm(item.forma!).slice(0, 5))); if (f.length) distintos = f; }
  if (distintos.length === 1) return distintos[0];
  const opcoes = distintos.slice(0, 12);
  const criteria: Record<string, string> = {};
  opcoes.forEach((c, i) => (criteria[`op${i}`] = `${c.ingrediente} ${c.concentracao} ${c.forma} ${c.via}`));
  criteria.nenhuma = "Nenhuma corresponde ao que o médico pediu";
  const a = await clef(env.AI, { pedido: item }, {
    escolha: { type: "choice", instructions: "Qual apresentação corresponde ao medicamento pedido pelo médico (princípio ativo, concentração e forma farmacêutica)? Se o médico não disse a forma, comprimido ou cápsula oral é o habitual.", criteria },
  });
  const r = a.escolha;
  if (r?.type === "choice" && r.choice !== "nenhuma" && r.confidence >= 0.6) return opcoes[Number(r.choice.slice(2))];
  return { candidatos: opcoes };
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
