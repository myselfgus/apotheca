import { Agent } from "agents";
import type { Env } from "../env";

/**
 * Saiu de uso: o que ficava aqui agora está no diretório do médico (src/diretorio). Fica só até o estado antigo
 * (certificado cifrado, acessos, documentos esperando) ser copiado para o diretório; depois a classe é apagada.
 */
export class MedicoAgent extends Agent<Env, Record<string, unknown>> {
  initialState = {};
  async exportar() { return this.state; }
  async onRequest() { return new Response("não encontrado", { status: 404 }); }
  shouldSendProtocolMessages() { return false; }
}
