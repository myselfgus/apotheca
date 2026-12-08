/** Decisões de resposta fixa com o Clef (Workers AI). */
export type PerguntaClef =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };

export type RespostaClef =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: "score"; score: number; probabilities: Record<string, number>; confidence: number };

export async function clef(ai: Ai, state: unknown, questions: Record<string, PerguntaClef>, modelo: "clef" | "clef-flash" = "clef") {
  const r = (await (ai as any).run(`@cf/cloudflare/${modelo}`, { model: modelo, state, questions })) as { answers: Record<string, RespostaClef> };
  return r.answers;
}
