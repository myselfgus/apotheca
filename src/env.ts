import type { PrescriberAgent } from "./agentes/prescriber";

/** Dados do paciente para a receita, entregues pelo PatientAgent (wsk), que pergunta ao cadastro do consultório. */
export interface DadosReceitaWsk {
  slug: string; nome: string; cpf: string | null; nascimento: string | null; sexo: string | null; email: string | null; telefone: string | null;
  endereco: { logradouro: string; numero: string; complemento?: string; bairro?: string; cidade: string; uf: string; cep?: string } | null;
}
/** RPC do wsk (entrypoint WskRPC): PatientAgent de cada paciente e a pasta arquivos/ dele. */
export interface WskRpc extends Rpc.WorkerEntrypointBranded {
  dadosParaReceita(slug: string): Promise<DadosReceitaWsk | null>;
  buscarPaciente(termo: string): Promise<Array<{ slug: string; nome: string; cpf: string | null }>>;
  perguntarAoPaciente(slug: string, pergunta: string): Promise<string>;
  guardarArquivo(p: { slug: string; tipo?: string; nome: string; conteudo: ArrayBuffer | Uint8Array | string; contentType?: string; origem: string }): Promise<{ key: string }>;
  /** Cadastro novo no consultório (nome e e-mail bastam); cria o PatientAgent. */
  cadastrarPaciente(p: CadastroNovo): Promise<{ ok: true; slug: string; nome: string; novo: boolean; aviso?: string } | { ok: false; erro: string }>;
  /** Pede ao paciente, na página dele, os dados que faltam (cpf, nascimento, sexo, endereco, whatsapp, email). */
  pedirDadosAoPaciente(slug: string, campos: CampoCadastro[], motivo: string): Promise<{ ok: true; faltam: CampoCadastro[]; link: string; email: string; whatsapp: string; nome: string } | { ok: false; erro: string }>;
  faltandoNoCadastro(slug: string, campos: CampoCadastro[]): Promise<CampoCadastro[] | null>;
  completarCadastro(slug: string, campos: Record<string, string>): Promise<{ ok: true } | { ok: false; erro: string }>;
}
export type CampoCadastro = "cpf" | "nascimento" | "sexo" | "endereco" | "whatsapp" | "email";
export interface CadastroNovo {
  nome: string; email: string; whatsapp?: string; cpf?: string; nascimento?: string; sexo?: string;
  cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string;
}
/** O que o PrescriberAgent manda ao DoctorAgent (dr-doctor) para o ok antes de emitir. */
export interface ConferenciaPrescricao {
  medico_id: string; chave: string; origem: string; pedido: string;
  paciente: { nome: string; slug: string | null };
  documentos: Array<{ tipo: string; itens: string[]; texto: string | null; exames: string[] | null }>;
}
export interface DoctorRpc extends Rpc.WorkerEntrypointBranded {
  conferirPrescricao(c: ConferenciaPrescricao): Promise<{ ok: boolean; motivo?: string; id?: string }>;
}
type RespostaTnt = { status: "ok"; texto: string } | { status: "negado" | "nao_encontrado" | "erro"; erro: string };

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
  PRESCRIBER: DurableObjectNamespace<PrescriberAgent>;
  /** Agent Memory (namespace apotheca): perfis do médico e de cada paciente. */
  MEMORIA?: AgentMemoryNamespace;
  WSK?: Service<WskRpc>;
  DR_DOCTOR?: Service<DoctorRpc>;
  TNT?: Service & { usarAgente(quem: string, agente: string, texto: string): Promise<RespostaTnt> };
  MODELO_PRESCRITOR: string;
  /** Página do médico (DoctorAgent), para voltar depois do login do SNCR. */
  MEDICO_PAGINA?: string;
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
  /** Keycloak da Anvisa (renovação do acesso ao SNCR). */
  SNCR_TOKEN_URL: string;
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
