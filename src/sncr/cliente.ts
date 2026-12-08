/** Cliente da API do SNCR (Anvisa). O médico entra pelo gov.br; o Apotheca só recebe o token. */
export class SessaoExpirada extends Error { constructor() { super("sessão SNCR expirada"); } }
export class ErroSncr extends Error { constructor(public status: number, public corpo: string) { super(`SNCR ${status}: ${corpo.slice(0, 300)}`); } }

export function urlLogin(base: string, clientUrl: string): string {
  return `${base}/auth/login?client_url=${encodeURIComponent(clientUrl)}`;
}

/** Troca o session_id pelo token. Guarda também o refresh_token quando o SNCR devolve um. */
export async function trocarSessao(base: string, session_id: string): Promise<{ access_token: string; expira_em: number; refresh_token?: string; campos: string[] }> {
  const r = await fetch(`${base}/auth/token?session_id=${encodeURIComponent(session_id)}`);
  if (!r.ok) throw new ErroSncr(r.status, await r.text());
  const j = (await r.json()) as { access_token: string; expires_in?: number; refresh_token?: string };
  return { access_token: j.access_token, expira_em: expiracao(j.access_token, j.expires_in), refresh_token: j.refresh_token, campos: Object.keys(j) };
}

function expiracao(token: string, expires_in?: number) {
  let exp = Date.now() + (expires_in ?? 300) * 1000;
  try { const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); if (p.exp) exp = p.exp * 1000; } catch {}
  return exp;
}

/** Renova o acesso pelo Keycloak da Anvisa (client sncr-api), quando houver refresh_token. */
export async function renovar(tokenUrl: string, refresh_token: string): Promise<{ access_token: string; expira_em: number; refresh_token?: string }> {
  const r = await fetch(tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: "sncr-api", refresh_token }) });
  if (!r.ok) throw new ErroSncr(r.status, await r.text());
  const j = (await r.json()) as { access_token: string; expires_in?: number; refresh_token?: string };
  return { access_token: j.access_token, expira_em: expiracao(j.access_token, j.expires_in), refresh_token: j.refresh_token ?? refresh_token };
}

export interface PedidoLote { tipo: string; conselho: string; documento: string; uf: string; cnpj: string; quantidade?: number }

const RECEITA_BRANCA = new Set(["RCE", "RET"]);

/**
 * Pede numeração (API sncr-api 1.2.7 em produção):
 * RCE e RET em POST /numeracoes/receita-especial-retencao (devolve a faixa inicio–fim);
 * notificações em POST /numeracoes/notificacao-receita (devolve a lista, de 10 a 50).
 * "documento" é o número no conselho. 204 = nenhuma numeração disponível.
 */
export async function pedirLote(base: string, token: string, p: PedidoLote): Promise<string[]> {
  const doc = p.documento.replace(/\D/g, "");
  const branca = RECEITA_BRANCA.has(p.tipo);
  if (!branca && !["NRA", "NRB", "NRB2", "NRR", "NRT"].includes(p.tipo)) throw new Error(`tipo sem numeração SNCR: ${p.tipo}`);
  const corpo = branca
    ? { conselho: p.conselho, tipo: p.tipo, documento: doc, uf: p.uf, cnpj: p.cnpj.replace(/\D/g, "") }
    : { receita: p.tipo, conselho: p.conselho, uf: p.uf, documento: doc, quantidade: Math.min(50, Math.max(10, p.quantidade ?? 50)) };
  const r = await fetch(`${base}/numeracoes/${branca ? "receita-especial-retencao" : "notificacao-receita"}`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(corpo),
  });
  if (r.status === 401) throw new SessaoExpirada();
  if (r.status === 204) return [];
  const texto = await r.text();
  if (!r.ok) throw new ErroSncr(r.status, texto);
  const j = JSON.parse(texto) as { inicio?: string; fim?: string; numeracoesReceita?: string[] | string };
  if (branca) return j.inicio && j.fim ? expandirFaixa(j.inicio, j.fim) : extrairNumeros(j);
  const lista = Array.isArray(j.numeracoesReceita) ? j.numeracoesReceita
    : typeof j.numeracoesReceita === "string" ? j.numeracoesReceita.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim()).filter(Boolean) : [];
  return lista.length ? lista : extrairNumeros(j);
}

/** Faixa "…0000001" a "…0001000": mesmo prefixo, parte numérica do fim com os mesmos zeros à esquerda. */
export function expandirFaixa(inicio: string, fim: string, max = 5000): string[] {
  const a = /^(.*?)(\d+)$/.exec(inicio), b = /^(.*?)(\d+)$/.exec(fim);
  if (!a || !b || a[1] !== b[1]) return inicio === fim ? [inicio] : [inicio, fim];
  const largura = a[2].length, ini = BigInt(a[2]), ult = BigInt(b[2]);
  const out: string[] = [];
  for (let n = ini; n <= ult && out.length < max; n++) out.push(`${a[1]}${n.toString().padStart(largura, "0")}`);
  return out;
}

/** A resposta traz os números em formatos diferentes por tipo; coleta todo valor de numeração. */
export function extrairNumeros(j: unknown): string[] {
  const out: string[] = [];
  const visita = (v: unknown, chave = "") => {
    if (Array.isArray(v)) v.forEach((x) => visita(x, chave));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visita(x, k);
    else if ((typeof v === "string" || typeof v === "number") && /numer|numero|number/i.test(chave)) out.push(String(v));
  };
  visita(j);
  return [...new Set(out)];
}
