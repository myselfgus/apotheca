import type { OTLPSink } from "agents/observability";
import type { PrescriberAgent } from "./agentes/prescriber";
import type { ApothecaDoPaciente } from "./agentes/apotheca-do-paciente";
import type { ClientesPedidosRpc, WskPerguntaRpc } from "./paciente/pedidos";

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
  pedirDadosAoPaciente(slug: string, campos: CampoCadastro[], motivo: string): Promise<{ ok: true; faltam: CampoCadastro[]; link: string; email: string; whatsapp: string; nome: string; assuntoId?: string } | { ok: false; erro: string }>;
  /** Parte E: assunto "Receita pronta" na caixa do paciente, idempotente pelo id. Referência sem código de acesso. */
  receitaPronta(slug: string, p: { id: string; referencia?: string; texto?: string }): Promise<unknown>;
  /** Parte E: criação interna de assunto (falta_dado/receita_pronta), idempotente pelo id. */
  criarAssunto(slug: string, p: { id: string; tipo: "falta_dado" | "receita_pronta"; titulo?: string; texto?: string; referencia?: string }): Promise<unknown>;
  faltandoNoCadastro(slug: string, campos: CampoCadastro[]): Promise<CampoCadastro[] | null>;
  completarCadastro(slug: string, campos: Record<string, string>): Promise<{ ok: true } | { ok: false; erro: string }>;
  /** Pergunta do paciente ao Dr. Gustavo: vira assunto na caixa de mensagens, idempotente pelo id. */
  perguntarAoMedico: WskPerguntaRpc["perguntarAoMedico"];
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
  /** Parte D: pedido de dado faltando deste paciente e gravar o campo respondido no cadastro dele. */
  pedidoDados: ClientesPedidosRpc["pedidoDados"];
  completarCadastro: ClientesPedidosRpc["completarCadastro"];
  /** Parte C: troca o código de uso único do login único pela identidade; null se vencido/usado/inventado. */
  trocarCodigoEntrada(codigo: unknown): Promise<{ userId: string; slugs: string[] } | null>;
  /** Parte C: sair nos dois lugares — revoga as sessões deste paciente na página dele. */
  encerrarSessoes(userId: unknown): Promise<{ ok: true; encerradas: number } | { ok: false; erro: string }>;
}

export interface Env {
  /** Arquivos da página do pedido (publico/pedido/): o Worker serve depois de conferir o login. */
  ASSETS: Fetcher;
  DB: D1Database;
  CT: D1Database;
  DOCS: R2Bucket;
  AI: Ai;
  /** Agent tracing (OTLP): recebe os spans dos agentes (chamadas de modelo e ferramentas). */
  OTLP: OTLPSink;
  PRESCRIBER: DurableObjectNamespace<PrescriberAgent>;
  /** ApothecaDoPaciente: um por paciente, só leitura das receitas dele. */
  APOTHECA_PACIENTE: DurableObjectNamespace<ApothecaDoPaciente>;
  /** Agent Memory (namespace apotheca): perfis do médico e de cada paciente. */
  MEMORIA?: AgentMemoryNamespace;
  WSK?: Service<WskRpc>;
  DR_DOCTOR?: Service<DoctorRpc>;
  TNT?: Service & { usarAgente(quem: string, agente: string, texto: string): Promise<RespostaTnt> };
  MODELO_PRESCRITOR: string;
  /** Reserva do PrescriberAgent no Workers AI, quando o modelo principal falha antes de responder. */
  MODELO_PRESCRITOR_RESERVA?: string;
  /** Modelo da pesquisa na internet do PrescriberAgent (Claude com a ferramenta web_search da Anthropic). Padrao: claude-haiku-5-5. */
  MODELO_PESQUISA?: string;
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
  /** Reserva da leitura do pedido no Workers AI, quando MODELO_INTERPRETACAO é um Claude e a Anthropic falha. */
  MODELO_INTERPRETACAO_RESERVA?: string;
  /** AI Gateway por onde passa o Claude (a chave da Anthropic fica guardada no gateway). */
  AI_GATEWAY_ID?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Token do AI Gateway (cf-aig-authorization), no Secrets Store. */
  CF_AIG_TOKEN?: { get(): Promise<string> };
  /** Chave da Gemini API (Google AI Studio), no Secrets Store: conversa por voz (Gemini Live) pelo AI Gateway. */
  GEMINI_API_KEY?: { get(): Promise<string> };
  /** Modelo da conversa por voz (Gemini Live). Padrão: gemini-live-1. */
  MODELO_VOZ?: string;
  RNDS_ATIVO: string;
  RNDS_BASE?: string;
  EMAIL_REMETENTE: string;
  /** Time do Cloudflare Access (padrão https://exemplo.cloudflareaccess.com). */
  ACCESS_EQUIPE?: string;
  /** Application Audience (AUD) da aplicação do Access na frente de /authorize e /certificado. Sem ele, ninguém entra. */
  ACCESS_AUD?: string;
  /** JSON {"email do médico no Access": "CRM-UF-NUMERO"}. */
  MEDICOS_ACCESS?: string;
}
