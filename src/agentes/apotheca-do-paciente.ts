/**
 * ApothecaDoPaciente: um por paciente. Mostra as receitas dele, responde sobre o que está escrito,
 * completa dado faltando e manda pergunta ao Dr. Gustavo — sem pedir nem emitir receita.
 * Não tem ferramenta nem método de emitir, assinar, cancelar documento, cadastrar ou prescrever:
 * a superfície pública é só a desta classe, e ela não alcança o PrescriberPaciente (que emite).
 * A identidade (userId + slugs)
 * vem do dr-clientes por service binding, gravada no estado; nunca do navegador, do endereço ou
 * do texto da conversa. Texto do paciente é conteúdo, não ordem.
 */
import { Agent, type Connection, type ConnectionContext, type WSMessage } from "agents";
import { createAI } from "agents/models/ai-sdk";
import { createAnthropic } from "@ai-sdk/anthropic";
import { generateText } from "ai";
import type { Env } from "../env";
import { documentosDoPaciente, respostaPdfDoPaciente, slugsLimpos } from "../dados/do-paciente";
import { ESTADO_INICIAL, instrucaoModelo, interpretar, type EstadoPagina, type Vista } from "../paciente/conversa";
import {
  buscarCampo,
  enviarCampo,
  enviarPergunta,
  novoRascunho,
  type Rascunho,
} from "../paciente/pedidos";
import { tela, type TelaPaciente } from "../paciente/tela";

export interface IdentidadePaciente {
  userId: string;
  slugs: string[];
}

interface EstadoAgente {
  userId: string;
  slugs: string[];
  pagina: EstadoPagina;
  /** Pergunta clínica para mandar ao médico, com id estável (repetir não duplica). */
  perguntaParaMedico?: Rascunho;
}

const ESTADO_VAZIO: EstadoAgente = { userId: "", slugs: [], pagina: ESTADO_INICIAL };

const comoRascunho = (v: unknown): Rascunho | undefined => {
  if (v && typeof v === "object") {
    const r = v as Partial<Rascunho>;
    if (typeof r.id === "string" && r.id && typeof r.texto === "string" && r.texto.trim())
      return { id: r.id, texto: r.texto, ...(r.enviada ? { enviada: true } : {}) };
  }
  return undefined;
};

/** Mesmo padrão de modelo do worker: Haiku 5.5 pelo AI Gateway "novo", reserva DeepSeek. Sem teto artificial. */
function modeloPaciente(env: Env) {
  const ai = createAI({ binding: env.AI, id: env.AI_GATEWAY_ID || "novo", metadata: { app: "apotheca", etapa: "paciente" } });
  const id = env.MODELO_PRESCRITOR || "claude-haiku-5-5";
  const reserva = env.MODELO_PRESCRITOR_RESERVA || "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
  const opcoes = id === reserva ? {} : { fallback: [reserva as `@cf/${string}`] };
  return id.startsWith("claude-") ? ai(createAnthropic({ apiKey: "cloudflare" })(id), opcoes) : ai(id as never, opcoes);
}

export class ApothecaDoPaciente extends Agent<Env, EstadoAgente> {
  initialState = ESTADO_VAZIO;
  tracing = { exporter: this.env.OTLP, content: true };

  /** Só o dr-clientes chama, por service binding, depois de conferir a sessão. Slugs validados aqui de novo. */
  async definirIdentidade(identidade: IdentidadePaciente): Promise<{ ok: boolean }> {
    const userId = typeof identidade?.userId === "string" ? identidade.userId.trim() : "";
    const slugs = slugsLimpos(identidade?.slugs);
    if (!userId || !slugs.length) return { ok: false };
    const atual = this.state ?? ESTADO_VAZIO;
    if (atual.userId && atual.userId !== userId) return { ok: false };
    this.setState({ ...atual, userId, slugs });
    return { ok: true };
  }

  #identidade(): { userId: string; slugs: string[] } | null {
    const s = this.state;
    return s?.userId && s.slugs?.length ? { userId: s.userId, slugs: s.slugs } : null;
  }

  /** Slug da sessão (primeiro da identidade interna); apelidos só servem para achar receita antiga. */
  #slug(): string {
    return this.#identidade()?.slugs[0] ?? "";
  }

  async #receitas() {
    const id = this.#identidade();
    if (!id) return [];
    const { receitas } = await documentosDoPaciente(this.env.DB, this.env.DR_CLIENTES_MEDICO ?? "", id.slugs);
    return receitas;
  }

  /** Campo faltando, buscado com a identidade do estado. Falha do dr-clientes não quebra a lista: volta vazio. */
  async #extras(): Promise<Pick<TelaPaciente, "campoFaltando">> {
    const id = this.#identidade();
    if (!id) return {};
    const campo = await buscarCampo(this.env.DR_CLIENTES, id.userId);
    return campo ? { campoFaltando: campo } : {};
  }

  async #tela(t: TelaPaciente, criar = false) {
    return tela({ ...t, ...(await this.#extras()) }, criar);
  }

  /** Tela inicial direto do banco, sem esperar modelo, com o campo faltando. */
  async telaInicial() {
    const receitas = await this.#receitas();
    return this.#tela({ receitas, estado: this.state?.pagina ?? ESTADO_INICIAL }, true);
  }

  /** PDF de uma receita dele. Código de outro paciente, cancelada ou que não é receita: 404. */
  async pdf(codigo: string, baixar = false): Promise<Response> {
    const id = this.#identidade();
    if (!id) return new Response("não encontrado", { status: 404 });
    return respostaPdfDoPaciente(this.env.DB, this.env.DOCS, this.env.DR_CLIENTES_MEDICO ?? "", id.slugs, codigo, baixar);
  }

  /** Um turno da conversa curta da página. Devolve as mensagens A2UI da tela atualizada. */
  async conversar(textoBruto: string) {
    const estado = this.state?.pagina ?? ESTADO_INICIAL;
    const receitas = await this.#receitas();
    const texto = String(textoBruto ?? "").slice(0, 2000);
    const r = interpretar(texto, receitas, estado);
    this.setState({ ...(this.state ?? ESTADO_VAZIO), pagina: r.estado });

    if (r.tipo === "clinica") {
      this.setState({
        ...(this.state ?? ESTADO_VAZIO),
        perguntaParaMedico: novoRascunho(texto, `pg-${crypto.randomUUID()}`),
      });
      return this.#tela({ receitas, estado: r.estado, resposta: r.texto, oferecerMedico: true });
    }
    if (r.tipo === "modelo") {
      try {
        const { text } = await generateText({
          model: modeloPaciente(this.env),
          system: instrucaoModelo(receitas),
          prompt: texto,
        });
        const resposta = text.trim().slice(0, 1200);
        if (resposta) return this.#tela({ receitas, estado: r.estado, resposta });
      } catch (err) {
        console.error("apotheca_paciente_modelo", String((err as Error)?.message ?? err).slice(0, 300));
      }
      // Modelo falhou: as receitas continuam na tela, sem resposta inventada.
      return this.#tela({
        receitas,
        estado: r.estado,
        resposta: "Não consegui responder agora. Suas receitas estão aqui; tente de novo em alguns minutos.",
      });
    }
    return this.#tela({ receitas, estado: r.estado, resposta: r.tipo === "resposta" ? r.texto : undefined });
  }

  /** Botões Lista/Tabela/Quadro e filtro do mês: funcionam sem modelo. */
  async mudarVista(vista: Vista, soMes?: boolean) {
    const atual = this.state?.pagina ?? ESTADO_INICIAL;
    const pagina: EstadoPagina = {
      vista: vista === "tabela" || vista === "quadro" ? vista : "lista",
      soMes: typeof soMes === "boolean" ? soMes : atual.soMes,
    };
    this.setState({ ...(this.state ?? ESTADO_VAZIO), pagina });
    return this.#tela({ receitas: await this.#receitas(), estado: pagina });
  }

  /**
   * Manda a pergunta clínica guardada ao Dr. Gustavo como pergunta (wsk), sem orientar.
   * Repetir depois de enviada não duplica. Nenhuma pergunta daqui emite documento.
   */
  async mandarAoMedico(): Promise<{ enviado: boolean; texto: string }> {
    const pergunta = comoRascunho(this.state?.perguntaParaMedico);
    if (!pergunta)
      return {
        enviado: false,
        texto: "Escreva a sua pergunta aqui primeiro. Se for urgente, procure atendimento agora.",
      };
    const r = await enviarPergunta(this.env.WSK, this.#slug(), pergunta);
    this.setState({ ...(this.state ?? ESTADO_VAZIO), perguntaParaMedico: r.pergunta });
    return { enviado: !!r.pergunta.enviada, texto: r.texto };
  }

  /** Completar o campo faltando: grava só aquele campo, no cadastro dele (userId do estado). */
  async #completarCampo(campo: string, valor: string): Promise<string> {
    const id = this.#identidade();
    if (!id) return "Não consegui guardar agora. Tente de novo em alguns minutos.";
    const r = await enviarCampo(this.env.DR_CLIENTES, id.userId, campo, valor);
    return r.texto;
  }

  /** A página só chega aqui pelo entrypoint, que deriva a instância da sessão e põe o nome no cabeçalho. */
  onConnect(conn: Connection, ctx: ConnectionContext) {
    if (ctx.request.headers.get("x-apotheca-paciente") !== this.name || !this.#identidade()) conn.close(4403, "sem acesso");
  }

  async onMessage(conn: Connection, msg: WSMessage) {
    if (typeof msg !== "string" || !this.#identidade()) return;
    let dado: { tipo?: unknown; texto?: unknown; vista?: unknown; soMes?: unknown; nome?: unknown; campo?: unknown; valor?: unknown } | null;
    try {
      dado = JSON.parse(msg);
    } catch {
      return;
    }
    const mandar = (mensagens: unknown[]) => {
      try {
        conn.send(JSON.stringify({ tipo: "a2ui", mensagens }));
      } catch {
        /* a página fechou */
      }
    };
    const estado = () => this.state?.pagina ?? ESTADO_INICIAL;
    try {
      if (dado?.tipo === "inicio") mandar(await this.telaInicial());
      else if (dado?.tipo === "texto") mandar(await this.conversar(String(dado.texto ?? "")));
      else if (dado?.tipo === "vista") mandar(await this.mudarVista(dado.vista as Vista, dado.soMes as boolean));
      else if (dado?.tipo === "acao" && dado.nome === "mandar_ao_medico") {
        const r = await this.mandarAoMedico();
        mandar(await this.#tela({ receitas: await this.#receitas(), estado: estado(), resposta: r.texto }));
      } else if (dado?.tipo === "acao" && dado.nome === "completar_campo") {
        const texto = await this.#completarCampo(String(dado.campo ?? ""), String(dado.valor ?? ""));
        mandar(await this.#tela({ receitas: await this.#receitas(), estado: estado(), resposta: texto }));
      }
    } catch (err) {
      console.error("apotheca_paciente_ws", String((err as Error)?.message ?? err).slice(0, 300));
      mandar(tela({ receitas: [], estado: estado(), resposta: "Não consegui abrir suas receitas agora." }, true));
    }
  }

  async onRequest() {
    return new Response("não encontrado", { status: 404 });
  }
  shouldSendProtocolMessages() {
    return false;
  }
}
