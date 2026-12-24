/**
 * O pedido que chega pela página do médico (/home), por WebSocket, no PrescriberAgent dele. O agente faz o pedido
 * como qualquer outro (prescrever) e, enquanto ele corre, manda à página o andamento em mensagens A2UI; no fim, o
 * documento emitido ou o que falta.
 */
import type { Connection } from "agents";
import type { EntradaPrescricao, ModoLivre, RespostaPrescricao } from "../agentes/prescriber";
import { Caminho, type EventoAndamento } from "./passos";
import * as tela from "./tela";

export interface PedidoDaPagina {
  tipo: "pedido";
  /** Idempotência: a página gera uma por pedido. */
  chave: string;
  /** O pedido inteiro, como vai para o agente (com a resposta do médico, quando é resposta). */
  texto: string;
  /** O que a página mostra no alto (o que o médico acabou de escrever ou escolher). */
  eco: string;
  /** Texto tirado de cada arquivo anexado (receita antiga, pedido de exame). */
  anexos?: { nome: string; texto: string }[];
  paciente?: { slug?: string; nome?: string };
  /** Texto livre: o corpo sai no documento palavra por palavra. */
  livre?: { modo: ModoLivre; corpo: string };
}

type Prescritor = { prescrever(e: EntradaPrescricao, aoAndar?: (evs: EventoAndamento[]) => void): Promise<RespostaPrescricao>; parar(chave: string): Promise<{ parado: boolean }> };

const LIMITE_ANEXO = 6000;
const curto = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : "");

function lerPedido(dado: unknown): PedidoDaPagina | null {
  const m = dado as Partial<PedidoDaPagina> | null;
  if (!m || m.tipo !== "pedido" || typeof m.texto !== "string" || typeof m.chave !== "string") return null;
  const anexos = Array.isArray(m.anexos) ? m.anexos.slice(0, 4).map((a) => ({ nome: curto(a?.nome, 120) || "anexo", texto: curto(a?.texto, LIMITE_ANEXO) })) : [];
  if (!m.texto.trim() && !anexos.length) return null;
  const pac = m.paciente && typeof m.paciente === "object" ? { ...(m.paciente.slug ? { slug: curto(m.paciente.slug, 120) } : {}), ...(m.paciente.nome ? { nome: curto(m.paciente.nome, 160) } : {}) } : undefined;
  const l = m.livre as { modo?: unknown; corpo?: unknown } | undefined;
  const livre = l && ["receita", "controle_especial", "documento"].includes(l.modo as string) && typeof l.corpo === "string" && l.corpo.trim() ? { modo: l.modo as ModoLivre, corpo: curto(l.corpo.trim(), 8000) } : undefined;
  return { tipo: "pedido", ...(livre ? { livre } : {}), chave: curto(m.chave, 80).replace(/[^A-Za-z0-9_-]/g, ""), texto: curto(m.texto, 8000), eco: curto(m.eco, 600) || curto(m.texto, 600), anexos, ...(pac && (pac.slug || pac.nome) ? { paciente: pac } : {}) };
}

/** Texto que vai para o agente: o pedido e, depois dele, o texto de cada anexo. */
function textoCompleto(p: PedidoDaPagina) {
  const anexos = (p.anexos ?? []).filter((a) => a.texto.trim()).map((a) => `Anexo "${a.nome}" (o médico mandou junto com o pedido; é uma receita antiga ou um pedido de exame):\n${a.texto.trim()}`);
  return [p.texto.trim() || "Renove o que está no anexo.", ...anexos].join("\n\n");
}

const WHATSAPP = /\s*Para avisar também pelo WhatsApp:\s*(https:\/\/wa\.me\/\S+)/;

export async function atenderPagina(agente: Prescritor, medico_id: string, conn: Connection, bruto: string) {
  let dado: unknown;
  try { dado = JSON.parse(bruto); } catch { return; }
  // Botão de parar: o pedido em andamento desta página para antes de emitir.
  const pp = dado as { tipo?: unknown; chave?: unknown } | null;
  if (pp?.tipo === "parar" && typeof pp.chave === "string") {
    const k = curto(pp.chave, 80).replace(/[^A-Za-z0-9_-]/g, "");
    if (k) await agente.parar(`pagina-${k}`).catch(() => undefined);
    return;
  }
  const p = lerPedido(dado);
  if (!p) return;
  const mandar = (o: unknown) => { try { conn.send(JSON.stringify(o)); } catch { /* a página fechou; o pedido continua */ } };
  const a2ui = (mensagens: unknown[]) => mandar({ tipo: "a2ui", mensagens });
  const sid = `pedido_${p.chave.slice(0, 40) || crypto.randomUUID().slice(0, 8)}`;
  const caminho = new Caminho((p.anexos ?? []).map((a) => a.nome));
  a2ui(tela.comeco(sid, p.eco, (p.anexos ?? []).map((a) => a.nome), caminho.passos));

  let enviado = JSON.stringify(caminho.passos);
  const aoAndar = (evs: EventoAndamento[]) => {
    for (const ev of evs) caminho.aplicar(ev);
    const agora = JSON.stringify(caminho.passos);
    if (agora !== enviado) { enviado = agora; a2ui(tela.andamento(sid, caminho.passos)); }
  };

  let r: RespostaPrescricao;
  try {
    r = await agente.prescrever({ medico_id, texto: textoCompleto(p), chave: `pagina-${p.chave}`, paciente: p.paciente, origem: "rpc", ...(p.livre ? { livre: p.livre } : {}) }, aoAndar);
  } catch (err) {
    console.error("pagina_pedido", String((err as Error)?.message ?? err).slice(0, 400));
    caminho.terminar(true);
    a2ui(tela.aviso(sid, { titulo: "O pedido não terminou", mensagem: "Escreva o pedido de novo para tentar outra vez." }, caminho.passos));
    mandar({ tipo: "fim", espera: false, emitido: false, resumo: "O pedido não terminou. Dá para pedir de novo." });
    return;
  }

  if (r.estado === "emitido") {
    caminho.terminar(false);
    const entrega = r.entrega ?? "Guardado na pasta do paciente.";
    const foi = entrega.startsWith("Enviado");
    caminho.acrescentar(foi ? "Enviando ao paciente" : "Guardando", foi ? "Por e-mail e na pasta dele" : "Na pasta do paciente");
    a2ui(tela.documentos(sid, r.documentos, entrega, caminho.passos));
    mandar({ tipo: "fim", espera: false, emitido: true, resumo: `Emitido e assinado: ${r.documentos.map((d) => `${d.nome} de ${d.paciente}`).join("; ")}. ${entrega}` });
    return;
  }

  if (r.estado === "aguardando") {
    caminho.terminar(true);
    const sncr = r.pendencias.find((x) => x.precisa === "sncr");
    const assinatura = r.pendencias.find((x) => x.precisa === "assinatura");
    const opcoes: tela.OpcaoAviso[] = [
      ...(sncr ? [{ rotulo: "Entrar no SNCR", detalhe: "Login do gov.br, para numerar a receita de controle especial", acao: { name: "abrir_link", context: { url: sncr.url } } }] : []),
      ...(assinatura ? [{ rotulo: "Autorizar a assinatura", detalhe: "No aplicativo do certificado digital", acao: { name: "abrir_link", context: { url: assinatura.url } } }] : []),
    ];
    const titulo = sncr && assinatura ? "Faltam dois passos seus" : sncr ? "Falta entrar no SNCR" : "Falta autorizar a assinatura";
    a2ui(tela.aviso(sid, { titulo, mensagem: "Os documentos estão prontos. Depois disso, eles saem sozinhos e o paciente recebe por e-mail.", opcoes }, caminho.passos));
    mandar({ tipo: "fim", espera: false, emitido: false, resumo: `${titulo}. Os documentos estão prontos; o botão para isso está na tela. Depois disso, eles saem sozinhos e o paciente recebe por e-mail.` });
    return;
  }

  if (r.estado === "aguardando_paciente") {
    caminho.terminar(true);
    const wa = WHATSAPP.exec(r.mensagem)?.[1];
    const mensagem = r.mensagem.replace(WHATSAPP, "").trim();
    a2ui(tela.aviso(sid, {
      titulo: "Falta dado do paciente", mensagem: `${mensagem} Se você souber o dado, escreva aqui embaixo.`,
      opcoes: wa ? [{ rotulo: "Avisar também pelo WhatsApp", acao: { name: "abrir_link", context: { url: wa } } }] : [],
    }, caminho.passos));
    mandar({ tipo: "fim", espera: true, emitido: false, resumo: `Falta dado do paciente. ${mensagem}` });
    return;
  }

  if (r.estado === "em_andamento") {
    caminho.terminar(false);
    a2ui(tela.aviso(sid, { titulo: "Ainda emitindo", mensagem: r.mensagem, tom: "anda" }, caminho.passos));
    mandar({ tipo: "fim", espera: false, emitido: false, resumo: `Ainda emitindo. ${r.mensagem}` });
    return;
  }

  if (r.parado) {
    caminho.terminar(true);
    a2ui(tela.aviso(sid, { titulo: "Pedido parado", mensagem: r.mensagem }, caminho.passos));
    mandar({ tipo: "fim", espera: false, emitido: false, resumo: "Pedido parado. Nada foi emitido." });
    return;
  }

  // pendente: falta algo que só o médico dá.
  caminho.terminar(true);
  const naoTerminou = /^O PrescriberAgent não terminou/.test(r.mensagem);
  const mensagem = naoTerminou ? "O pedido não terminou. Escreva de novo para tentar outra vez." : r.mensagem;
  const cand = caminho.candidatos;
  if (r.opcoes?.respostas?.length && !naoTerminou) {
    const op = r.opcoes;
    a2ui(tela.aviso(sid, {
      titulo: "Falta a sua escolha", mensagem: op.pergunta,
      opcoes: op.respostas.map((x) => ({ rotulo: x, acao: { name: "responder", context: { pergunta: op.pergunta, resposta: x } } })),
    }, caminho.passos));
  } else if (cand && cand.length > 1 && !naoTerminou) {
    a2ui(tela.aviso(sid, {
      titulo: "Falta dizer o paciente", mensagem: mensagem || "Há mais de um cadastro com esse nome. Para qual deles é o pedido?",
      opcoes: cand.map((c) => ({ rotulo: c.nome, acao: { name: "escolher_paciente", context: { nome: c.nome, slug: c.slug ?? "" } } })),
    }, caminho.passos));
  } else {
    a2ui(tela.aviso(sid, { titulo: naoTerminou ? "O pedido não terminou" : "Falta uma informação", mensagem }, caminho.passos));
  }
  const resumo = naoTerminou ? "O pedido não terminou. Dá para pedir de novo."
    : r.opcoes?.respostas?.length ? `Falta a sua escolha. ${r.opcoes.pergunta} Opções: ${r.opcoes.respostas.join("; ")}.`
    : cand && cand.length > 1 ? `Há mais de um paciente com esse nome: ${cand.map((c) => c.nome).join("; ")}. Para qual deles é o pedido?`
    : `Falta uma informação. ${mensagem}`;
  mandar({ tipo: "fim", espera: !naoTerminou, emitido: false, resumo });
}
