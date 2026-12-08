import { App, PostMessageTransport, applyDocumentTheme, applyHostFonts, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps/app-with-deps";

type Doc = { tipo: string; nome: string; paciente: string; estado: string; codigo: string; acesso: string | null; link: string; linhas: string[]; recusas: { campo: string; regra: string }[] };
type Resposta = { estado: "emitido" | "aguardando" | "pendente" | "em_andamento"; documentos: Doc[]; pendencias: { precisa: string; url: string }[]; mensagem: string };

const raiz = document.getElementById("raiz")!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const taca = `<svg viewBox="6.3 2.4 11.4 18.3" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10.5h10a5 5 0 0 1-10 0Z"/><path d="M12 15.5V20"/><path d="M9 20h6"/><path d="M13.6 3.2c-1.1-.5-2.4.1-2.4 1.2 0 1.5 2.3 1.4 2.3 2.9 0 1-.9 1.7-2 1.6"/></svg>`;
const TITULO: Record<Resposta["estado"], string> = { emitido: "Emitido e assinado", aguardando: "Esperando o médico", pendente: "Falta informação", em_andamento: "Em emissão" };
const ESTADO_DOC: Record<string, string> = { entregue: "Enviado ao paciente", assinado: "Assinado", aguardando_numeracao: "Esperando numeração", aguardando_assinatura: "Assinando", rascunho: "Rascunho", cancelado: "Cancelado" };
const app = new App({ name: "Apotheca", version: "0.1.0" });

function abrir(url: string) { app.openLink({ url }).catch(() => window.open(url, "_blank")); }

function desenhar(r: Resposta) {
  const docs = r.documentos.map((d) => `
    <article class="doc">
      <header><div><p class="rot">${esc(d.nome)}</p><p class="pac">${esc(d.paciente)}</p></div><span class="est est-${esc(d.estado)}">${esc(ESTADO_DOC[d.estado] ?? d.estado)}</span></header>
      ${d.linhas.length ? `<ul>${d.linhas.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
      ${d.recusas.length ? `<ul class="rec">${d.recusas.map((x) => `<li>${esc(x.regra)}</li>`).join("")}</ul>` : ""}
      <footer>
        ${d.acesso ? `<div><p class="rot">Código de acesso</p><p class="cod">${esc(d.acesso.slice(0, 3))} ${esc(d.acesso.slice(3))}</p></div>` : `<div><p class="rot">Código</p><p class="cod">${esc(d.codigo)}</p></div>`}
        <button class="btn" data-url="${esc(d.link)}">Abrir o documento</button>
      </footer>
    </article>`).join("");
  const pend = r.pendencias.map((p) => `<button class="btn pri" data-url="${esc(p.url)}">${p.precisa === "sncr" ? "Entrar no SNCR com gov.br" : "Autorizar a assinatura"}</button>`).join("");
  raiz.innerHTML = `
    <div class="topo">${taca}<span>Apotheca</span></div>
    <p class="estado e-${r.estado}">${TITULO[r.estado] ?? r.estado}</p>
    ${r.mensagem && (r.estado === "pendente" || !r.documentos.length) ? `<p class="msg">${esc(r.mensagem)}</p>` : ""}
    ${pend ? `<div class="pend">${pend}</div>` : ""}
    ${docs}`;
  raiz.querySelectorAll<HTMLElement>("[data-url]").forEach((b) => b.addEventListener("click", () => abrir(b.dataset.url!)));
}

app.ontoolinput = () => { raiz.innerHTML = `<div class="topo">${taca}<span>Apotheca</span></div><p class="estado">Preparando o documento…</p>`; };
app.ontoolresult = (res) => {
  const r = (res.structuredContent ?? null) as Resposta | null;
  if (r && Array.isArray(r.documentos)) desenhar(r);
  else {
    const t = (res.content ?? []).map((c: any) => (c.type === "text" ? c.text : "")).join("\n");
    try { desenhar(JSON.parse(t)); } catch { raiz.innerHTML = `<p class="msg">${esc(t)}</p>`; }
  }
};
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.safeAreaInsets) { const { top, right, bottom, left } = ctx.safeAreaInsets; document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`; }
};
app.onteardown = async () => ({});
app.connect(new PostMessageTransport());
