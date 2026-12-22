import { App, PostMessageTransport, applyDocumentTheme, applyHostFonts, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps/app-with-deps";

type Doc = { tipo: string; nome: string; paciente: string; estado: string; codigo: string; acesso: string | null; link: string; linhas: string[]; recusas: { campo: string; regra: string }[] };
type Resposta = { estado: "emitido" | "aguardando" | "aguardando_paciente" | "pendente" | "em_andamento"; documentos: Doc[]; pendencias: { precisa: string; url: string }[]; mensagem: string; opcoes?: { pergunta: string; respostas: string[] } };
type Pedido = { texto?: string; paciente?: { slug?: string; cpf?: string; nome?: string }; chave?: string };

const raiz = document.getElementById("raiz")!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const taca = `<svg viewBox="6.3 2.4 12.333 18.3" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M6.3 20.7L6.3 2.4L11.87 2.4A4.376 4.376 0 0 1 11.87 11.152L6.3 11.152"/><path d="M11.074 11.152L18.633 20.7"/><path d="M18.633 12.743L12.665 20.7"/></svg>`;
const TITULO: Record<Resposta["estado"], string> = { emitido: "Emitido e assinado", aguardando: "Esperando o médico", aguardando_paciente: "Esperando o paciente", pendente: "Falta informação", em_andamento: "Em emissão" };
/** O pedido que abriu este cartão: um clique numa resposta manda o mesmo pedido com a escolha do médico. */
let pedido: Pedido = {};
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
  const opc = r.opcoes?.respostas?.length && pedido.texto ? r.opcoes : null;
  raiz.innerHTML = `
    <div class="topo">${taca}<span>Apotheca</span></div>
    <p class="estado e-${opc ? "escolha" : r.estado}">${opc ? "Falta a sua escolha" : TITULO[r.estado] ?? r.estado}</p>
    ${opc ? `<p class="msg">${esc(opc.pergunta)}</p><div class="opc">${opc.respostas.map((x, i) => `<button class="op" data-op="${i}">${esc(x)}</button>`).join("")}</div>`
      : r.mensagem && (r.estado === "pendente" || !r.documentos.length) ? `<p class="msg">${esc(r.mensagem)}</p>` : ""}
    ${pend ? `<div class="pend">${pend}</div>` : ""}
    ${docs}`;
  raiz.querySelectorAll<HTMLElement>("[data-url]").forEach((b) => b.addEventListener("click", () => abrir(b.dataset.url!)));
  if (opc) raiz.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((b) => b.addEventListener("click", () => escolher(opc.pergunta, opc.respostas[Number(b.dataset.op)], b)));
}

/** O médico escolheu uma resposta: o mesmo pedido volta ao Apotheca com a escolha, e o cartão mostra o resultado. */
async function escolher(pergunta: string, resposta: string, botao: HTMLButtonElement) {
  raiz.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((b) => { b.disabled = true; });
  botao.classList.add("sel");
  const andamento = document.createElement("p");
  andamento.className = "msg";
  andamento.textContent = "Emitindo com a sua escolha…";
  raiz.appendChild(andamento);
  const args = {
    texto: `${pedido.texto}\n\nResposta do médico à pergunta "${pergunta}": ${resposta}`,
    ...(pedido.paciente ? { paciente: pedido.paciente } : {}),
    chave: `${pedido.chave ?? "cartao"}-escolha-${Date.now()}`,
  };
  try {
    const res = await app.callServerTool({ name: "prescrever", arguments: args }, { timeout: 180_000 });
    pedido = { ...pedido, texto: args.texto, chave: args.chave };
    mostrar(res);
  } catch {
    andamento.textContent = "Não foi possível seguir agora. Tente a escolha de novo.";
    raiz.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((b) => { b.disabled = false; });
    botao.classList.remove("sel");
  }
}

function mostrar(res: { structuredContent?: unknown; content?: unknown[] }) {
  const r = (res.structuredContent ?? null) as Resposta | null;
  if (r && Array.isArray(r.documentos)) desenhar(r);
  else {
    const t = ((res.content ?? []) as any[]).map((c) => (c.type === "text" ? c.text : "")).join("\n");
    try { desenhar(JSON.parse(t)); } catch { raiz.innerHTML = `<p class="msg">${esc(t)}</p>`; }
  }
}

app.ontoolinput = (p) => { pedido = (p?.arguments ?? {}) as Pedido; raiz.innerHTML = `<div class="topo">${taca}<span>Apotheca</span></div><p class="estado">Preparando o documento…</p>`; };
app.ontoolresult = (res) => mostrar(res);
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.safeAreaInsets) { const { top, right, bottom, left } = ctx.safeAreaInsets; document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`; }
};
app.onteardown = async () => ({});
app.connect(new PostMessageTransport());
