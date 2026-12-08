import type { Prescritor } from "../dominio/tipos";
import { sha256Hex } from "./eventos";

export interface LinhaMedico {
  id: string; cpf: string; nome: string; conselho: string; uf: string; numero: string; rqe: string | null; especialidade: string | null;
  email: string | null; locais_json: string; chave_hash: string | null; tratamento?: string | null;
}
export const idMedico = (conselho: string, uf: string, numero: string) => `${conselho.toUpperCase()}-${uf.toUpperCase()}-${numero.replace(/\D/g, "")}`;

export async function obterMedico(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM medicos WHERE id = ?").bind(id).first<LinhaMedico>();
}

export function prescritor(m: LinhaMedico, local = 0): Prescritor {
  const locais = JSON.parse(m.locais_json || "[]") as Prescritor["local"][];
  return {
    id: m.id, cpf: m.cpf, nome: m.nome, conselho: m.conselho, uf: m.uf, numero: m.numero,
    rqe: m.rqe ?? undefined, especialidade: m.especialidade ?? undefined, tratamento: m.tratamento ?? undefined, local: locais[local] ?? locais[0] ?? { endereco: "" },
  };
}

/** Chave de acesso do médico: guardada só como hash. */
export async function conferirChave(db: D1Database, id: string, chave: string): Promise<boolean> {
  const m = await obterMedico(db, id);
  return !!m?.chave_hash && m.chave_hash === (await sha256Hex(`apotheca:${chave}`));
}
export async function hashChave(chave: string) { return sha256Hex(`apotheca:${chave}`); }

export async function cadastrarMedico(db: D1Database, m: Omit<LinhaMedico, "id" | "chave_hash" | "locais_json"> & { locais: Prescritor["local"][]; chave?: string }) {
  const id = idMedico(m.conselho, m.uf, m.numero);
  await db.prepare(
    `INSERT INTO medicos (id, cpf, nome, conselho, uf, numero, rqe, especialidade, email, locais_json, chave_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, rqe=excluded.rqe, especialidade=excluded.especialidade, email=excluded.email,
       locais_json=excluded.locais_json, chave_hash=coalesce(excluded.chave_hash, medicos.chave_hash)`)
    .bind(id, m.cpf.replace(/\D/g, ""), m.nome, m.conselho.toUpperCase(), m.uf.toUpperCase(), m.numero.replace(/\D/g, ""), m.rqe ?? null, m.especialidade ?? null,
      m.email ?? null, JSON.stringify(m.locais), m.chave ? await hashChave(m.chave) : null).run();
  return id;
}
