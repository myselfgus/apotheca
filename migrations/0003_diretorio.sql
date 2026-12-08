-- Diretório de cada médico no Apotheca: o que antes ficava no estado do MedicoAgent (certificado, autorização de
-- assinatura, acesso ao SNCR, pedidos de entrada em andamento e documentos esperando). O agente do médico é o DoctorAgent.
CREATE TABLE diretorio (
  medico_id TEXT PRIMARY KEY REFERENCES medicos(id),
  a1_cifrado TEXT,                 -- chave e cadeia do A1, AES-GCM com a chave do Secrets Store
  a1_titular_json TEXT,
  psc_cifrado TEXT,                -- autorização de assinatura em nuvem
  psc_expira_em INTEGER,
  sncr_cifrado TEXT,               -- acesso ao SNCR
  sncr_expira_em INTEGER,
  sncr_renovacao TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Entradas no gov.br/SNCR e autorizações no PSC em andamento (valem 30 minutos).
CREATE TABLE diretorio_fluxos (
  nonce TEXT PRIMARY KEY,
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('sncr','psc')),
  verifier TEXT,
  criado INTEGER NOT NULL
);

-- Documentos parados esperando o médico (numeração ou assinatura).
CREATE TABLE diretorio_esperando (
  medico_id TEXT NOT NULL REFERENCES medicos(id),
  documento_id TEXT NOT NULL,
  motivo TEXT NOT NULL CHECK (motivo IN ('sncr','assinatura')),
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (documento_id, motivo)
);
CREATE INDEX diretorio_esperando_medico ON diretorio_esperando(medico_id, motivo);
