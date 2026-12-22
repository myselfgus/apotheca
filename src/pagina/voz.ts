/**
 * Conversa por voz na página do pedido (/home e /area/apotheca): o médico fala, o Gemini Live 1 responde falando
 * e, quando o pedido está dito, entrega o texto à página, que faz o pedido pelo mesmo caminho do pedido escrito.
 * O resultado volta da página para o Live, que conta ao médico.
 *
 * A página fala só com este Worker (WebSocket em <base>/voz). O Worker abre a ligação com o Live pelo AI Gateway
 * "novo" (provedor Google AI Studio, WebSocket em tempo real) e repassa: áudio do microfone (PCM 16 kHz) para lá,
 * fala do Live (PCM 24 kHz) para cá. A configuração da sessão é montada aqui; a página não escolhe modelo nem
 * instrução.
 */
import type { Env } from "../env";

const MODELO_PADRAO = "gemini-live-1";

const INSTRUCAO = `Você é a Apotheca conversando por voz com o médico, em português do Brasil. A Apotheca emite receitas, atestados, pedidos de exame e outros documentos médicos.

Fale pouco: frases curtas, tom de colega de trabalho, sem cerimônia. Não se apresente e não explique como funciona por dentro (não fale de agentes, modelos, sistema, ferramentas ou etapas).

Seu trabalho é entender o pedido e entregá-lo com a ferramenta enviar_pedido. Um pedido precisa só de duas coisas: para qual paciente é e o que emitir (o medicamento, o exame, o atestado). Não pergunte dose, frequência, duração, quantidade, via ou CID: quando o médico não diz, a Apotheca completa pelo padrão registrado na bula, uma embalagem e o CID adequado. Pergunte só o que falta entre o paciente e o que emitir, e só se o médico não disse.

Quando o pedido estiver dito, chame enviar_pedido na mesma hora, com o pedido inteiro escrito como o médico falou (paciente, documentos, medicamentos, e qualquer detalhe que ele tenha dado), sem inventar nada. Depois diga numa frase curta que o pedido foi feito, e espere.

Quando chegar uma mensagem que começa com [Resultado do pedido], conte ao médico o resultado em uma ou duas frases. Se o resultado traz uma pergunta com opções, leia a pergunta e as opções; quando o médico responder, chame enviar_pedido só com a resposta dele (a Apotheca junta a resposta ao pedido que esperava). O mesmo vale quando faltar um dado do paciente.

Se o médico pedir para parar ou cancelar o pedido em andamento, chame parar_pedido. Se ele só conversar ou perguntar algo, responda direto e curto.`;

const FERRAMENTAS = [{
  functionDeclarations: [
    {
      name: "enviar_pedido",
      description: "Faz o pedido na Apotheca (ou entrega a resposta do médico ao pedido que esperava uma resposta). O resultado chega depois, numa mensagem [Resultado do pedido].",
      parameters: { type: "OBJECT", properties: { texto: { type: "STRING", description: "O pedido inteiro como o médico falou, ou só a resposta dele quando o pedido esperava uma resposta." } }, required: ["texto"] },
    },
    { name: "parar_pedido", description: "Para o pedido que está em andamento, antes de emitir.", parameters: { type: "OBJECT", properties: {} } },
  ],
}];

type Recebido = { tipo: "audio"; data: string } | { tipo: "resultado"; texto: string } | { tipo: "texto"; texto: string };

const texto = (d: unknown) => (typeof d === "string" ? d : d instanceof ArrayBuffer ? new TextDecoder().decode(d) : "");

/** Abre a ligação com o Live pelo AI Gateway. */
async function abrirLive(env: Env): Promise<WebSocket> {
  const conta = env.CLOUDFLARE_ACCOUNT_ID || "definido-na-implantacao";
  const gateway = env.AI_GATEWAY_ID || "novo";
  const [chave, aig] = await Promise.all([env.GEMINI_API_KEY?.get(), env.CF_AIG_TOKEN?.get()]);
  if (!chave || !aig) throw new Error("voz sem chave");
  const r = await fetch(`https://gateway.ai.cloudflare.com/v1/${conta}/${gateway}/google?api_key=${encodeURIComponent(chave)}`, {
    headers: { Upgrade: "websocket", "cf-aig-authorization": `Bearer ${aig}`, "cf-aig-metadata": JSON.stringify({ app: "apotheca", etapa: "voz" }) },
  });
  const ws = r.webSocket;
  if (!ws) throw new Error(`voz ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
  ws.accept();
  return ws;
}

export async function conversaPorVoz(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("use WebSocket", { status: 426 });
  const par = new WebSocketPair();
  const [cliente, pagina] = [par[0], par[1]];
  pagina.accept();

  const paraPagina = (o: unknown) => { try { pagina.send(JSON.stringify(o)); } catch { /* a página fechou */ } };
  let live: WebSocket | null = null;
  let pronto = false;
  let fechada = false;
  const espera: string[] = [];
  const paraLive = (o: unknown) => {
    const s = JSON.stringify(o);
    if (live && pronto) { try { live.send(s); } catch { /* fechou */ } } else if (espera.length < 400) espera.push(s);
  };
  const encerrar = (motivo?: string) => {
    fechada = true;
    if (motivo) paraPagina({ tipo: "erro", mensagem: motivo });
    try { live?.close(1000); } catch { /* já fechado */ }
    try { pagina.close(1000); } catch { /* já fechado */ }
  };

  pagina.addEventListener("message", (e) => {
    let m: Recebido;
    try { m = JSON.parse(texto(e.data)) as Recebido; } catch { return; }
    if (m.tipo === "audio" && typeof m.data === "string") paraLive({ realtimeInput: { audio: { data: m.data, mimeType: "audio/pcm;rate=16000" } } });
    else if ((m.tipo === "resultado" || m.tipo === "texto") && typeof m.texto === "string" && m.texto.trim()) {
      const t = m.tipo === "resultado" ? `[Resultado do pedido] ${m.texto.slice(0, 4000)}` : m.texto.slice(0, 4000);
      paraLive({ clientContent: { turns: [{ role: "user", parts: [{ text: t }] }], turnComplete: true } });
    }
  });
  pagina.addEventListener("close", () => encerrar());
  pagina.addEventListener("error", () => encerrar());

  try {
    live = await abrirLive(env);
  } catch (err) {
    console.error("voz_abrir", String((err as Error)?.message ?? err).slice(0, 300));
    encerrar("A conversa por voz não abriu agora.");
    return new Response(null, { status: 101, webSocket: cliente });
  }
  if (fechada) { try { live.close(1000); } catch { /* já fechado */ } return new Response(null, { status: 101, webSocket: cliente }); }

  live.addEventListener("message", (e) => {
    let m: any;
    try { m = JSON.parse(texto(e.data)); } catch { return; }
    if (m.setupComplete) {
      pronto = true;
      const f = espera.splice(0);
      for (const s of f) { try { live!.send(s); } catch { /* fechou */ } }
      paraPagina({ tipo: "pronto" });
      return;
    }
    const sc = m.serverContent;
    if (sc) {
      for (const p of sc.modelTurn?.parts ?? []) {
        const d = p?.inlineData;
        if (d?.data && typeof d.mimeType === "string" && d.mimeType.startsWith("audio/")) paraPagina({ tipo: "fala", data: d.data });
      }
      if (sc.interrupted) paraPagina({ tipo: "interrompido" });
      if (sc.inputTranscription?.text) paraPagina({ tipo: "ouvido", texto: sc.inputTranscription.text });
      if (sc.outputTranscription?.text) paraPagina({ tipo: "falado", texto: sc.outputTranscription.text });
      if (sc.turnComplete) paraPagina({ tipo: "vez" });
    }
    const chamadas = m.toolCall?.functionCalls;
    if (Array.isArray(chamadas) && chamadas.length) {
      const respostas = chamadas.map((c: { id?: string; name?: string; args?: { texto?: unknown } }) => {
        if (c.name === "enviar_pedido" && typeof c.args?.texto === "string" && c.args.texto.trim()) {
          paraPagina({ tipo: "pedido", texto: c.args.texto.slice(0, 8000) });
          return { id: c.id, name: c.name, response: { result: "Pedido feito. O resultado chega depois numa mensagem [Resultado do pedido]." } };
        }
        if (c.name === "parar_pedido") {
          paraPagina({ tipo: "parar" });
          return { id: c.id, name: c.name, response: { result: "Pedido parado." } };
        }
        return { id: c.id, name: c.name, response: { error: "pedido vazio" } };
      });
      try { live!.send(JSON.stringify({ toolResponse: { functionResponses: respostas } })); } catch { /* fechou */ }
    }
    if (m.goAway) paraPagina({ tipo: "acabando" });
  });
  live.addEventListener("close", (e) => {
    if (e.code !== 1000) console.error("voz_fechou", e.code, String(e.reason).slice(0, 200));
    encerrar(e.code === 1000 ? undefined : "A conversa por voz caiu.");
  });
  live.addEventListener("error", () => encerrar("A conversa por voz caiu."));

  // A configuração vai primeiro, antes de qualquer áudio.
  live.send(JSON.stringify({
    setup: {
      model: `models/${env.MODELO_VOZ || MODELO_PADRAO}`,
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { languageCode: "pt-BR" } },
      systemInstruction: { parts: [{ text: INSTRUCAO }] },
      tools: FERRAMENTAS,
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
    },
  }));

  return new Response(null, { status: 101, webSocket: cliente });
}
