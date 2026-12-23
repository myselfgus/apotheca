export type TipoDocumento =
  | "NRA" | "NRB" | "NRB2" | "NRR" | "NRT" | "RCE" | "RET" | "TERMO"
  | "RECEITA_SIMPLES"
  | "ATESTADO_AFASTAMENTO" | "ATESTADO_ACOMPANHAMENTO" | "ATESTADO_SAUDE" | "DECLARACAO_COMPARECIMENTO"
  | "SOLICITACAO_EXAMES" | "ENCAMINHAMENTO"
  | "RELATORIO_CIRCUNSTANCIADO" | "RELATORIO_ESPECIALIZADO" | "LAUDO" | "PARECER" | "DOCUMENTO_LIVRE";

export const TIPOS: TipoDocumento[] = [
  "NRA", "NRB", "NRB2", "NRR", "NRT", "RCE", "RET", "TERMO", "RECEITA_SIMPLES",
  "ATESTADO_AFASTAMENTO", "ATESTADO_ACOMPANHAMENTO", "ATESTADO_SAUDE", "DECLARACAO_COMPARECIMENTO",
  "SOLICITACAO_EXAMES", "ENCAMINHAMENTO", "RELATORIO_CIRCUNSTANCIADO", "RELATORIO_ESPECIALIZADO", "LAUDO", "PARECER", "DOCUMENTO_LIVRE",
];

export const CONTROLADOS: TipoDocumento[] = ["NRA", "NRB", "NRB2", "NRR", "NRT", "RCE", "RET"];
export const NOTIFICACOES: TipoDocumento[] = ["NRA", "NRB", "NRB2", "NRR", "NRT"];
export const RECEITAS: TipoDocumento[] = [...CONTROLADOS, "RECEITA_SIMPLES"];
export const TEXTO_LIVRE: TipoDocumento[] = ["RELATORIO_CIRCUNSTANCIADO", "RELATORIO_ESPECIALIZADO", "LAUDO", "PARECER", "ENCAMINHAMENTO", "DOCUMENTO_LIVRE"];

export const NOME_TIPO: Record<TipoDocumento, string> = {
  NRA: "Notificação de Receita A",
  NRB: "Notificação de Receita B",
  NRB2: "Notificação de Receita B2",
  NRR: "Notificação de Receita de Retinoides",
  NRT: "Notificação de Receita de Talidomida",
  RCE: "Receita de Controle Especial",
  RET: "Receita sujeita à retenção",
  TERMO: "Termo de Responsabilidade e Consentimento",
  RECEITA_SIMPLES: "Receita",
  ATESTADO_AFASTAMENTO: "Atestado médico",
  ATESTADO_ACOMPANHAMENTO: "Atestado de acompanhamento",
  ATESTADO_SAUDE: "Atestado de saúde",
  DECLARACAO_COMPARECIMENTO: "Declaração de comparecimento",
  SOLICITACAO_EXAMES: "Solicitação de exames",
  ENCAMINHAMENTO: "Encaminhamento",
  RELATORIO_CIRCUNSTANCIADO: "Relatório médico circunstanciado",
  RELATORIO_ESPECIALIZADO: "Relatório médico especializado",
  LAUDO: "Laudo médico",
  PARECER: "Parecer técnico",
  DOCUMENTO_LIVRE: "Documento médico",
};

/** OIDs do ITI (ADE-ICP-04.01) para o tipo de documento de saúde. */
export const OID_TIPO: Record<TipoDocumento, string> = {
  NRA: "2.16.76.1.12.1.1", NRB: "2.16.76.1.12.1.1", NRB2: "2.16.76.1.12.1.1", NRR: "2.16.76.1.12.1.1",
  NRT: "2.16.76.1.12.1.1", RCE: "2.16.76.1.12.1.1", RET: "2.16.76.1.12.1.1", RECEITA_SIMPLES: "2.16.76.1.12.1.1",
  TERMO: "2.16.76.1.12.1.11",
  ATESTADO_AFASTAMENTO: "2.16.76.1.12.1.2", ATESTADO_ACOMPANHAMENTO: "2.16.76.1.12.1.2",
  ATESTADO_SAUDE: "2.16.76.1.12.1.2", DECLARACAO_COMPARECIMENTO: "2.16.76.1.12.1.2",
  SOLICITACAO_EXAMES: "2.16.76.1.12.1.3",
  ENCAMINHAMENTO: "2.16.76.1.12.1.11", RELATORIO_CIRCUNSTANCIADO: "2.16.76.1.12.1.11",
  RELATORIO_ESPECIALIZADO: "2.16.76.1.12.1.11", LAUDO: "2.16.76.1.12.1.11", PARECER: "2.16.76.1.12.1.11",
  DOCUMENTO_LIVRE: "2.16.76.1.12.1.11",
};
export const OID_CPF_PACIENTE = "2.16.76.1.12.1.9.1";
export const OID_CNES = "2.16.76.1.12.1.10.1";

export type Estado =
  | "rascunho" | "validado" | "aguardando_numeracao" | "numerado" | "aguardando_assinatura"
  | "assinado" | "entregue" | "dispensado" | "cancelado" | "substituido";

export type OndeBuscar = "paciente" | "medico" | "catalogo" | "receita_anterior" | "pedido";
export type Recusa = { campo: string; regra: string; onde_buscar: OndeBuscar };

export interface Endereco {
  logradouro: string; numero?: string; complemento?: string; bairro?: string; cidade: string; uf: string; cep?: string;
}

export interface Prescritor {
  id: string; cpf: string; nome: string; conselho: string; uf: string; numero: string;
  rqe?: string; especialidade?: string; tratamento?: string; local: { nome?: string; endereco: string; cnes?: string; telefone?: string };
}

export interface PacienteRegistro {
  id: string; nome: string; cpf?: string; cns?: string; nascimento?: string; sexo?: string;
  endereco?: Endereco; responsavel?: { nome: string; cpf?: string };
}

export interface ItemReceita {
  apresentacao_id?: string; ingrediente_id?: string; descricao: string; lista_344?: string | null;
  via?: string; dose?: string; frequencia?: string; duracao_dias?: number; quantidade?: string; instrucoes?: string;
  /** Código ATC da substância (N03 antiepilépticos e N04 antiparkinsonianos podem ir até 6 meses em RCE). */
  atc?: string | null;
  /** Partes do medicamento, como vêm do catálogo (os receituários eletrônicos da Anvisa têm um campo para cada). */
  substancia?: string; concentracao?: string; forma?: string;
  /** Item em texto livre: o que o médico escreveu, impresso palavra por palavra (manipulado, fórmula, produto fora do catálogo). */
  texto_livre?: string;
}

export interface Registro {
  documento_id: string;
  codigo: string;
  /** Código de 6 dígitos impresso no documento e enviado ao paciente: abre o PDF e é o _secretCode do VALIDAR (ITI). */
  acesso?: string;
  tipo: TipoDocumento;
  pedido_id: string;
  prescritor: Prescritor;
  paciente: PacienteRegistro;
  emitido_em: string;                       // ISO com fuso
  motivo?: { sistema: "CID-10" | "CIAP-2"; codigo: string; descricao?: string };
  sncr?: { numero: string };
  itens?: ItemReceita[];
  exames?: string[];
  texto?: string;                           // relatório, laudo, parecer, encaminhamento
  afastamento?: { dias: number; inicio: string };
  comparecimento?: { data: string; inicio: string; fim: string };
  titulo?: string;                          // documento livre: o título impresso
  destino?: string;                         // encaminhamento: especialidade ou serviço
  assinatura?: { tipo: "qualificada"; hash_sha256: string; certificado?: string; carimbo_tempo?: string };
  substitui?: string;
}
