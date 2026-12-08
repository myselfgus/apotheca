-- Apotheca: documentos, pedidos, numeração SNCR e registro de eventos.
CREATE TABLE medicos (
  id TEXT PRIMARY KEY,                -- <conselho>-<UF>-<numero>, ex.: CRM-SP-123456
  cpf TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  conselho TEXT NOT NULL,
  uf TEXT NOT NULL,
  numero TEXT NOT NULL,
  rqe TEXT,
  especialidade TEXT,
  email TEXT,
  locais_json TEXT NOT NULL DEFAULT '[]', -- [{nome, endereco, cnes, telefone}]
  chave_hash TEXT,                       -- hash da chave de acesso
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE pacientes (
  id TEXT PRIMARY KEY,
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  cpf TEXT,
  cns TEXT,
  nome TEXT NOT NULL,
  nascimento TEXT,
  sexo TEXT,
  endereco_json TEXT,                    -- {logradouro, numero, complemento, bairro, cidade, uf, cep}
  email TEXT,
  telefone TEXT,
  externo_id TEXT,                       -- id no sistema de origem (ex.: slug do dr-clientes)
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (medico_id, cpf)
);

CREATE TABLE pedidos (
  id TEXT PRIMARY KEY,
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  paciente_id TEXT REFERENCES pacientes(id),
  origem TEXT NOT NULL CHECK (origem IN ('voz','chat','mcp','a2a','rpc')),
  texto TEXT NOT NULL,
  chave_idempotencia TEXT NOT NULL UNIQUE,
  estruturado_json TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE documentos (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,           -- código público de verificação
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  paciente_id TEXT NOT NULL REFERENCES pacientes(id),
  pedido_id TEXT NOT NULL REFERENCES pedidos(id),
  tipo TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'rascunho',
  registro_json TEXT NOT NULL,
  numero_sncr TEXT UNIQUE,
  pdf_key TEXT,
  substitui_id TEXT REFERENCES documentos(id),
  recusas_json TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX documentos_medico ON documentos(medico_id, criado_em);
CREATE INDEX documentos_paciente ON documentos(paciente_id, criado_em);

CREATE TABLE documento_itens (
  id TEXT PRIMARY KEY,
  documento_id TEXT NOT NULL REFERENCES documentos(id),
  ordem INTEGER NOT NULL,
  apresentacao_id TEXT,
  ingrediente_id TEXT,
  descricao TEXT NOT NULL,
  lista_344 TEXT,
  via TEXT,
  dose TEXT,
  frequencia TEXT,
  duracao_dias INTEGER,
  quantidade TEXT,
  instrucoes TEXT
);

CREATE TABLE numeracoes (
  id TEXT PRIMARY KEY,
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  tipo TEXT NOT NULL,
  numero TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'livre' CHECK (estado IN ('livre','reservado','usado','inutilizado')),
  documento_id TEXT REFERENCES documentos(id),
  recebido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tipo, numero)
);
CREATE INDEX numeracoes_livres ON numeracoes(medico_id, tipo, estado, numero);

CREATE TABLE eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id TEXT NOT NULL,
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  quem TEXT NOT NULL,
  tipo TEXT NOT NULL,
  dados_json TEXT NOT NULL DEFAULT '{}',
  hash_anterior TEXT,
  hash TEXT NOT NULL
);
CREATE INDEX eventos_documento ON eventos(documento_id, id);
CREATE TRIGGER eventos_sem_update BEFORE UPDATE ON eventos BEGIN SELECT RAISE(ABORT, 'eventos: só acréscimo'); END;
CREATE TRIGGER eventos_sem_delete BEFORE DELETE ON eventos BEGIN SELECT RAISE(ABORT, 'eventos: só acréscimo'); END;

CREATE TABLE entregas (
  id TEXT PRIMARY KEY,
  documento_id TEXT NOT NULL REFERENCES documentos(id),
  canal TEXT NOT NULL,
  destino TEXT,
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resultado TEXT NOT NULL
);

-- Correções locais à classificação de receita de retenção (antimicrobianos RDC 471/2021, agonistas GLP-1).
CREATE TABLE regras_ret (
  ingrediente_norm TEXT PRIMARY KEY,
  incluir INTEGER NOT NULL,              -- 1 força RET, 0 exclui
  fonte TEXT NOT NULL
);
