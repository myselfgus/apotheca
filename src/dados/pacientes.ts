import type { Env } from "../env";
import type { Endereco, PacienteRegistro } from "../dominio/tipos";
import { novoId } from "./documentos";

export interface LinhaPaciente {
  id: string; medico_id: string; cpf: string | null; cns: string | null; nome: string; nascimento: string | null; sexo: string | null;
  endereco_json: string | null; email: string | null; telefone: string | null; externo_id: string | null;
}

export const paraRegistro = (p: LinhaPaciente): PacienteRegistro => ({
  id: p.id, nome: p.nome, cpf: p.cpf ?? undefined, cns: p.cns ?? undefined, nascimento: p.nascimento ?? undefined,
  sexo: p.sexo ?? undefined, endereco: p.endereco_json ? (JSON.parse(p.endereco_json) as Endereco) : undefined,
});

const soDigitos = (s?: string | null) => (s ?? "").replace(/\D/g, "");

export async function porCpf(db: D1Database, medico_id: string, cpf: string) {
  return db.prepare("SELECT * FROM pacientes WHERE medico_id = ? AND cpf = ?").bind(medico_id, soDigitos(cpf)).first<LinhaPaciente>();
}
export async function porId(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM pacientes WHERE id = ?").bind(id).first<LinhaPaciente>();
}
export async function porNome(db: D1Database, medico_id: string, nome: string) {
  const r = await db.prepare("SELECT * FROM pacientes WHERE medico_id = ? AND nome LIKE ? COLLATE NOCASE LIMIT 5").bind(medico_id, `%${nome.trim()}%`).all<LinhaPaciente>();
  return r.results;
}

export interface DadosPaciente {
  nome: string; cpf?: string; cns?: string; nascimento?: string; sexo?: string; endereco?: Endereco; email?: string; telefone?: string; externo_id?: string;
}

/** Cria ou completa o paciente do médico; campos já preenchidos só mudam quando um novo valor chega. */
export async function gravar(db: D1Database, medico_id: string, d: DadosPaciente): Promise<LinhaPaciente> {
  const cpf = soDigitos(d.cpf) || null;
  const atual = cpf ? await porCpf(db, medico_id, cpf) : null;
  const id = atual?.id ?? novoId("pac");
  const endereco = d.endereco?.logradouro ? JSON.stringify(d.endereco) : atual?.endereco_json ?? null;
  await db.prepare(
    `INSERT INTO pacientes (id, medico_id, cpf, cns, nome, nascimento, sexo, endereco_json, email, telefone, externo_id)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
     ON CONFLICT(id) DO UPDATE SET cns = coalesce(?4, cns), nome = ?5, nascimento = coalesce(?6, nascimento), sexo = coalesce(?7, sexo),
       endereco_json = coalesce(?8, endereco_json), email = coalesce(?9, email), telefone = coalesce(?10, telefone), externo_id = coalesce(?11, externo_id)`)
    .bind(id, medico_id, cpf, d.cns ?? null, d.nome, d.nascimento ?? null, d.sexo ?? null, endereco, d.email ?? null, d.telefone ?? null, d.externo_id ?? null).run();
  return (await porId(db, id))!;
}

/** Busca no cadastro do consultório (dr-clientes) quando o médico tem esse cadastro ligado. */
export async function buscarNoConsultorio(env: Env, termo: string, medico_id: string): Promise<DadosPaciente | null> {
  // O cadastro do consultório é de um médico só: os outros médicos nunca consultam esses pacientes.
  if (!env.DR_CLIENTES || !env.DR_CLIENTES_MEDICO || env.DR_CLIENTES_MEDICO !== medico_id) return null;
  const achados = await env.DR_CLIENTES.search(termo);
  const digitos = soDigitos(termo);
  const um = achados.length === 1 ? achados[0] : achados.find((a) => digitos.length === 11 && soDigitos(a.cpf) === digitos);
  if (!um) return null;
  const c = await env.DR_CLIENTES.get(um.user_id);
  if (!c) return null;
  const sexo = c.sexo ? (/^f/i.test(c.sexo) ? "F" : /^m/i.test(c.sexo) ? "M" : c.sexo) : undefined;
  return {
    nome: c.nome, cpf: c.cpf ?? undefined, nascimento: c.nascimento ?? undefined, sexo, email: c.email || undefined, telefone: c.whatsapp || undefined,
    externo_id: c.slug,
    endereco: c.logradouro ? { logradouro: c.logradouro, numero: c.numero ?? "", complemento: c.complemento || undefined, bairro: c.bairro || undefined, cidade: c.cidade ?? "", uf: c.uf ?? "", cep: c.cep || undefined } : undefined,
  };
}
