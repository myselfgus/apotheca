import type { Env } from "../env";
import type { TipoDocumento } from "../dominio/tipos";
import { clef } from "./clef";

/** Abaixo disso a escolha do Clef não é usada e vale o que já havia. */
const CONFIANCA = 0.6;

/** Documentos sem medicamento: o que cada um é, para o Clef escolher. */
const SEM_MEDICAMENTO: Record<string, string> = {
  ATESTADO_AFASTAMENTO: "atestado de afastamento do trabalho ou da escola por alguns dias",
  ATESTADO_ACOMPANHAMENTO: "atestado para quem acompanhou o paciente no atendimento",
  ATESTADO_SAUDE: "atestado de saúde ou de aptidão (atividade física, trabalho, viagem)",
  DECLARACAO_COMPARECIMENTO: "declaração de que o paciente compareceu ao atendimento num dia e horário",
  SOLICITACAO_EXAMES: "pedido de exames",
  ENCAMINHAMENTO: "encaminhamento para outro médico, especialidade ou serviço",
  RELATORIO_CIRCUNSTANCIADO: "relatório médico que descreve o caso e o tratamento",
  RELATORIO_ESPECIALIZADO: "relatório especializado para perícia, INSS, escola ou outro órgão",
  LAUDO: "laudo com diagnóstico para benefício, isenção ou processo",
  PARECER: "parecer técnico que responde a uma pergunta de outro profissional",
};

const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

/** Data de hoje em São Paulo (AAAA-MM-DD). */
export function hojeSaoPaulo(agora: Date = new Date()) {
  return agora.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

export const ehData = (s?: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Horário em HH:MM ("14h" → "14:00", "15h30" → "15:30", "9:05:00" → "09:05"). O que não for horário volta como veio. */
export function hora(s?: string | null): string | undefined {
  const t = (s ?? "").trim();
  if (!t) return undefined;
  const m = t.toLowerCase().match(/^(\d{1,2})(?:\s*(?:h|hs|horas?|:)\s*(\d{2})?)?(?::\d{2})?\s*(?:min)?$/);
  if (!m) return t;
  const h = Number(m[1]), mi = Number(m[2] ?? 0);
  if (h > 23 || mi > 59) return t;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

/** Tipo de um documento do pedido que não tem medicamento. undefined quando o Clef não tem confiança. */
export async function tipoDoDocumento(env: Env, pedido: string, documento: unknown): Promise<TipoDocumento | undefined> {
  const a = await clef(env.AI, { pedido, documento }, {
    tipo: { type: "choice", instructions: "Que tipo de documento é este, dentro do pedido do médico?", criteria: SEM_MEDICAMENTO },
  });
  const r = a.tipo as { choice?: string; confidence?: number } | undefined;
  return r?.choice && (r.confidence ?? 0) >= CONFIANCA && r.choice in SEM_MEDICAMENTO ? (r.choice as TipoDocumento) : undefined;
}

/** Dia do comparecimento entre hoje e os 13 dias antes. undefined quando o texto não diz ou o Clef não tem confiança. */
export async function dataDoComparecimento(env: Env, texto: string, hoje: string): Promise<string | undefined> {
  const criteria: Record<string, string> = {};
  for (let i = 0; i < 14; i++) {
    const d = new Date(`${hoje}T12:00:00-03:00`);
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    criteria[iso] = `${i === 0 ? "hoje, " : i === 1 ? "ontem, " : ""}${DIAS[d.getUTCDay()]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  }
  criteria.nenhum = "o texto não diz o dia";
  const a = await clef(env.AI, { hoje, texto }, {
    data: { type: "choice", instructions: "Em que dia o paciente compareceu ao atendimento?", criteria },
  });
  const r = a.data as { choice?: string; confidence?: number } | undefined;
  return r?.choice && r.choice !== "nenhum" && (r.confidence ?? 0) >= CONFIANCA && ehData(r.choice) ? r.choice : undefined;
}
