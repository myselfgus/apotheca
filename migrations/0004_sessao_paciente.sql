-- Parte C: sessão longa própria do paciente na Apotheca (apotheca.exemplo.org).
-- No banco fica só o hash do token do cookie; user_id e slugs vêm da troca do código
-- de uso único com o dr-clientes (login único), nunca do navegador.
CREATE TABLE IF NOT EXISTS paciente_sessoes (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  slugs_json TEXT NOT NULL,
  criado_em INTEGER NOT NULL,
  expira_em INTEGER NOT NULL,
  ultimo_uso_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS paciente_sessoes_usuario ON paciente_sessoes(user_id);
CREATE INDEX IF NOT EXISTS paciente_sessoes_expira ON paciente_sessoes(expira_em);
