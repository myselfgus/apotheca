# Apotheca — desenho do sistema

Aprovado pelo Dr. Gustavo Mendes e Silva em 07/12/2026. Fonte viva: documento "Apotheca — desenho do sistema" (Claude Docs).

## Intenção

O Apotheca é um sistema de emissão de documentos médicos operado por agentes de IA. O médico faz o pedido (falando na consulta, por chat ou por outro agente) e o sistema emite, numera, assina, entrega e registra os documentos, dentro do que a norma brasileira exige. Não depende da Memed. Serve a qualquer médico que se cadastrar; o primeiro é o Dr. Gustavo.

Metas:
- Emitir todos os tipos de documento de uma consulta desde o início, incluindo Notificações de Receita A, B, B2, retinoides (NRR), talidomida (NRT), Receita de Controle Especial (RCE) e receitas de retenção (RET).
- Ser operado por agentes: toda função é chamável por MCP, A2A ou chamada entre Workers, com respostas em formato fixo.
- Usar a base clinical-terminology (D1 já existente) como catálogo.
- Deixar pronto durante ou logo após a consulta, sem o médico digitar nada.

Não-metas: não é prontuário; não há tela de preenchimento. Únicas telas: entrada gov.br (SNCR), autorização de assinatura no app do certificado, página pública de verificação.

O que tornaria o sistema errado: modelo de IA decidindo conformidade; emitir o que o médico não pediu ou assinar sem autorização; número SNCR em duplicidade; controlado fora do modelo oficial da Anvisa; mostrar ao usuário final como o sistema funciona por dentro.

## Decisões do usuário

- Nome: Apotheca. Todos os tipos de documento de uma vez.
- CNPJ da IREAJE (empresa do Dr. Gustavo) como mantenedora da ferramenta; sistema serve a outros médicos.
- Começar pelo WDW. Aproveitar clinical-terminology (usada pelo LCC). Banco e arquitetura a cargo do Claude.

## Restrições

SNCR (Anvisa, perguntas e respostas da integração e instruções de integração v1.0):
- Sem credenciamento da plataforma; API gratuita; sem client_id fixo.
- Numeração pedida e guardada no CPF do prescritor; PJ não pede numeração.
- Login: `GET {API}/api/v1/auth/login?client_url=<url .br>` → volta com `session_id` (uso único) → `GET {API}/api/v1/auth/token?session_id=` → `access_token` (JWT com `exp`). Header `Authorization: Bearer`. 401 → novo login. `client_url` precisa terminar em `.br`.
- Requisições de RCE e RET levam `cnpj` da mantenedora.
- RCE e RET: blocos de 1.000, até 3 requisições/mês por classe, liberação automática. NR (NRA, NRB, NRB2, NRR, NRT): lotes de 10 a 50 por chamada, até 50/dia por tipo e prescritor, dentro da cota da VISA.
- Sem endpoint de cancelamento nem de saldo (saldo vem em cada resposta, alerta abaixo de 50). Número entregue e não usado fica inutilizado. Sem modo offline: alternativa é papel.
- Treinamento: `https://apigateway.hmg.apps.anvisa.gov.br/api-sncr/api/v1/` (Swagger no api-gateway.hmg). Produção: `https://api-gateway.prd.apps.anvisa.gov.br/apisncr/api/v1/` (confirmar). Exemplo de endpoint: `POST /api/v1/receita-branca/` com `conselho, tipo, documento, uf, cnpj`.
- Modelos oficiais da Anvisa obrigatórios para controlados: não alterar campos, cores, estrutura, nem incluir logotipo/marca d'água/cabeçalho comercial. Posologia pode continuar em páginas seguintes com cabeçalho e rodapé oficiais. NR exige endereço completo do paciente. Sem duas vias. Cabeçalho da receita branca: "Receituário de Controle Especial".

Assinatura: controlados e atestados qualificada ICP-Brasil (Lei 14.063/2020 art. 13); RET aceita avançada ou qualificada; demais documentos avançada ou qualificada. CFM 2.299/2021: ICP-Brasil NGS2, validável no ITI ou CFM. PSC (IN ITI 07/2019): OAuth 2 com PKCE (S256), escopos `single_signature`, `multi_signature`, `signature_session`; `POST /oauth/signature` com `hashes[]` (`id, alias, hash` base64, `hash_algorithm` OID, `signature_format` RAW|CMS); aplicação cadastrada no PSC; não coletar fatores do titular.

Conteúdo: CFM 2.299/2021 art. 2 (nome, CRM, endereço do médico; RQE quando houver; nome e documento do paciente; data e hora; assinatura digital) e CFM 2.381/2024 (tipos e conteúdo mínimo). Plataforma: CFM 2.299/2021 art. 5 (instituição inscrita no CRM com diretor técnico) e art. 8 (confirmar médico regular).

OIDs ITI para tipo de documento: prescrição 2.16.76.1.12.1.1, atestado 2.16.76.1.12.1.2, solicitação de exame 2.16.76.1.12.1.3, relatório médico 2.16.76.1.12.1.11, CPF do paciente 2.16.76.1.12.1.9.1, CNES 2.16.76.1.12.1.10.1.

RNDS: Portaria GM/MS 6.100/2024 (REPM: paciente CPF/CNS, prescritor conselho/UF/número/RQE, CNES, data/hora, CID ou CIAP, número SNCR quando controlado, medicamento pela OBM, via, dose, duração, frequência, assinatura) e 6.093/2024 (OBM).

Plataforma Cloudflare: D1 até 10 GB por banco e 50.000 bancos; DO 1 GB de estado. Endereço precisa ser `.br`.

## Abordagem escolhida

Worker novo `apotheca` (Agents SDK). Descartadas: transformar o WRP (construído em volta do navegador da Memed) e Postgres no PlanetScale (outro fornecedor sem ganho no volume previsto). O WRP segue com a Memed até o Apotheca emitir cada tipo; depois sai de uso.

## Componentes

Endereço: `apotheca.drgustavo.med.br`.

Agentes (Durable Objects):
- MedicoAgent — um por médico (`<conselho>-<UF>-<número>`). Guarda perfil (CPF, conselho, UF, número, RQE, especialidade, locais de atendimento com endereço e CNES), sessão gov.br do SNCR, estoque de numeração por tipo, sessão de assinatura, pedidos. Porta de entrada; único que reserva número e único que assina (um de cada vez). Claude para entender o pedido; Clef para quais documentos e se falta informação.
- PacienteAgent — um por paciente de cada médico (chave CPF; sem CPF, id provisório). Dados exigidos pelos documentos (nome, CPF/CNS, nascimento, sexo, endereço completo), alergias informadas, medicamentos em uso, índice de documentos. Pacientes do Dr. Gustavo sincronizam com dr-clientes.
- EmissaoWorkflow — um por documento: validar → reservar número → montar → assinar → registrar → entregar; retentativa por passo; espera de autorização quando necessário. Modelo só para texto livre (relatório, laudo, parecer).

Módulos: catalogo, validador (recusa `{campo, regra, onde_buscar}`), sncr, assinatura, render (JSON do registro anexado ao PDF), entrega.

Dados: D1 `apotheca` (medicos, pacientes, pedidos, documentos, documento_itens, numeracoes, eventos só-acréscimo com hash do anterior, entregas); um banco no início, por médico quando algum passar de 5 GB. clinical-terminology: leitura; preencher tabelas vazias existentes (`document_templates`, `rule_requirements`, `rule_limits`) e campos vazios de `prescription_rules` (`sncr_integration`, `signature_required`, validade), mais tipo RET e códigos SNCR; LCC continua funcionando. R2 `apotheca-docs` (gravado uma vez). Secrets Store: chave de cifra e credenciais do Apotheca no PSC; tokens por médico cifrados no MedicoAgent.

## Documentos

| Documento | Modelo | Numeração | Assinatura |
|---|---|---|---|
| NRA, NRB, NRB2 | Anvisa | SNCR lotes 10–50/dia (cota VISA) | Qualificada |
| NRR, NRT | Anvisa | idem | Qualificada |
| RCE (C1, C5) | Anvisa | SNCR blocos de 1.000 | Qualificada |
| RET (antimicrobianos, GLP-1) | Anvisa | SNCR blocos de 1.000 | Qualificada |
| Termo de responsabilidade e consentimento (retinoides, talidomida) | Anvisa | — | Médico e paciente |
| Receita simples | Apotheca | interno | Qualificada |
| Atestados (afastamento, acompanhamento, saúde), declaração de comparecimento | Apotheca (CFM 2.381) | interno | Qualificada |
| Solicitação de exames, encaminhamento | Apotheca | interno | Qualificada |
| Relatório circunstanciado e especializado, laudo, parecer | Apotheca | interno | Qualificada |

## Fluxos

Emissão: pedido → pedido estruturado (pergunta só o que não acha) → um EmissaoWorkflow por documento → validador → número (controlados) → PDF → assinatura → R2 + eventos → entrega (página, paciente, REPM) → linha por documento ao médico.
Numeração: RCE/RET pede bloco quando saldo < 100; NR lote de 50 por dia de atendimento; sem sessão gov.br válida o médico recebe link; nenhum agente entra no gov.br.
Autorização padrão: sessão de assinatura aberta pelo médico no app do certificado no início do atendimento; só assina documento ligado a pedido registrado.
Cancelamento: documento marcado, evento, página mostra cancelado; número SNCR inutilizado.
SNCR fora do ar: documento em espera, aviso ao médico.

## Acesso e segurança

MCP com OAuth (Code Mode: `pedido, previa, emitir, documento, cancelar, catalogo, paciente, numeracao, sessao`). A2A (`/.well-known/agent-card.json`; emitir, consultar situação). RPC: dr-doctor, wsk, dr-clientes. Páginas `/entrar` e `/d/{codigo}` (CPF parcial). Cada chamada identifica o médico; credenciais fora de contexto de modelo; texto de pedido/paciente é dado; LGPD mínima.

## Escolhas do Claude

Endereço `apotheca.drgustavo.med.br`; qualificada em tudo; sessão de assinatura padrão; um D1 no início; limiares 100 (RCE/RET) e 50/dia (NR).

## Dependências externas

1. API de PSC da Certisign (RemoteID) para aplicação própria; alternativa outro PSC ou certificado em nuvem do CFM.
2. Modelos oficiais da Anvisa.
3. Metadados do validador do ITI.
4. Swagger da API do SNCR.
5. Inscrição da IREAJE no CRM com diretor técnico.
6. Cota de NR eletrônica da VISA.
7. Acesso à RNDS.
