import type { Env } from "../env";
import { ehRet, listaDoIngrediente, maisRestritiva } from "./index";

/** Palavras do texto, sem acento e em minúsculas, no mesmo formato de name_norm e brand_norm. */
const palavras = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9-]+/).map((w) => w.replace(/^-+|-+$/g, "")).filter(Boolean);

/** Trechos de 1 a 5 palavras seguidas, para comparar com nomes inteiros do catálogo. */
export function trechos(texto: string): string[] {
  const w = palavras(texto);
  const out = new Set<string>();
  for (let i = 0; i < w.length; i++)
    for (let n = 1; n <= 5 && i + n <= w.length; n++) {
      const t = w.slice(i, i + n).join(" ");
      if (t.length >= 4 && !/^[\d\s-]+$/.test(t)) out.add(t);
    }
  return [...out];
}

/**
 * Substâncias sujeitas a controle citadas num texto livre (pelo princípio ativo ou pela marca): a lista mais restritiva
 * da Portaria 344 e se alguma exige retenção. O texto é impresso como o médico escreveu; isto só decide o receituário.
 */
export async function controleNoTexto(env: Env, texto: string): Promise<{ lista: string | null; ret: boolean }> {
  const t = JSON.stringify(trechos(texto));
  const { results } = await env.CT.prepare(
    `SELECT id, name FROM drug_ingredients WHERE name_norm IN (SELECT value FROM json_each(?1))
     UNION SELECT di.id, di.name FROM drug_products p JOIN drug_product_ingredients dpi ON dpi.product_id = p.id JOIN drug_ingredients di ON di.id = dpi.ingredient_id
       WHERE p.brand_norm IN (SELECT value FROM json_each(?1))`).bind(t).all<{ id: string; name: string }>();
  const listas: (string | null)[] = [];
  let ret = false;
  for (const r of results) {
    const l = await listaDoIngrediente(env, r.id);
    // Só as listas que têm receituário próprio; precursores (D) e proscritas (E, F) não definem tipo de receita.
    if (l && /^[ABC]\d$/.test(l)) listas.push(l);
    else if (!ret) ret = await ehRet(env, r.name);
  }
  return { lista: maisRestritiva(listas), ret };
}
