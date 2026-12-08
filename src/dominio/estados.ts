import type { Estado } from "./tipos";

export class TransicaoInvalida extends Error {
  constructor(public atual: Estado, public proximo: Estado) {
    super(`transição inválida: ${atual} → ${proximo}`);
  }
}

const PERMITIDAS: Record<Estado, Estado[]> = {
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

export function transicao(atual: Estado, proximo: Estado): Estado {
  if (!PERMITIDAS[atual].includes(proximo)) throw new TransicaoInvalida(atual, proximo);
  return proximo;
}
