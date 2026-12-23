import { LINKS_ICONE } from "./icones";
import type { Env } from "../env";
import { diretorio } from "../diretorio";
import { medicoDoAccess } from "./identidade";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function pagina(titulo: string, corpo: string, headers?: Headers, status = 200) {
  const h = new Headers(headers);
  h.set("content-type", "text/html; charset=utf-8"); h.set("cache-control", "no-store"); h.set("x-robots-tag", "noindex");
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>${esc(titulo)}</title>${LINKS_ICONE}
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:48px auto;padding:0 20px;color:#1a1a1a}h1{font-size:22px}label{display:block;margin:12px 0 4px}input,select,button{font:inherit;padding:8px 10px;width:100%;box-sizing:border-box}button{margin-top:16px;cursor:pointer}.erro{color:#a11}</style>
<body>${corpo}</body></html>`, { status, headers: h });
}

/** Retorno do PSC: /autorizar?code=&state=<medico>.<nonce> */
export async function retornoAssinatura(env: Env, url: URL) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state") ?? "";
  const i = state.lastIndexOf(".");
  if (!code || i < 0) return pagina("Assinatura", `<h1>Autorização não concluída</h1><p>${esc(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "Resposta incompleta do certificado.")}</p>`, undefined, 400);
  try {
    const r = await diretorio(env, state.slice(0, i)).concluirAssinatura(state.slice(i + 1), code);
    const ate = new Date(r.valida_ate).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
    return pagina("Assinatura", `<h1>Assinatura autorizada</h1><p>Válida até ${esc(ate)}. Os documentos prontos estão sendo assinados e enviados.</p><p>Pode fechar esta página.</p>`);
  } catch (e) {
    return pagina("Assinatura", `<h1>Autorização não concluída</h1><p class="erro">${esc(e instanceof Error ? e.message : String(e))}</p>`, undefined, 400);
  }
}

const SEM_ACESSO = (_env: Env) => pagina("Apotheca", `<h1>Entrada fechada</h1><p>Esta página só abre pelo login Voither (Cloudflare Access) de um médico cadastrado. Se você acabou de entrar e ainda vê esta mensagem, o seu e-mail não está ligado a um registro no conselho.</p>`, undefined, 403);

/** /authorize: o médico entra pelo login Voither (Cloudflare Access) para ligar um cliente MCP/A2A. Não há senha própria. */
export async function autorizar(request: Request, env: Env & { OAUTH_PROVIDER: any }) {
  const oauth = env.OAUTH_PROVIDER;
  const medico_id = await medicoDoAccess(env, request);
  if (!medico_id) return SEM_ACESSO(env);
  if (request.method === "GET") {
    let c, t;
    try {
      const ar = await oauth.parseAuthRequest(request);
      c = await oauth.describeConsent(ar);
      t = await oauth.beginConsent(ar);
    } catch {
      return pagina("Apotheca", `<h1>Apotheca</h1><p>Esta página abre a partir do aplicativo que vai se conectar ao Apotheca (por exemplo, ao adicionar o conector no Claude).</p>`, undefined, 400);
    }
    return pagina("Ligar aplicativo", `<h1>Ligar ${esc(c.clientName ?? "aplicativo")} aos seus documentos</h1>
<p>Você entrou como <b>${esc(medico_id)}</b>. O aplicativo poderá pedir e consultar documentos em seu nome. Cada emissão continua dependendo do seu OK, e a assinatura continua dependendo do seu certificado.</p>
<form method="post"><input type="hidden" name="handle" value="${esc(t.handle)}">
<button name="decisao" value="sim">Ligar</button><button name="decisao" value="nao">Recusar</button></form>`, t.headers);
  }
  const f = await request.formData();
  const handle = String(f.get("handle"));
  if (f.get("decisao") !== "sim") {
    const negado = await oauth.denyConsent(request, handle, { description: "recusado pelo médico" });
    return new Response(null, { status: 302, headers: negado.headers });
  }
  const ok = await oauth.approveConsent(request, handle, { scope: ["documentos"] });
  const { redirectTo } = await oauth.completeAuthorization({ request: ok.request, userId: medico_id, metadata: {}, scope: ok.request.scope, props: { medico_id } });
  const h = new Headers(ok.headers); h.set("location", redirectTo);
  return new Response(null, { status: 302, headers: h });
}

/** A1 guardado no bucket do Apotheca (copiado do antigo wrp-sessao em 17/12/2026). */
const CERT_GUARDADO = "certificados/ecnpj-a1.p12";

const FORM_CERT = (medico_id: string, erro = "") => `<h1>Certificado A1</h1>
<p>Você entrou como <b>${esc(medico_id)}</b>. Envie o arquivo do seu certificado (.pfx ou .p12) e digite a senha dele. A senha serve só para abrir o arquivo agora e não fica guardada. O certificado fica cifrado com uma chave que só este serviço usa.</p>
${erro ? `<p class="erro">${esc(erro)}</p>` : ""}
<form method="post" enctype="multipart/form-data">
<label>Arquivo do certificado (deixe vazio para usar o certificado já guardado)</label><input name="arquivo" type="file" accept=".pfx,.p12,application/x-pkcs12">
<label>Senha do certificado</label><input name="senha" type="password" autocomplete="off" required>
<button>Instalar certificado</button></form>`;

/** /certificado: o médico, já identificado pelo Access, instala o próprio A1. Arquivo e senha vão direto do navegador dele para cá. */
export async function certificado(request: Request, env: Env) {
  const medico_id = await medicoDoAccess(env, request);
  if (!medico_id) return SEM_ACESSO(env);
  if (request.method !== "POST") return pagina("Certificado A1", FORM_CERT(medico_id));
  const f = await request.formData();
  const arquivo = f.get("arquivo") as unknown as File | null;
  let bytes: Uint8Array;
  const guardado = !arquivo || typeof arquivo === "string" || !arquivo.size;
  if (guardado) {
    // Certificado já guardado no bucket do Apotheca (cifrado pela própria senha do .p12).
    const obj = await env.DOCS.get(CERT_GUARDADO);
    if (!obj) return pagina("Certificado A1", FORM_CERT(medico_id, "Não há certificado guardado. Envie o arquivo .pfx ou .p12."), undefined, 400);
    bytes = new Uint8Array(await obj.arrayBuffer());
  } else {
    if (arquivo.size > 64 * 1024) return pagina("Certificado A1", FORM_CERT(medico_id, "Envie o arquivo .pfx ou .p12 do certificado."), undefined, 400);
    bytes = new Uint8Array(await arquivo.arrayBuffer());
  }
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  try {
    const t = await diretorio(env, medico_id).instalarA1(btoa(s), String(f.get("senha") ?? ""));
    const ate = new Date(t.valido_ate).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    return pagina("Certificado A1", `<h1>Certificado instalado</h1><p>${esc(t.nome)} — ${esc(t.tipo)}${t.cnpj ? ` da empresa de CNPJ ${esc(t.cnpj.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5"))}` : ""}, emitido por ${esc(t.emissor)}, válido até ${esc(ate)}.</p><p>Pode fechar esta página.</p>`);
  } catch (e) {
    return pagina("Certificado A1", FORM_CERT(medico_id, e instanceof Error ? e.message : String(e)), undefined, 400);
  }
}
