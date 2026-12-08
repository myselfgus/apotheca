-- Apotheca — migração inicial (binding DB)
-- Tabelas do domínio: emissoção, numeração SNCR, assinatura e entrega de
-- documentos médicos.

CREATE TABLE medicos (
  id                 TEXT PRIMARY KEY,
  nome               TEXT NOT NULL,
  cpf                TEXT NOT NULL UNIQUE,
  crm                TEXT NOT NULL,
  crm_uf             TEXT NOT NULL,
  cns                TEXT,
  rqe                TEXT,
  especialidade      TEXT,
  email              TEXT,
  -- sessões guardadas só cifradas (Tarefa 9: chave de cifra no secret store)
  sncr_token_cifrado TEXT,
  sncr_token_exp     INTEGER,
  psc_token_cifrado  TEXT,
  psc_token_exp      INTEGER,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE pacientes (
  id                   TEXT PRIMARY KEY,
  nome                 TEXT NOT NULL,
  cpf                  TEXT NOT NULL UNIQUE,
  data_nascimento      TEXT,
  endereco_logradouro  TEXT,
  endereco_numero      TEXT,
  endereco_complemento TEXT,
  endereco_bairro      TEXT,
  endereco_cidade      TEXT,
  endereco_uf          TEXT,
  endereco_cep         TEXT,
  email                TEXT,
  whatsapp             TEXT,
  -- identificação existente no dr-clientes; nunca removida nem opcional
  dr_clientes_id       TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE pedidos (
  id                TEXT PRIMARY KEY,
  medico_id         TEXT NOT NULL REFERENCES medicos(id),
  paciente_id       TEXT NOT NULL REFERENCES pacientes(id),
  texto             TEXT NOT NULL,
  origem            TEXT NOT NULL, -- voz | chat | mcp | a2a
  chave_idempotencia TEXT NOT NULL UNIQUE,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE documentos (
  id                     TEXT PRIMARY KEY,
  -- nenhum documento é assinado sem pedido registrado
  pedido_id              TEXT NOT NULL REFERENCES pedidos(id),
  medico_id              TEXT NOT NULL REFERENCES medicos(id),
  paciente_id            TEXT NOT NULL REFERENCES pacientes(id),
  tipo                   TEXT NOT NULL,
  estado                 TEXT NOT NULL DEFAULT 'rascunho',
  motivo_sistema         TEXT,   -- motivo { sistema, codigo }
  motivo_codigo           TEXT,
  texto                  TEXT,
  numero_sncr            TEXT,
  emitido_em             TEXT,
  pdf_key                TEXT,   -- chave do PDF no R2 (DOCS)
  pdf_hash               TEXT,
  assinatura_key         TEXT,   -- chave do CMS/PAdES no R2 (DOCS)
  assinado_em            TEXT,
  substitui_documento_id TEXT REFERENCES documentos(id),
  recusas                TEXT,   -- JSON: [{ campo, regra, onde_buscar }]
  created_at             TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at             TEXT NOT NULL DEFAULT (datetime('now'))
);

-- numero_sncr único quando não nulo
CREATE UNIQUE INDEX idx_documentos_numero_sncr ON documentos (numero_sncr)
  WHERE numero_sncr IS NOT NULL;

CREATE TABLE documento_itens (
  id              TEXT PRIMARY KEY,
  documento_id    TEXT NOT NULL REFERENCES documentos(id),
  ordem           INTEGER NOT NULL DEFAULT 0,
  apresentacao_id TEXT,   -- apresentação no catálogo (clinical-terminology)
  principio       TEXT NOT NULL,
  produto         TEXT,
  quantidade      TEXT,
  posologia       TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE numeracoes (
  id           TEXT PRIMARY KEY,
  medico_id    TEXT NOT NULL REFERENCES medicos(id),
  tipo         TEXT NOT NULL,
  numero       TEXT NOT NULL,
  estado       TEXT NOT NULL DEFAULT 'livre', -- livre | reservado | usado | inutilizado
  documento_id TEXT REFERENCES documentos(id),
  lote_em      TEXT NOT NULL DEFAULT (datetime('now')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tipo, numero)
);

CREATE TABLE eventos (
  id            TEXT PRIMARY KEY,
  documento_id  TEXT NOT NULL REFERENCES documentos(id),
  quem          TEXT NOT NULL,
  tipo          TEXT NOT NULL,
  dados         TEXT NOT NULL DEFAULT '{}', -- JSON do evento
  hash_anterior TEXT,
  hash          TEXT NOT NULL, -- sha256(hash_anterior + JSON canônico)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- eventos é append-only: sem UPDATE, sem DELETE
CREATE TRIGGER eventos_sem_update
BEFORE UPDATE ON eventos
BEGIN
  SELECT RAISE(ABORT, 'eventos é append-only');
END;

CREATE TRIGGER eventos_sem_delete
BEFORE DELETE ON eventos
BEGIN
  SELECT RAISE(ABORT, 'eventos é append-only');
END;

CREATE TABLE entregas (
  id           TEXT PRIMARY KEY,
  documento_id TEXT NOT NULL REFERENCES documentos(id),
  canal        TEXT NOT NULL,  -- paciente | repm | verificacao
  estado       TEXT NOT NULL DEFAULT 'pendente',
  codigo       TEXT,           -- código da página de verificação (/d/:codigo)
  detalhe      TEXT,          -- JSON (id de mensagem, resposta do REPM, ...)
  enviado_em   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_documentos_pedido   ON documentos (pedido_id);
CREATE INDEX idx_documentos_medico  ON documentos (medico_id, estado);
CREATE INDEX idx_documento_itens_doc ON documento_itens (documento_id);
CREATE INDEX idx_numeracoes_estoque ON numeracoes (medico_id, tipo, estado);
CREATE INDEX idx_eventos_documento  ON eventos (documento_id);
CREATE INDEX idx_entregas_documento ON entregas (documento_id);
