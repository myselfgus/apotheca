/**
 * Decisões de resposta fixa.
 * Modelo padrão: Gemini Decision 2 (gemini-decision-2) na Vertex, projeto definido-na-implantacao, local global,
 * pelo AI Gateway "novo" (provedor google-vertex-ai, chave da Vertex guardada no gateway).
 * Se a chamada falhar, decide o Clef 2 (Workers AI). As perguntas e as respostas têm o mesmo formato nos dois.
 */
export type PerguntaClef =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };

export type RespostaClef =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: "score"; score: number; probabilities: Record<string, number>; confidence: number };

/** clef-2 é a reserva padrão (o mais preciso); clef e clef-flash ficam para quem pedir. */
export type ModeloClef = "clef-2" | "clef" | "clef-flash";

export const DECISAO_MODELO = "gemini-decision-2";
const DECISAO_GATEWAY = "novo";
const DECISAO_ENDPOINT = "v1/projects/definido-na-implantacao/locations/global/decisions";

async function gemini(ai: Ai, state: unknown, questions: Record<string, PerguntaClef>): Promise<Record<string, RespostaClef>> {
  const r = (await (ai as any).gateway(DECISAO_GATEWAY).run({
    provider: "google-vertex-ai",
    endpoint: DECISAO_ENDPOINT,
    headers: { "content-type": "application/json" },
    query: { model: DECISAO_MODELO, input: typeof state === "string" ? state : JSON.stringify(state), questions },
  })) as Response;
  if (!r.ok) throw new Error(`Gemini Decision ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as { answers?: Record<string, RespostaClef> };
  if (!j?.answers) throw new Error("Gemini Decision sem respostas");
  return j.answers;
}

export async function clef(ai: Ai, state: unknown, questions: Record<string, PerguntaClef>, modelo: ModeloClef = "clef-2") {
  if (typeof (ai as any)?.gateway === "function") {
    try {
      return await gemini(ai, state, questions);
    } catch (err) {
      console.error("gemini_decision_failed", err instanceof Error ? err.message : String(err));
    }
  }
  const r = (await (ai as any).run(`@cf/cloudflare/${modelo}`, { model: modelo, state, questions })) as { answers: Record<string, RespostaClef> };
  return r.answers;
}
