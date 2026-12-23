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

/** Ordem de rigor das listas da Portaria 344: numa associação vale a mais restritiva. */
const RIGOR = ["A1", "A2", "A3", "B1", "B2", "C2", "C3", "C1", "C4", "C5"];
export const maisRestritiva = (listas: (string | null)[]) =>
  listas.filter((l): l is string => !!l).sort((a, b) => (RIGOR.indexOf(a) + 1 || 99) - (RIGOR.indexOf(b) + 1 || 99))[0] ?? null;

/**
 * Lista do ingrediente, do sal/éster ou da base. Quando o catálogo não traz a base de um sal ou éster
 * ("isocaproato de testosterona"), usa o nome depois de " de " (testosterona), que é como a Portaria 344 inclui sais e ésteres.
 */
export async function listaDoIngrediente(env: Env, ingrediente_id: string): Promise<string | null> {
  const r = await env.CT.prepare(
    `SELECT cl.code FROM substance_classifications sc JOIN controlled_lists cl ON cl.id = sc.controlled_list_id
     WHERE sc.ingredient_id IN (?1,
       (SELECT id FROM drug_ingredients WHERE name_norm = (SELECT base_moiety FROM drug_ingredients WHERE id = ?1)),
       (SELECT b.id FROM drug_ingredients b, drug_ingredients i WHERE i.id = ?1 AND instr(i.name_norm, ' de ') > 0
          AND b.name_norm = substr(i.name_norm, instr(i.name_norm, ' de ') + 4)))
     ORDER BY cl.code`).bind(ingrediente_id).all<{ code: string }>();
  return maisRestritiva(r.results.map((x) => x.code));
}

export async function ehRet(env: Env, ingrediente: string): Promise<boolean> {
  const r = await env.DB.prepare("SELECT incluir FROM regras_ret WHERE ingrediente_norm = ?").bind(norm(ingrediente)).first<{ incluir: number }>();
  if (r) return r.incluir === 1;
  const t = await env.CT.prepare(
    `SELECT 1 FROM drug_ingredients di WHERE di.name_norm = ?1 AND (di.atc LIKE 'J01%' OR di.atc LIKE 'J02%' OR di.atc LIKE 'J04%' OR di.atc LIKE 'J05%' OR di.atc LIKE 'P01%' OR di.atc LIKE 'A10BJ%') LIMIT 1`)
    .bind(norm(ingrediente)).first();
  return !!t;
}

/** Liberação escrita na embalagem registrada na Anvisa ("0,5 MG COM  LIB PROL CT BL..."). Sem nada escrito, é a comum. */
export function liberacaoDaEmbalagem(emb?: string | null): string {
  const m = /\bLIB\.?\s*(PROL|RETARD|RET|MOD|CONT)/i.exec(emb ?? "");
  if (!m) return "";
  return ({ PROL: "prolongada", RETARD: "retardada", RET: "retardada", MOD: "modificada", CONT: "controlada" } as Record<string, string>)[m[1].toUpperCase()];
}
const comLiberacao = (forma: string | null | undefined, emb?: string | null): string => {
  const l = liberacaoDaEmbalagem(emb);
  return l && forma && !/libera[cç][aã]o/i.test(forma) ? `${forma} de liberação ${l}` : forma ?? "";
};

/** Como o médico diz que é o de ação longa: "Frontal XR", "Rivotril SR", "liberação prolongada". */
const SIGLA = "XRO|XR|XL|SR|CR|ER|LP|LA|OD|AP|CD|MR|UNO|RETARD";
const RE_LONGA = new RegExp(`\\b(?:${SIGLA})\\b`);
const RE_LONGA_PALAVRAS = /\blibera[cç][aã]o\s+(?:prolongada|controlada|modificada|lenta|estendida)|\ba[cç][aã]o\s+prolongada/i;
const semLiberacao = (t: string) => t.replace(/\b(?:comprimidos?|c[aá]psulas?)?\s*(?:de\s+)?(?:libera[cç][aã]o|a[cç][aã]o)\s+(?:prolongada|controlada|modificada|lenta|estendida|retardada)/gi, " ")
  .replace(new RegExp(`(\\S)\\s+(?:${SIGLA})(?=\\s|$)`, "gi"), "$1").replace(/\s+/g, " ").trim();

const normDose = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(/,0+(?=[a-zµ%])/g, "").replace(/\.0+(?=[a-zµ%])/g, "").replace(",", ".");

/** Quando o catálogo não traz a concentração, ela costuma estar no começo da embalagem: "(30 + 60 + 100 + 60) MG SOL INJ ... X 1 ML". */
export function concentracaoDaEmbalagem(emb?: string | null): string {
  const m = /^\s*(\(?[\d.,]+(?:\s*\+\s*[\d.,]+)*\)?\s*(?:MG|MCG|G|UI|%)(?:\s*\/\s*(?:ML|G|DOSE|GOTA))?)/i.exec(emb ?? "");
  if (!m) return "";
  const vol = /X\s*([\d.,]+)\s*ML\b/i.exec(emb ?? "");
  const base = m[1].replace(/\s+/g, " ").replace(/\b(MG|MCG|UI|ML|G)\b/g, (u) => u === "UI" ? "UI" : u === "ML" ? "mL" : u.toLowerCase());
  return /\//.test(base) || !vol ? base : `${base} em ${vol[1]} mL`;
}

/** Nome do princípio ativo sem dose, unidade e forma ("propionato de testosterona 30 mg" → "propionato de testosterona"). */
const soNome = (x: string) => norm(x).replace(/[^a-z0-9,. ]/g, " ").split(/\s+/)
  .filter((w) => w && !/^\d/.test(w) && !["mg", "ml", "mcg", "g", "ui", "%", "por", "solucao", "injetavel", "comprimido", "capsula", "ampola"].includes(w)).join(" ");

/** Associação pedida pelos componentes ("A 30 mg + B 60 mg + ..."): produtos que têm todos eles. */
async function buscarAssociacao(env: Env, partes: string[], limite: number): Promise<Apresentacao[]> {
  const nomes = partes.map(soNome).filter(Boolean);
  if (nomes.length < 2) return [];
  const cond = nomes.map((_, i) => `SELECT dpi.product_id FROM drug_product_ingredients dpi JOIN drug_ingredients di ON di.id = dpi.ingredient_id WHERE di.name_norm = ?${i + 1} OR di.base_moiety = ?${i + 1}`).join(" INTERSECT ");
  const { results } = await env.CT.prepare(
    `SELECT pr.id apresentacao_id, p.brand_name marca, pr.strength concentracao, pr.dose_form forma, pr.route via, pr.package_desc embalagem,
            (SELECT COUNT(*) FROM drug_product_ingredients x WHERE x.product_id = p.id) n
     FROM drug_products p JOIN drug_presentations pr ON pr.product_id = p.id
     WHERE p.id IN (${cond}) AND (pr.valid_to IS NULL OR pr.valid_to >= date('now'))
     ORDER BY n LIMIT ?${nomes.length + 1}`).bind(...nomes, limite).all<{ apresentacao_id: string; marca: string; concentracao: string | null; forma: string; via: string; embalagem: string; n: number }>();
  const out: Apresentacao[] = [];
  for (const a of results) {
    if (a.n !== nomes.length) continue; // só a associação exata, sem componentes a mais
    const comp = await env.CT.prepare(
      `SELECT di.id, di.name FROM drug_product_ingredients dpi JOIN drug_ingredients di ON di.id = dpi.ingredient_id
       WHERE dpi.product_id = (SELECT product_id FROM drug_presentations WHERE id = ?1) ORDER BY di.name`).bind(a.apresentacao_id).all<{ id: string; name: string }>();
    const ls = await Promise.all(comp.results.map((x) => listaDoIngrediente(env, x.id)));
    out.push({ apresentacao_id: a.apresentacao_id, ingrediente_id: comp.results[0]?.id ?? "", ingrediente: comp.results.map((x) => x.name).join(" + "), marca: a.marca,
      concentracao: a.concentracao ?? concentracaoDaEmbalagem(a.embalagem), forma: comLiberacao(a.forma, a.embalagem), via: a.via, embalagem: a.embalagem, lista_344: maisRestritiva(ls) });
  }
  return out;
}

/** Busca apresentações pelo nome (princípio ativo ou marca) no clinical-terminology. Monofármacos vêm antes das associações. */
export async function buscar(env: Env, termo: string, limite = 20): Promise<Apresentacao[]> {
  if (termo.includes("+")) {
    const assoc = await buscarAssociacao(env, termo.split("+"), limite);
    if (assoc.length) return assoc;
  }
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
     LIMIT 400`).bind(nome, `%${nome.split(" ").slice(0, 4).join(" ").slice(0, 40)}%`).all<Omit<Apresentacao, "lista_344"> & { n_ingredientes: number }>();
  const marcaPedida = results.some((r) => norm(r.marca) === nome);
  let filtrados = results.filter((r) => marcaPedida || r.n_ingredientes === 1 || nome.includes(" "));
  if (!filtrados.length) filtrados = results;
  if (dose) { const comDose = filtrados.filter((r) => normDose(r.concentracao ?? "") === dose); if (comDose.length) filtrados = comDose; }
  // O nome com a sigla ("Frontal XR") não existe no catálogo, que guarda "FRONTAL": procura de novo sem ela.
  if (!results.length) {
    const sem = semLiberacao(termo);
    return sem && norm(sem) !== norm(termo) ? buscar(env, sem, limite) : [];
  }
  const listas = new Map<string, string | null>();
  const lista = async (id: string) => { if (!listas.has(id)) listas.set(id, await listaDoIngrediente(env, id)); return listas.get(id) ?? null; };
  const out: Apresentacao[] = [];
  const vistos = new Set<string>();
  for (const a of filtrados) {
    if (out.length >= limite) break;
    if (vistos.has(a.apresentacao_id)) continue;
    vistos.add(a.apresentacao_id);
    const { n_ingredientes: n, ...resto } = a;
    if (n > 1) {
      // Associação (ex.: Durateston, quatro ésteres na mesma ampola): uma apresentação só, com todos os componentes
      // e a lista mais restritiva entre eles.
      const comp = await env.CT.prepare(
        `SELECT di.id, di.name FROM drug_product_ingredients dpi JOIN drug_ingredients di ON di.id = dpi.ingredient_id
         WHERE dpi.product_id = (SELECT product_id FROM drug_presentations WHERE id = ?1) ORDER BY di.name`).bind(a.apresentacao_id).all<{ id: string; name: string }>();
      const ls = await Promise.all(comp.results.map((x) => lista(x.id)));
      out.push({ ...resto, ingrediente: comp.results.map((x) => x.name).join(" + "), concentracao: a.concentracao ?? concentracaoDaEmbalagem(a.embalagem), forma: comLiberacao(a.forma, a.embalagem), lista_344: maisRestritiva(ls) });
    } else {
      out.push({ ...resto, concentracao: a.concentracao ?? concentracaoDaEmbalagem(a.embalagem), forma: comLiberacao(a.forma, a.embalagem), lista_344: await lista(a.ingrediente_id) });
    }
  }
  return out;
}

/** Lista da Portaria 344 pelo nome do princípio ativo, quando a apresentação não pôde ser escolhida. */
export async function listaPorNome(env: Env, nome: string): Promise<{ lista: string | null; ingrediente?: string }> {
  if (nome.includes("+")) {
    const partes = await Promise.all(nome.split("+").map((x) => listaPorNome(env, soNome(x))));
    return { lista: maisRestritiva(partes.map((x) => x.lista)), ingrediente: partes.map((x) => x.ingrediente).filter(Boolean).join(" + ") || undefined };
  }
  const n = norm(nome).split(/\s+/).filter((x) => !/^\d/.test(x)).join(" ");
  const r = await env.CT.prepare("SELECT id, name FROM drug_ingredients WHERE name_norm = ?1 OR base_moiety = ?1 ORDER BY (name_norm = ?1) DESC LIMIT 1").bind(n).first<{ id: string; name: string }>();
  if (!r) return { lista: null };
  return { lista: await listaDoIngrediente(env, r.id), ingrediente: r.name };
}

/** Escolhe a apresentação que corresponde ao que o médico disse; usa o Clef quando sobram opções realmente diferentes. */
export async function resolver(env: Env, item: { medicamento: string; concentracao?: string; forma?: string; instrucoes?: string }): Promise<Apresentacao | { candidatos: Apresentacao[] }> {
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
  // A comum e a de liberação prolongada são remédios diferentes: vale a que o médico disse; se ele não disse, a comum.
  const dito = [item.medicamento, item.concentracao, item.forma, item.instrucoes].filter(Boolean).join(" ");
  const pediuLonga = RE_LONGA_PALAVRAS.test(dito) || RE_LONGA.test([item.medicamento, item.concentracao, item.forma].filter(Boolean).join(" ").toUpperCase());
  const longa = (c: Apresentacao) => /libera[cç][aã]o (?:prolongada|controlada|modificada)/i.test(c.forma);
  const base = (c: Apresentacao) => `${semHidrato(c.ingrediente)}|${normDose(c.concentracao ?? "")}|${norm(c.forma).split(" de liberacao")[0]}`;
  if (pediuLonga) {
    const l = distintos.filter(longa);
    // Há marcas que já trazem a sigla no nome ("VENLIFT OD") sem a embalagem dizer a liberação.
    const pelaMarca = distintos.filter((c) => RE_LONGA.test(c.marca.toUpperCase()));
    if (!l.length && !pelaMarca.length) return { candidatos: distintos.slice(0, 12) };
    distintos = l.length ? l : pelaMarca;
  } else {
    const comuns = new Set(distintos.filter((c) => !/libera[cç][aã]o/i.test(c.forma)).map(base));
    distintos = distintos.filter((c) => !/libera[cç][aã]o/i.test(c.forma) || !comuns.has(base(c)));
  }
  // O nome sai como o médico disse: "FRONTAL XR", não só "FRONTAL".
  const comSigla = (c: Apresentacao): Apresentacao => {
    if (!longa(c)) return c;
    const marca = norm(c.marca).replace(/[^a-z0-9 ]/g, ".");
    const m = new RegExp(`(?:^|[^a-z0-9])${marca}\\s+(${SIGLA.toLowerCase()})(?![a-z0-9])`).exec(norm(dito));
    return m ? { ...c, marca: `${c.marca} ${m[1].toUpperCase()}` } : c;
  };
  if (distintos.length === 1) return comSigla(distintos[0]);
  const opcoes = distintos.slice(0, 12);
  const criteria: Record<string, string> = {};
  opcoes.forEach((c, i) => (criteria[`op${i}`] = `${c.ingrediente} ${c.concentracao} ${c.forma} ${c.via}`));
  criteria.nenhuma = "Nenhuma corresponde ao que o médico pediu";
  const a = await clef(env.AI, { pedido: item }, {
    escolha: { type: "choice", instructions: "Qual apresentação corresponde ao medicamento pedido pelo médico (princípio ativo, concentração e forma farmacêutica)? Se o médico não disse a forma, comprimido ou cápsula oral é o habitual.", criteria },
  });
  const r = a.escolha;
  if (r?.type === "choice" && r.choice !== "nenhuma" && r.confidence >= 0.6) return comSigla(opcoes[Number(r.choice.slice(2))]);
  return { candidatos: opcoes };
}

/** Classifica o tipo de receita a partir da apresentação escolhida. */
export async function classificar(env: Env, a: Apresentacao): Promise<TipoDocumento> {
  if (a.lista_344) return tipoPorLista(a.lista_344);
  return tipoPorLista(null, { ret: await ehRet(env, a.ingrediente) });
}

export async function cid(env: Env, termo: string) {
  const t = norm(termo);
  // O código fica gravado com ponto (F41.1); aceita também sem ponto (F411).
  const bruto = termo.trim().toUpperCase().replace(/\s+/g, "");
  const m = /^([A-Z]\d{2})\.?(\d)?$/.exec(bruto);
  const codigo = m ? (m[2] ? `${m[1]}.${m[2]}` : m[1]) : bruto;
  const r = await env.CT.prepare("SELECT codigo, descricao FROM cid10 WHERE codigo = ?1 OR descricao_norm LIKE ?2 ORDER BY (codigo = ?1) DESC, eh_categoria LIMIT 10")
    .bind(codigo, `%${t}%`).all<{ codigo: string; descricao: string }>();
  return r.results;
}
