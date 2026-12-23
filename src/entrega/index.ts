import { LINKS_ICONE } from "../acesso/icones";
import type { Env } from "../env";
import { NOME_TIPO, RECEITAS, type Registro } from "../dominio/tipos";
import { documentoPorCodigo, type LinhaDocumento } from "../dados/documentos";
import { paginaValidacao } from "./validacao";
import { porId } from "../dados/pacientes";
import { obterMedico } from "../dados/medicos";
import { bloco, botao, campo, codigo as codigoGrande, esc as escEmail, forte, layoutApotheca, linha, linkCru, rotulo, texto } from "./email";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const remetente = (env: Env) => ({ email: env.EMAIL_REMETENTE, name: "Apotheca" });

function pagina(titulo: string, corpo: string) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>${esc(titulo)}</title>${LINKS_ICONE}
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#1a1a1a}h1{font-size:22px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px}dt{color:#666}input,button{font:inherit;padding:8px 12px}button{cursor:pointer}.ok{color:#0a6b2d}.nao{color:#a11}</style>
<body>${corpo}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

const ITI = "application/validador-iti+json";
/** O VALIDAR monta a URL sem codificar o "+", que chega como espaço: aceita as duas formas. */
const pedeITI = (url: URL, request?: Request) => /^application\/validador-iti[ +]json$/i.test(url.searchParams.get("_format") ?? "") || (request?.headers.get("accept") ?? "").includes(ITI);
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-allow-headers": "*" };
const ABRE_PDF = ["assinado", "entregue", "dispensado"];
const MAX_TENTATIVAS = 10;
const acessoFormatado = (a: string) => `${a.slice(0, 3)} ${a.slice(3)}`;

/** Confere o código de acesso de 6 dígitos (documentos antigos, sem código: os 5 primeiros dígitos do CPF do paciente). */
async function conferir(env: Env, d: LinhaDocumento, r: Registro, informado: string): Promise<boolean> {
  const dig = informado.replace(/\D/g, "");
  if (r.acesso) {
    if (dig.length !== 6) return false;
    const a = new TextEncoder().encode(dig), b = new TextEncoder().encode(r.acesso);
    let dif = 0; for (let i = 0; i < 6; i++) dif |= a[i] ^ b[i];
    return dif === 0;
  }
  const pac = await porId(env.DB, d.paciente_id);
  return dig.length >= 5 && !!pac?.cpf && pac.cpf.startsWith(dig);
}

/** Limite de tentativas erradas por documento (1 hora). */
async function bloqueado(env: Env, codigo: string) { return Number((await env.OAUTH_KV.get(`tentativas:${codigo}`)) ?? 0) >= MAX_TENTATIVAS; }
async function errou(env: Env, codigo: string) {
  const n = Number((await env.OAUTH_KV.get(`tentativas:${codigo}`)) ?? 0) + 1;
  await env.OAUTH_KV.put(`tentativas:${codigo}`, String(n), { expirationTtl: 3600 });
}

async function servirPdf(env: Env, d: LinhaDocumento, extra: Record<string, string> = {}) {
  const obj = d.pdf_key ? await env.DOCS.get(d.pdf_key) : null;
  if (!obj) return null;
  return new Response(obj.body, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${d.tipo.toLowerCase()}-${d.codigo}.pdf"`, "cache-control": "no-store", ...extra } });
}

/**
 * /d/:codigo — verificação pública.
 * Com ?_format=application/validador-iti+json&_secretCode=... responde no formato do VALIDAR (Guia de Orientações aos
 * Desenvolvedores do ITI, cap. IV): JSON com a URL do PDF assinado; 401 se o código não confere, 404 se não existe.
 * Sem esses parâmetros, mostra a situação e pede o código de acesso para abrir o PDF.
 */
export async function verificacao(env: Env, codigo: string, url: URL, request?: Request): Promise<Response> {
  const cod = codigo.toUpperCase();
  const d = await documentoPorCodigo(env.DB, cod);
  const r = d ? (JSON.parse(d.registro_json) as Registro) : null;
  const doITI = pedeITI(url, request);

  if (doITI) return respostaITI(env, cod, d, r, url.searchParams.get("_secretCode") ?? "");

  if (!d || !r || !["assinado", "entregue", "dispensado", "cancelado", "substituido"].includes(d.estado))
    return pagina("Documento não encontrado", `<h1>Documento não encontrado</h1><p>Confira o endereço ou o QR code.</p>`);
  const valido = d.estado === "assinado" || d.estado === "entregue";
  const informado = url.searchParams.get("c") ?? url.searchParams.get("cpf") ?? "";
  let erro = "";
  if (informado && ABRE_PDF.includes(d.estado)) {
    if (await bloqueado(env, cod)) erro = "Tentativas demais. Tente de novo em uma hora.";
    else if (await conferir(env, d, r, informado)) {
      if (r.acesso) return Response.redirect(`${env.BASE_URL}/d/${cod}/${r.acesso}`, 303);
      const pdf = await servirPdf(env, d); if (pdf) return pdf;
    }
    else { await errou(env, cod); erro = "O código não confere."; }
  }
  const iniciais = r.paciente.nome.split(/\s+/).map((p) => p[0]).join(".") + ".";
  const situacao = d.estado === "dispensado" ? "Dispensado" : d.estado === "cancelado" ? "Cancelado pelo médico" : d.estado === "substituido" ? "Substituído por outro documento" : "Válido";
  const pede = r.acesso ? "Para abrir o documento, digite o código de acesso de 6 dígitos impresso nele." : "Para abrir o documento, digite os 5 primeiros dígitos do CPF do paciente.";
  return pagina(NOME_TIPO[r.tipo], `<h1>${esc(NOME_TIPO[r.tipo])}</h1>
<dl><dt>Situação</dt><dd class="${valido ? "ok" : "nao"}">${situacao}</dd>
<dt>Emitido em</dt><dd>${esc(new Date(r.emitido_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}</dd>
<dt>Médico</dt><dd>${esc(r.prescritor.nome)} — ${esc(r.prescritor.conselho)} ${esc(r.prescritor.numero)}/${esc(r.prescritor.uf)}</dd>
<dt>Paciente</dt><dd>${esc(iniciais)}</dd>${r.sncr?.numero ? `<dt>Número SNCR</dt><dd>${esc(r.sncr.numero)}</dd>` : ""}
<dt>Documento</dt><dd>${esc(d.codigo)}</dd></dl>
${ABRE_PDF.includes(d.estado) && d.pdf_key ? `<form method="get"><p>${pede}</p><input name="c" inputmode="numeric" autocomplete="one-time-code" maxlength="${r.acesso ? 7 : 5}" required> <button>Abrir</button>${erro ? `<p class="nao">${esc(erro)}</p>` : ""}</form>` : ""}
<p>A assinatura digital pode ser conferida em <a href="https://validar.iti.gov.br">validar.iti.gov.br</a>, lendo o QR code do documento.</p>`);
}

async function linkArquivo(env: Env, cod: string) {
  const token = crypto.randomUUID().replace(/-/g, "");
  await env.OAUTH_KV.put(`arquivo:${token}`, cod, { expirationTtl: 600 });
  return `${env.BASE_URL}/d/${cod}/arquivo/${token}.pdf`;
}

/** Resposta no formato do VALIDAR (ITI): 404 se não existe, 401 se o código não confere, JSON com a URL do PDF. */
async function respostaITI(env: Env, cod: string, d: LinhaDocumento | null, r: Registro | null, segredo: string): Promise<Response> {
  if (!d || !r || !ABRE_PDF.includes(d.estado) || !d.pdf_key) return Response.json({ erro: "Documento não encontrado" }, { status: 404, headers: CORS });
  if (await bloqueado(env, cod)) return Response.json({ erro: "Tentativas demais. Tente de novo em uma hora." }, { status: 429, headers: CORS });
  if (!(await conferir(env, d, r, segredo))) {
    await errou(env, cod);
    return Response.json({ erro: "Código de acesso incorreto" }, { status: 401, headers: CORS });
  }
  return Response.json({ version: "1.0.0", prescription: { signatureFiles: [{ url: await linkArquivo(env, cod) }] } }, { headers: { ...CORS, "cache-control": "no-store" } });
}

/**
 * /d/:codigo/:acesso — endereço do QR code. Pela câmera do celular ou por um toque no PDF abre a página de validação;
 * lido pelo VALIDAR (com _format) responde no formato do ITI; /pdf no fim entrega o documento assinado.
 */
export async function validacaoComCodigo(env: Env, codigo: string, acesso: string, url: URL, request: Request, pdf = false): Promise<Response> {
  const cod = codigo.toUpperCase();
  const d = await documentoPorCodigo(env.DB, cod);
  const r = d ? (JSON.parse(d.registro_json) as Registro) : null;
  if (pedeITI(url, request))
    return respostaITI(env, cod, d, r, url.searchParams.get("_secretCode") || acesso);
  if (!d || !r || !["assinado", "entregue", "dispensado", "cancelado", "substituido"].includes(d.estado))
    return pagina("Documento não encontrado", `<h1>Documento não encontrado</h1><p>Confira o QR code ou o endereço.</p>`);
  if (await bloqueado(env, cod)) return pagina("Tentativas demais", `<h1>Tentativas demais</h1><p>Tente de novo em uma hora.</p>`);
  if (!(await conferir(env, d, r, acesso))) {
    await errou(env, cod);
    return Response.redirect(`${env.BASE_URL}/d/${cod}`, 303);
  }
  if (pdf) return (ABRE_PDF.includes(d.estado) && (await servirPdf(env, d))) || pagina("Documento indisponível", `<h1>Documento indisponível</h1><p>Este documento não está mais disponível para uso.</p>`);
  return paginaValidacao(env, d, r, acesso, ABRE_PDF.includes(d.estado) ? await linkArquivo(env, cod) : "");
}

/** /d/:codigo/arquivo/:token.pdf — PDF entregue ao VALIDAR depois do código conferido (link vale 10 minutos). */
export async function arquivoValidador(env: Env, codigo: string, token: string): Promise<Response> {
  const cod = codigo.toUpperCase();
  if ((await env.OAUTH_KV.get(`arquivo:${token}`)) !== cod) return new Response("link expirado", { status: 404, headers: CORS });
  const d = await documentoPorCodigo(env.DB, cod);
  if (!d || !ABRE_PDF.includes(d.estado)) return new Response("não encontrado", { status: 404, headers: CORS });
  return (await servirPdf(env, d, CORS)) ?? new Response("não encontrado", { status: 404, headers: CORS });
}

export const preflight = () => new Response(null, { status: 204, headers: CORS });

/** Envia o documento assinado ao paciente por e-mail, com cópia oculta ao médico. */

export async function enviarAoPaciente(env: Env, documento_id: string): Promise<{ canal: string; destino?: string; resultado: string }> {
  const d = await env.DB.prepare("SELECT * FROM documentos WHERE id = ?").bind(documento_id).first<{ paciente_id: string; medico_id: string; pdf_key: string; codigo: string; tipo: keyof typeof NOME_TIPO; registro_json: string }>();
  if (!d?.pdf_key) return { canal: "email", resultado: "sem_pdf" };
  const pac = await porId(env.DB, d.paciente_id);
  const med = await obterMedico(env.DB, d.medico_id);
  if (!pac?.email || !env.EMAIL) return { canal: "email", resultado: "sem_email" };
  const obj = await env.DOCS.get(d.pdf_key);
  if (!obj) return { canal: "email", resultado: "sem_pdf" };
  const nome = NOME_TIPO[d.tipo];
  const primeiro = pac.nome.split(" ")[0];
  const { acesso, substitui } = JSON.parse(d.registro_json) as Registro;
  const link = `${env.BASE_URL}/d/${d.codigo}${acesso ? `/${acesso}` : ""}`;
  const quem = med?.tratamento ? `${med.tratamento} ${med.nome}` : med?.nome ?? "";
  const consultorio = `Consultório ${med?.tratamento === "Dra." ? "da" : "do"} ${quem}`;
  const registroMed = med ? `${med.conselho} ${med.numero}/${med.uf}` : "";
  const comoUsar = acesso
    ? `Na farmácia, mostre o documento impresso ou no celular. O farmacêutico lê o QR code e digita o código de acesso ${acessoFormatado(acesso)}.`
    : `Na farmácia, apresente o arquivo ou o código ${d.codigo}.`;
  const html = layoutApotheca({
    assunto: `${nome} — ${quem}`, base: env.BASE_URL, saudacao: `Olá, ${primeiro}.`,
    intro: texto(`${forte(quem)} emitiu um documento para você, com assinatura digital ICP-Brasil. O PDF está em anexo, com as orientações de uso na primeira página.${substitui ? ` Ele corrige o documento ${escEmail(substitui)}, que foi cancelado: use só este.` : ""}`),
    corpo: bloco(`${campo("Documento", escEmail(nome))}${acesso ? `${rotulo("Código de acesso")}${codigoGrande(acessoFormatado(acesso))}` : campo("Código", escEmail(d.codigo), true)}`)
      + linha(`${texto(escEmail(comoUsar))}${botao(link, "Abrir o documento")}${linkCru(link)}`),
    assinatura: { nome: consultorio, detalhe: registroMed }, remetente: env.EMAIL_REMETENTE,
  });
  await env.EMAIL.send({
    to: pac.email, from: remetente(env), replyTo: med?.email ?? undefined, bcc: med?.email && med.email !== pac.email ? med.email : undefined,
    subject: `${nome} — ${quem}`.trim(),
    text: `Olá, ${primeiro}.

${quem} emitiu um documento para você ("${nome}"), com assinatura digital ICP-Brasil. O PDF está em anexo, com as orientações de uso na primeira página.
${acesso ? `Código de acesso: ${acessoFormatado(acesso)}\n` : ""}${comoUsar}
O documento também abre em ${link}

${consultorio}${registroMed ? ` · ${registroMed}` : ""}`,
    html,
    attachments: [{ content: await obj.arrayBuffer(), filename: `${nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")}-${d.codigo}.pdf`, type: "application/pdf", disposition: "attachment" }],
  });
  return { canal: "email", destino: pac.email, resultado: "enviado" };
}

export type AvisoCancelamento = "enviado" | "sem_email" | "falhou";

/** Texto do aviso de cancelamento. Não diz o medicamento nem o tipo da receita, no assunto nem no corpo. */
export function textoCancelamento(p: { base: string; remetente: string; paciente: string; receita: boolean; codigo: string; emitido_em: string; medico: string; consultorio: string; registroMed: string }) {
  const nome = p.receita ? "receita" : "documento", a = p.receita ? "a" : "o", A = p.receita ? "A" : "O";
  const data = new Date(p.emitido_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const saudacao = `Olá, ${p.paciente.split(" ")[0]}.`;
  const assunto = `${p.receita ? "Receita cancelada" : "Documento cancelado"} — ${p.medico}`;
  const intro = `${A} ${nome} de ${data}, emitid${a} ${p.medico.startsWith("Dra.") ? "pela" : p.medico.startsWith("Dr.") ? "pelo" : "por"} ${p.medico}, foi cancelad${a} e não deve mais ser usad${a}.`;
  const guardou = `Se você tem ${a} ${nome} no papel, no celular ou no e-mail, desconsidere ess${p.receita ? "a" : "e"} versão.`;
  const duvida = "Se tiver qualquer dúvida sobre o seu tratamento, responda este e-mail.";
  const html = layoutApotheca({
    assunto, base: p.base, saudacao, intro: texto(escEmail(intro)),
    corpo: bloco(`${campo(p.receita ? "Receita cancelada" : "Documento cancelado", escEmail(`Emitid${a} em ${data}`))}${campo("Código", escEmail(p.codigo), true)}`) + linha(texto(escEmail(`${guardou} ${duvida}`))),
    assinatura: { nome: p.consultorio, detalhe: p.registroMed }, remetente: p.remetente,
  });
  return { assunto, html, text: `${saudacao}\n\n${intro}\n\nCódigo: ${p.codigo}\n\n${guardou} ${duvida}\n\n${p.consultorio}${p.registroMed ? ` · ${p.registroMed}` : ""}` };
}

/**
 * Avisa o paciente que o documento dele foi cancelado, com cópia oculta ao médico. Uma vez só por documento: a linha
 * em `entregas` é gravada antes do envio. O cancelamento já está feito: falha aqui não o desfaz, só volta no resultado.
 */
export async function avisarCancelamento(env: Env, documento_id: string): Promise<AvisoCancelamento> {
  const id = `cancelamento_${documento_id}`;
  try {
    const d = await env.DB.prepare("SELECT paciente_id, medico_id, codigo, tipo, registro_json, criado_em FROM documentos WHERE id = ?").bind(documento_id)
      .first<{ paciente_id: string; medico_id: string; codigo: string; tipo: keyof typeof NOME_TIPO; registro_json: string; criado_em: string }>();
    const pac = d && (await porId(env.DB, d.paciente_id));
    if (!d || !pac?.email) return "sem_email";
    if (!env.EMAIL) return "falhou";
    const novo = await env.DB.prepare("INSERT OR IGNORE INTO entregas (id, documento_id, canal, destino, resultado) VALUES (?,?,'email_cancelamento',?,'enviando')").bind(id, documento_id, pac.email).run();
    if (!novo.meta.changes) return (await env.DB.prepare("SELECT resultado FROM entregas WHERE id = ?").bind(id).first<{ resultado: string }>())?.resultado === "falhou" ? "falhou" : "enviado";
    const med = await obterMedico(env.DB, d.medico_id);
    const quem = med?.tratamento ? `${med.tratamento} ${med.nome}` : med?.nome ?? "";
    const m = textoCancelamento({
      base: env.BASE_URL, remetente: env.EMAIL_REMETENTE, paciente: pac.nome, receita: RECEITAS.includes(d.tipo), codigo: d.codigo,
      emitido_em: (JSON.parse(d.registro_json) as Partial<Registro>).emitido_em ?? d.criado_em, medico: quem,
      consultorio: `Consultório ${med?.tratamento === "Dra." ? "da" : "do"} ${quem}`, registroMed: med ? `${med.conselho} ${med.numero}/${med.uf}` : "",
    });
    await env.EMAIL.send({ to: pac.email, from: remetente(env), replyTo: med?.email ?? undefined, bcc: med?.email && med.email !== pac.email ? med.email : undefined, subject: m.assunto, text: m.text, html: m.html });
    await env.DB.prepare("UPDATE entregas SET resultado = 'enviado' WHERE id = ?").bind(id).run().catch(() => {});
    return "enviado";
  } catch (err) {
    console.error("email_cancelamento", documento_id, String((err as Error)?.message ?? err).slice(0, 300));
    await env.DB.prepare("UPDATE entregas SET resultado = 'falhou' WHERE id = ?").bind(id).run().catch(() => {});
    return "falhou";
  }
}

/** Avisa o médico quando a emissão espera por ele (entrar no SNCR ou autorizar a assinatura). */
export async function avisarMedico(env: Env, medico_id: string, motivo: "sncr" | "assinatura" | "estoque", url: string) {
  const med = await obterMedico(env.DB, medico_id);
  if (!med?.email || !env.EMAIL) return false;
  const assunto = motivo === "sncr" ? "Numeração do SNCR" : motivo === "estoque" ? "Numeração do SNCR acabando" : "Autorizar a assinatura dos documentos";
  const explica = motivo === "sncr"
    ? "Há documentos esperando numeração do SNCR. Entre com a sua conta gov.br pelo botão abaixo; o Apotheca já traz um estoque grande de números e a emissão continua sozinha."
    : motivo === "estoque"
    ? "Os números do SNCR estão acabando. Entre com a sua conta gov.br pelo botão abaixo para o Apotheca trazer um novo estoque; as receitas continuam saindo sem pedir nada até lá."
    : "Há documentos prontos esperando a sua assinatura. Autorize no aplicativo do seu certificado pelo link abaixo; a emissão continua sozinha em seguida.";
  const html = layoutApotheca({
    assunto, base: env.BASE_URL, saudacao: assunto, intro: texto(escEmail(explica)),
    corpo: linha(`${botao(url, motivo === "assinatura" ? "Autorizar a assinatura" : "Entrar com gov.br")}${linkCru(url)}`),
    assinatura: { nome: "Apotheca" }, remetente: env.EMAIL_REMETENTE,
  });
  await env.EMAIL.send({ to: med.email, from: remetente(env), subject: assunto, text: `${explica}\n\n${url}`, html });
  return true;
}

/** REPM/RNDS (Portaria GM/MS 6.100/2024): só envia quando o acesso à RNDS estiver habilitado. */
export async function enviarRepm(env: Env, _documento_id: string) {
  if (env.RNDS_ATIVO !== "true" || !env.RNDS_BASE) return { enviado: false, motivo: "rnds_inativa" };
  return { enviado: false, motivo: "rnds_sem_credencial" };
}

/** Pasta do paciente (wsk): arquivos/<tipo>/ recebe o PDF assinado, gravado pelo PatientAgent. */
const PASTA_TIPO: Partial<Record<keyof typeof NOME_TIPO, string>> = {
  ATESTADO_AFASTAMENTO: "atestados", ATESTADO_ACOMPANHAMENTO: "atestados", ATESTADO_SAUDE: "atestados", DECLARACAO_COMPARECIMENTO: "atestados",
  ENCAMINHAMENTO: "atestados", RELATORIO_CIRCUNSTANCIADO: "atestados", RELATORIO_ESPECIALIZADO: "atestados", LAUDO: "atestados", PARECER: "atestados", DOCUMENTO_LIVRE: "atestados",
  SOLICITACAO_EXAMES: "exames",
};
export async function guardarNaPasta(env: Env, documento_id: string): Promise<string | null> {
  if (!env.WSK) return null;
  const d = await env.DB.prepare("SELECT paciente_id, medico_id, pdf_key, codigo, tipo FROM documentos WHERE id = ?").bind(documento_id)
    .first<{ paciente_id: string; medico_id: string; pdf_key: string | null; codigo: string; tipo: keyof typeof NOME_TIPO }>();
  if (!d?.pdf_key || env.DR_CLIENTES_MEDICO !== d.medico_id) return null;
  const pac = await porId(env.DB, d.paciente_id);
  if (!pac?.externo_id) return null;
  const obj = await env.DOCS.get(d.pdf_key);
  if (!obj) return null;
  const nome = `${NOME_TIPO[d.tipo].toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-")}-${d.codigo}.pdf`;
  const r = await env.WSK.guardarArquivo({ slug: pac.externo_id, tipo: PASTA_TIPO[d.tipo] ?? "receitas", nome, conteudo: await obj.arrayBuffer(), contentType: "application/pdf", origem: "apotheca" });
  return r.key;
}

/** Nome dos campos do cadastro, para o paciente e o médico. */
export const NOME_CAMPO: Record<import("../env").CampoCadastro, string> = {
  cpf: "CPF", nascimento: "data de nascimento", sexo: "sexo", endereco: "endereço completo (CEP e número)", whatsapp: "WhatsApp", email: "e-mail",
};

/**
 * Pede ao paciente os dados que faltam para o documento: e-mail no modelo do consultório (cópia oculta ao médico), com o
 * link da página do paciente, onde ele manda foto do documento, áudio ou escreve. Devolve o texto e o link de WhatsApp
 * para o médico mandar, se quiser.
 */
export async function pedirDadosPorEmail(env: Env, medico_id: string, p: { nome: string; email: string; whatsapp: string; faltam: import("../env").CampoCadastro[]; motivo: string; link: string }) {
  const med = await obterMedico(env.DB, medico_id);
  const quem = med?.tratamento ? `${med.tratamento} ${med.nome}` : med?.nome ?? "";
  const consultorio = `Consultório ${med?.tratamento === "Dra." ? "da" : "do"} ${quem}`;
  const primeiro = p.nome.split(" ")[0];
  const lista = p.faltam.map((c) => NOME_CAMPO[c]).join(", ");
  const explica = `Para emitir ${p.motivo || "o seu documento"}, ${quem} precisa de alguns dados do seu cadastro: ${lista}.`;
  const como = "Entre na sua página do consultório com este e-mail. Lá você pode mandar uma foto de um documento com CPF e data de nascimento, um comprovante de endereço, uma mensagem de voz ou escrever. O documento sai assim que os dados chegarem.";
  const whatsappTexto = `Olá, ${primeiro}. ${explica} Você pode mandar pela sua página do consultório (${p.link}), com foto de um documento, áudio ou por escrito. ${consultorio}.`;
  let enviado = false;
  if (env.EMAIL && p.email) {
    const assunto = `Dados para o seu documento — ${quem}`;
    const html = layoutApotheca({
      assunto, base: env.BASE_URL, saudacao: `Olá, ${primeiro}.`, intro: texto(escEmail(explica)),
      corpo: linha(`${texto(escEmail(como))}${botao(p.link, "Abrir a minha página")}${linkCru(p.link)}`),
      assinatura: { nome: consultorio }, remetente: env.EMAIL_REMETENTE,
    });
    await env.EMAIL.send({
      to: p.email, from: { email: env.EMAIL_REMETENTE, name: consultorio }, replyTo: med?.email ?? undefined,
      bcc: med?.email && med.email !== p.email ? med.email : undefined, subject: assunto,
      text: `Olá, ${primeiro}.\n\n${explica}\n\n${como}\n\n${p.link}\n\n${consultorio}`, html,
    });
    enviado = true;
  }
  const wa = p.whatsapp ? `https://wa.me/${p.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(whatsappTexto)}` : null;
  return { email_enviado: enviado, para: p.email || null, whatsapp_link: wa, whatsapp_texto: whatsappTexto };
}

/** Aviso ao médico em texto livre (pedido que voltou sozinho depois que o paciente completou os dados). */
export async function avisarMedicoTexto(env: Env, medico_id: string, assunto: string, corpo: string) {
  const med = await obterMedico(env.DB, medico_id);
  if (!med?.email || !env.EMAIL) return false;
  const html = layoutApotheca({ assunto, base: env.BASE_URL, saudacao: assunto, intro: texto(escEmail(corpo)), corpo: "", assinatura: { nome: "Apotheca" }, remetente: env.EMAIL_REMETENTE });
  await env.EMAIL.send({ to: med.email, from: remetente(env), subject: assunto, text: corpo, html });
  return true;
}
