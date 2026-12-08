import type { Env } from "../env";
import type { DadosPaciente } from "../dados/pacientes";
import { porCpf } from "../dados/pacientes";

/**
 * Memória do Apotheca (Agent Memory da Cloudflare, namespace "apotheca"). Dois perfis:
 * - médico: como ele costuma prescrever (apresentações, quantidades, convenções);
 * - paciente (por médico): o que foi pedido e emitido para ele e as decisões tomadas.
 * Nada de CPF nem de segredo vai para a memória.
 */
/** Nome de perfil: o Agent Memory aceita só letras minúsculas, números e hífen. */
const nome = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 100);
export const perfilMedico = (medico_id: string) => nome(`medico-${medico_id}`);

export async function perfilPaciente(env: Env, medico_id: string, d: Pick<DadosPaciente, "externo_id" | "cpf"> | null | undefined) {
  if (!d) return null;
  if (d.externo_id) return nome(`paciente-${medico_id}-${d.externo_id}`);
  if (d.cpf) { const l = await porCpf(env.DB, medico_id, d.cpf); if (l) return nome(`paciente-${medico_id}-${l.id}`); }
  return null;
}

/** Tira CPF e sequências longas de dígitos antes de guardar. */
export const semDocumentos = (t: string) => t.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[documento]").replace(/\b\d{11,}\b/g, "[documento]");

async function sessao(chave: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(chave)));
  return `pedido-${[...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function lembrar(env: Env, perfil: string, pergunta: string) {
  if (!env.MEMORIA) return { resposta: "", indisponivel: true };
  try {
    const p = await env.MEMORIA.getProfile(perfil);
    const r = await p.recall(pergunta.slice(0, 900), { thinkingLevel: "low", responseLength: "short" });
    return { resposta: r.answer, encontrados: r.count };
  } catch (e) {
    // Perfil ainda sem nada guardado, ou memória fora do ar: segue sem memória.
    console.warn("memoria.recall", perfil, String((e as Error)?.message ?? e).slice(0, 300));
    return { resposta: "", encontrados: 0 };
  }
}

/** Guarda o pedido e o que saiu dele nos perfis do médico e do paciente (idempotente pela chave do pedido). */
export async function guardarPedido(env: Env, perfis: string[], chave: string, pedido: string, resultado: string) {
  if (!env.MEMORIA) return;
  const sessionId = await sessao(chave);
  const mensagens = [
    { role: "user" as const, content: semDocumentos(`Pedido do médico ao Apotheca: ${pedido}`).slice(0, 30_000) },
    { role: "assistant" as const, content: semDocumentos(resultado).slice(0, 30_000) },
  ];
  for (const perfil of perfis) await (await env.MEMORIA.getProfile(perfil)).ingest(mensagens, { sessionId }).catch(() => undefined);
}
