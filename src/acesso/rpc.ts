import { encerrarSessoesPaciente } from "../paciente/entrada";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { operacoes } from "./operacoes";
import { estadoSncr } from "./sncr";
import { cadastrarMedico, type LinhaMedico } from "../dados/medicos";
import type { EntradaPedido } from "../diretorio";
import type { Prescritor } from "../dominio/tipos";
import { paginaNoMedico } from "../pagina/rotas";
import { documentosDoPaciente, respostaPdfDoPaciente } from "../dados/do-paciente";
import { paginaDoPaciente, type IdentidadePaginaPaciente } from "../pagina/paciente-rotas";

/**
 * As receitas do próprio paciente, para a página dele (dr-clientes, /area/apotheca/*). Só leitura e só por service
 * binding: o dr-clientes confere a sessão e manda o slug dela. Nada aqui prescreve, cancela ou lista por médico.
 */
export class ApothecaPaciente extends WorkerEntrypoint<Env> {
  documentos(slugs: string[]) { return documentosDoPaciente(this.env.DB, this.env.DR_CLIENTES_MEDICO ?? "", slugs); }
  /** PDF da receita dele: inline para ler na tela; com `baixar`, attachment. Código em minúsculas também abre. */
  pdf(slugs: string[], codigo: string, baixar?: boolean): Promise<Response> {
    return respostaPdfDoPaciente(this.env.DB, this.env.DOCS, this.env.DR_CLIENTES_MEDICO ?? "", slugs, codigo, baixar === true);
  }
  /** O paciente saiu da página dele: encerra também as sessões dele em apotheca.exemplo.org. */
  encerrarSessoes(userId: string, slugs: string[]) { return encerrarSessoesPaciente(this.env.DB, userId, slugs); }
}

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

/**
 * A página do pedido dentro do md.voither (dr-doctor, aba Apotheca, /area/apotheca/*). Só é alcançável por service
 * binding (entrypoint nomeado): o dr-doctor confere o login do médico e manda o e-mail em x-apotheca-email. O WebSocket
 * do pedido passa por aqui também.
 */
export class ApothecaPagina extends WorkerEntrypoint<Env> {
  fetch(request: Request) { return paginaNoMedico(request, this.env); }
}
/**
 * A página do paciente dentro da página dele (dr-clientes, aba Apotheca). Só service binding: o dr-clientes
 * confere a sessão e manda a identidade (userId + slugs, base opcional). O navegador nunca informa paciente.
 */
export class ApothecaPacientePagina extends WorkerEntrypoint<Env> {
  pagina(request: Request, identidade: IdentidadePaginaPaciente) { return paginaDoPaciente(request, this.env, identidade); }
}

