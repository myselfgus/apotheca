import { Agent } from "agents";
import type { Env } from "../env";

interface EstadoPaciente { pedidos: string[] }

/** Um por médico+paciente (`<medico_id>:<cpf>`): histórico de documentos e posologias anteriores. */
export class PacienteAgent extends Agent<Env, EstadoPaciente> {
  initialState: EstadoPaciente = { pedidos: [] };
  private get partes() { const i = this.name.lastIndexOf(":"); return { medico_id: this.name.slice(0, i), cpf: this.name.slice(i + 1) }; }

  async registrarPedido(pedido_id: string) {
    if (!this.state.pedidos.includes(pedido_id)) this.setState({ pedidos: [...this.state.pedidos.slice(-199), pedido_id] });
  }

  async historico(limite = 50) {
    const { medico_id, cpf } = this.partes;
    const r = await this.env.DB.prepare(
      `SELECT d.id, d.tipo, d.estado, d.codigo, d.numero_sncr, d.criado_em,
              (SELECT group_concat(descricao, ' | ') FROM documento_itens WHERE documento_id = d.id) itens
       FROM documentos d JOIN pacientes p ON p.id = d.paciente_id
       WHERE p.medico_id = ? AND p.cpf = ? ORDER BY d.criado_em DESC LIMIT ?`).bind(medico_id, cpf, limite).all();
    return r.results;
  }

  async medicamentosEmUso() {
    const { medico_id, cpf } = this.partes;
    const r = await this.env.DB.prepare(
      `SELECT di.descricao, di.dose, di.frequencia, di.quantidade, max(d.criado_em) ultima
       FROM documento_itens di JOIN documentos d ON d.id = di.documento_id JOIN pacientes p ON p.id = d.paciente_id
       WHERE p.medico_id = ? AND p.cpf = ? AND d.estado IN ('assinado','entregue','dispensado')
       GROUP BY coalesce(di.ingrediente_id, di.descricao) ORDER BY ultima DESC`).bind(medico_id, cpf).all();
    return r.results;
  }

  async onRequest() { return new Response("não encontrado", { status: 404 }); }
  shouldSendProtocolMessages() { return false; }
}
