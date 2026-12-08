/** Registro de eventos só-acréscimo, encadeado por hash. */
export async function sha256Hex(texto: string | Uint8Array): Promise<string> {
  const bytes = typeof texto === "string" ? new TextEncoder().encode(texto) : texto;
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function canonico(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(",")}}`;
}

export interface NovoEvento { documento_id: string; quem: string; tipo: string; dados?: unknown }

export async function registrarEvento(db: D1Database, ev: NovoEvento): Promise<{ id: number; hash: string }> {
  const ultimo = await db
    .prepare("SELECT hash FROM eventos WHERE documento_id = ? ORDER BY id DESC LIMIT 1")
    .bind(ev.documento_id).first<{ hash: string }>();
  const anterior = ultimo?.hash ?? null;
  const dados = canonico(ev.dados ?? {});
  const hash = await sha256Hex(`${anterior ?? ""}|${ev.documento_id}|${ev.quem}|${ev.tipo}|${dados}`);
  const r = await db
    .prepare("INSERT INTO eventos (documento_id, quem, tipo, dados_json, hash_anterior, hash) VALUES (?,?,?,?,?,?) RETURNING id")
    .bind(ev.documento_id, ev.quem, ev.tipo, dados, anterior, hash).first<{ id: number }>();
  return { id: r!.id, hash };
}

export async function cadeiaValida(db: D1Database, documento_id: string): Promise<boolean> {
  const { results } = await db
    .prepare("SELECT documento_id, quem, tipo, dados_json, hash_anterior, hash FROM eventos WHERE documento_id = ? ORDER BY id")
    .bind(documento_id).all<{ documento_id: string; quem: string; tipo: string; dados_json: string; hash_anterior: string | null; hash: string }>();
  let anterior: string | null = null;
  for (const e of results) {
    if (e.hash_anterior !== anterior) return false;
    const h = await sha256Hex(`${anterior ?? ""}|${e.documento_id}|${e.quem}|${e.tipo}|${e.dados_json}`);
    if (h !== e.hash) return false;
    anterior = e.hash;
  }
  return true;
}
