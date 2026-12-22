/**
 * Parte C — entrada da Apotheca e página direta do paciente.
 *
 * Raiz `/`: "Entrar como médico" (vai para /home, login do Access de sempre) e
 * "Entrar como paciente" (login único na página dele, user.exemplo.org, que volta
 * para /entrar-paciente com código de uso único). O código é trocado por service
 * binding com o dr-clientes e vira sessão longa própria daqui: cookie só neste
 * domínio (sem Domain), hash no banco (paciente_sessoes). A identidade do paciente
 * vem sempre dessa sessão conferida no servidor — nunca do endereço, do corpo ou
 * do chat. /paciente* reusa a mesma página e o mesmo agente da aba (B1/D4).
 */
import type { Env } from "../env";
import { slugsLimpos } from "../dados/do-paciente";
import { nomeDaInstancia, paginaDoPaciente, type IdentidadePaginaPaciente } from "../pagina/paciente-rotas";

export const COOKIE_PACIENTE = "apotheca_paciente";
export const BASE_DIRETA = "/paciente";
/** 400 dias: teto do Chrome para cookie; renovado nas visitas à página. */
export const SESSAO_VALIDADE_MS = 400 * 24 * 60 * 60 * 1000;
const RENOVAR_APOS_MS = 24 * 60 * 60 * 1000;
const ENTRAR_PACIENTE = "https://user.exemplo.org/entrar?voltar=apotheca";

export interface IdentidadeSessao {
  userId: string;
  slugs: string[];
}

type PaginaPaciente = (request: Request, env: Env, identidade: IdentidadePaginaPaciente) => Promise<Response>;

/** Identidade vinda da troca/sessão: formato fechado, ou nada. */
export function identidadeValida(v: unknown): IdentidadeSessao | null {
  if (!v || typeof v !== "object") return null;
  const { userId, slugs } = v as { userId?: unknown; slugs?: unknown };
  if (typeof userId !== "string" || !nomeDaInstancia(userId)) return null;
  const limpos = slugsLimpos(slugs);
  if (!limpos.length) return null;
  return { userId, slugs: limpos };
}

function tokenNovo(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hashSessao(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`apotheca-paciente:${token}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieSessao(token: string): string {
  // Sem Domain: o cookie vale só para apotheca.exemplo.org, não para exemplo.org inteiro.
  return `${COOKIE_PACIENTE}=${token}; Path=/; Max-Age=${Math.floor(SESSAO_VALIDADE_MS / 1000)}; HttpOnly; Secure; SameSite=Lax`;
}

function cookieApagado(): string {
  return `${COOKIE_PACIENTE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
}

function tokenDoPedido(request: Request): string | null {
  const bruto = request.headers.get("cookie");
  if (!bruto) return null;
  for (const parte of bruto.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === COOKIE_PACIENTE) {
      const token = parte.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{32,128}$/.test(token) ? token : null;
    }
  }
  return null;
}

function tinhaCookie(request: Request): boolean {
  return (request.headers.get("cookie") ?? "").split(";").some((p) => p.trim().startsWith(`${COOKIE_PACIENTE}=`));
}

/** Cria a sessão longa do paciente e devolve o cookie. No banco fica só o hash. */
export async function criarSessaoPaciente(db: D1Database, identidade: IdentidadeSessao, agora = Date.now()): Promise<string> {
  const token = tokenNovo();
  await db.prepare("DELETE FROM paciente_sessoes WHERE expira_em <= ?").bind(agora).run();
  await db
    .prepare("INSERT INTO paciente_sessoes (hash, user_id, slugs_json, criado_em, expira_em, ultimo_uso_em) VALUES (?,?,?,?,?,?)")
    .bind(await hashSessao(token), identidade.userId, JSON.stringify(identidade.slugs), agora, agora + SESSAO_VALIDADE_MS, agora)
    .run();
  return cookieSessao(token);
}

interface SessaoAtual {
  identidade: IdentidadeSessao;
  /** Cookie renovado, quando a visita renova a validade. */
  cookie?: string;
}

/** Sessão conferida no servidor; null sem cookie válido. Renova no máximo uma vez por dia. */
export async function sessaoPacienteAtual(
  request: Request,
  db: D1Database,
  opcoes: { renovar?: boolean; agora?: number } = {},
): Promise<SessaoAtual | null> {
  const token = tokenDoPedido(request);
  if (!token) return null;
  const agora = opcoes.agora ?? Date.now();
  const hash = await hashSessao(token);
  const linha = await db
    .prepare("SELECT user_id, slugs_json, expira_em, ultimo_uso_em FROM paciente_sessoes WHERE hash = ?")
    .bind(hash)
    .first<{ user_id: string; slugs_json: string; expira_em: number; ultimo_uso_em: number }>();
  if (!linha) return null;
  if (linha.expira_em <= agora) {
    await db.prepare("DELETE FROM paciente_sessoes WHERE hash = ?").bind(hash).run();
    return null;
  }
  let slugs: unknown;
  try {
    slugs = JSON.parse(linha.slugs_json);
  } catch {
    return null;
  }
  const identidade = identidadeValida({ userId: linha.user_id, slugs });
  if (!identidade) return null;
  if (opcoes.renovar && agora - linha.ultimo_uso_em >= RENOVAR_APOS_MS) {
    await db
      .prepare("UPDATE paciente_sessoes SET expira_em = ?, ultimo_uso_em = ? WHERE hash = ?")
      .bind(agora + SESSAO_VALIDADE_MS, agora, hash)
      .run();
    return { identidade, cookie: cookieSessao(token) };
  }
  return { identidade };
}

async function apagarSessaoDoPedido(request: Request, db: D1Database): Promise<void> {
  const token = tokenDoPedido(request);
  if (token) await db.prepare("DELETE FROM paciente_sessoes WHERE hash = ?").bind(await hashSessao(token)).run();
}

/**
 * Sair na página do paciente (dr-clientes) encerra a Apotheca também: apaga todas as sessões dele
 * aqui, pelo user_id ou pelo slug (cadastro unificado pode ter trocado o user_id). Só service binding.
 */
export async function encerrarSessoesPaciente(db: D1Database, userId: unknown, slugs: unknown): Promise<{ encerradas: number }> {
  const identidade = identidadeValida({ userId, slugs });
  if (!identidade) return { encerradas: 0 };
  const marcas = identidade.slugs.map(() => "?").join(",");
  const r = await db
    .prepare(
      `DELETE FROM paciente_sessoes WHERE user_id = ?
         OR EXISTS (SELECT 1 FROM json_each(paciente_sessoes.slugs_json) WHERE value IN (${marcas}))`,
    )
    .bind(identidade.userId, ...identidade.slugs)
    .run();
  return { encerradas: r.meta.changes };
}

const cabecalhosEntrada = (extra: Record<string, string> = {}) => ({
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "x-content-type-options": "nosniff",
  ...extra,
});

/** Página de entrada na raiz: a cara da Apotheca, nas cores dela, textos curtos. */
export function paginaEntrada(opcoes: { erro?: boolean; jaPaciente?: boolean } = {}): string {
  const paciente = opcoes.jaPaciente ? `${BASE_DIRETA}/` : ENTRAR_PACIENTE;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Apotheca</title>
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/favicon.ico">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Commissioner:wght@300&family=Lexend:wght@200;500&family=Nunito+Sans:ital,wght@0,400;0,600;0,700&family=Schibsted+Grotesk:wght@500&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#121110);--tinta:light-dark(#0a0a0a,#f2efe9);--apagada:light-dark(#52525b,#b3ada3);--linha:light-dark(#e4e4e7,#34312c);--suave:light-dark(#f7f2ea,#1f1b15);--acento:light-dark(#875806,#d8a548);--sobre-acento:light-dark(#ffffff,#1a1208);--toque:light-dark(#6b4505,#e8b960);--rx:#ab7306;--caixa:light-dark(#ffffff,#1a1816)}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--tinta)}
body{font:400 16px/1.55 "Nunito Sans",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;min-height:100dvh;display:flex;flex-direction:column}
.fio{position:fixed;top:0;left:5%;right:5%;height:1px;pointer-events:none;border-radius:2px;background:linear-gradient(90deg,transparent,var(--acento) 22%,var(--acento) 50%,var(--acento) 78%,transparent);box-shadow:0 0 3px #ab730699}
main{flex:1;width:100%;max-width:480px;margin:0 auto;padding:12vh 20px 40px;display:flex;flex-direction:column;align-items:center;text-align:center}
.marca{display:inline-flex;align-items:center;gap:8px}
.marca svg{width:18px;height:27px;color:var(--rx)}
.marca span{font:200 28px/1 "Lexend",sans-serif;letter-spacing:-.065em}
h1{font:300 26px/1.2 "Commissioner","Lexend",sans-serif;letter-spacing:-.04em;margin:28px 0 0}
p{color:var(--apagada);margin:8px 0 0}
.erro{color:light-dark(#b23a3a,#ef8a8a)}
.entradas{display:flex;flex-direction:column;gap:12px;width:100%;margin-top:32px}
.entradas a{display:flex;align-items:center;justify-content:center;min-height:52px;padding:0 20px;border-radius:14px;text-decoration:none;font:500 15px/1 "Schibsted Grotesk","Nunito Sans",sans-serif}
.medico{border:1px solid var(--linha);background:var(--caixa);color:var(--tinta)}
.medico:hover{background:var(--suave)}
.paciente{border:1px solid var(--toque);background:var(--acento);color:var(--sobre-acento)}
.paciente:hover{background:var(--toque)}
:focus-visible{outline:2px solid var(--acento);outline-offset:2px}
</style>
</head>
<body>
<div class="fio" aria-hidden="true"></div>
<main>
  <span class="marca">
    <svg viewBox="6.3 2.4 12.333 18.3" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 20.7L6.3 2.4L11.87 2.4A4.376 4.376 0 0 1 11.87 11.152L6.3 11.152"/><path d="M11.074 11.152L18.633 20.7"/><path d="M18.633 12.743L12.665 20.7"/></svg>
    <span>Apotheca</span>
  </span>
  <h1>Como você quer entrar?</h1>
  ${opcoes.erro ? `<p class="erro" role="alert">Não consegui confirmar sua entrada. Tente de novo.</p>` : ""}
  <nav class="entradas" aria-label="Entrar">
    <a class="medico" href="/home">Entrar como médico</a>
    <a class="paciente" href="${paciente}">Entrar como paciente</a>
  </nav>
</main>
</body>
</html>`;
}

function respostaEntrada(request: Request, opcoes: { erro?: boolean; jaPaciente?: boolean; cookie?: string }): Response {
  const h = new Headers(
    cabecalhosEntrada({
      "content-type": "text/html; charset=utf-8",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }),
  );
  if (opcoes.cookie) h.append("set-cookie", opcoes.cookie);
  return new Response(request.method === "HEAD" ? null : paginaEntrada(opcoes), { headers: h });
}

function redirecionar(destino: string, cookie?: string): Response {
  const h = new Headers(cabecalhosEntrada({ location: destino, "x-frame-options": "DENY" }));
  if (cookie) h.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers: h });
}

function metodoNaoPermitido(permitidos: string): Response {
  return new Response("método não permitido", {
    status: 405,
    headers: cabecalhosEntrada({ allow: permitidos }),
  });
}

/**
 * Rotas novas da Parte C, tratadas antes do OAuth/assets. Null para todo o resto:
 * /d/... (QR), /home, /authorize, /certificado, /sncr, /mcp e /a2a seguem como antes.
 */
export async function rotasEntradaPaciente(
  request: Request,
  env: Env,
  pagina: PaginaPaciente = paginaDoPaciente,
): Promise<Response | null> {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p !== "/" && p !== "/entrar-paciente" && p !== BASE_DIRETA && !p.startsWith(`${BASE_DIRETA}/`)) return null;

  if (p === "/") {
    if (request.method !== "GET" && request.method !== "HEAD") return metodoNaoPermitido("GET, HEAD");
    const sessao = await sessaoPacienteAtual(request, env.DB, { renovar: true }).catch(() => null);
    return respostaEntrada(request, {
      erro: url.searchParams.get("erro") === "entrada",
      jaPaciente: !!sessao,
      cookie: sessao?.cookie,
    });
  }

  if (p === "/entrar-paciente") {
    if (request.method !== "GET") return metodoNaoPermitido("GET");
    // O código nunca vai para log nem volta no endereço: sucesso e erro saem sem ele.
    const codigos = url.searchParams.getAll("codigo");
    const codigo = codigos.length === 1 ? codigos[0]! : "";
    let identidade: IdentidadeSessao | null = null;
    if (/^[A-Za-z0-9_-]{16,256}$/.test(codigo) && env.DR_CLIENTES) {
      identidade = identidadeValida(await env.DR_CLIENTES.trocarCodigoEntrada(codigo).catch(() => null));
    }
    if (!identidade) return redirecionar("/?erro=entrada");
    await apagarSessaoDoPedido(request, env.DB).catch(() => {});
    const cookie = await criarSessaoPaciente(env.DB, identidade).catch(() => null);
    if (!cookie) return redirecionar("/?erro=entrada");
    return redirecionar(`${BASE_DIRETA}/`, cookie);
  }

  if (p === `${BASE_DIRETA}/sair`) {
    if (request.method !== "POST") return metodoNaoPermitido("POST");
    const origem = request.headers.get("origin");
    if ((origem && origem !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")
      return new Response("sem acesso", { status: 403, headers: cabecalhosEntrada() });
    const sessao = await sessaoPacienteAtual(request, env.DB).catch(() => null);
    if (sessao) {
      // Sair encerra nos dois lugares: apaga as sessões daqui e revoga as da página dele.
      await env.DB.prepare("DELETE FROM paciente_sessoes WHERE user_id = ?").bind(sessao.identidade.userId).run().catch(() => {});
      await env.DR_CLIENTES?.encerrarSessoes(sessao.identidade.userId).catch(() => null);
    }
    return redirecionar("/", cookieApagado());
  }

  // /paciente e sub-rotas: identidade só da sessão própria conferida aqui.
  const documento = p === BASE_DIRETA || p === `${BASE_DIRETA}/` || p === `${BASE_DIRETA}/index.html`;
  const sessao = await sessaoPacienteAtual(request, env.DB, { renovar: documento }).catch(() => null);
  if (!sessao) {
    if (documento && (request.method === "GET" || request.method === "HEAD"))
      return redirecionar(tinhaCookie(request) ? "/?erro=entrada" : "/", tinhaCookie(request) ? cookieApagado() : undefined);
    const h = new Headers(cabecalhosEntrada({ "content-type": "text/plain; charset=utf-8" }));
    if (tinhaCookie(request)) h.append("set-cookie", cookieApagado());
    return new Response("Entre para ver suas receitas.", { status: 401, headers: h });
  }

  const resposta = await pagina(request, env, { ...sessao.identidade, base: BASE_DIRETA });
  if (documento && sessao.cookie && resposta.status !== 101) {
    const h = new Headers(resposta.headers);
    h.append("set-cookie", sessao.cookie);
    h.set("referrer-policy", "no-referrer");
    h.set("x-robots-tag", "noindex");
    return new Response(resposta.body, { status: resposta.status, statusText: resposta.statusText, headers: h });
  }
  return resposta;
}
