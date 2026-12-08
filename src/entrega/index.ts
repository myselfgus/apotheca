import type { Env } from "../env";
import { NOME_TIPO, type Registro } from "../dominio/tipos";
import { documentoPorCodigo } from "../dados/documentos";
import { porId } from "../dados/pacientes";
import { obterMedico } from "../dados/medicos";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const remetente = (env: Env) => ({ email: env.EMAIL_REMETENTE, name: "Documentos médicos" });

function pagina(titulo: string, corpo: string) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#1a1a1a}h1{font-size:22px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px}dt{color:#666}input,button{font:inherit;padding:8px 12px}button{cursor:pointer}.ok{color:#0a6b2d}.nao{color:#a11}</style>
<body>${corpo}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

/** /d/:codigo — verificação pública. O PDF só sai com os 5 primeiros dígitos do CPF do paciente. */
export async function verificacao(env: Env, codigo: string, url: URL): Promise<Response> {
  const d = await documentoPorCodigo(env.DB, codigo.toUpperCase());
  if (!d || !["assinado", "entregue", "dispensado", "cancelado", "substituido"].includes(d.estado))
    return pagina("Documento não encontrado", `<h1>Documento não encontrado</h1><p>Confira o código de verificação.</p>`);
  const r = JSON.parse(d.registro_json) as Registro;
  const valido = d.estado === "assinado" || d.estado === "entregue";
  const pac = await porId(env.DB, d.paciente_id);
  const prefixo = (url.searchParams.get("cpf") ?? "").replace(/\D/g, "");
  if (prefixo && pac?.cpf && prefixo.length >= 5 && pac.cpf.startsWith(prefixo) && d.pdf_key && valido) {
    const obj = await env.DOCS.get(d.pdf_key);
    if (obj) return new Response(obj.body, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${d.tipo.toLowerCase()}-${d.codigo}.pdf"`, "cache-control": "no-store" } });
  }
  const iniciais = r.paciente.nome.split(/\s+/).map((p) => p[0]).join(".") + ".";
  const situacao = d.estado === "dispensado" ? "Dispensado" : d.estado === "cancelado" ? "Cancelado pelo médico" : d.estado === "substituido" ? "Substituído por outro documento" : "Válido";
  return pagina(NOME_TIPO[r.tipo], `<h1>${esc(NOME_TIPO[r.tipo])}</h1>
<dl><dt>Situação</dt><dd class="${valido ? "ok" : "nao"}">${situacao}</dd>
<dt>Emitido em</dt><dd>${esc(new Date(r.emitido_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }))}</dd>
<dt>Médico</dt><dd>${esc(r.prescritor.nome)} — ${esc(r.prescritor.conselho)} ${esc(r.prescritor.numero)}/${esc(r.prescritor.uf)}</dd>
<dt>Paciente</dt><dd>${esc(iniciais)}</dd>${r.sncr?.numero ? `<dt>Número SNCR</dt><dd>${esc(r.sncr.numero)}</dd>` : ""}
<dt>Código</dt><dd>${esc(d.codigo)}</dd></dl>
${valido && d.pdf_key ? `<form method="get"><p>Para abrir o documento, digite os 5 primeiros dígitos do CPF do paciente.</p><input name="cpf" inputmode="numeric" maxlength="5" pattern="\\d{5}" required> <button>Abrir</button>${prefixo ? `<p class="nao">Os dígitos não conferem.</p>` : ""}</form>` : ""}
<p>A assinatura digital do arquivo pode ser conferida em <a href="https://validar.iti.gov.br">validar.iti.gov.br</a>.</p>`);
}

/** Envia o documento assinado ao paciente por e-mail, com cópia oculta ao médico. */
export async function enviarAoPaciente(env: Env, documento_id: string): Promise<{ canal: string; destino?: string; resultado: string }> {
  const d = await env.DB.prepare("SELECT * FROM documentos WHERE id = ?").bind(documento_id).first<{ paciente_id: string; medico_id: string; pdf_key: string; codigo: string; tipo: keyof typeof NOME_TIPO }>();
  if (!d?.pdf_key) return { canal: "email", resultado: "sem_pdf" };
  const pac = await porId(env.DB, d.paciente_id);
  const med = await obterMedico(env.DB, d.medico_id);
  if (!pac?.email || !env.EMAIL) return { canal: "email", resultado: "sem_email" };
  const obj = await env.DOCS.get(d.pdf_key);
  if (!obj) return { canal: "email", resultado: "sem_pdf" };
  const nome = NOME_TIPO[d.tipo];
  const link = `${env.BASE_URL}/d/${d.codigo}`;
  const primeiro = pac.nome.split(" ")[0];
  await env.EMAIL.send({
    to: pac.email, from: remetente(env), replyTo: med?.email ?? undefined, bcc: med?.email && med.email !== pac.email ? med.email : undefined,
    subject: `${nome} — ${med?.nome ?? ""}`.trim(),
    text: `Olá, ${primeiro}.\n\nSegue em anexo o documento "${nome}" emitido por ${med?.nome}, com assinatura digital ICP-Brasil.\nNa farmácia, apresente o arquivo ou o código ${d.codigo}. Também é possível abrir pelo endereço ${link} (pede os 5 primeiros dígitos do seu CPF).\n\nConsultório de ${med?.nome}`,
    html: `<p>Olá, ${esc(primeiro)}.</p><p>Segue em anexo o documento <b>${esc(nome)}</b> emitido por ${esc(med?.nome ?? "")}, com assinatura digital ICP-Brasil.</p><p>Na farmácia, apresente o arquivo ou o código <b>${esc(d.codigo)}</b>. Também é possível abrir em <a href="${link}">${esc(link)}</a> (pede os 5 primeiros dígitos do seu CPF).</p><p>Consultório de ${esc(med?.nome ?? "")}</p>`,
    attachments: [{ content: await obj.arrayBuffer(), filename: `${nome.toLowerCase().replace(/[^a-z0-9]+/gi, "-")}-${d.codigo}.pdf`, type: "application/pdf", disposition: "attachment" }],
  });
  return { canal: "email", destino: pac.email, resultado: "enviado" };
}

/** Avisa o médico quando a emissão espera por ele (entrar no SNCR ou autorizar a assinatura). */
export async function avisarMedico(env: Env, medico_id: string, motivo: "sncr" | "assinatura", url: string) {
  const med = await obterMedico(env.DB, medico_id);
  if (!med?.email || !env.EMAIL) return false;
  const assunto = motivo === "sncr" ? "Entrar no SNCR para numerar receitas" : "Autorizar a assinatura dos documentos";
  const texto = motivo === "sncr"
    ? "Há documentos esperando numeração do SNCR. Entre com sua conta gov.br pelo link abaixo; a emissão continua sozinha em seguida."
    : "Há documentos prontos esperando sua assinatura. Autorize no aplicativo do seu certificado pelo link abaixo; a emissão continua sozinha em seguida.";
  await env.EMAIL.send({ to: med.email, from: remetente(env), subject: assunto, text: `${texto}\n\n${url}`, html: `<p>${esc(texto)}</p><p><a href="${esc(url)}">${esc(assunto)}</a></p>` });
  return true;
}

/** REPM/RNDS (Portaria GM/MS 6.100/2024): só envia quando o acesso à RNDS estiver habilitado. */
export async function enviarRepm(env: Env, _documento_id: string) {
  if (env.RNDS_ATIVO !== "true" || !env.RNDS_BASE) return { enviado: false, motivo: "rnds_inativa" };
  return { enviado: false, motivo: "rnds_sem_credencial" };
}
