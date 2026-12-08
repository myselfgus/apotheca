import { getAgentByName } from "agents";
import type { Env } from "../env";
import type { MedicoAgent } from "../agentes/medico";
import { NOME_TIPO, type Registro, type TipoDocumento } from "../dominio/tipos";
import { NAO, OK, moldura } from "../entrega/validacao";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const DIAS = 30;

async function assinatura(env: Env, msg: string) {
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(`sncr-pagina:${await env.CHAVE_CIFRA.get()}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(msg))));
}

async function token(env: Env, medico_id: string) {
  const exp = Math.floor(Date.now() / 1000) + DIAS * 86400;
  const corpo = `${medico_id}.${exp}`;
  return encodeURIComponent(`${corpo}.${await assinatura(env, corpo)}`);
}
/** Link da página do SNCR do médico: assinado, vale 30 dias. */
export async function linkSncr(env: Env, medico_id: string): Promise<string> {
  return `${env.BASE_URL}/sncr?t=${await token(env, medico_id)}`;
}
/** Link que vai direto ao login do gov.br (botão do DoctorAgent e dos avisos). */
export async function linkEntrarSncr(env: Env, medico_id: string): Promise<string> {
  return `${env.BASE_URL}/sncr/entrar?t=${await token(env, medico_id)}`;
}

/** Estado da numeração para o DoctorAgent mostrar na página do médico. */
export async function estadoSncr(env: Env, medico_id: string) {
  const est = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, medico_id)).estado();
  const esperando = await env.DB.prepare("SELECT COUNT(*) n FROM documentos WHERE medico_id = ? AND estado = 'aguardando_numeracao'").bind(medico_id).first<{ n: number }>();
  return {
    conectado: est.sncr.sessao_ativa, valida_ate: est.sncr.valida_ate,
    saldo: Object.fromEntries(TIPOS_SNCR.map((t) => [t, est.sncr.saldo[t] ?? 0])),
    nomes: Object.fromEntries(TIPOS_SNCR.map((t) => [t, NOME_TIPO[t]])),
    esperando: esperando?.n ?? 0,
    ultima_entrada: (await env.OAUTH_KV.get<{ em: string; erros: string[] }>(`sncr-ultimo:${medico_id}`, "json")) ?? null,
    entrar: await linkEntrarSncr(env, medico_id),
  };
}

async function medicoDoToken(env: Env, t: string | null): Promise<string | null> {
  if (!t) return null;
  const i = t.lastIndexOf("."), j = t.lastIndexOf(".", i - 1);
  if (i < 0 || j < 0) return null;
  const corpo = t.slice(0, i), exp = Number(t.slice(j + 1, i));
  if (!exp || exp * 1000 < Date.now()) return null;
  const esperado = await assinatura(env, corpo);
  const dado = t.slice(i + 1);
  if (esperado.length !== dado.length) return null;
  let dif = 0;
  for (let k = 0; k < dado.length; k++) dif |= esperado.charCodeAt(k) ^ dado.charCodeAt(k);
  return dif === 0 ? t.slice(0, j) : null;
}

const invalido = () => moldura("SNCR", `<span class="selo">SNCR · Anvisa</span><h1>Link vencido</h1><p class="sub">Este link não vale mais. Peça um novo ao Apotheca.</p>`, 403);

const TIPOS_SNCR: TipoDocumento[] = ["NRA", "NRB", "NRB2", "NRR", "NRT", "RCE", "RET"];

/** /sncr?t=… — estado da numeração do médico e o botão para entrar com o gov.br. */
export async function paginaSncr(env: Env, url: URL): Promise<Response> {
  const t = url.searchParams.get("t");
  const medico_id = await medicoDoToken(env, t);
  if (!medico_id) return invalido();
  const est = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, medico_id)).estado();
  const esperando = await env.DB.prepare(
    `SELECT d.tipo, d.criado_em, d.registro_json FROM documentos d WHERE d.medico_id = ? AND d.estado = 'aguardando_numeracao' ORDER BY d.criado_em`,
  ).bind(medico_id).all<{ tipo: TipoDocumento; criado_em: string; registro_json: string }>();
  const ativo = est.sncr.sessao_ativa;
  const saldo = TIPOS_SNCR.filter((x) => est.sncr.saldo[x]).map((x) => `<dt>${esc(NOME_TIPO[x])}</dt><dd class="num">${est.sncr.saldo[x]}</dd>`).join("");
  const docs = esperando.results.map((d) => {
    const r = JSON.parse(d.registro_json) as Registro;
    const itens = (r.itens ?? []).map((i) => i.descricao).join("; ");
    return `<li>${NAO}<div><b>${esc(NOME_TIPO[d.tipo])}</b><small>${esc(r.paciente?.nome ?? "")}${itens ? ` · ${esc(itens)}` : ""} · ${esc(dataHora(d.criado_em))}</small></div></li>`;
  }).join("");
  return moldura("SNCR", `
<span class="selo">SNCR · Anvisa</span>
<h1>Numeração de receituários</h1>
<div class="estado ${ativo ? "ok" : "nao"}">${ativo ? OK : NAO}${ativo ? "Conectado ao SNCR" : "Não conectado ao SNCR"}</div>
<p class="sub">${ativo && est.sncr.valida_ate ? `Sessão válida até ${esc(dataHora(est.sncr.valida_ate))}.` : "Entre com a sua conta gov.br para o Apotheca pedir a numeração das notificações e receitas de controle especial em seu nome."}</p>
${saldo ? `<section class="cartao"><p class="rot">Números disponíveis</p><dl>${saldo}</dl></section>` : ""}
${docs ? `<section class="cartao"><p class="rot">Esperando numeração</p><ol>${docs}</ol></section>` : ""}
<div class="acoes"><a class="btn pri" href="/sncr/entrar?t=${encodeURIComponent(t!)}">${ativo ? "Entrar de novo com gov.br" : "Entrar com gov.br"}</a></div>
<p class="iti">O login é feito no gov.br, na sua conta de sempre. O Apotheca recebe só a autorização para pedir numeração ao SNCR; a senha do gov.br não passa por aqui.</p>`);
}

/** /sncr/entrar?t=… — abre o login do SNCR (gov.br) com um retorno novo. */
export async function entrarSncr(env: Env, url: URL): Promise<Response> {
  const medico_id = await medicoDoToken(env, url.searchParams.get("t"));
  if (!medico_id) return invalido();
  const destino = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, medico_id)).entrarSncr();
  return new Response(null, { status: 303, headers: { location: destino, "cache-control": "no-store" } });
}

/** Retorno do gov.br/SNCR: /entrar/sncr/:medico/:nonce?session_id= */
export async function retornoSncr(env: Env, medico_id: string, nonce: string, url: URL): Promise<Response> {
  const session_id = url.searchParams.get("session_id");
  const voltar = async () => `<div class="acoes">${env.MEDICO_PAGINA && env.DR_CLIENTES_MEDICO === medico_id ? `<a class="btn pri" href="${esc(env.MEDICO_PAGINA)}">Voltar à sua página</a>` : ""}<a class="btn" href="${esc(await linkSncr(env, medico_id))}">Ver a numeração</a></div>`;
  if (!session_id) return moldura("SNCR", `<span class="selo">SNCR · Anvisa</span><h1>Entrada não concluída</h1><div class="estado nao">${NAO}O gov.br não devolveu a sessão</div>${await voltar()}`, 400);
  try {
    const r = await (await getAgentByName<Env, MedicoAgent>(env.MEDICO, medico_id)).concluirSncr(nonce, session_id);
    const total = Object.values(r.saldo).reduce((a, b) => a + b, 0);
    const erros = r.erros.length ? `<section class="cartao"><p class="rot">Resposta do SNCR</p><ul class="itens">${r.erros.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></section>` : "";
    return moldura("SNCR", `<span class="selo">SNCR · Anvisa</span><h1>Conectado</h1>
<div class="estado ok">${OK}Entrada no SNCR concluída</div>
<p class="sub">${total} números disponíveis no estoque. As receitas que precisam de numeração saem sozinhas até o estoque acabar; antes disso chega um aviso para entrar de novo.</p>${erros}${await voltar()}`);
  } catch (e) {
    return moldura("SNCR", `<span class="selo">SNCR · Anvisa</span><h1>Entrada não concluída</h1><div class="estado nao">${NAO}${esc(e instanceof Error ? e.message : String(e))}</div>${await voltar()}`, 400);
  }
}
