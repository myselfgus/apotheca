/**
 * Na página do paciente: completar dado faltando e mandar pergunta ao Dr. Gustavo. Nada aqui pede,
 * emite, assina ou cancela documento. Identidade (userId/slug) vem do estado interno do agente,
 * gravada a partir da sessão conferida no dr-clientes — nunca do navegador, do endereço ou do chat.
 */

/** Pedido de dado como o dr-clientes devolve (ClientesRPC.pedidoDados). id/referência não vão para a tela. */
export interface PedidoDadosPublico {
  id: string | null;
  referencia: string | null;
  campos: string[];
  rotulos: string[];
  motivo: string;
  desde: string;
}
export type RespostaPedidoDados = { pedido: PedidoDadosPublico; pendentes: number } | null;

export interface ClientesPedidosRpc {
  pedidoDados(userId: string): Promise<RespostaPedidoDados>;
  completarCadastro(
    userId: string,
    campos: Record<string, string>,
  ): Promise<{ ok: true; pedido: RespostaPedidoDados } | { ok: false; erro: string }>;
}

export interface WskPerguntaRpc {
  perguntarAoMedico(slug: string, p: { id: string; texto: string }): Promise<{ ok: boolean; erro?: string }>;
}

// ── Campo faltando ──

/** Primeiro campo do pedido, só campo + rótulo para a tela. Sem pedido ou pedido vazio: null. */
export function campoDoPedido(r: RespostaPedidoDados): { campo: string; rotulo: string } | null {
  const pedido = r?.pedido;
  const campos = pedido?.campos;
  if (!pedido || !Array.isArray(campos) || !campos.length) return null;
  const campo = campos[0];
  if (typeof campo !== "string" || !/^[a-z_]{2,30}$/.test(campo)) return null;
  const rotulo = pedido.rotulos?.[0];
  return { campo, rotulo: typeof rotulo === "string" && rotulo.trim() ? rotulo.trim().slice(0, 80) : campo };
}

/** Busca o campo faltando; falha do dr-clientes devolve null e a lista de receitas continua. */
export async function buscarCampo(
  clientes: ClientesPedidosRpc | undefined,
  userId: string,
): Promise<{ campo: string; rotulo: string } | null> {
  if (!clientes || !userId) return null;
  try {
    return campoDoPedido(await clientes.pedidoDados(userId));
  } catch (err) {
    console.error("apotheca_paciente_pedido_dados", String((err as Error)?.message ?? err).slice(0, 200));
    return null;
  }
}

/** Grava só o campo respondido, no cadastro deste paciente. Devolve frase curta e o próximo campo, se houver. */
export async function enviarCampo(
  clientes: ClientesPedidosRpc | undefined,
  userId: string,
  campo: string,
  valorBruto: string,
): Promise<{ ok: boolean; texto: string; proximo: { campo: string; rotulo: string } | null }> {
  const valor = String(valorBruto ?? "").trim().slice(0, 300);
  if (!/^[a-z_]{2,30}$/.test(campo) || !valor)
    return { ok: false, texto: "Confira o dado e tente de novo.", proximo: null };
  if (!clientes || !userId)
    return { ok: false, texto: "Não consegui guardar agora. Tente de novo em alguns minutos.", proximo: null };
  try {
    const r = await clientes.completarCadastro(userId, { [campo]: valor });
    if (!r.ok) return { ok: false, texto: fraseSimples(r.erro), proximo: null };
    const proximo = campoDoPedido(r.pedido);
    return {
      ok: true,
      texto: proximo ? "Guardado. Falta mais um dado seu." : "Guardado. Obrigado.",
      proximo,
    };
  } catch (err) {
    console.error("apotheca_paciente_completar", String((err as Error)?.message ?? err).slice(0, 200));
    return { ok: false, texto: "Não consegui guardar agora. Tente de novo em alguns minutos.", proximo: null };
  }
}

const fraseSimples = (erro: unknown) =>
  typeof erro === "string" && erro.trim() && erro.length <= 160 && !/[{}<>]/.test(erro)
    ? erro.trim()
    : "Confira o dado e tente de novo.";

// ── Mandar pergunta ──

export interface Rascunho {
  /** Id estável gerado aqui e guardado: repetir o envio não duplica. */
  id: string;
  texto: string;
  enviada?: boolean;
}

/** Pergunta guardada. Criar não chama ninguém; só o botão envia. */
export function novoRascunho(texto: string, id: string): Rascunho {
  return { id, texto: String(texto ?? "").trim().slice(0, 2000) };
}

/** Pergunta clínica vai como pergunta, sem orientação. Repetir depois de enviada não chama de novo. */
export async function enviarPergunta(
  wsk: WskPerguntaRpc | undefined,
  slug: string,
  pergunta: Rascunho,
): Promise<{ pergunta: Rascunho; texto: string; chamou: boolean }> {
  const aviso = "Este não é um canal de urgência: se for urgente, procure atendimento agora.";
  if (pergunta.enviada) return { pergunta, chamou: false, texto: `Pergunta já mandada para o Dr. Gustavo. ${aviso}` };
  if (!wsk || !slug || !pergunta.texto)
    return { pergunta, chamou: false, texto: `Não consegui mandar agora. Tente de novo em alguns minutos. ${aviso}` };
  try {
    const r = await wsk.perguntarAoMedico(slug, { id: pergunta.id, texto: pergunta.texto });
    if (!r.ok)
      return { pergunta, chamou: true, texto: `Não consegui mandar agora. Tente de novo em alguns minutos. ${aviso}` };
    return { pergunta: { ...pergunta, enviada: true }, chamou: true, texto: `Pergunta mandada para o Dr. Gustavo. Quando ele responder, o agente da sua página avisa você na conversa. ${aviso}` };
  } catch (err) {
    console.error("apotheca_paciente_pergunta", String((err as Error)?.message ?? err).slice(0, 200));
    return { pergunta, chamou: true, texto: `Não consegui mandar agora. Tente de novo em alguns minutos. ${aviso}` };
  }
}
