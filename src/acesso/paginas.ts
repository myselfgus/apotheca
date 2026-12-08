import { getAgentByName } from "agents";
import type { Env } from "../env";
import type { MedicoAgent } from "../agentes/medico";
import { conferirChave, idMedico } from "../dados/medicos";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function pagina(titulo: string, corpo: string, headers?: Headers, status = 200) {
  const h = new Headers(headers);
  h.set("content-type", "text/html; charset=utf-8"); h.set("cache-control", "no-store"); h.set("x-robots-tag", "noindex");
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:48px auto;padding:0 20px;color:#1a1a1a}h1{font-size:22px}label{display:block;margin:12px 0 4px}input,select,button{font:inherit;padding:8px 10px;width:100%;box-sizing:border-box}button{margin-top:16px;cursor:pointer}.erro{color:#a11}</style>
<body>${corpo}</body></html>`, { status, headers: h });
}

/** Retorno do gov.br/SNCR: /entrar/sncr/:medico/:nonce?session_id= */
export async function retornoSncr(env: Env, medico_id: string, nonce: string, url: URL) {
  const session_id = url.searchParams.get("session_id");
  if (!session_id) return pagina("Entrada no SNCR", "<h1>Entrada não concluída</h1><p>O gov.br não devolveu a sessão. Abra o link do e-mail de novo.</p>", undefined, 400);
  try {
    const r = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, medico_id)).concluirSncr(nonce, session_id);
    const total = Object.values(r.saldo).reduce((a, b) => a + b, 0);
    return pagina("Entrada no SNCR", `<h1>Pronto</h1><p>Entrada no SNCR concluída. ${total} números disponíveis. Os documentos que esperavam numeração continuam sozinhos.</p><p>Pode fechar esta página.</p>`);
  } catch (e) {
    return pagina("Entrada no SNCR", `<h1>Entrada não concluída</h1><p class="erro">${esc(e instanceof Error ? e.message : String(e))}</p>`, undefined, 400);
  }
}

/** Retorno do PSC: /autorizar?code=&state=<medico>.<nonce> */
export async function retornoAssinatura(env: Env, url: URL) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state") ?? "";
  const i = state.lastIndexOf(".");
  if (!code || i < 0) return pagina("Assinatura", `<h1>Autorização não concluída</h1><p>${esc(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "Resposta incompleta do certificado.")}</p>`, undefined, 400);
  try {
    const r = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, state.slice(0, i))).concluirAssinatura(state.slice(i + 1), code);
    const ate = new Date(r.valida_ate).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
    return pagina("Assinatura", `<h1>Assinatura autorizada</h1><p>Válida até ${esc(ate)}. Os documentos prontos estão sendo assinados e enviados.</p><p>Pode fechar esta página.</p>`);
  } catch (e) {
    return pagina("Assinatura", `<h1>Autorização não concluída</h1><p class="erro">${esc(e instanceof Error ? e.message : String(e))}</p>`, undefined, 400);
  }
}

const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

/** /authorize: o médico entra com o registro no conselho e a chave de acesso para ligar um cliente MCP/A2A. */
export async function autorizar(request: Request, env: Env & { OAUTH_PROVIDER: any }) {
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === "GET") {
    const ar = await oauth.parseAuthRequest(request);
    const c = await oauth.describeConsent(ar);
    const t = await oauth.beginConsent(ar);
    return pagina("Entrar", `<h1>Ligar ${esc(c.clientName ?? "aplicativo")} aos seus documentos</h1>
<p>O aplicativo poderá emitir e consultar documentos em seu nome. A assinatura de cada documento continua dependendo da sua autorização no app do certificado.</p>
<form method="post"><input type="hidden" name="handle" value="${esc(t.handle)}">
<label>Conselho</label><select name="conselho"><option>CRM</option><option>CRO</option></select>
<label>UF</label><select name="uf">${UFS.map((u) => `<option${u === "SP" ? " selected" : ""}>${u}</option>`).join("")}</select>
<label>Número</label><input name="numero" inputmode="numeric" required>
<label>Chave de acesso</label><input name="chave" type="password" autocomplete="current-password" required>
<button>Entrar</button></form>`, t.headers);
  }
  const f = await request.formData();
  const medico_id = idMedico(String(f.get("conselho")), String(f.get("uf")), String(f.get("numero")));
  const handle = String(f.get("handle"));
  if (!(await conferirChave(env.DB, medico_id, String(f.get("chave"))))) {
    const negado = await oauth.denyConsent(request, handle, { description: "registro ou chave incorretos" });
    return new Response(null, { status: 302, headers: negado.headers });
  }
  const ok = await oauth.approveConsent(request, handle, { scope: ["documentos"] });
  const { redirectTo } = await oauth.completeAuthorization({ request: ok.request, userId: medico_id, metadata: {}, scope: ok.request.scope, props: { medico_id } });
  const h = new Headers(ok.headers); h.set("location", redirectTo);
  return new Response(null, { status: 302, headers: h });
}
