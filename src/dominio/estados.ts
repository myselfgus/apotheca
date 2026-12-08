import type { Estado } from "./tipos";

// Transições permitidas da máquina de estados de um documento:
// rascunho→validado; validado→aguardando_numeracao|numerado|aguardando_assinatura;
// aguardando_numeracao→numerado; numerado→aguardando_assinatura;
// aguardando_assinatura→assinado; assinado→entregue|cancelado;
// entregue→dispensado|cancelado|substituido.
const PERMITIDAS: Record<Estado, readonly Estado[]> = {
  rascunho: ["validado"],
  validado: ["aguardando_numeracao", "numerado", "aguardando_assinatura"],
  aguardando_numeracao: ["numerado"],
  numerado: ["aguardando_assinatura"],
  aguardando_assinatura: ["assinado"],
  assinado: ["entregue", "cancelado"],
  entregue: ["dispensado", "cancelado", "substituido"],
  dispensado: [],
  cancelado: [],
  substituido: [],
};

export class TransicaoInvalida extends Error {
  constructor(atual: Estado, proximo: Estado) {
    super(`transição inválida: ${atual} → ${proximo}`);
    this.name = "TransicaoInvalida";
  }
}

export function transicao(atual: Estado, proximo: Estado): Estado {
  if (!PERMITIDAS[atual].includes(proximo)) {
    throw new TransicaoInvalida(atual, proximo);
  }
  return proximo;
}
