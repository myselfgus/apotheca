export type TipoDocumento =
  | "NRA"
  | "NRB"
  | "NRB2"
  | "NRR"
  | "NRT"
  | "RCE"
  | "RET"
  | "TERMO"
  | "RECEITA_SIMPLES"
  | "ATESTADO_AFASTAMENTO"
  | "ATESTADO_ACOMPANHAMENTO"
  | "ATESTADO_SAUDE"
  | "DECLARACAO_COMPARECIMENTO"
  | "SOLICITACAO_EXAMES"
  | "ENCAMINHAMENTO"
  | "RELATORIO_CIRCUNSTANCIADO"
  | "RELATORIO_ESPECIALIZADO"
  | "LAUDO"
  | "PARECER";

// Modelos que exigem número do SNCR (Portaria 344/98, RDC 471/2022).
export const CONTROLADOS: TipoDocumento[] = ["NRA","NRB","NRB2","NRR","NRT","RCE","RET"];

export type Estado =
  | "rascunho"
  | "validado"
  | "aguardando_numeracao"
  | "numerado"
  | "aguardando_assinatura"
  | "assinado"
  | "entregue"
  | "dispensado"
  | "cancelado"
  | "substituido";

// Toda recusa aponta onde buscar o dado que falta (restrição global).
export type Recusa = {
  campo: string;
  regra: string;
  onde_buscar: "paciente" | "medico" | "catalogo" | "receita_anterior" | "pedido";
};

// Prescritor: CFM 2.299/2021 art. 2 (nome, CRM, endereço, RQE) e REPM
// (conselho/UF/número/RQE).
export interface Prescritor {
  nome: string;
  conselho: string;
  uf: string;
  numero: string;
  rqe?: string;
  especialidade?: string;
  endereco?: string;
}

export interface Endereco {
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro?: string;
  cidade: string;
  uf: string;
  cep: string;
}

// Paciente: REPM (CPF/CNS) e CFM 2.299/2021 (nome e documento).
export interface Paciente {
  nome: string;
  cpf: string;
  cns?: string;
  endereco?: Endereco;
}

// Item de receita: REPM (OBM, via, dose, duração, frequência) e colunas de
// documento_itens (princípio, produto, apresentação, quantidade, posologia).
export interface ItemReceita {
  principio: string;
  apresentacao_id?: string;
  produto?: string;
  quantidade?: string;
  posologia?: string;
  via?: string;
  dose?: string;
  duracao?: string;
  frequencia?: string;
}

// Assinatura digital: PSC ICP-Brasil, PAdES/CMS guardado no R2 (DOCS).
export interface Assinatura {
  tipo: "qualificada" | "avancada";
  formato: "pades" | "cms";
  algoritmo_hash: string;
  hash: string;
  key?: string;
  assinado_em?: string;
}

// Registro do documento: campos do REPM (Portaria GM/MS 6.100/2024) e do CFM
// (2.299/2021 art. 2 e 2.381/2024). `sncr` só existe para controlados.
export interface Registro {
  prescritor: Prescritor;
  paciente: Paciente;
  emitido_em: string;
  motivo: { sistema: string; codigo: string };
  sncr?: string;
  itens: ItemReceita[];
  texto?: string;
  assinatura?: Assinatura;
}
