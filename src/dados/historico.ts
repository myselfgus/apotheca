/** Histórico do paciente com o médico, direto do banco do Apotheca (documentos e últimas posologias). */
export async function historico(db: D1Database, medico_id: string, cpf: string, limite = 50) {
  const r = await db.prepare(
    `SELECT d.id, d.tipo, d.estado, d.codigo, d.numero_sncr, d.criado_em,
            (SELECT group_concat(descricao, ' | ') FROM documento_itens WHERE documento_id = d.id) itens
     FROM documentos d JOIN pacientes p ON p.id = d.paciente_id
     WHERE p.medico_id = ? AND p.cpf = ? ORDER BY d.criado_em DESC LIMIT ?`).bind(medico_id, cpf.replace(/\D/g, ""), limite).all();
  return r.results;
}

export async function medicamentosEmUso(db: D1Database, medico_id: string, cpf: string) {
  const r = await db.prepare(
    `SELECT di.descricao, di.dose, di.frequencia, di.quantidade, max(d.criado_em) ultima
     FROM documento_itens di JOIN documentos d ON d.id = di.documento_id JOIN pacientes p ON p.id = d.paciente_id
     WHERE p.medico_id = ? AND p.cpf = ? AND d.estado IN ('assinado','entregue','dispensado')
     GROUP BY coalesce(di.ingrediente_id, di.descricao) ORDER BY ultima DESC`).bind(medico_id, cpf.replace(/\D/g, "")).all();
  return r.results;
}
