import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { operacoes } from "./operacoes";
import { estadoSncr } from "./sncr";
import { cadastrarMedico, type LinhaMedico } from "../dados/medicos";
import type { EntradaPedido } from "../agentes/medico";
import type { Prescritor } from "../dominio/tipos";

/** RPC para os Workers do médico (service binding com entrypoint ApothecaRpc). */
export class ApothecaRpc extends WorkerEntrypoint<Env> {
  /** Numeração do SNCR do médico (estoque, se está entrando agora e o link do gov.br), para a página do DoctorAgent. */
  sncr(medico_id: string) { return estadoSncr(this.env, medico_id); }
  /** A chamada única: pedido em texto livre → receita emitida (ou o que falta). */
  prescrever(medico_id: string, e: { texto: string; chave?: string; paciente?: { slug?: string; cpf?: string; nome?: string }; origem?: "doctor" | "paciente" | "rpc"; simular?: boolean; modelo?: string }) {
    return operacoes(this.env, medico_id).prescrever({ ...e, origem: e.origem ?? "rpc" });
  }
  pedido(medico_id: string, e: { texto: string; chave: string; paciente?: EntradaPedido["paciente"] }) { return operacoes(this.env, medico_id).pedido({ ...e, origem: "rpc" }); }
  previa(medico_id: string, texto: string, paciente_cpf?: string) { return operacoes(this.env, medico_id).previa({ texto, paciente_cpf }); }
  documento(medico_id: string, id: string) { return operacoes(this.env, medico_id).documento({ id }); }
  cancelar(medico_id: string, id: string, motivo: string) { return operacoes(this.env, medico_id).cancelar({ id, motivo }); }
  paciente(medico_id: string, dados: Parameters<ReturnType<typeof operacoes>["paciente"]>[0]) { return operacoes(this.env, medico_id).paciente(dados); }
  numeracao(medico_id: string) { return operacoes(this.env, medico_id).numeracao(); }
  sessao(medico_id: string) { return operacoes(this.env, medico_id).sessao(); }
  /** Cadastro do médico. A regularidade no conselho é conferida antes, pelo diretor técnico (CFM 2.299/2021, art. 8). */
  cadastrarMedico(m: Omit<LinhaMedico, "id" | "chave_hash" | "locais_json"> & { locais: Prescritor["local"][]; chave?: string }) { return cadastrarMedico(this.env.DB, m); }
}
