/**
 * Página própria do pedido de receita: apotheca.exemplo.org/home.
 *
 * Quem entra é o médico, pelo login do Cloudflare Access (a mesma aplicação de /authorize e /certificado, com /home
 * nos destinos). Sem login válido do Access, nada aqui responde. Os arquivos da página ficam em publico/home/; o
 * pedido em si vai por WebSocket ao PrescriberAgent do médico.
 *
 * A mesma página abre dentro do md.voither (dr-doctor), na aba Apotheca, em /area/apotheca/: o dr-doctor confere o
 * login dele (Access) e repassa o pedido pelo entrypoint ApothecaPagina (só service binding), com o e-mail do médico
 * em x-apotheca-email. A página usa caminhos relativos (ws, recentes, pacientes, pdf/…, cancelar/…, ouvir, anexo), que valem nos dois endereços.
 */
import { conversaPorVoz } from "./voz";
import { routeAgentRequest } from "agents";
import { Buffer } from "node:buffer";
import type { Env } from "../env";
import { emailAccess, medicoPorEmail } from "../acesso/identidade";
import { operacoes } from "../acesso/operacoes";
import { documentoPorCodigo } from "../dados/documentos";
import { linhasDoRegistro } from "../dominio/linhas";
import { recentes as telaRecentes, VISTAS, type Recente } from "./tela";
import { NOME_TIPO, type Registro, type TipoDocumento } from "../dominio/tipos";

const MODELO_TRANSCRICAO = "@cf/openai/whisper-large-v3-turbo";
const ABRE_PDF = ["assinado", "entregue", "dispensado"];
const CANCELA = ["assinado", "entregue"];
const MAX_AUDIO = 25 * 1024 * 1024;
const MAX_ANEXO = 10 * 1024 * 1024;
const LIMITE_TEXTO_ANEXO = 6000;

const semAcesso = () => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Apotheca</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:18vh auto;padding:0 20px;color:#0a0a0a"><h1 style="font:300 26px/1.2 system-ui,sans-serif">Sem acesso</h1><p style="color:#52525b">Esta página é só para o médico, com o login dele.</p></body>`,
  { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
);

const dataSP = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** O motivo que a página grava quando o médico não escreve nenhum: não aparece nas Canceladas. */
const SEM_MOTIVO = "cancelado pelo médico na página da Apotheca";

/**
 * Documentos do médico na vista escolhida (lista, tabela ou quadro): os válidos ou, com `canceladas`, só os cancelados
 * depois de assinados; com `paciente`, só os daquele paciente do próprio médico.
 */
async function recentes(env: Env, medico_id: string, q: URLSearchParams) {
  const vista = VISTAS.find((v) => v === q.get("vista")) ?? "quadro";
  const canceladas = q.get("canceladas") === "1", paciente = q.get("paciente") ?? "";
  const [r, conta] = await env.DB.batch<any>([
    env.DB.prepare(
      `SELECT codigo, tipo, estado, registro_json, criado_em,
         CASE WHEN estado = 'cancelado' THEN (SELECT e.em || '|' || coalesce(json_extract(e.dados_json, '$.motivo'), '') FROM eventos e WHERE e.documento_id = documentos.id AND e.tipo = 'estado:cancelado' ORDER BY e.id DESC LIMIT 1) END AS cancelamento
       FROM documentos WHERE medico_id = ?1 AND pdf_key IS NOT NULL AND (?2 = '' OR paciente_id = ?2)
         AND ${canceladas ? "estado = 'cancelado'" : "estado IN ('assinado','entregue','dispensado')"}
       ORDER BY ${canceladas ? "coalesce(cancelamento, criado_em)" : "criado_em"} DESC LIMIT ${canceladas || paciente ? 100 : 24}`,
    ).bind(medico_id, paciente),
    env.DB.prepare("SELECT count(*) AS n FROM documentos WHERE medico_id = ?1 AND pdf_key IS NOT NULL AND (?2 = '' OR paciente_id = ?2) AND estado = 'cancelado'").bind(medico_id, paciente),
  ]);
  const documentos: Recente[] = (r!.results as { codigo: string; tipo: TipoDocumento; estado: string; registro_json: string; criado_em: string; cancelamento: string | null }[]).map((d) => {
    let reg: Partial<Registro> = {};
    try { reg = JSON.parse(d.registro_json) as Registro; } catch { /* sem registro legível */ }
    const [em = "", ...resto] = (d.cancelamento ?? "").split("|"), motivo = resto.join("|");
    return {
      codigo: d.codigo, tipo: NOME_TIPO[d.tipo] ?? d.tipo, paciente: reg.paciente?.nome ?? "", data: canceladas ? `Cancelado${em ? ` em ${dataSP(em)}` : ""}` : dataSP(d.criado_em),
      linhas: [...linhasDoRegistro(reg), ...(canceladas && motivo && motivo !== SEM_MOTIVO ? [`Motivo: ${motivo}`] : [])], pdf: `pdf/${d.codigo}`, cancelavel: CANCELA.includes(d.estado),
    };
  });
  return {
    total: documentos.length, canceladas: (conta!.results[0] as { n: number }).n, sem_cancelar: documentos.filter((d) => !d.cancelavel).map((d) => d.pdf),
    cancelados: canceladas ? documentos.map((d) => d.pdf) : [], mensagens: telaRecentes("recentes", documentos, vista),
  };
}

/**
 * Os pacientes do médico para a busca com @, dos mais recentes aos mais antigos. Vai a lista inteira e a página filtra:
 * o nome digitado não passa por endereço nenhum. A data de nascimento só vai quando há dois com o mesmo nome.
 */
async function pacientes(env: Env, medico_id: string) {
  const r = await env.DB.prepare(
    `SELECT p.id, p.nome, p.nascimento, count(d.id) AS n FROM pacientes p
     LEFT JOIN documentos d ON d.paciente_id = p.id AND d.medico_id = p.medico_id AND d.pdf_key IS NOT NULL AND d.estado IN ('assinado','entregue','dispensado','cancelado')
     WHERE p.medico_id = ? GROUP BY p.id ORDER BY max(d.criado_em) DESC NULLS LAST, p.nome LIMIT 5000`,
  ).bind(medico_id).all<{ id: string; nome: string; nascimento: string | null; n: number }>();
  const vezes = new Map<string, number>();
  for (const p of r.results) vezes.set(p.nome.toLowerCase(), (vezes.get(p.nome.toLowerCase()) ?? 0) + 1);
  return { pacientes: r.results.map((p) => ({ id: p.id, nome: p.nome, n: p.n, ...(vezes.get(p.nome.toLowerCase())! > 1 && p.nascimento ? { nascimento: p.nascimento.slice(0, 10).split("-").reverse().join("/") } : {}) })) };
}

/**
 * Cancela um documento já assinado do próprio médico, pela mesma operação da ferramenta `cancelar` (MCP e RPC).
 * Só daqui, da página do médico: a do paciente não tem este endereço. Pede JSON, que outro site não consegue mandar
 * com o login do médico sem passar pelo CORS.
 */
async function cancelar(env: Env, request: Request, medico_id: string, codigo: string) {
  if (request.method !== "POST") return new Response("método não permitido", { status: 405 });
  const de = request.headers.get("sec-fetch-site");
  if (!request.headers.get("content-type")?.startsWith("application/json") || (de && de !== "same-origin")) return new Response("não permitido", { status: 403 });
  const corpo = (await request.json().catch(() => null)) as { motivo?: unknown } | null;
  const motivo = (typeof corpo?.motivo === "string" ? corpo.motivo.trim().slice(0, 300) : "") || SEM_MOTIVO;
  const d = await documentoPorCodigo(env.DB, codigo.toUpperCase());
  if (!d || d.medico_id !== medico_id) return Response.json({ erro: "Não encontrei este documento." }, { status: 404 });
  if (d.estado === "cancelado") return Response.json({ estado: d.estado });
  if (d.estado === "dispensado") return Response.json({ erro: "A farmácia já dispensou esta receita, então ela não pode mais ser cancelada." }, { status: 409 });
  if (!CANCELA.includes(d.estado)) return Response.json({ erro: "Este documento não pode ser cancelado agora." }, { status: 409 });
  try {
    const { estado, email } = await operacoes(env, medico_id).cancelar({ id: d.id, motivo });
    return Response.json({ estado, email });
  } catch (err) {
    console.error("pagina_cancelar", String((err as Error)?.message ?? err).slice(0, 300));
    return Response.json({ erro: "Não consegui confirmar o cancelamento. Volte, confira nos Recentes e tente de novo." }, { status: 502 });
  }
}

/** PDF de um documento do próprio médico. O cancelado só abre para ver na tela, nunca para baixar. */
async function pdf(env: Env, medico_id: string, codigo: string, baixar: boolean) {
  const d = await env.DB.prepare("SELECT medico_id, estado, pdf_key, tipo, codigo FROM documentos WHERE codigo = ?").bind(codigo.toUpperCase())
    .first<{ medico_id: string; estado: string; pdf_key: string | null; tipo: string; codigo: string }>();
  if (!d || d.medico_id !== medico_id || !(ABRE_PDF.includes(d.estado) || (d.estado === "cancelado" && !baixar)) || !d.pdf_key) return new Response("não encontrado", { status: 404 });
  const obj = await env.DOCS.get(d.pdf_key);
  if (!obj) return new Response("não encontrado", { status: 404 });
  return new Response(obj.body, { headers: { "content-type": "application/pdf", "content-disposition": `${baixar ? "attachment" : "inline"}; filename="${d.tipo.toLowerCase()}-${d.codigo}.pdf"`, "cache-control": "private, no-store" } });
}

/** Áudio do pedido falado → texto. */
async function ouvir(env: Env, request: Request) {
  const audio = await request.arrayBuffer();
  if (!audio.byteLength) return Response.json({ erro: "Não chegou áudio." }, { status: 400 });
  if (audio.byteLength > MAX_AUDIO) return Response.json({ erro: "O áudio ficou longo demais. Grave de novo, mais curto." }, { status: 413 });
  try {
    const r = (await env.AI.run(MODELO_TRANSCRICAO as any, { audio: Buffer.from(audio).toString("base64"), language: "pt", task: "transcribe" } as any)) as { text?: string };
    return Response.json({ texto: (r.text ?? "").trim() });
  } catch (err) {
    console.error("pagina_ouvir", String((err as Error)?.message ?? err).slice(0, 300));
    return Response.json({ erro: "Não consegui entender o áudio. Grave de novo ou escreva o pedido." }, { status: 502 });
  }
}

/** Arquivo anexado (receita antiga, pedido de exame) → texto, para ir junto com o pedido. */
async function anexo(env: Env, request: Request) {
  const form = await request.formData().catch(() => null);
  const arq = form?.get("arquivo");
  if (!arq || typeof arq === "string") return Response.json({ erro: "Não chegou o arquivo." }, { status: 400 });
  if (arq.size > MAX_ANEXO) return Response.json({ erro: "O arquivo passa de 10 MB." }, { status: 413 });
  const blob = new Blob([await arq.arrayBuffer()], { type: arq.type || "application/octet-stream" });
  const converter = (opcoes?: unknown) => (env.AI as any).toMarkdown({ name: arq.name || "anexo", blob }, opcoes);
  try {
    let r = await converter({ conversionOptions: { image: { descriptionLanguage: "pt" } } }).catch(() => null);
    if (!r || (Array.isArray(r) ? r[0] : r)?.format === "error") r = await converter();
    const um = (Array.isArray(r) ? r[0] : r) as { format?: string; data?: string; error?: string };
    if (!um || um.format === "error" || !um.data?.trim()) return Response.json({ erro: "Não consegui ler este arquivo. Mande uma foto mais nítida ou o PDF." }, { status: 422 });
    return Response.json({ nome: arq.name || "anexo", texto: um.data.trim().slice(0, LIMITE_TEXTO_ANEXO) });
  } catch (err) {
    console.error("pagina_anexo", String((err as Error)?.message ?? err).slice(0, 300));
    return Response.json({ erro: "Não consegui ler este arquivo. Mande uma foto mais nítida ou o PDF." }, { status: 502 });
  }
}

/** Conta mostrada no botão do usuário. Dentro das abas (md.voither e página do paciente) não há conta: quem sai é a página de fora. */
export interface Conta { papel: string; nome?: string; sair: { metodo: "get" | "post"; url: string; volta?: string } }
export const respostaConta = (conta: Conta | null) => Response.json({ conta }, { headers: { "cache-control": "no-store" } });
/** O que muda a cada publicação não fica guardado no navegador. */
export const semGuardar = (resto: string) => /(\/|\.html|app\.js|componentes\.(js|css))$/.test(resto);

/** Responde /home e tudo debaixo dele; null para os outros endereços. */
export async function paginaPedido(request: Request, env: Env): Promise<Response | null> {
  const p = new URL(request.url).pathname;
  if (p !== "/home" && !p.startsWith("/home/")) return null;
  const email = await emailAccess(env, request);
  const medico_id = medicoPorEmail(env, email);
  if (!medico_id) return semAcesso();
  // Botão do usuário, só no site da Apotheca. Sair do Access encerra o login do médico e volta para a entrada.
  if (p === "/home/conta") return respostaConta({ papel: "Médico", nome: email!, sair: { metodo: "get", url: "/cdn-cgi/access/logout", volta: `${new URL(request.url).origin}/` } });
  return atender(request, env, medico_id, "/home");
}

/** Endereço da página dentro do md.voither (dr-doctor, aba Apotheca). */
export const BASE_MEDICO = "/area/apotheca";

/**
 * A página dentro do md.voither: só pelo entrypoint ApothecaPagina (service binding do dr-doctor, que já conferiu o
 * login do médico). O médico é o e-mail em x-apotheca-email, pela mesma lista MEDICOS_ACCESS.
 */
export async function paginaNoMedico(request: Request, env: Env): Promise<Response> {
  const p = new URL(request.url).pathname;
  if (p !== BASE_MEDICO && !p.startsWith(BASE_MEDICO + "/")) return new Response("não encontrado", { status: 404 });
  const medico_id = medicoPorEmail(env, request.headers.get("x-apotheca-email"));
  if (!medico_id) return semAcesso();
  return atender(request, env, medico_id, BASE_MEDICO);
}

/** A página do pedido debaixo de base (/home ou /area/apotheca), para o médico já conferido. */
async function atender(request: Request, env: Env, medico_id: string, base: string): Promise<Response> {
  const url = new URL(request.url);
  const resto = url.pathname.slice(base.length);

  if (resto === "/ws") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("use WebSocket", { status: 426 });
    // O PrescriberAgent do médico (um por médico; o nome é o medico_id), pelo roteamento do Agents SDK.
    const cab = new Headers(request.headers);
    cab.set("x-apotheca-medico", medico_id);
    const destino = new Request(new URL(`/agents/prescriber/${encodeURIComponent(medico_id)}`, url), { method: "GET", headers: cab });
    return (await routeAgentRequest(destino, env)) ?? new Response("não encontrado", { status: 404 });
  }
  if (resto === "/voz") return conversaPorVoz(request, env);
  if (resto === "/conta") return respostaConta(null);
  if (resto === "/recentes") return Response.json(await recentes(env, medico_id, url.searchParams), { headers: { "cache-control": "no-store" } });
  if (resto === "/pacientes") return Response.json(await pacientes(env, medico_id), { headers: { "cache-control": "no-store" } });
  const doc = /^\/pdf\/([A-Z0-9]{6,16})$/i.exec(resto);
  if (doc) return pdf(env, medico_id, doc[1]!, url.searchParams.get("baixar") === "1");
  const cancela = /^\/cancelar\/([A-Z0-9]{6,16})$/i.exec(resto);
  if (cancela) return cancelar(env, request, medico_id, cancela[1]!);
  if (resto === "/ouvir") return request.method === "POST" ? ouvir(env, request) : new Response("método não permitido", { status: 405 });
  if (resto === "/anexo") return request.method === "POST" ? anexo(env, request) : new Response("método não permitido", { status: 405 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("método não permitido", { status: 405 });
  if (resto === "") return Response.redirect(`${url.origin}${base}/`, 308);
  // Os arquivos da página ficam sempre em publico/home/, qualquer que seja o endereço.
  const r = await env.ASSETS.fetch(new Request(new URL(`/home${resto}`, url), { method: request.method }));
  if (r.status === 404) return new Response("não encontrado", { status: 404 });
  const h = new Headers(r.headers);
  h.set("cache-control", semGuardar(resto) ? "no-cache" : "public, max-age=86400");
  return new Response(r.body, { status: r.status, headers: h });
}
