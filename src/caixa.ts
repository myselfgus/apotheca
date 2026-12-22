import type { Env } from "./env";
import { NOME_TIPO, RECEITAS, type Estado, type TipoDocumento } from "./dominio/tipos";

/**
 * Parte E: receita emitida vira o assunto "Receita pronta" na caixa do paciente
 * (PatientAgent no wsk). O aviso sai depois da entrega, num passo próprio do
 * workflow de emissão: se a caixa falhar, o passo tenta de novo e a receita
 * continua emitida e entregue — nada aqui desfaz emissão, assinatura ou PDF.
 *
 * Idempotência: o id do assunto nasce do id do documento, então repetir o
 * aviso (retry do workflow, emissão conferida de novo) não duplica o assunto.
 * A referência é o id interno do documento — nunca o código do documento nem
 * o código de acesso da farmácia.
 *
 * Cancelada/substituída não cria assunto novo. Se o assunto "Receita pronta"
 * dela já existia, ele fica como está: o contrato da caixa (E1) não tem
 * situação de cancelamento para receita pronta, e inventar uma aqui quebraria
 * a lista do paciente. A receita some da lista da aba (Parte A/D) e a nova,
 * quando houver, cria o assunto dela.
 */
export const idAssuntoReceitaPronta = (documento_id: string) => `receita-pronta-${documento_id}`;

const PRONTOS: Estado[] = ["assinado", "entregue", "dispensado"];

export type AvisoReceitaPronta =
  | { avisado: true; slug: string; assunto_id: string }
  | { avisado: false; motivo: "documento_nao_encontrado" | "nao_e_receita" | "nao_emitida" | "sem_slug" | "sem_caixa" };

/**
 * Avisa a caixa do paciente que a receita está pronta. Devolve sem avisar
 * quando não é receita emitida dele; lança quando a caixa falha, para o
 * workflow tentar de novo sem tocar no documento.
 */
export async function avisarReceitaPronta(env: Pick<Env, "DB" | "WSK">, documento_id: string): Promise<AvisoReceitaPronta> {
  const d = await env.DB.prepare(
    `SELECT d.tipo, d.estado, p.externo_id AS slug
       FROM documentos d JOIN pacientes p ON p.id = d.paciente_id AND p.medico_id = d.medico_id
      WHERE d.id = ?`,
  ).bind(documento_id).first<{ tipo: TipoDocumento; estado: Estado; slug: string | null }>();
  if (!d) return { avisado: false, motivo: "documento_nao_encontrado" };
  if (!RECEITAS.includes(d.tipo)) return { avisado: false, motivo: "nao_e_receita" };
  if (!PRONTOS.includes(d.estado)) return { avisado: false, motivo: "nao_emitida" };
  if (!d.slug) return { avisado: false, motivo: "sem_slug" };
  if (!env.WSK) return { avisado: false, motivo: "sem_caixa" };
  const assunto_id = idAssuntoReceitaPronta(documento_id);
  await env.WSK.receitaPronta(d.slug, {
    id: assunto_id,
    referencia: documento_id,
    texto: `Sua ${NOME_TIPO[d.tipo].toLowerCase()} está pronta. Veja na aba Apotheca.`,
  });
  return { avisado: true, slug: d.slug, assunto_id };
}
