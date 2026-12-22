/**
 * Página do paciente dentro da página dele (dr-clientes, aba Apotheca). Só pelo entrypoint
 * ApothecaPacientePagina (service binding): o dr-clientes confere a sessão e manda a identidade
 * (userId + slugs). A instância do agente nasce dessa identidade — nunca de nome vindo do navegador —
 * e Cookie/Authorization não atravessam o repasse. A página usa caminhos relativos (ws, pdf/…,
 * app.js, a2ui.js, pdfjs/…), que valem debaixo da base combinada (padrão /area/apotheca).
 */
import { getAgentByName } from "agents";
import type { Env } from "../env";
import type { ApothecaDoPaciente, IdentidadePaciente } from "../agentes/apotheca-do-paciente";
import { slugsLimpos } from "../dados/do-paciente";
import { respostaConta, semGuardar } from "./rotas";

export interface IdentidadePaginaPaciente extends IdentidadePaciente {
  /** Base do endereço na página do paciente. Padrão: /area/apotheca. */
  base?: string;
}

export const BASE_PACIENTE = "/area/apotheca";

const semAcesso = () =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Apotheca</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:18vh auto;padding:0 20px;color:#0a0a0a"><h1 style="font:300 26px/1.2 system-ui,sans-serif">Sem acesso</h1><p style="color:#52525b">Entre na sua página para ver suas receitas.</p></body>`,
    { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

/** Nome da instância derivado só da identidade interna. userId fora do formato não entra. */
export function nomeDaInstancia(userId: unknown): string | null {
  const id = typeof userId === "string" ? userId.trim() : "";
  return /^[A-Za-z0-9_-]{1,120}$/.test(id) ? `paciente-${id}` : null;
}

function baseValida(base: unknown): string {
  const b = typeof base === "string" ? base.replace(/\/+$/, "") : "";
  return /^\/[A-Za-z0-9/_-]*$/.test(b) && !b.includes("..") ? b : BASE_PACIENTE;
}

/** Arquivos da página: os dela em publico/paciente/; componentes, A2UI e pdf.js são os mesmos da página do médico. */
function arquivoDe(resto: string): string | null {
  if (resto === "/" || resto === "/index.html") return "/paciente/index.html";
  if (resto === "/app.js") return "/paciente/app.js";
  if (["/a2ui.js", "/componentes.js", "/componentes.css"].includes(resto)) return `/home${resto}`;
  if (/^\/pdfjs\/[A-Za-z0-9/_.-]+$/.test(resto) && !resto.includes("..")) return `/home${resto}`;
  return null;
}

export async function paginaDoPaciente(
  request: Request,
  env: Env,
  identidade: IdentidadePaginaPaciente,
): Promise<Response> {
  const nome = nomeDaInstancia(identidade?.userId);
  const slugs = slugsLimpos(identidade?.slugs);
  if (!nome || !slugs.length || !env.APOTHECA_PACIENTE) return semAcesso();

  const base = baseValida(identidade.base);
  const url = new URL(request.url);
  if (url.pathname !== base && !url.pathname.startsWith(base + "/")) return new Response("não encontrado", { status: 404 });
  const resto = url.pathname.slice(base.length);

  const agente = await getAgentByName<Env, ApothecaDoPaciente>(env.APOTHECA_PACIENTE, nome);
  const ok = await agente.definirIdentidade({ userId: identidade.userId, slugs });
  if (!ok.ok) return semAcesso();

  if (resto === "/ws") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("use WebSocket", { status: 426 });
    const cab = new Headers(request.headers);
    cab.delete("cookie");
    cab.delete("authorization");
    cab.set("x-apotheca-paciente", nome);
    return agente.fetch(new Request(new URL("/ws", url), { method: "GET", headers: cab }));
  }

  const doc = /^\/pdf\/([A-Za-z0-9]{6,16})$/.exec(resto);
  if (doc) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("método não permitido", { status: 405 });
    return agente.pdf(doc[1]!, url.searchParams.get("baixar") === "1");
  }

  if (request.method !== "GET" && request.method !== "HEAD") return new Response("método não permitido", { status: 405 });
  // Botão do usuário, só no site da Apotheca (/paciente); na aba, quem sai é a página do paciente.
  if (resto === "/conta") return respostaConta(base === "/paciente" ? { papel: "Paciente", sair: { metodo: "post", url: "/paciente/sair" } } : null);
  if (resto === "") return Response.redirect(`${url.origin}${base}/`, 308);
  const arquivo = arquivoDe(resto);
  if (!arquivo) return new Response("não encontrado", { status: 404 });
  const r = await env.ASSETS.fetch(new Request(new URL(arquivo, url), { method: request.method }));
  if (r.status === 404) return new Response("não encontrado", { status: 404 });
  const h = new Headers(r.headers);
  h.set("cache-control", semGuardar(resto) ? "no-cache" : "public, max-age=86400");
  // A página vive dentro da aba do dr-clientes (iframe do mesmo consultório).
  h.set("x-frame-options", "SAMEORIGIN");
  return new Response(r.body, { status: r.status, headers: h });
}
