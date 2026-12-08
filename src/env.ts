export interface Env {
  DB: D1Database;
  CT: D1Database;
  DOCS: R2Bucket;
  AI: Ai;
  MEDICO: DurableObjectNamespace;
  PACIENTE: DurableObjectNamespace;
  EMISSAO: Workflow;
  CHAVE_CIFRA: SecretsStoreSecret;
  SNCR_BASE: string;
  MANTENEDORA_CNPJ: string;
  PSC_BASE: string;
  PSC_CLIENT_ID: string;
  BASE_URL: string;
  DR_CLIENTES: Fetcher;
}
