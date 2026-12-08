/** Cliente da API do SNCR (Anvisa). O médico entra pelo gov.br; o Apotheca só recebe o token. */
export class SessaoExpirada extends Error { constructor() { super("sessão SNCR expirada"); } }
export class ErroSncr extends Error { constructor(public status: number, public corpo: string) { super(`SNCR ${status}: ${corpo.slice(0, 300)}`); } }

export const CAMINHO_TIPO: Record<string, string> = {
  RCE: "receita-controle-especial", RET: "receita-branca", NRA: "notificacao-receita-a", NRB: "notificacao-receita-b",
  NRB2: "notificacao-receita-b2", NRR: "notificacao-receita-retinoide", NRT: "notificacao-receita-talidomida",
};

export function urlLogin(base: string, clientUrl: string): string {
  return `${base}/auth/login?client_url=${encodeURIComponent(clientUrl)}`;
}

export async function trocarSessao(base: string, session_id: string): Promise<{ access_token: string; expira_em: number }> {
  const r = await fetch(`${base}/auth/token?session_id=${encodeURIComponent(session_id)}`);
  if (!r.ok) throw new ErroSncr(r.status, await r.text());
  const j = (await r.json()) as { access_token: string; expires_in?: number };
  let exp = Date.now() + (j.expires_in ?? 300) * 1000;
  try { const p = JSON.parse(atob(j.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); if (p.exp) exp = p.exp * 1000; } catch {}
  return { access_token: j.access_token, expira_em: exp };
}

export interface PedidoLote { tipo: string; conselho: string; documento: string; uf: string; cnpj: string; quantidade?: number }

/** Pede um lote de numeração. Devolve os números recebidos. */
export async function pedirLote(base: string, token: string, p: PedidoLote): Promise<string[]> {
  const caminho = CAMINHO_TIPO[p.tipo];
  if (!caminho) throw new Error(`tipo sem numeração SNCR: ${p.tipo}`);
  const corpo: Record<string, unknown> = { conselho: p.conselho, tipo: p.tipo, documento: p.documento.replace(/\D/g, ""), uf: p.uf, cnpj: p.cnpj.replace(/\D/g, "") };
  if (p.quantidade) corpo.quantidade = p.quantidade;
  // A produção do SNCR responde 404 para o caminho com barra no fim (o exemplo da Anvisa traz a barra):
  // tenta sem a barra e, se não existir, com a barra.
  const enviar = (url: string) => fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(corpo) });
  let r = await enviar(`${base}/${caminho}`);
  if (r.status === 404) r = await enviar(`${base}/${caminho}/`);
  if (r.status === 401) throw new SessaoExpirada();
  const texto = await r.text();
  if (!r.ok) throw new ErroSncr(r.status, texto);
  return extrairNumeros(JSON.parse(texto));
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
