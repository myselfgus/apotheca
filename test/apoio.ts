import type { Registro } from "../src/dominio/tipos";
export const prescritor = { id: "CRM-SP-123456", cpf: "52998224725", nome: "Dra. Teste Silva", conselho: "CRM", uf: "SP", numero: "123456", especialidade: "Psiquiatria", local: { nome: "Consultório", endereco: "Rua A, 100 — Jundiaí/SP", cnes: "1234567" } };
export const paciente = { id: "pac_1", nome: "Maria de Souza", cpf: "11144477735", nascimento: "1990-05-10", sexo: "F", endereco: { logradouro: "Rua B", numero: "20", bairro: "Centro", cidade: "Jundiaí", uf: "SP", cep: "13200-000" } };
export function registro(extra: Partial<Registro>): Registro {
  return { documento_id: "doc_1", codigo: "ABCDEFGHJK", tipo: "RECEITA_SIMPLES", pedido_id: "ped_1", prescritor, paciente, emitido_em: "2026-12-07T13:00:00.000Z", ...extra } as Registro;
}
export async function semearMedico(db: D1Database) {
  await db.prepare("INSERT OR IGNORE INTO medicos (id, cpf, nome, conselho, uf, numero, locais_json) VALUES (?,?,?,?,?,?,?)")
    .bind("CRM-SP-123456", "52998224725", "Dra. Teste Silva", "CRM", "SP", "123456", JSON.stringify([prescritor.local])).run();
  await db.prepare("INSERT OR IGNORE INTO pacientes (id, medico_id, cpf, nome) VALUES ('pac_1','CRM-SP-123456','11144477735','Maria de Souza')").run();
  await db.prepare("INSERT OR IGNORE INTO pedidos (id, medico_id, paciente_id, origem, texto, chave_idempotencia) VALUES ('ped_1','CRM-SP-123456','pac_1','rpc','x','chave-1')").run();
}
