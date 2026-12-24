// Página própria da Apotheca: o médico escreve, fala ou anexa o pedido, e o PrescriberAgent dele responde.
// A tela do pedido é desenhada pelo A2UI 1.0 (a2ui.org): o agente manda mensagens (createSurface, updateComponents,
// updateDataModel) pelo WebSocket ws (relativo à página: /home/ws ou /area/apotheca/ws no md.voither) e a página desenha com o catálogo da Apotheca (componentes.js, o mesmo da página do paciente).
// Os documentos aparecem como o PDF de verdade (pdf.js).
import { botaoDoUsuario, CATALOGO, html, ligarCancelamento, render, superficie } from './componentes.js';

const reduz = matchMedia('(prefers-reduced-motion: reduce)');

// ── A página ──
const $ = (id) => document.getElementById(id);
const tela = $('tela'), form = $('entrada'), campo = $('pedido'), enviarBtn = $('enviar'), pararBtn = $('parar'), arquivo = $('arquivo'), avisoMic = $('aviso-mic');
/** Chave do pedido em andamento (para o botão de parar). */
let atual = null;
let anexos = [];
/** Pedido que parou esperando a resposta do médico (o texto inteiro, para ir junto com a resposta). */
let aguardando = null;
let ocupado = false;

// Texto livre: a primeira linha é o nome do paciente; o resto sai no documento palavra por palavra.
const LIVRES = { receita: 'Receita em texto livre', controle_especial: 'Receita de controle especial em texto livre', documento: 'Documento em texto livre' };
let livre = null;
const botoesLivre = document.querySelectorAll('[data-livre]');
function escolherLivre(modo) {
  livre = modo;
  botoesLivre.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.livre === livre)));
  campo.placeholder = livre ? 'Nome do paciente na primeira linha e o texto embaixo' : 'Escreva ou fale o pedido';
  campo.rows = livre ? 5 : 1; avisoMic.textContent = ''; ajustar();
}
botoesLivre.forEach((b) => b.addEventListener('click', () => { escolherLivre(livre === b.dataset.livre ? null : b.dataset.livre); campo.focus(); }));

const desenhar = superficie(tela, (a) => acao(a));
botaoDoUsuario();

// Ligação com o agente (WebSocket), refeita sozinha quando cai.
let ws = null, fila = [], espera = 500;
function ligar() {
  const destino = new URL('ws', location.href); destino.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(destino);
  ws.addEventListener('open', () => { espera = 500; const f = fila; fila = []; f.forEach((m) => ws.send(m)); });
  ws.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.tipo === 'a2ui') desenhar(m.mensagens ?? []);
    if (m.tipo === 'fim') terminar(m);
  });
  ws.addEventListener('close', async () => {
    if (ocupado) caiu();
    // Sessão do login terminada: o servidor manda para a tela de login, e o WebSocket não abre mais.
    const r = await fetch('recentes', { redirect: 'manual', cache: 'no-store' }).catch(() => null);
    if (r && (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403)) { sessaoAcabou(); return; }
    setTimeout(ligar, espera); espera = Math.min(espera * 2, 15000);
  });
}
function sessaoAcabou() {
  ocupado = false; pensar(false); document.body.classList.remove('vazio');
  render(html`<section class="aviso" role="alert"><p class="estado e-falta">Sua entrada terminou</p><p class="msg">Por segurança, o login vale por um tempo. Entre de novo para continuar.</p>
    <div class="opcoes"><button class="opcao vidro" type="button" @click=${() => location.reload()}><b>Entrar de novo</b></button></div></section>`, tela);
}
function mandar(o) { const s = JSON.stringify(o); if (ws?.readyState === WebSocket.OPEN) ws.send(s); else fila.push(s); }

function caiu() {
  ocupado = false; pensar(false);
  if (vozAtiva()) vozMandar({ tipo: 'resultado', texto: 'A ligação caiu, mas o pedido continua. Quando o documento sair, ele aparece em Recentes.' });
  render(html`<section class="aviso anda" role="status"><p class="estado e-anda">A ligação caiu</p><p class="msg">O pedido continua. Quando o documento sair, ele aparece em Recentes, na página inicial.</p></section>`, tela);
}

function terminar(m) {
  ocupado = false; atual = null; pensar(false);
  if (vozAtiva() && m.resumo) vozMandar({ tipo: 'resultado', texto: m.resumo });
  if (avisoMic.textContent === 'Parando o pedido…') avisoMic.textContent = '';
  campo.placeholder = m.espera ? 'Escreva a resposta' : 'Escreva ou fale o pedido';
  if (!m.espera) aguardando = null;
  if (m.emitido) carregarRecentes();
}

function acao(a) {
  const c = a.context ?? {};
  if (a.name === 'abrir_link' && /^https:\/\//.test(c.url ?? '')) open(c.url, '_blank', 'noopener');
  if (a.name === 'responder' && aguardando && !ocupado && c.resposta) {
    const ant = aguardando;
    iniciar({ texto: `${ant.texto}\n\nResposta do médico à pergunta "${c.pergunta ?? ''}": ${c.resposta}`, eco: c.resposta, anexos: ant.anexos, paciente: ant.paciente, livre: ant.livre });
  }
  if (a.name === 'escolher_paciente' && aguardando && !ocupado) {
    const pedido = aguardando.texto, corpo = aguardando.livre;
    iniciar({ texto: pedido, eco: `Para ${c.nome}`, paciente: c.slug ? { slug: c.slug } : { nome: c.nome }, anexos: aguardando.anexos, livre: corpo });
  }
}

// Recentes: os últimos documentos do médico, em lista, tabela ou quadro (a escolha fica guardada neste aparelho).
const VISTAS = ['lista', 'tabela', 'quadro'];
let vista = 'quadro';
try { const v = localStorage.getItem('apotheca-vista'); if (VISTAS.includes(v)) vista = v; } catch { /* sem armazenamento */ }
const botoesVista = document.querySelectorAll('[data-vista]');
const marcarVista = () => botoesVista.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
marcarVista();
const desenharRecentes = superficie($('grade'), () => {});
let recentesAberto = false, semCancelar = new Set(), cancelados = new Set(), pedidoRecentes = 0;
/** O que aparece embaixo: 'recentes' ou 'canceladas', de todos ou só do paciente escolhido com @. */
let aba = 'recentes', soPaciente = null;
const botoesAba = document.querySelectorAll('[data-aba]');
async function carregarRecentes() {
  const n = ++pedidoRecentes;
  botoesAba.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aba === aba)));
  botoesAba[0].textContent = soPaciente ? 'Válidas' : 'Recentes';
  $('so-paciente').hidden = !soPaciente; $('dica').hidden = !!soPaciente;
  $('paciente-nome').textContent = soPaciente?.nome ?? '';
  try {
    const q = new URLSearchParams({ vista, ...(aba === 'canceladas' ? { canceladas: '1' } : {}), ...(soPaciente ? { paciente: soPaciente.id } : {}) });
    const r = await fetch(`recentes?${q}`, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const { total = 0, canceladas = 0, sem_cancelar = [], cancelados: fora = [], mensagens = [] } = await r.json();
    if (n !== pedidoRecentes) return;
    semCancelar = new Set(sem_cancelar); cancelados = new Set(fora);
    $('recentes').hidden = !total && !canceladas && !soPaciente && aba === 'recentes';
    $('recentes-vazio').textContent = total ? '' : `${aba === 'canceladas' ? 'Nenhum documento cancelado' : 'Nenhum documento válido'}${soPaciente ? ' deste paciente' : ''}.`;
    $('grade').hidden = !total;
    desenharRecentes([...(recentesAberto ? [] : [{ createSurface: { surfaceId: 'recentes', catalogId: CATALOGO } }]), ...mensagens]);
    recentesAberto = true;
  } catch (e) {
    console.error('recentes', e);
    // Nunca deixar na tela os documentos de outra escolha debaixo do nome de um paciente.
    if (n === pedidoRecentes && (soPaciente || aba === 'canceladas')) { $('grade').hidden = true; $('recentes-vazio').textContent = 'Não consegui carregar agora. Tente de novo.'; }
  }
}
botoesAba.forEach((b) => b.addEventListener('click', () => { aba = b.dataset.aba; $('recentes-aviso').textContent = ''; carregarRecentes(); }));
$('todos').addEventListener('click', () => { soPaciente = null; aba = 'recentes'; $('recentes-aviso').textContent = ''; carregarRecentes(); });

// Buscar paciente: o campo começa com @. A lista vem inteira do servidor e o filtro é aqui (sem acento, por começo de palavra).
const achados = $('achados');
let pacientes = null, lendoPacientes = false, opcoes = [], marcado = 0;
const simples = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const buscando = () => !ocupado && /^\s*@/.test(campo.value);
function fecharBusca() { achados.hidden = true; pacientes = null; opcoes = []; campo.removeAttribute('aria-activedescendant'); }
async function buscar() {
  if (!buscando()) { if (!achados.hidden || pacientes) fecharBusca(); return; }
  if (!pacientes && !lendoPacientes) {
    lendoPacientes = true;
    try {
      const r = await fetch('pacientes', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      pacientes = (await r.json()).pacientes.map((p) => ({ ...p, palavras: simples(p.nome).split(/\s+/) }));
    } catch (e) { console.error('pacientes', e); }
    lendoPacientes = false;
    if (!buscando()) { fecharBusca(); return; }
  }
  if (lendoPacientes) return;
  const termos = simples(campo.value.replace(/^\s*@/, '')).split(/\s+/).filter(Boolean);
  opcoes = (pacientes ?? []).filter((p) => termos.every((t) => p.palavras.some((w) => w.startsWith(t)))).slice(0, 8);
  marcado = 0; mostrarAchados();
}
function mostrarAchados() {
  achados.hidden = false;
  if (opcoes.length) campo.setAttribute('aria-activedescendant', `achado-${marcado}`); else campo.removeAttribute('aria-activedescendant');
  render(opcoes.length ? opcoes.map((p, i) => html`<li id="achado-${i}" role="option" aria-selected=${i === marcado} @pointerdown=${(e) => e.preventDefault()} @click=${() => escolher(p)}>
    <span>${p.nome}</span><small>${[p.nascimento, p.n ? `${p.n} ${p.n === 1 ? 'documento' : 'documentos'}` : 'sem documentos'].filter(Boolean).join(' · ')}</small></li>`)
    : html`<li class="nada">${pacientes ? 'Nenhum paciente com esse nome na Apotheca.' : 'Não consegui carregar os pacientes. Tente de novo.'}</li>`, achados);
  achados.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}
function escolher(p) {
  campo.value = ''; fecharBusca();
  if (document.body.classList.contains('vazio')) { $('recentes-aviso').textContent = ''; ajustar(); } else comeco(false);
  soPaciente = { id: p.id, nome: p.nome }; aba = 'recentes';
  $('recentes').hidden = false; $('grade').hidden = true;
  campo.blur(); carregarRecentes();
  $('paciente-nome').focus({ preventScroll: true });
}
botoesVista.forEach((b) => b.addEventListener('click', () => {
  vista = b.dataset.vista;
  try { localStorage.setItem('apotheca-vista', vista); } catch { /* sem armazenamento */ }
  marcarVista(); carregarRecentes();
}));

// Cancelar um documento já assinado: a página pede a confirmação e o servidor usa a mesma operação da ferramenta cancelar.
ligarCancelamento({
  podeCancelar: (pdf) => !semCancelar.has(pdf),
  cancelado: (pdf) => cancelados.has(pdf),
  cancelar: async (pdf, motivo) => {
    const r = await fetch(`cancelar/${pdf.split('/').pop()}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ motivo }) })
      .catch(() => { throw new Error('Sem ligação com a Apotheca. Tente de novo.'); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.estado !== 'cancelado') throw new Error(j.erro || 'Não consegui cancelar. Tente de novo.');
    return j.email;
  },
  depois: (titulo, email) => {
    if (document.body.classList.contains('vazio')) carregarRecentes(); else comeco();
    $('recentes').hidden = false;
    $('recentes-aviso').textContent = `Cancelado: ${titulo}. ${{ enviado: 'O paciente foi avisado por e-mail.', sem_email: 'O paciente não tem e-mail no cadastro, então não foi avisado.', falhou: 'O e-mail ao paciente não saiu, então ele não foi avisado.' }[email] ?? ''}`.trim();
  },
});

function pensar(sim) { form.classList.toggle('pensando', sim); ajustar(); }
function ajustar() { campo.style.height = 'auto'; campo.style.height = `${Math.min(campo.scrollHeight, innerHeight * 0.4)}px`; enviarBtn.hidden = ocupado || buscando() || (!campo.value.trim() && !anexos.length); pararBtn.hidden = !ocupado; pararBtn.disabled = false; }
function desenharAnexos() {
  render(anexos.map((a, i) => html`<span class="anexo"><span>${a.name}</span><button type="button" aria-label="Tirar ${a.name}" @click=${() => { anexos.splice(i, 1); desenharAnexos(); ajustar(); }}>
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>`), $('anexos'));
}

/** Lê os arquivos anexados (receita antiga, pedido de exame) e devolve o texto de cada um. */
async function lerAnexos(lista) {
  const lidos = [];
  for (const f of lista) {
    const fd = new FormData(); fd.append('arquivo', f, f.name);
    const r = await fetch('anexo', { method: 'POST', body: fd, credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || `Não consegui ler ${f.name}.`);
    lidos.push({ nome: j.nome || f.name, texto: j.texto || '' });
  }
  return lidos;
}

function iniciar(p) {
  ocupado = true;
  pensar(true);
  document.body.classList.remove('vazio');
  scrollTo({ top: 0, behavior: reduz.matches ? 'auto' : 'smooth' });
  aguardando = { texto: p.texto, anexos: p.anexos, paciente: p.paciente, livre: p.livre };
  atual = crypto.randomUUID();
  ajustar();
  mandar({ tipo: 'pedido', chave: atual, texto: p.texto, eco: p.eco, anexos: p.anexos ?? [], ...(p.paciente ? { paciente: p.paciente } : {}), ...(p.livre ? { livre: p.livre } : {}) });
}

async function fazer(texto) {
  if (ocupado || (!texto && !anexos.length)) return;
  let corpoLivre = null;
  if (livre && !aguardando) {
    const [nome, ...resto] = texto.split('\n'), corpo = resto.join('\n').trim();
    if (!nome.trim() || !corpo) { campo.value = texto; ajustar(); avisoMic.textContent = 'Escreva o nome do paciente na primeira linha e o texto embaixo.'; return; }
    corpoLivre = { nome: nome.trim(), modo: livre, corpo };
  }
  const lista = anexos; anexos = []; desenharAnexos();
  campo.value = ''; ajustar();
  let lidos = [];
  if (lista.length) {
    pensar(true); avisoMic.textContent = lista.length > 1 ? 'Lendo os anexos…' : 'Lendo o anexo…';
    try { lidos = await lerAnexos(lista); }
    catch (e) { pensar(false); avisoMic.textContent = e.message; anexos = lista; desenharAnexos(); campo.value = texto; ajustar(); return; }
    avisoMic.textContent = '';
  }
  // Resposta a um pedido que parou: vai junto com o pedido inteiro.
  if (aguardando && texto) {
    const ant = aguardando;
    iniciar({ texto: `${ant.texto}\n\nResposta do médico: ${texto}`, eco: texto, anexos: [...(ant.anexos ?? []), ...lidos], paciente: ant.paciente, livre: ant.livre });
    return;
  }
  if (corpoLivre) {
    const { nome, modo, corpo } = corpoLivre;
    escolherLivre(null);
    iniciar({ texto: `${LIVRES[modo]}, para ${nome}:\n${corpo}`, eco: `${LIVRES[modo]}, para ${nome}`, paciente: { nome }, livre: { modo, corpo }, anexos: lidos });
    return;
  }
  iniciar({ texto, eco: texto || 'Pedido pelo anexo', anexos: lidos });
}

// Com @ no começo é busca, nunca pedido: o Enter escolhe o paciente marcado.
form.addEventListener('submit', (e) => { e.preventDefault(); if (buscando()) { if (opcoes[marcado]) escolher(opcoes[marcado]); return; } fazer(campo.value.trim()); });
// Parar: o pedido em andamento para antes de emitir. O que já foi emitido fica.
pararBtn.addEventListener('click', () => {
  if (!ocupado || !atual) return;
  pararBtn.disabled = true;
  avisoMic.textContent = 'Parando o pedido…';
  mandar({ tipo: 'parar', chave: atual });
});
campo.addEventListener('input', () => { ajustar(); buscar(); });
// Um instante depois: no celular o campo perde o foco antes do toque chegar ao nome.
campo.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== campo) achados.hidden = true; }, 250));
campo.addEventListener('focus', buscar);
campo.addEventListener('keydown', (e) => {
  if (achados.hidden) return;
  if (e.key === 'Escape') { campo.value = ''; fecharBusca(); ajustar(); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && opcoes.length) { e.preventDefault(); marcado = (marcado + (e.key === 'ArrowDown' ? 1 : opcoes.length - 1)) % opcoes.length; mostrarAchados(); }
});
campo.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !(livre && !aguardando)) { e.preventDefault(); form.requestSubmit(); } });
$('anexar').addEventListener('click', () => arquivo.click());
arquivo.addEventListener('change', () => { anexos.push(...arquivo.files); arquivo.value = ''; desenharAnexos(); ajustar(); campo.focus(); });
const comeco = (focar = true) => {
  soPaciente = null; aba = 'recentes';
  $('recentes-aviso').textContent = '';
  aguardando = null; ocupado = false; pensar(false); tela.replaceChildren();
  document.body.classList.add('vazio'); escolherLivre(null);
  carregarRecentes(); if (focar) campo.focus();
};
$('inicio').addEventListener('click', () => comeco());
$('casa').addEventListener('click', () => comeco());

// Microfone: conversa por voz contínua. O médico fala, a Apotheca responde falando e faz o pedido quando ele está dito;
// o resultado volta falado. Tocar de novo encerra. Se a conversa por voz não abrir, o microfone volta a gravar o
// pedido e mandar quando o médico para.
const voz = { ws: null, ctx: null, fluxo: null, no: null, saida: null, proxima: 0, fontes: [], pronta: false, indisponivel: false };
const vozAtiva = () => !!voz.ws;
function vozMandar(o) { if (voz.ws?.readyState === WebSocket.OPEN) voz.ws.send(JSON.stringify(o)); }
const CAPTURA = `class Captura extends AudioWorkletProcessor {
  constructor() { super(); this.passo = sampleRate / 16000; this.pos = 0; this.buf = new Int16Array(640); this.n = 0; }
  process(entradas) {
    const c = entradas[0] && entradas[0][0];
    if (!c) return true;
    for (; this.pos < c.length; this.pos += this.passo) {
      const s = Math.max(-1, Math.min(1, c[Math.floor(this.pos)]));
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
    }
    this.pos -= c.length;
    return true;
  }
}
registerProcessor('captura', Captura);`;
const paraB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
function tocar(b64) {
  const ctx = voz.saida; if (!ctx) return;
  const bin = atob(b64); const n = bin.length >> 1; const dados = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v >= 0x8000) v -= 0x10000; dados[i] = v / 0x8000; }
  const buf = ctx.createBuffer(1, n, 24000); buf.copyToChannel(dados, 0);
  const f = ctx.createBufferSource(); f.buffer = buf; f.connect(ctx.destination);
  voz.proxima = Math.max(voz.proxima, ctx.currentTime + 0.03); f.start(voz.proxima); voz.proxima += buf.duration;
  voz.fontes.push(f); f.onended = () => { voz.fontes = voz.fontes.filter((x) => x !== f); };
}
function calar() { for (const f of voz.fontes) { try { f.stop(); } catch {} } voz.fontes = []; voz.proxima = 0; }
function vozEncerrar(aviso) {
  const b = $('falar');
  const ws = voz.ws; voz.ws = null; voz.pronta = false;
  try { ws?.close(1000); } catch {}
  calar();
  voz.no?.disconnect(); voz.no = null;
  voz.fluxo?.getTracks().forEach((t) => t.stop()); voz.fluxo = null;
  voz.ctx?.close().catch(() => {}); voz.ctx = null;
  voz.saida?.close().catch(() => {}); voz.saida = null;
  b.classList.remove('conversa'); b.setAttribute('aria-label', 'Conversar por voz');
  avisoMic.textContent = aviso ?? '';
}
async function vozComecar() {
  const b = $('falar');
  let fluxo;
  try { fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch { avisoMic.textContent = 'Sem acesso ao microfone. Libere o microfone para este site e tente de novo.'; return; }
  voz.fluxo = fluxo;
  voz.ctx = new AudioContext(); voz.saida = new AudioContext({ sampleRate: 24000 });
  const destino = new URL('voz', location.href); destino.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(destino); voz.ws = ws;
  b.classList.add('conversa'); b.setAttribute('aria-label', 'Encerrar a conversa por voz');
  avisoMic.textContent = 'Abrindo a conversa…';
  ws.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.tipo === 'pronto') { voz.pronta = true; avisoMic.textContent = 'Pode falar. Toque no microfone para encerrar.'; }
    else if (m.tipo === 'fala') tocar(m.data);
    else if (m.tipo === 'interrompido') calar();
    else if (m.tipo === 'falado' && m.texto) avisoMic.textContent = (voz.falando ? avisoMic.textContent : '') + m.texto, voz.falando = true;
    else if (m.tipo === 'vez') voz.falando = false;
    else if (m.tipo === 'pedido' && m.texto) {
      if (ocupado) vozMandar({ tipo: 'resultado', texto: 'Ainda há um pedido em andamento. É preciso esperar ele terminar ou pedir para parar.' });
      else fazer(m.texto);
    }
    else if (m.tipo === 'parar') { if (ocupado && atual) pararBtn.click(); }
    else if (m.tipo === 'acabando') vozEncerrar('A conversa por voz terminou. Toque no microfone para conversar de novo.');
    else if (m.tipo === 'erro') {
      const antes = !voz.pronta;
      if (antes) voz.indisponivel = true;
      vozEncerrar(antes ? 'A conversa por voz não abriu agora. Toque no microfone para gravar o pedido.' : m.mensagem);
    }
  });
  ws.addEventListener('close', () => { if (voz.ws === ws) vozEncerrar(voz.pronta ? 'A conversa por voz caiu. Toque no microfone para conversar de novo.' : 'A conversa por voz não abriu agora. Toque no microfone para gravar o pedido.'); if (!voz.pronta) voz.indisponivel = true; });
  try {
    const url = URL.createObjectURL(new Blob([CAPTURA], { type: 'text/javascript' }));
    await voz.ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    if (!voz.ctx) return;
    const no = new AudioWorkletNode(voz.ctx, 'captura'); voz.no = no;
    no.port.onmessage = (e) => { if (voz.pronta) vozMandar({ tipo: 'audio', data: paraB64(new Uint8Array(e.data.buffer)) }); };
    voz.ctx.createMediaStreamSource(fluxo).connect(no);
    await Promise.all([voz.ctx.resume(), voz.saida.resume()]);
  } catch (e) { console.error('voz', e); voz.indisponivel = true; vozEncerrar('A conversa por voz não abriu agora. Toque no microfone para gravar o pedido.'); }
}

// Gravação (quando a conversa por voz não abre): grava o pedido; quando o médico para de gravar, o pedido vai sozinho.
let gravador = null;
async function gravar() {
  const b = $('falar');
  if (gravador) { gravador.stop(); return; }
  let fluxo;
  try { fluxo = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { avisoMic.textContent = 'Sem acesso ao microfone. Libere o microfone para este site e tente de novo.'; return; }
  const tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? '';
  const partes = [];
  gravador = new MediaRecorder(fluxo, tipo ? { mimeType: tipo } : undefined);
  gravador.addEventListener('dataavailable', (e) => { if (e.data.size) partes.push(e.data); });
  gravador.addEventListener('stop', async () => {
    fluxo.getTracks().forEach((t) => t.stop());
    gravador = null; b.classList.remove('gravando'); b.setAttribute('aria-label', 'Conversar por voz');
    const audio = new Blob(partes, { type: tipo || 'audio/webm' });
    if (!audio.size) { avisoMic.textContent = ''; return; }
    avisoMic.textContent = 'Escrevendo o que você falou…';
    try {
      const r = await fetch('ouvir', { method: 'POST', body: audio, headers: { 'content-type': audio.type }, credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.texto) { avisoMic.textContent = j.erro || 'Não entendi o áudio. Fale de novo ou escreva o pedido.'; return; }
      avisoMic.textContent = '';
      const falado = campo.value.trim() ? `${campo.value.trim()} ${j.texto}` : j.texto;
      if (ocupado) { campo.value = falado; ajustar(); campo.focus(); return; }
      campo.value = ''; ajustar();
      fazer(falado);
    } catch { avisoMic.textContent = 'Não consegui mandar o áudio. Tente de novo.'; }
  });
  gravador.start();
  b.classList.add('gravando'); b.setAttribute('aria-label', 'Parar de gravar');
  avisoMic.textContent = 'Ouvindo… toque de novo para parar.';
}

$('falar').addEventListener('click', () => {
  if (vozAtiva()) { vozEncerrar(); return; }
  if (gravador || voz.indisponivel) { voz.indisponivel = false; gravar(); return; }
  vozComecar();
});

ligar();
carregarRecentes();
ajustar();
