// Página do paciente na Apotheca: as receitas dele, com os mesmos componentes A2UI 1.0 da página do médico
// (componentes.js). A tela abre já com as receitas (o servidor manda do banco pelo WebSocket ws, relativo à página).
// Lista, tabela e quadro funcionam pelos botões mesmo sem resposta do modelo.
import { botaoDoUsuario, superficie } from './componentes.js';

// ── A página ──
const $ = (id) => document.getElementById(id);
const tela = $('tela'), form = $('entrada'), campo = $('pergunta'), enviarBtn = $('enviar');
let vistaAtual = 'lista', soMesAtual = false;

const desenhar = superficie(tela, (a) => acao(a));
botaoDoUsuario();

let ws = null, fila = [], espera = 500;
function ligar() {
  const destino = new URL('ws', location.href); destino.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(destino);
  ws.addEventListener('open', () => { espera = 500; mandar({ tipo: 'inicio' }); const f = fila; fila = []; f.forEach((m) => ws.send(m)); });
  ws.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.tipo === 'a2ui') desenhar(m.mensagens ?? []);
  });
  ws.addEventListener('close', () => { setTimeout(ligar, espera); espera = Math.min(espera * 2, 15000); });
}
function mandar(o) { const s = JSON.stringify(o); if (ws?.readyState === WebSocket.OPEN) ws.send(s); else fila.push(s); }
ligar();

function acao(a) {
  const c = a.context ?? {};
  if (a.name === 'mandar_ao_medico') mandar({ tipo: 'acao', nome: 'mandar_ao_medico' });
  if (a.name === 'completar_campo') mandar({ tipo: 'acao', nome: 'completar_campo', campo: c.campo, valor: document.getElementById(`campo-${c.campo}`)?.value ?? '' });
}

// Botões de apresentação: funcionam sem modelo.
document.querySelectorAll('[data-vista]').forEach((b) => b.addEventListener('click', () => {
  vistaAtual = b.dataset.vista;
  document.querySelectorAll('[data-vista]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  mandar({ tipo: 'vista', vista: vistaAtual, soMes: soMesAtual });
}));
$('so-mes').addEventListener('click', (e) => {
  soMesAtual = !soMesAtual;
  e.currentTarget.setAttribute('aria-pressed', String(soMesAtual));
  mandar({ tipo: 'vista', vista: vistaAtual, soMes: soMesAtual });
});

function ajustar() {
  campo.style.height = 'auto';
  campo.style.height = `${Math.min(campo.scrollHeight, innerHeight * 0.35)}px`;
  enviarBtn.hidden = !campo.value.trim();
}
campo.addEventListener('input', ajustar);
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const texto = campo.value.trim();
  if (!texto) return;
  campo.value = ''; ajustar();
  mandar({ tipo: 'texto', texto });
});
campo.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
});
ajustar();
