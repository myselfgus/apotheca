// Componentes da Apotheca, os mesmos na página do médico (publico/home/app.js) e na do paciente (publico/paciente/app.js):
// o catálogo A2UI 1.0, o PDF desenhado pelo pdf.js, o visor com baixar, compartilhar e imprimir, e o botão do usuário.
// O que muda entre as duas páginas é quem manda as mensagens (e com que dados), não o desenho nem as cores.
import { MessageProcessor, Catalog, CommonSchemas as S, A2uiLitElement, html, nothing, render, repeat, z } from './a2ui.js';
import * as pdfjs from './pdfjs/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const FONTES_PDF = new URL('./pdfjs/standard_fonts/', import.meta.url).href;
const WASM_PDF = new URL('./pdfjs/wasm/', import.meta.url).href;

export const CATALOGO = 'https://apotheca.exemplo.org/a2ui/v1/catalogo.json';
const chave = (c) => (typeof c === 'object' && c ? `${c.basePath ?? ''}/${c.id}` : String(c));
const lista = (v) => (Array.isArray(v) ? v : []);
const acessoFmt = (a) => (a && a.length === 6 ? `${a.slice(0, 3)} ${a.slice(3)}` : a ?? '');
const icone = (d) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${d}/></svg>`;
const visto = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L19 7"/></svg>`;

// ── PDF: o arquivo chega uma vez e serve para desenhar, compartilhar e imprimir ──
const arquivos = new Map();
function arquivoPdf(url) {
  if (!arquivos.has(url)) {
    const p = fetch(url, { credentials: 'same-origin' }).then(async (r) => {
      if (!r.ok) throw new Error(`pdf ${r.status}`);
      const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'documento.pdf';
      return new File([await r.arrayBuffer()], nome, { type: 'application/pdf' });
    });
    p.catch(() => arquivos.delete(url));
    arquivos.set(url, p);
  }
  return arquivos.get(url);
}
const pdfs = new Map();
function abrirPdf(url) {
  if (!pdfs.has(url)) {
    const p = arquivoPdf(url).then((f) => f.arrayBuffer())
      .then((data) => pdfjs.getDocument({ data, standardFontDataUrl: FONTES_PDF, wasmUrl: WASM_PDF, isEvalSupported: false }).promise);
    p.catch(() => pdfs.delete(url));
    pdfs.set(url, p);
  }
  return pdfs.get(url);
}
async function paginas(url, largura, todas) {
  const doc = await abrirPdf(url);
  const telas = [];
  for (let i = 1; i <= (todas ? doc.numPages : 1); i++) {
    const pg = await doc.getPage(i);
    const vp = pg.getViewport({ scale: largura / pg.getViewport({ scale: 1 }).width });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    c.setAttribute('aria-label', `Página ${i} de ${doc.numPages}`);
    await pg.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
    telas.push(c);
  }
  return telas;
}
async function desenharPdf(el) {
  if (el.dataset.desenhado) return;
  el.dataset.desenhado = '1';
  try {
    const largura = Math.min(2000, Math.max(320, el.clientWidth || 600) * Math.min(devicePixelRatio || 1, 2));
    el.replaceChildren(...(await paginas(el.dataset.pdf, largura, el.dataset.paginas === 'todas')));
    el.classList.add('pronto');
  } catch (e) {
    console.error('pdf', String(e?.message ?? e));
    el.classList.add('erro');
    el.textContent = 'Não consegui mostrar o PDF. Feche e abra de novo.';
  }
}
const aVista = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { aVista.unobserve(e.target); desenharPdf(e.target); } }), { rootMargin: '300px' });
new MutationObserver(() => document.querySelectorAll('.pdf-folha[data-pdf]:not([data-vigiado])').forEach((el) => { el.dataset.vigiado = '1'; aVista.observe(el); }))
  .observe(document.body, { childList: true, subtree: true });
const folha = (url, quais = 'primeira') => html`<div class="pdf-folha" data-pdf=${url} data-paginas=${quais}></div>`;

// ── Baixar, compartilhar e imprimir ──
// iPhone e iPad (o iPad se apresenta como Mac): a página salva na tela de início ignora o download e o print() do
// navegador. Lá, baixar e imprimir abrem as opções do aparelho com o PDF: "Salvar em Arquivos" e "Imprimir".
const APARELHO_APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function baixarArquivo(f) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = f.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/** Abre as opções do aparelho com o arquivo; false quando o navegador não oferece. */
async function abrirOpcoes(f, alvo) {
  if (!navigator.canShare?.({ files: [f] })) return false;
  try { await navigator.share({ files: [f] }); }
  catch (e) { if (e?.name !== 'AbortError') avisar(alvo, 'Não abriu. Toque de novo.'); }
  return true;
}
async function pegar(pdf, alvo) {
  try { return await arquivoPdf(pdf); } catch { avisar(alvo, 'Não consegui abrir o arquivo. Tente de novo.'); return null; }
}
/** Salva no aparelho: escolhe o lugar onde o navegador deixa; senão, vai para a pasta de downloads. */
async function baixarPdf(pdf, alvo) {
  avisar(alvo, '');
  const f = await pegar(pdf, alvo);
  if (!f) return;
  if (APARELHO_APPLE) {
    avisar(alvo, 'Escolha "Salvar em Arquivos".');
    if (await abrirOpcoes(f, alvo)) return;
    avisar(alvo, '');
  } else if (window.showSaveFilePicker) {
    try {
      const destino = await showSaveFilePicker({ suggestedName: f.name, types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
      const w = await destino.createWritable();
      await w.write(f); await w.close();
      avisar(alvo, 'PDF salvo.');
      return;
    } catch (e) { if (e?.name === 'AbortError') return; }
  }
  baixarArquivo(f);
}
const avisar = (alvo, texto) => { const p = alvo.closest('.pdf-acoes')?.querySelector('.acoes-aviso'); if (p) p.textContent = texto; };
async function compartilharPdf(pdf, titulo, alvo) {
  avisar(alvo, '');
  let f;
  try { f = await arquivoPdf(pdf); } catch { avisar(alvo, 'Não consegui abrir o arquivo. Tente de novo.'); return; }
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: titulo }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  // Navegador sem compartilhar arquivo: o PDF é baixado, para a pessoa mandar por onde quiser.
  baixarArquivo(f);
  avisar(alvo, 'Este navegador não compartilha arquivos. Baixei o PDF para você enviar.');
}
/** Imprime as páginas do documento (e só elas), em 300 dpi, igual em computador e celular. */
async function imprimirPdf(pdf, alvo) {
  if (APARELHO_APPLE) {
    avisar(alvo, 'Escolha "Imprimir".');
    const f = await pegar(pdf, alvo);
    if (!f || await abrirOpcoes(f, alvo)) return;
  }
  avisar(alvo, 'Preparando a impressão…');
  try {
    // Imagem em vez de canvas: o Safari às vezes imprime o canvas em branco.
    const telas = await Promise.all((await paginas(pdf, 2480, true)).map(async (c) => {
      const img = new Image();
      img.alt = c.getAttribute('aria-label');
      img.src = URL.createObjectURL(await new Promise((ok) => c.toBlob(ok, 'image/png')));
      await img.decode();
      return img;
    }));
    document.getElementById('impressao')?.remove();
    const caixa = document.createElement('div');
    caixa.id = 'impressao'; caixa.append(...telas);
    document.body.append(caixa);
    addEventListener('afterprint', () => { telas.forEach((i) => URL.revokeObjectURL(i.src)); caixa.remove(); }, { once: true });
    avisar(alvo, '');
    print();
  } catch (e) {
    console.error('imprimir', String(e?.message ?? e));
    avisar(alvo, 'Não consegui preparar a impressão. Baixe o PDF e imprima por ele.');
  }
}

// ── Cancelar: só na página do médico (quem liga é o app.js dela). A do paciente não liga, e o servidor dela não tem o endereço. ──
let cancelamento = null;
/** podeCancelar(pdf) diz se mostra o botão; cancelado(pdf), se já foi cancelado (só se vê, sem baixar nem mandar); cancelar(pdf, motivo) cancela no servidor (erro com a mensagem) e o que devolve vai para depois(titulo, resultado), que atualiza a página. */
export function ligarCancelamento(c) { cancelamento = c; }
const confirma = document.createElement('dialog');
confirma.id = 'confirma';
confirma.setAttribute('aria-labelledby', 'confirma-t');
document.body.append(confirma);
confirma.addEventListener('close', () => render(nothing, confirma));
function pedirCancelamento(pdf, titulo) {
  let indo = false, erro = '';
  const desenhar = () => render(html`<form class="confirma-in" @submit=${enviar}>
    <h2 id="confirma-t">Cancelar este documento?</h2>
    <p class="confirma-doc">${titulo}</p>
    <p class="pequeno">Ele já está assinado. Depois de cancelado, deixa de valer e sai da página do paciente, que é avisado por e-mail, se tiver um no cadastro. Não dá para desfazer.</p>
    <label class="campo-rot" for="confirma-motivo">Motivo (opcional, o paciente não vê)</label>
    <input id="confirma-motivo" class="campo" type="text" maxlength="300" autocomplete="off" ?disabled=${indo}>
    ${erro ? html`<p class="confirma-erro" role="alert">${erro}</p>` : nothing}
    <div class="confirma-bts"><button class="acao vidro" type="button" autofocus ?disabled=${indo} @click=${() => confirma.close()}>Voltar</button>
      <button class="acao perigo" type="submit" ?disabled=${indo}>${indo ? 'Cancelando…' : 'Sim, cancelar'}</button></div>
  </form>`, confirma);
  async function enviar(e) {
    e.preventDefault();
    if (indo) return;
    const motivo = confirma.querySelector('#confirma-motivo').value;
    indo = true; erro = ''; desenhar();
    try {
      const resultado = await cancelamento.cancelar(pdf, motivo);
      arquivos.delete(pdf); pdfs.delete(pdf);
      confirma.close(); if (visor.open) visor.close();
      cancelamento.depois(titulo, resultado);
    } catch (err) { indo = false; erro = err?.message || 'Não consegui cancelar. Tente de novo.'; desenhar(); }
  }
  desenhar();
  confirma.showModal();
}
confirma.addEventListener('cancel', (e) => { if (confirma.querySelector('.perigo')?.disabled) e.preventDefault(); });

const acoesDoPdf = (pdf, titulo) => cancelamento?.cancelado?.(pdf) ? html`<p class="selo-cancelado">Documento cancelado, não vale mais</p>` : html`<div class="pdf-acoes">
  <button class="acao vidro" type="button" @click=${(e) => baixarPdf(pdf, e.currentTarget)}>${icone('M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14')}Baixar</button>
  <button class="acao vidro" type="button" @click=${(e) => compartilharPdf(pdf, titulo, e.currentTarget)}>${icone('M12 15V4M8 7.5L12 3.5l4 4M7 11H5.5v9h13v-9H17')}Compartilhar</button>
  <button class="acao vidro" type="button" @click=${(e) => imprimirPdf(pdf, e.currentTarget)}>${icone('M7 9V4h10v5M7 17H4.5V9h15v8H17M7 14h10v6H7z')}Imprimir</button>
  ${cancelamento?.podeCancelar(pdf) ? html`<button class="acao vidro cancela" type="button" @click=${() => pedirCancelamento(pdf, titulo)}>${icone('M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M6.500 6.500l11 11')}Cancelar</button>` : nothing}
  <p class="acoes-aviso" role="status"></p>
</div>`;

// ── Visor do documento ──
const visor = document.createElement('dialog');
visor.id = 'visor';
document.body.append(visor);
visor.addEventListener('click', (e) => { if (e.target === visor || e.target.classList.contains('visor-in')) visor.close(); });
visor.addEventListener('close', () => render(nothing, visor));
export function abrirVisor(pdf, titulo) {
  if (!pdf) return;
  visor.setAttribute('aria-label', titulo ?? 'Documento');
  render(html`<div class="visor-in">
    <button class="ic" id="fechar" type="button" aria-label="Fechar o documento" @click=${() => visor.close()}>${icone('M6 6l12 12M18 6L6 18')}</button>
    <div class="visor-acoes"><span class="tit">${titulo ?? 'Documento'}</span>${acoesDoPdf(pdf, titulo ?? 'Documento')}</div>
    <div class="visor-paginas">${folha(pdf, 'todas')}</div>
  </div>`, visor);
  if (!visor.open) visor.showModal();
}

// ── Catálogo A2UI da Apotheca ──
function componente(nome, schema, tag, desenhar) {
  const api = { name: nome, schema: z.object(schema) };
  class Elemento extends A2uiLitElement {
    api = api;
    render() { const p = this.controller?.props; return p ? desenhar.call(this, p) : nothing; }
  }
  customElements.define(tag, Elemento);
  return { ...api, tagName: tag, element: Elemento };
}
const texto = () => S.DynamicString.optional();

const Tela = componente('Tela', { titulo: texto(), detalhe: texto(), children: S.ChildList }, 'apo-tela', function (p) {
  return html`<div class="tela">
    ${p.titulo ? html`<div class="topo-tela"><h1>${p.titulo}</h1>${p.detalhe ? html`<p class="pequeno">${p.detalhe}</p>` : nothing}</div>` : nothing}
    ${repeat(lista(p.children), chave, (c) => this.renderNode(c))}</div>`;
});
const Pedido = componente('Pedido', { texto: S.DynamicString, anexos: S.DynamicStringList.optional() }, 'apo-pedido', (p) => html`
  <p class="eco">${p.texto ? html`<span>“${p.texto}”</span>` : nothing}${(p.anexos ?? []).map((a) => html`<span class="anexo" style="padding-right:12px"><span>${a}</span></span>`)}</p>`);
const passo = (s) => html`<li class="passo ${s.estado}"><span class="ponto">${s.estado === 'feito' ? visto : nothing}</span>
  <span><span class="t">${s.texto}</span>${s.detalhe ? html`<span class="d">${s.detalhe}</span>` : nothing}</span></li>`;
const Andamento = componente('Andamento', { titulo: S.DynamicString, passos: S.DynamicValue, ativo: S.DynamicBoolean, tom: texto(), resumo: texto() }, 'apo-andamento', (p) => {
  const passos = lista(p.passos);
  if (!p.ativo) return html`<details class="caminho"><summary>${p.resumo}</summary><ol class="passos">${passos.map(passo)}</ol></details>`;
  return html`<section class="andamento">${p.titulo ? html`<p class="estado e-anda">${p.titulo}</p>` : nothing}<ol class="passos">${passos.map(passo)}</ol></section>`;
});
const Aviso = componente('Aviso', { titulo: texto(), mensagem: S.DynamicString, tom: texto(), opcoes: S.ChildList.optional() }, 'apo-aviso', function (p) {
  const anda = p.tom === 'anda';
  return html`<section class="aviso ${anda ? 'anda' : ''}" role=${anda ? 'status' : 'alert'}>${p.titulo ? html`<p class="estado ${anda ? 'e-anda' : 'e-falta'}">${p.titulo}</p>` : nothing}<p class="msg">${p.mensagem}</p>
    <div class="opcoes">${repeat(lista(p.opcoes), chave, (c) => this.renderNode(c))}</div></section>`;
});
const Opcao = componente('Opcao', { rotulo: S.DynamicString, detalhe: texto(), escolher: S.Action }, 'apo-opcao', (p) => html`
  <button class="opcao vidro" type="button" @click=${() => p.escolher?.()}><b>${p.rotulo}</b>${p.detalhe ? html`<small>${p.detalhe}</small>` : nothing}</button>`);

/** Folha pequena com o nome do documento: o quadro do paciente e os recentes do médico. */
export const miniatura = (d, abrir) => html`<button class="recente" type="button" aria-label="Abrir ${d.tipo} de ${d.detalhe}" @click=${abrir}>${folha(d.pdf)}<span><b>${d.tipo}</b><small>${d.detalhe}</small></span></button>`;
/** Documento em três tamanhos: grande (o emitido, padrão), linha (na lista) e folha (no quadro). */
const Documento = componente('Documento', {
  formato: texto(), estado: texto(), tipo: S.DynamicString, paciente: texto(), data: texto(), linhas: S.DynamicStringList, envio: texto(), codigo: S.DynamicString, acesso: texto(), pdf: S.DynamicString, abrir: S.Action,
}, 'apo-documento', (p) => {
  const linhas = p.linhas ?? [];
  const de = p.paciente || p.data;
  if (p.formato === 'folha') return miniatura({ tipo: p.tipo, detalhe: [p.paciente, p.data].filter(Boolean).join(' · '), pdf: p.pdf }, () => p.abrir?.());
  if (p.formato === 'linha') return html`<article class="receita"><button class="cartao-btn" type="button" aria-label="Abrir ${p.tipo} de ${[p.paciente, p.data].filter(Boolean).join(', ')}" @click=${() => p.abrir?.()}>
      <span class="rot">${p.tipo}${p.paciente && p.data ? ` · ${p.data}` : ''}</span><span class="data">${de}</span>
      ${linhas.map((l) => html`<span class="linha">${l}</span>`)}<span class="ler">Abrir o documento</span></button></article>`;
  return html`<article class="doc">
    <button class="folha-btn" type="button" aria-label="Ver ${p.tipo} de ${de} em tela cheia" @click=${() => p.abrir?.()}>${folha(p.pdf)}</button>
    <div class="info">
      <p class="estado e-ok">${p.estado}</p>
      <div><p class="rot" style="margin:0 0 6px">${p.tipo}</p><p class="pac">${de}</p></div>
      <ul>${linhas.map((l) => html`<li>${l}</li>`)}</ul>
      <p class="pequeno">${p.envio}</p>
      <p class="pequeno">${p.acesso ? html`Código de acesso <span class="cod">${acessoFmt(p.acesso)}</span><br>` : nothing}Documento ${p.codigo}</p>
      <button class="btn" type="button" @click=${() => p.abrir?.()}>Abrir o documento</button>
      ${acoesDoPdf(p.pdf, `${p.tipo} de ${de}`)}
    </div>
  </article>`;
});
const Lista = componente('Lista', { children: S.ChildList }, 'apo-lista', function (p) {
  return html`<div class="lista">${repeat(lista(p.children), chave, (c) => this.renderNode(c))}</div>`;
});
const Quadro = componente('Quadro', { children: S.ChildList }, 'apo-quadro', function (p) {
  return html`<div class="grade">${repeat(lista(p.children), chave, (c) => this.renderNode(c))}</div>`;
});
const Tabela = componente('Tabela', { linhas: S.DynamicValue }, 'apo-tabela', (p) => html`<div class="tabela-caixa"><table class="tabela">
    <thead><tr><th>Data</th>${lista(p.linhas).some((l) => l.paciente) ? html`<th>Paciente</th>` : nothing}<th>Documento</th><th>Itens</th><th></th></tr></thead>
    <tbody>${lista(p.linhas).map((l) => html`<tr>
      <td class="num">${l.data}</td>${l.paciente ? html`<td class="de">${l.paciente}</td>` : nothing}<td>${l.tipo}</td><td>${l.itens}</td>
      <td><button class="btn-sm" type="button" aria-label="Abrir ${l.titulo}" @click=${() => abrirVisor(l.pdf, l.titulo)}>Abrir</button></td>
    </tr>`)}</tbody>
  </table></div>`);
const Campo = componente('Campo', { titulo: S.DynamicString, campo: S.DynamicString, rotulo: S.DynamicString, enviar: S.Action }, 'apo-campo', (p) => html`
  <section class="aviso" role="status"><p class="estado e-falta">${p.titulo}</p>
    <label class="campo-rot" for="campo-${p.campo}">${p.rotulo}</label>
    <div class="campo-linha"><input id="campo-${p.campo}" class="campo" type="text" autocomplete="off"><button class="btn" type="button" @click=${() => p.enviar?.()}>Enviar</button></div>
  </section>`);

const catalogo = new Catalog(CATALOGO, '1.0', [Tela, Pedido, Andamento, Aviso, Opcao, Documento, Lista, Tabela, Quadro, Campo]);

/** Liga a superfície A2UI ao elemento da página; devolve a função que desenha as mensagens que chegam do agente. */
export function superficie(tela, acao) {
  const processor = new MessageProcessor([catalogo], (a) => {
    if (a.name === 'abrir_documento') abrirVisor(a.context?.pdf, a.context?.titulo);
    else acao(a);
  });
  processor.onSurfaceCreated((s) => { const el = document.createElement('a2ui-surface'); el.surface = s; tela.replaceChildren(el); });
  return (msgs) => { try { processor.processMessages(msgs.map((m) => ({ version: '1.0', ...m }))); } catch (e) { console.error('a2ui', e); } };
}

// ── Botão do usuário: só no site da Apotheca. Dentro da aba, a conta é da página de fora (o servidor responde sem conta). ──
export async function botaoDoUsuario() {
  const r = await fetch('conta', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
  const conta = r?.ok ? (await r.json().catch(() => ({}))).conta : null;
  if (!conta?.sair?.url) return;
  const caixa = document.createElement('div');
  caixa.className = 'usuario';
  document.body.append(caixa);
  render(html`
    <button class="usuario-btn vidro" type="button" popovertarget="usuario-menu" aria-label="Sua conta">${icone('M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4.5 20c.8-3.4 3.8-5 7.5-5s6.700 1.600 7.500 5')}</button>
    <div id="usuario-menu" class="usuario-menu" popover>
      <p class="rot">${conta.papel}</p>${conta.nome ? html`<p class="usuario-nome">${conta.nome}</p>` : nothing}
      <form method=${conta.sair.metodo} action=${conta.sair.url}>${conta.sair.volta ? html`<input type="hidden" name="returnTo" value=${conta.sair.volta}>` : nothing}<button class="acao vidro" type="submit">${icone('M10 4.500H5.500v15H10M14.500 8l4 4-4 4M18 12H9.500')}Sair</button></form>
    </div>`, caixa);
}
export { html, nothing, render };
