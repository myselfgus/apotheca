import type { MedicoAgent } from "./agentes/medico";
import type { PacienteAgent } from "./agentes/paciente";

/** RPC do cadastro de pacientes do consultório (dr-clientes, entrypoint ClientesRPC). */
export interface ClienteDr {
  user_id: string; slug: string; nome: string; email: string; whatsapp: string; cpf: string | null; nascimento?: string | null; sexo?: string | null;
  cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string;
}
export interface ClientesRPC extends Rpc.WorkerEntrypointBranded {
  search(q: string): Promise<Array<Pick<ClienteDr, "user_id" | "slug" | "nome" | "email" | "whatsapp" | "cpf">>>;
  get(userId: string): Promise<ClienteDr | null>;
}

export interface Env {
  DB: D1Database;
  CT: D1Database;
  DOCS: R2Bucket;
  AI: Ai;
  MEDICO: DurableObjectNamespace<MedicoAgent>;
  PACIENTE: DurableObjectNamespace<PacienteAgent>;
  EMISSAO: Workflow;
  OAUTH_KV: KVNamespace;
  LOADER: WorkerLoader;
  DR_CLIENTES?: Service<ClientesRPC>;
  EMAIL?: { send(m: { to: string; from: { email: string; name?: string }; replyTo?: string; bcc?: string; subject: string; html?: string; text?: string; attachments?: Array<{ content: string | ArrayBuffer | Uint8Array; filename: string; type: string; disposition?: string }> }): Promise<{ messageId: string }> };
  CHAVE_CIFRA: { get(): Promise<string> };
  BASE_URL: string;
  /** Endereço .br para o retorno do login do SNCR (a Anvisa recusa outros domínios). */
  SNCR_RETORNO_BASE?: string;
  SNCR_BASE: string;
  PSC_BASE: string;
  PSC_CLIENT_ID: string;
  PSC_CLIENT_SECRET?: string;
  /** Nome do PSC no intermediário (ex.: REMOTEID). Vazio = PSC direto. */
  PSC_NOME?: string;
  /** Médico dono do cadastro do consultório (dr-clientes); só ele busca pacientes ali. */
  DR_CLIENTES_MEDICO?: string;
  MANTENEDORA_CNPJ: string;
  MODELO_INTERPRETACAO: string;
  RNDS_ATIVO: string;
  RNDS_BASE?: string;
  EMAIL_REMETENTE: string;
}
