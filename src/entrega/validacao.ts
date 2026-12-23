import { LINKS_ICONE } from "../acesso/icones";
import type { Env } from "../env";
import { NOME_TIPO, type Registro } from "../dominio/tipos";
import type { LinhaDocumento } from "../dados/documentos";
import type { Conferencia } from "../validacao";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
export const TACA = `<svg viewBox="6.3 2.4 12.333 18.3" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 20.7L6.3 2.4L11.87 2.4A4.376 4.376 0 0 1 11.87 11.152L6.3 11.152"/><path d="M11.074 11.152L18.633 20.7"/><path d="M18.633 12.743L12.665 20.7"/></svg>`;
export const OK = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#e7f3ec"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#1f7a4d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export const NAO = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#fbeaea"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" fill="none" stroke="#b23a3a" stroke-width="2" stroke-linecap="round"/></svg>`;

export const ESTILO = `
:root{--tinta:#0a0a0a;--apagada:#52525b;--linha:#e4e4e7;--topazio:#875806;--suave:#f7f2ea}
*{box-sizing:border-box}html,body{margin:0;background:#fff;color:var(--tinta)}
body{font:400 15px/1.55 "Nunito Sans",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.topo{display:flex;align-items:center;justify-content:center;gap:10px;height:64px;border-bottom:1px solid var(--linha)}
.topo svg{width:18px;height:27px;color:#ab7306}
.topo span{font:200 24px/1 "Lexend",sans-serif;letter-spacing:-.065em}
main{max-width:560px;margin:0 auto;padding:28px 20px 48px}
.selo{display:inline-block;font:500 10.5px/1 "Lexend",sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--topazio);background:var(--suave);border-radius:999px;padding:7px 12px}
h1{font:200 38px/1.05 "Lexend",sans-serif;letter-spacing:-.05em;margin:14px 0 6px}
.estado{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px;margin:4px 0 2px}
.estado svg{width:26px;height:26px;flex:none}
.estado.ok{color:#1f7a4d}.estado.nao{color:#b23a3a}
.sub{color:var(--apagada);margin:0 0 22px}
.cartao{border:1px solid var(--linha);border-radius:16px;padding:18px 18px 8px;margin:0 0 16px;background:#fff}
.rot{font:500 10px/1 "Lexend",sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--apagada);margin:0 0 12px}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0 0 10px}dt{color:var(--apagada)}dd{margin:0}
.num{font-family:"Familjen Grotesk",sans-serif;letter-spacing:.02em}
ol{list-style:none;margin:0;padding:0}
ol li{display:grid;grid-template-columns:24px 1fr;gap:10px;padding:10px 0;border-top:1px solid var(--linha)}
ol li:first-child{border-top:0;padding-top:0}
ol svg{width:22px;height:22px;margin-top:1px}
ol b{display:block;font-weight:700}ol small{color:var(--apagada);font-size:13px}
ul.itens{margin:0 0 10px;padding-left:18px}ul.itens li{margin:0 0 6px;white-space:pre-line}
.acoes{display:grid;gap:10px;margin:22px 0}
.btn{display:flex;align-items:center;justify-content:center;height:48px;border-radius:12px;font:400 14px/1 "Schibsted Grotesk","Nunito Sans",sans-serif;text-decoration:none;border:1px solid var(--linha);color:var(--tinta);background:#fff;cursor:pointer}
.btn.pri{background:#27272a;border-color:#27272a;color:#fafafa}
.iti{font-size:13.5px;color:var(--apagada)}
.iti b{color:var(--tinta)}
.cod{font:500 22px/1 "Familjen Grotesk",sans-serif;letter-spacing:.08em;color:var(--tinta)}
.copiado{font-size:12px;color:#1f7a4d;min-height:16px}
footer{color:var(--apagada);font-size:12px;text-align:center;margin-top:32px}
@media print{.acoes,.iti-box{display:none}}
`;

/** Página de validação aberta pelo QR (ou pelo link) com o código de acesso: confere o PDF na hora e mostra as etapas. */
export async function paginaValidacao(env: Env, d: LinhaDocumento, r: Registro, acesso: string, linkValidador: string): Promise<Response> {
  const obj = d.pdf_key ? await env.DOCS.get(d.pdf_key) : null;
  const pdf = obj ? new Uint8Array(await obj.arrayBuffer()) : null;
  const conf: Conferencia = pdf ? await (await import("../validacao")).conferirPdf(pdf, env.OAUTH_KV) : { etapas: [{ nome: "Documento assinado", ok: false, detalhe: "O arquivo assinado não foi encontrado." }], valida: false };
  if (pdf && r.assinatura?.hash_sha256) {
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", pdf))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const ok = h === r.assinatura.hash_sha256;
    conf.etapas.unshift({ nome: "Documento original do Apotheca", ok, detalhe: ok ? "É o mesmo arquivo gerado e assinado na emissão." : "O arquivo guardado difere do registrado na emissão." });
    conf.valida = conf.valida && ok;
  }

  const situacao = d.estado === "dispensado" ? { ok: false, t: "Já dispensado" } : d.estado === "cancelado" ? { ok: false, t: "Cancelado pelo médico" } : d.estado === "substituido" ? { ok: false, t: "Substituído por outro documento" } : { ok: true, t: "Válido para uso" };
  conf.etapas.push({ nome: "Situação do documento", ok: situacao.ok, detalhe: situacao.t });
  const tudoOk = conf.valida && situacao.ok;
  const p = r.prescritor, pac = r.paciente;
  const quem = `${p.tratamento ? p.tratamento + " " : ""}${p.nome}`;
  const cpfPac = pac.cpf ? `***.${pac.cpf.slice(3, 6)}.${pac.cpf.slice(6, 9)}-**` : "";
  const s = conf.signatario;
  const assinante = s ? `${s.nome}${s.tipo === "e-CNPJ" && s.cnpj ? ` (CNPJ ${s.cnpj})` : ""}${s.cpf_mascarado ? ` · ${s.tipo === "e-CNPJ" ? "responsável" : "CPF"} ${s.cpf_mascarado}` : ""}` : "";
  const itens = r.itens?.length ? `<ul class="itens">${r.itens.map((it) => `<li><b>${esc(it.descricao)}</b>${it.quantidade ? ` · ${esc(it.quantidade)}` : ""}${[it.dose, it.frequencia].filter(Boolean).length ? `<br><small>${esc([it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", "))}</small>` : ""}</li>`).join("")}</ul>` : "";
  const base = `/d/${d.codigo}/${acesso}`;

  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(NOME_TIPO[r.tipo])} · Validação · Apotheca</title><meta name="robots" content="noindex">${LINKS_ICONE}
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@500&family=Lexend:wght@200;500&family=Nunito+Sans:wght@400;700&family=Schibsted+Grotesk&display=swap">
<style>${ESTILO}</style></head><body>
<header class="topo">${TACA}<span>Apotheca</span></header>
<main>
<span class="selo">Validação de documento</span>
<h1>${esc(NOME_TIPO[r.tipo])}</h1>
<div class="estado ${tudoOk ? "ok" : "nao"}">${tudoOk ? OK : NAO}${tudoOk ? "Documento autêntico e válido" : "Atenção: confira os itens abaixo"}</div>
<p class="sub">Conferido agora, ${esc(dataHora(new Date().toISOString()))} (horário de Brasília).</p>

<section class="cartao"><p class="rot">Documento</p><dl>
<dt>Médico</dt><dd>${esc(quem)}</dd>
<dt>Registro</dt><dd class="num">${esc(p.conselho)} ${esc(p.numero)}/${esc(p.uf)}${p.rqe ? ` · RQE ${esc(p.rqe)}` : ""}</dd>
<dt>Paciente</dt><dd>${esc(pac.nome)}${cpfPac ? `<br><small class="num">CPF ${cpfPac}</small>` : ""}</dd>
<dt>Emitido em</dt><dd>${esc(dataHora(r.emitido_em))}</dd>
${r.sncr?.numero ? `<dt>Número SNCR</dt><dd class="num">${esc(r.sncr.numero)}</dd>` : ""}
<dt>Documento</dt><dd class="num">${esc(d.codigo)}</dd></dl>${itens}</section>

<section class="cartao"><p class="rot">Conferência</p><ol>
${conf.etapas.map((e) => `<li>${e.ok ? OK : NAO}<div><b>${esc(e.nome)}</b><small>${esc(e.detalhe)}</small></div></li>`).join("\n")}
${s ? `<li>${OK}<div><b>Assinado por</b><small>${esc(assinante)}${conf.assinado_em ? ` · em ${esc(dataHora(conf.assinado_em))}` : ""}</small></div></li>` : ""}
</ol></section>

<div class="acoes">
<a class="btn pri" href="${base}/pdf">Abrir o documento assinado (PDF)</a>
<a class="btn" href="${base}/pdf?imprimir=1" target="_blank" rel="noopener">Imprimir</a>
</div>

<section class="cartao iti-box"><p class="rot">Conferência oficial · VALIDAR do governo (ITI)</p>
${linkValidador ? `<a class="btn pri" id="iti" href="https://validar.iti.gov.br/" target="_blank" rel="noopener" data-url="${esc(linkValidador)}">Validar no site do governo</a>
<p class="iti" style="margin-top:10px">O endereço do documento é copiado e o VALIDAR abre. Lá, toque em <b>Colar URL</b>, cole o endereço, aceite os termos e toque em <b>Validar</b>.</p>
<p class="copiado" id="copiado"></p>` : ""}
<p class="iti">Também dá para usar o QR: no VALIDAR, toque em <b>QR Code</b>, aponte para o QR do documento e informe o código de acesso <span class="cod" style="font-size:16px">${acesso.slice(0, 3)} ${acesso.slice(3)}</span>.</p>
</section>
<footer>${TACA.replace("<svg", '<svg style="width:11px;height:16px;vertical-align:-3px;color:#ab7306"')} Apotheca</footer>
</main>
<script>const b=document.getElementById("iti");if(b)b.addEventListener("click",()=>{const u=b.dataset.url;navigator.clipboard?.writeText(u).then(()=>{document.getElementById("copiado").textContent="Endereço copiado. Vale por 10 minutos."}).catch(()=>{document.getElementById("copiado").textContent="Endereço: "+u});});</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" } });
}

/** Página do Apotheca no mesmo visual da validação (cabeçalho com a marca, fontes e cartões). */
export function moldura(titulo: string, corpo: string, status = 200): Response {
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(titulo)} · Apotheca</title><meta name="robots" content="noindex">${LINKS_ICONE}
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@500&family=Lexend:wght@200;500&family=Nunito+Sans:wght@400;700&family=Schibsted+Grotesk&display=swap">
<style>${ESTILO}</style></head><body>
<header class="topo">${TACA}<span>Apotheca</span></header>
<main>${corpo}</main></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
