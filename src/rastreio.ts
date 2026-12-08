import { tracing } from "cloudflare:workers";

/**
 * Span com nome próprio no tracing da Cloudflare (observability.traces). Aparece no painel do Worker junto com os
 * spans automáticos (fetch, D1, R2, KV, Durable Objects, RPC). Atributos só com identificadores: nada de nome, CPF
 * ou conteúdo de documento.
 */
export function rastrear<T>(nome: string, atributos: Record<string, string | number | boolean | undefined | null>, fn: () => T): T {
  const t = tracing as { enterSpan?: (n: string, cb: (s: { setAttribute(k: string, v: string | number | boolean): unknown }) => T) => T } | undefined;
  if (!t?.enterSpan) return fn();
  return t.enterSpan(nome, (span) => {
    for (const [k, v] of Object.entries(atributos)) if (v !== undefined && v !== null) span.setAttribute(k, v);
    return fn();
  });
}

/** Marca um atributo no span ativo (ex.: o estado final de um pedido). */
export function marcar(atributos: Record<string, string | number | boolean | undefined | null>) {
  const s = (tracing as { getActiveSpan?: () => { setAttribute(k: string, v: string | number | boolean): unknown } | undefined } | undefined)?.getActiveSpan?.();
  if (!s) return;
  for (const [k, v] of Object.entries(atributos)) if (v !== undefined && v !== null) s.setAttribute(k, v);
}
