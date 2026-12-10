<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/voither-fina-escuro.svg">
    <img src="docs/marca/voither-fina.svg" alt="Voither" width="240">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/apotheca-logo-escuro.svg">
    <img src="docs/marca/apotheca-logo.svg" alt="Voither Apotheca" width="340">
  </picture>
</p>

<h1 align="center">Voither Apotheca · documentos médicos emitidos por agentes</h1>

<p align="center">
  <img alt="Em produção" src="https://img.shields.io/badge/status-em%20produ%C3%A7%C3%A3o-AB7306?style=flat-square">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20Agents%20SDK-AB7306?style=flat-square">
  <img alt="ICP-Brasil" src="https://img.shields.io/badge/assinatura-ICP--Brasil-AB7306?style=flat-square">
  <img alt="SNCR Anvisa" src="https://img.shields.io/badge/numera%C3%A7%C3%A3o-SNCR%20%C2%B7%20Anvisa-AB7306?style=flat-square">
  <img alt="Todos os direitos reservados" src="https://img.shields.io/badge/licen%C3%A7a-todos%20os%20direitos%20reservados-AB7306?style=flat-square">
</p>

<p align="center">
  <a href="https://apotheca.voither.com">apotheca.voither.com</a> ·
  <a href="#licença-e-uso">Licença e uso</a>
</p>

---

O **Apotheca** emite documentos médicos a partir do pedido do médico, do jeito que ele fala: *"sertralina 50 mg, um de manhã, 60 dias, para a Maria"*. O sistema completa o que falta com o cadastro do paciente, o catálogo de medicamentos e as receitas anteriores. Depois confere tudo pelas normas brasileiras, pede a numeração da Anvisa quando o medicamento é controlado, monta o PDF, assina com o certificado ICP-Brasil do médico, entrega ao paciente e registra cada passo.

Não há tela de preenchimento. O médico pede numa conversa, por voz ou por outro agente, e recebe os documentos prontos, com link e código de acesso.

> [!IMPORTANT]
> Este repositório é público **só para leitura**. O código não é de uso livre: não pode ser copiado, adaptado, integrado em outro sistema nem redistribuído. Contribuições não são aceitas. Veja [Licença e uso](#licença-e-uso).

## Sumário

- [Na Voither](#na-voither)
- [O que o Apotheca emite](#o-que-o-apotheca-emite)
- [Como um pedido vira documento](#como-um-pedido-vira-documento)
- [Arquitetura](#arquitetura)
- [Agentes](#agentes)
- [Emissão: o workflow](#emissão-o-workflow)
- [Ciclo de vida de um documento](#ciclo-de-vida-de-um-documento)
- [Regras conferidas antes de emitir](#regras-conferidas-antes-de-emitir)
- [Numeração SNCR (Anvisa)](#numeração-sncr-anvisa)
- [Assinatura digital](#assinatura-digital)
- [O documento](#o-documento)
- [Verificação pública](#verificação-pública)
- [Pontos de acesso](#pontos-de-acesso)
- [Dados](#dados)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Identidade visual](#identidade-visual)
- [Recursos e dados](#recursos-e-dados)
- [Tecnologia](#tecnologia)
- [Comandos](#comandos)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Normas de referência](#normas-de-referência)
- [Sobre este repositório](#sobre-este-repositório)
- [Licença e uso](#licença-e-uso)

## Na Voither

A **Voither** é a plataforma. Cada módulo dela tem um nome, um ícone e uma cor. Este repositório é o **Voither Apotheca** (Worker `apotheca`).

| | Módulo | Papel | Cor | Código público |
|---|---|---|---|---|
| <img src="docs/marca/praticien.svg" alt="" height="22"> | Voither Praticien | médico | esmeralda `#00764F` | [StagePraticien](https://github.com/myselfgus/StagePraticien) |
| <img src="docs/marca/utente.svg" alt="" height="22"> | Voither Utente | paciente | safira `#3A58C3` | [WorkerPatientAgent](https://github.com/myselfgus/WorkerPatientAgent) |
| <img src="docs/marca/kalender.svg" alt="" height="22"> | Voither Kalender | agenda | água-marinha `#008399` | [StageSchedular](https://github.com/myselfgus/StageSchedular) |
| <img src="docs/marca/ambiance.svg" alt="" height="22"> | Voither Ambiance | consulta | rubi `#AF283D` | [StageAmbiance](https://github.com/myselfgus/StageAmbiance), [WorkerScribeMeetings](https://github.com/myselfgus/WorkerScribeMeetings) |
| <img src="docs/marca/sema.svg" alt="" height="22"> | Voither Sema | linguagem | ametista `#7945AB` | [StageSemiolex](https://github.com/myselfgus/StageSemiolex) |
| <img src="docs/marca/apotheca.svg" alt="" height="22"> | **Voither Apotheca** | prescrição | topázio `#AB7306` | [apotheca](https://github.com/myselfgus/apotheca) |
| <img src="docs/marca/ward.svg" alt="" height="22"> | Voither Ward | gestão | cornalina `#B64E10` | — |
| <img src="docs/marca/polypress.svg" alt="" height="22"> | Voither Polypress | mídia | turmalina `#A8347F` | [WorkerMultimodalMedia](https://github.com/myselfgus/WorkerMultimodalMedia) |

Infraestrutura comum aos módulos: [WorkerDevelopWorker](https://github.com/myselfgus/WorkerDevelopWorker), [UsersAccessEntrance](https://github.com/myselfgus/UsersAccessEntrance), [TrainingNewTrainees](https://github.com/myselfgus/TrainingNewTrainees), [LinguisticClinicalCorpus](https://github.com/myselfgus/LinguisticClinicalCorpus), [StageRTT](https://github.com/myselfgus/StageRTT), [StageMCP](https://github.com/myselfgus/StageMCP).

### Com quem este serviço conversa

```mermaid
flowchart LR
  n_apotheca(["Voither Apotheca<br/>apotheca"]):::apotheca
  n_dr_clientes["Voither Utente<br/>dr-clientes"]:::utente
  n_wsk["PatientAgent<br/>wsk"]:::utente
  n_dr_doctor["Voither Praticien<br/>dr-doctor"]:::praticien
  n_tnt["TNT<br/>tnt"]
  n_apotheca -->|"ClientesRPC"| n_dr_clientes
  n_apotheca -->|"WskRPC"| n_wsk
  n_apotheca -->|"DoctorRPC"| n_dr_doctor
  n_apotheca -->|"TntRpc"| n_tnt
  n_dr_doctor -->|"ApothecaRpc"| n_apotheca
  n_wsk -->|"ApothecaRpc"| n_apotheca
  classDef praticien stroke:#00764F,stroke-width:2px
  classDef utente stroke:#3A58C3,stroke-width:2px
  classDef apotheca stroke:#AB7306,stroke-width:2px
  style n_apotheca stroke-width:4px
```

As setas vêm das ligações de serviço declaradas no `wrangler.jsonc` deste repositório e dos outros repositórios públicos da Voither. O rótulo da seta é o ponto de entrada chamado (`fetch` quando a chamada é HTTP).

## O que o Apotheca emite

Todos os documentos de uma consulta, incluindo os de controle especial.

| Documento | Numeração SNCR | Layout | Assinatura |
|---|:---:|---|---|
| Notificação de Receita A (amarela) | sim | modelo eletrônico oficial da Anvisa | qualificada ICP-Brasil |
| Notificação de Receita B (azul) | sim | modelo eletrônico oficial da Anvisa | qualificada ICP-Brasil |
| Notificação de Receita B2 | sim | modelo eletrônico oficial da Anvisa | qualificada ICP-Brasil |
| Notificação de Receita de Retinoides | sim | Apotheca, sem marca | qualificada ICP-Brasil |
| Notificação de Receita de Talidomida | sim | Apotheca, sem marca | qualificada ICP-Brasil |
| Receita de Controle Especial | sim | modelo eletrônico oficial da Anvisa | qualificada ICP-Brasil |
| Receita sujeita à retenção (antimicrobianos) | — | Apotheca | qualificada ICP-Brasil |
| Termo de responsabilidade (retinoides, talidomida) | — | Apotheca | qualificada ICP-Brasil |
| Receita | — | Apotheca | qualificada ICP-Brasil |
| Atestado médico, de acompanhamento e de saúde | — | Apotheca | qualificada ICP-Brasil |
| Declaração de comparecimento | — | Apotheca | qualificada ICP-Brasil |
| Solicitação de exames | — | Apotheca | qualificada ICP-Brasil |
| Encaminhamento | — | Apotheca | qualificada ICP-Brasil |
| Relatório circunstanciado e especializado, laudo, parecer | — | Apotheca | qualificada ICP-Brasil |

Notificações e Receitas de Controle Especial levam **um medicamento por documento**, cada um com o seu número SNCR. Um pedido com três controlados vira três documentos.

## Como um pedido vira documento

```mermaid
sequenceDiagram
    autonumber
    actor M as Médico
    participant C as Canal (conversa, MCP, A2A, DoctorAgent)
    participant P as PrescriberAgent e PrescriberPaciente
    participant D as DoctorAgent
    participant W as Workflow de emissão
    participant S as SNCR (Anvisa)
    participant A as Certificado ICP-Brasil
    actor Pa as Paciente

    M->>C: "Agoxom, caixa de 28, à noite, para Gustavo"
    C->>P: prescrever(texto, paciente)
    P->>P: cadastro do paciente, catálogo, receitas anteriores
    P->>P: monta e confere pelas regras
    P->>D: conferirPrescricao(documentos)
    D-->>P: ok (registrado na memória do médico)
    P->>W: emitir
    W->>S: número SNCR (controlados)
    S-->>W: número do estoque do médico
    W->>W: PDF no modelo do tipo
    W->>A: hash do PDF para assinar
    A-->>W: assinatura CMS
    W->>W: PDF assinado (PAdES) e registro
    W->>Pa: e-mail com link e código de acesso
    W->>W: cópia na pasta do paciente
    W->>W: se for correção, cancela o documento anterior
    P-->>C: documentos, links, códigos
    C-->>M: "Emitido e assinado"
```

Se faltar algo que só o médico pode dar, a resposta diz exatamente o quê (campo, regra e onde buscar) e nada é emitido.

## Arquitetura

O Apotheca é um Worker na Cloudflare. O PrescriberAgent coordena cada pedido; o agente do médico é o DoctorAgent (dr-doctor) e o do paciente é o PatientAgent (wsk). Dentro do Apotheca, cada médico tem o seu **diretório**: certificado, autorização de assinatura, acesso ao SNCR e documentos esperando. A emissão corre num Workflow durável e os dados ficam em D1, R2 e KV.

```mermaid
flowchart LR
    subgraph Entradas
        MCP["MCP<br/>/mcp · OAuth"]
        A2A["A2A<br/>/a2a · agent card"]
        RPC["RPC entre Workers<br/>ApothecaRpc"]
        WEB["Páginas<br/>/d · /sncr · /certificado"]
    end

    subgraph Apotheca["Worker apotheca"]
        OP["operações"]
        PR["PrescriberAgent<br/>coordenador"]
        PP["PrescriberPaciente<br/>um por paciente (Think)"]
        DIR["diretório do médico<br/>certificado · SNCR · pendências"]
        WF[["EmissaoWorkflow"]]
        VA["validador"]
        RE["render PDF"]
        AS["assinatura PAdES"]
        EN["entrega"]
    end

    subgraph Dados
        DB[("D1 apotheca")]
        CT[("D1 clinical-terminology")]
        R2[("R2 apotheca-docs")]
        KV[("KV")]
        SS["Secrets Store"]
    end

    subgraph Ecossistema
        DOC["dr-doctor<br/>DoctorAgent"]
        WSK["wsk<br/>PatientAgent"]
        CLI["dr-clientes<br/>cadastro"]
        TNT["TNT<br/>pesquisa na internet"]
    end

    subgraph Externos
        SNCR["SNCR · Anvisa"]
        GOV["gov.br"]
        PSC["PSC ICP-Brasil<br/>(nuvem)"]
        MAIL["Cloudflare Email"]
        AI["Workers AI"]
        MEM["Agent Memory"]
    end

    MCP --> OP
    A2A --> OP
    RPC --> OP
    OP --> PR
    PR --> PP
    PP --> VA
    PP --> DOC
    PP --> WSK
    PP --> TNT
    PP --> CT
    PP --> AI
    PP --> MEM
    PP --> DIR
    DIR --> WF
    WF --> VA
    WF --> DIR
    DIR --> SNCR
    WEB --> DIR
    SNCR -. login .- GOV
    DIR --> PSC
    WF --> RE
    WF --> AS
    WF --> EN
    EN --> MAIL
    EN --> WSK
    OP --> CLI
    WF --> DB
    WF --> R2
    DIR --> SS
    OP --> DB
    MCP --> KV
```

## Agentes

| Agente | Onde vive | O que faz |
|---|---|---|
| **PrescriberAgent** | Durable Object, um por médico | O coordenador do Apotheca. Recebe cada pedido, identifica o paciente e passa o pedido ao PrescriberPaciente dele. |
| **PrescriberPaciente** | Subagente do PrescriberAgent, um por paciente de cada médico | Recebe o pedido em texto livre e o transforma em documentos. A conversa continua de um pedido para o outro do mesmo paciente ("muda para 50 mg" se refere ao anterior), e os pedidos do mesmo paciente correm um de cada vez. Lê o cadastro do paciente, o catálogo, a terminologia clínica, as receitas anteriores e a memória do médico e do paciente; pesquisa na internet quando precisa; monta, confere e emite. Construído sobre o Think (Agents SDK) com o modelo DeepSeek V4.1 Flash no Workers AI. |
| **DoctorAgent** | Worker `dr-doctor` | O agente do médico. Confere a prescrição e dá o ok antes de cada emissão; registra a conferência na memória dele. A sala de operação dele no Apotheca é o diretório do médico. |
| **PatientAgent** | Worker `wsk` | O agente do paciente. Dono da pasta dele; fornece os dados para a receita e recebe o PDF assinado em `arquivos/`. |

**Diretório do médico.** Não é um agente: é a parte do Apotheca que guarda o que cada médico precisa para emitir (certificado A1 e autorização de assinatura em nuvem, cifrados; acesso ao SNCR; entradas no gov.br em andamento; documentos esperando numeração ou assinatura). Pede números à Anvisa, assina o PDF e avisa o médico quando falta algo. Fica nas tabelas `diretorio*` do D1.

**Memória.** O PrescriberAgent usa o Agent Memory da Cloudflare (namespace `apotheca`) com dois perfis: o do médico (como ele costuma prescrever) e o de cada paciente (o que foi pedido e emitido). A cada pedido concluído, o pedido e o resultado entram nos dois perfis, sem CPF. A memória ajuda a completar o pedido, mas não substitui o que o médico escreveu, e dose nunca vem só da memória.

Quem decide se um documento está conforme é o código do validador, não um modelo de IA. O modelo interpreta o pedido e escolhe entre apresentações parecidas; a regra é sempre determinística. Quando sobram opções realmente diferentes no catálogo, a escolha passa pelo Clef (modelo de decisão da Cloudflare), com resposta de formato fixo.

## Emissão: o workflow

Cada documento corre num **Workflow** durável da Cloudflare (`apotheca-emissao`). Os passos sobrevivem a reinícios, e a espera pela Anvisa ou pela autorização de assinatura não segura nenhum processo aberto.

```mermaid
flowchart TD
    V["validar<br/>regras do tipo"] --> C{controlado?}
    C -- sim --> N["numerar<br/>reserva número SNCR do estoque"]
    N -- sem estoque --> EN(["espera evento 'sncr'<br/>médico entra no gov.br"])
    EN --> N
    C -- não --> M
    N --> M["montar<br/>PDF no modelo do tipo,<br/>preparado para assinatura"]
    M --> A["assinar<br/>hash SHA-256 ao certificado"]
    A -- sem autorização --> EA(["espera evento 'assinatura'<br/>médico autoriza no app"])
    EA --> A
    A --> R["registrar<br/>PAdES embutido, R2, número usado"]
    R --> E["entregar<br/>e-mail, pasta do paciente, RNDS"]
```

## Ciclo de vida de um documento

As transições são fixas no código (`src/dominio/estados.ts`). Qualquer outra é recusada.

```mermaid
stateDiagram-v2
    [*] --> rascunho
    rascunho --> validado
    validado --> aguardando_numeracao
    validado --> numerado
    validado --> aguardando_assinatura
    aguardando_numeracao --> numerado
    numerado --> aguardando_assinatura
    aguardando_assinatura --> assinado
    assinado --> entregue
    assinado --> cancelado
    entregue --> dispensado
    entregue --> cancelado
    entregue --> substituido
    dispensado --> [*]
    cancelado --> [*]
    substituido --> [*]
```

**Correção de um documento já emitido.** Quando o médico corrige um pedido anterior ("na verdade, faz com 2 caixas"), o PrescriberPaciente emite o documento novo apontando qual ele substitui. O código confere que o antigo é do mesmo médico e do mesmo paciente e que já foi assinado ou entregue. O antigo só sai quando o novo é entregue: entregue vira `substituido`, só assinado vira `cancelado`. O e-mail ao paciente avisa que o anterior foi cancelado, e a página de verificação do antigo mostra que ele foi substituído.

**Paciente sem cadastro ou com dados faltando.** Para cadastrar um paciente novo bastam o nome e o e-mail: o PrescriberPaciente pede o cadastro ao consultório (wsk → dr-clientes), que cria o cadastro e o PatientAgent. CPF, nascimento, sexo e endereço só são exigidos na hora do documento que precisa deles. O que o médico escreveu no pedido entra no cadastro; o CEP completa o endereço e o CPF é conferido pelos dígitos. O que faltar e o médico não deu é pedido ao próprio paciente: ele recebe um e-mail do consultório (com o texto e o link de WhatsApp para o médico mandar também, se quiser) e manda pela página dele, por foto do documento, áudio ou texto. O pedido fica em `aguardando_paciente`; o PrescriberAgent confere a cada 30 minutos, por até 72 horas, e emite sozinho quando os dados chegam. Se não chegarem, o médico recebe um aviso.

Cada mudança de estado gera um evento numa tabela **só de acréscimo**: gatilhos do banco impedem alterar ou apagar, e cada evento leva o hash do anterior, formando uma cadeia verificável.

## Regras conferidas antes de emitir

Recusas sempre dizem o campo, a regra e onde buscar a informação (`paciente`, `medico`, `catalogo`, `receita_anterior` ou `pedido`).

| Regra | Fundamento |
|---|---|
| Nome, conselho, número, UF e endereço do médico | CFM 2.299/2021, art. 3 |
| Nome e documento do paciente (CPF com dígito verificador válido, ou CNS); data e hora | CFM 2.299/2021, art. 3 |
| Numeração vinculada ao CPF do prescritor | RDC 1.000/2025 |
| Medicamento com nome, concentração e forma; posologia; quantidade | CFM 2.381/2024 |
| Substância da lista exige o tipo de receita da lista (A1–A3 → NRA, B1 → NRB, B2 → NRB2, C1, C4 e C5 → RCE, C2 → retinoides, C3 → talidomida) | Portaria SVS/MS 344/1998 |
| Duração máxima: NRA 30 dias, NRB 60, NRB2 30, retinoides 30, talidomida 30, RCE 60 | Portaria SVS/MS 344/1998 |
| RCE de antiepilépticos (ATC N03) e antiparkinsonianos (N04) até 6 meses | Portaria SVS/MS 344/1998 |
| O mesmo medicamento não aparece duas vezes no documento | evita somar durações acima do limite |
| Anabolizante (lista C5) traz o CID | Lei 9.965/2000, art. 1º |
| Notificação: um medicamento; endereço completo do paciente; número SNCR | Portaria 344/1998; RDC 1.000/2025 |
| Receita de Controle Especial: endereço do paciente | Portaria 344/1998 |
| Receita de retenção: idade e sexo do paciente | RDC 471/2021, art. 6 |
| Retinoides e talidomida: sexo do paciente (define o termo) | RDC 11/2011 e regulamentação dos retinoides |

A dose vem sempre do médico ou de uma prescrição anterior do mesmo paciente, nunca da bula.

## Numeração SNCR (Anvisa)

A numeração de receituários controlados vem do **Sistema Nacional de Controle de Receituários** da Anvisa, em produção, no CPF do médico.

```mermaid
sequenceDiagram
    actor M as Médico
    participant DA as Página do DoctorAgent
    participant AP as Apotheca
    participant SN as SNCR (Anvisa)
    participant GB as gov.br

    M->>DA: "Entrar com gov.br e trazer números"
    DA->>AP: /sncr/entrar (link assinado)
    AP->>SN: /auth/login?client_url=apotheca.drgustavo.med.br
    SN->>GB: login
    M->>GB: conta gov.br de sempre
    GB-->>SN: autorizado
    SN-->>AP: session_id (uso único)
    AP->>SN: /auth/token
    SN-->>AP: access_token (cerca de 5 min)
    AP->>SN: RCE e RET (1.000 por pedido) · NR (10 a 50, dentro da cota da VISA)
    SN-->>AP: faixas e saldos
    AP->>AP: estoque no D1, pronto para as próximas emissões
    AP-->>DA: estoque atualizado
```

- O SNCR não oferece conexão permanente: o acesso dura poucos minutos e não tem renovação. Por isso cada entrada traz o **maior lote possível**, que serve para muitas emissões.
- O estoque fica na tabela `numeracoes`, com estados `livre`, `reservado`, `usado` e `inutilizado`. Um número nunca é usado duas vezes (`UNIQUE (tipo, numero)`).
- Quando o estoque de um tipo fica baixo, o médico recebe um e-mail por dia com o botão para entrar de novo.
- Um documento sem número espera o evento `sncr` no workflow e continua sozinho quando o estoque chega.
- O endereço de retorno do login precisa terminar em `.br`, como a Anvisa exige.

## Assinatura digital

Todo documento sai com **assinatura qualificada ICP-Brasil** do médico, no padrão **PAdES** (assinatura embutida no PDF, validável no [validar.iti.gov.br](https://validar.iti.gov.br)).

| Forma | Como funciona |
|---|---|
| Certificado A1 | O médico envia o arquivo `.pfx` ou `.p12` e a senha em `/certificado`. A senha serve só para abrir o arquivo naquele momento e não é guardada. A chave privada fica cifrada (AES-GCM) no diretório do médico. |
| Certificado em nuvem (PSC) | OAuth 2 com PKCE (S256) no prestador de serviço de confiança (IN ITI 07/2019). O médico autoriza uma sessão de assinatura no app do certificado; o Apotheca envia só o hash do PDF. |

O PDF leva os metadados do ITI para documento de saúde: tipo do documento (`2.16.76.1.12.1.1` prescrição, `.2` atestado, `.3` solicitação de exame, `.11` relatório), CRM e UF do médico, CPF do paciente e CNES quando houver. O registro estruturado do documento vai anexado ao PDF (`registro.json`).

## O documento

Controlados usam o **modelo eletrônico oficial publicado pela Anvisa**, sem nenhuma alteração de layout, cor ou estrutura: o PDF da Anvisa é o fundo e os dados entram nos campos. Os demais documentos usam o layout do Apotheca.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/exemplos/receita.png" alt="Receita no layout do Apotheca" width="100%"><br><sub>Receita · layout do Apotheca</sub></td>
    <td align="center" width="50%"><img src="docs/exemplos/receita-controle-especial.png" alt="Receita de Controle Especial no modelo oficial da Anvisa" width="100%"><br><sub>Receita de Controle Especial · modelo oficial da Anvisa</sub></td>
  </tr>
</table>

<sub>Exemplos com dados fictícios.</sub>

Todo documento tem:

- **QR code** que abre a página de verificação do documento;
- **código de acesso** de seis dígitos, para a farmácia ou o paciente;
- **data e hora** de emissão no horário de Brasília;
- número SNCR, quando controlado, com instrução para registrar a dispensação em sncr.anvisa.gov.br.

## Verificação pública

`https://apotheca.voither.com/d/<código>/<acesso>` mostra a validação do documento e o PDF assinado. A verificação confere a integridade do PDF, a assinatura e a cadeia do certificado até a raiz da ICP-Brasil. O mesmo QR pode ser lido no validar.iti.gov.br.

O paciente recebe por e-mail o link, o código de acesso e o PDF; uma cópia vai para a pasta dele.

**Orientações ao paciente.** Os receituários no modelo oficial da Anvisa (Receita de Controle Especial e notificações) não podem ter o layout mudado. Por isso, junto deles vai uma folha à parte, no layout do Apotheca, sem assinatura e sem valor de receita: o medicamento, como usar, a quantidade, como a farmácia confere (QR code e código de acesso) e o número do SNCR. A folha vai como segundo anexo do e-mail e fica na pasta do paciente, ao lado do receituário.

## Pontos de acesso

| Ponto | Endereço | Para quê |
|---|---|---|
| MCP | `https://apotheca.voither.com/mcp` | Ferramentas `prescrever` e `cancelar` para assistentes de IA. Autorização OAuth. O resultado de `prescrever` aparece como **MCP App**: o documento emitido é mostrado dentro da conversa. |
| A2A | `https://apotheca.voither.com/a2a` | Protocolo Agent2Agent. Cartão do agente em `/.well-known/agent-card.json`, habilidade `prescrever`. |
| RPC | entrypoint `ApothecaRpc` | Chamada direta entre Workers do mesmo ecossistema: `prescrever`, `pedido`, `previa`, `documento`, `cancelar`, `paciente`, `numeracao`, `sncr`, `sessao`, `cadastrarMedico`. |
| Verificação | `/d/<código>/<acesso>` | Página pública do documento. |
| SNCR | `/sncr`, `/sncr/entrar` | Situação da numeração e entrada pelo gov.br (links assinados, válidos por 30 dias). |
| Certificado | `/certificado` | Instalação do A1 pelo médico. |

Pedidos são **idempotentes**: repetir com a mesma chave devolve o que já foi emitido, sem emitir de novo.

## Dados

### D1 `apotheca`

```mermaid
erDiagram
    medicos ||--o{ pacientes : atende
    medicos ||--o{ pedidos : faz
    medicos ||--o{ documentos : assina
    medicos ||--o{ numeracoes : "estoque SNCR"
    pacientes ||--o{ pedidos : para
    pacientes ||--o{ documentos : recebe
    pedidos ||--o{ documentos : gera
    documentos ||--o{ documento_itens : contém
    documentos ||--o{ eventos : registra
    documentos ||--o{ entregas : "é entregue"
    documentos ||--o| numeracoes : usa
    documentos ||--o| documentos : substitui

    medicos {
        text id PK "CRM-SP-123456"
        text cpf UK
        text nome
        text conselho
        text uf
        text numero
        text rqe
        text especialidade
        text tratamento "Dr., Dra."
        text locais_json
    }
    pacientes {
        text id PK
        text medico_id FK
        text cpf
        text cns
        text nome
        text nascimento
        text sexo
        text endereco_json
        text externo_id "slug no cadastro de origem"
    }
    pedidos {
        text id PK
        text origem "voz, chat, mcp, a2a, rpc"
        text texto
        text chave_idempotencia UK
        text estruturado_json
    }
    documentos {
        text id PK
        text codigo UK "código público"
        text tipo
        text estado
        text numero_sncr UK
        text registro_json
        text pdf_key
        text substitui_id FK
    }
    documento_itens {
        text descricao
        text lista_344
        text dose
        text frequencia
        int duracao_dias
        text quantidade
    }
    numeracoes {
        text tipo
        text numero
        text estado "livre, reservado, usado, inutilizado"
    }
    eventos {
        int id PK
        text quem
        text tipo
        text dados_json
        text hash_anterior
        text hash
    }
    entregas {
        text canal
        text destino
        text resultado
    }
```

### Outros armazenamentos

| Onde | O quê |
|---|---|
| D1 `clinical-terminology` | Catálogo: apresentações, ingredientes, lista da Portaria 344, ATC, CID-10. Só leitura. |
| R2 `apotheca-docs` | `docs/<médico>/<documento>.pdf` (PDF assinado), `pre/` (PDF aguardando assinatura, apagado depois), `modelos/anvisa/` (modelos oficiais). |
| D1 `diretorio`, `diretorio_fluxos`, `diretorio_esperando` | Diretório de cada médico: certificado e autorizações cifrados, entradas em andamento, documentos esperando. |
| Durable Objects | PrescriberAgent de cada médico e, dentro dele, o PrescriberPaciente de cada paciente (conversa, registro de cada pedido, ok do DoctorAgent, resposta). |
| Agent Memory `apotheca` | Perfis do médico e de cada paciente. |
| KV | Sessões OAuth do MCP e do A2A, avisos e situação do SNCR. |
| Secrets Store | Chave de cifra dos dados sensíveis guardados pelos agentes. |

## Segurança e privacidade

- Credenciais e tokens nunca entram em prompt de modelo de IA.
- A senha do certificado A1 não é guardada; a senha do gov.br nunca passa pelo Apotheca.
- Chave privada, tokens do SNCR e do PSC ficam cifrados com AES-GCM, com chave no Secrets Store.
- O modelo de IA não decide conformidade nem assina: regras são código, assinatura exige o certificado do médico.
- Nada é emitido sem o pedido do médico e o ok do DoctorAgent.
- Registro de eventos só de acréscimo, encadeado por hash.
- Tracing com spans nomeados por passo e ferramenta; os atributos levam só identificadores, nunca nome ou CPF.
- Página pública mostra o documento só com código **e** código de acesso.
- Rotas internas de teste só existem com a chave do Worker e nunca emitem nada.

## Identidade visual

<p align="center"><img src="docs/marca/apotheca.svg" alt="Rx do Apotheca" width="96"></p>

A marca é o **Rx** em traço (topázio `#AB7306`) ao lado do nome Apotheca em Lexend (`#1d1d1f`). Os arquivos estão em [`docs/marca/`](docs/marca): `apotheca-logo.svg` e `apotheca-logo-escuro.svg` (Rx e nome), `apotheca.svg` (só o Rx) e `apotheca-512.png`.

<p align="center"><img src="docs/marca/apotheca-paleta.svg" alt="Paleta do Apotheca" width="100%"></p>

| Uso | Cor |
|---|---|
| Acento, marca, botões | Topázio `#875806` |
| Toque (hover, botão pressionado) | `#6b4505` |
| Fundo suave, cartões | Creme `#f7f2ea` |
| Fios sobre creme | `#e9dcc6` |
| Texto | Tinta `#0a0a0a` |
| Texto secundário | Apagada `#52525b` |
| Divisórias | `#e4e4e7` |

| Tipografia | Uso |
|---|---|
| **Lexend** 150–500 | nome Apotheca, nome do médico, rótulos em caixa alta |
| **Commissioner** 300 | títulos dos documentos |
| **Nunito Sans** 400 e 700 | texto corrido |
| **Familjen Grotesk** 400 e 500 | números, códigos de acesso, CRM |
| **Schibsted Grotesk** | botões das páginas e e-mails |

Os documentos controlados não levam marca, logotipo nem marca-d'água, como a Anvisa exige.

## Recursos e dados

Onde este Worker guarda dados e o que ele usa da Cloudflare, lido do `wrangler.jsonc`.

```mermaid
flowchart LR
  W(["Worker<br/>apotheca"])
  W --- r1[("D1<br/>apotheca")]
  W --- r2[("D1<br/>clinical-terminology")]
  W --- r3[("R2<br/>apotheca-docs")]
  W --- r4[("KV<br/>OAUTH_KV")]
  W --- r5{{"Durable Object<br/>PrescriberAgent"}}
  W --- r6[/"Workflow<br/>apotheca-emissao"/]
  W --- r7["Workers AI"]
  W --- r8["Agent Memory"]
  W --- r9["Worker Loader"]
  W --- r10["Envio de e-mail"]
  W --- r11["Secrets Store"]
```

| Recurso | Nome | Binding |
|---|---|---|
| D1 | `apotheca` | `DB` |
| D1 | `clinical-terminology` | `CT` |
| R2 | `apotheca-docs` | `DOCS` |
| KV | `OAUTH_KV` | `OAUTH_KV` |
| Durable Object | `PrescriberAgent` | `PRESCRIBER` |
| Workflow | `apotheca-emissao` | `EMISSAO` |
| Workers AI | — | — |
| Agent Memory | — | — |
| Worker Loader | — | — |
| Envio de e-mail | — | — |
| Secrets Store | — | — |

## Tecnologia

| Camada | Uso |
|---|---|
| Cloudflare Workers | aplicação, em `apotheca.voither.com` e `apotheca.drgustavo.med.br` |
| Agents SDK e Think | PrescriberAgent (coordenador) e PrescriberPaciente (subagente por paciente) |
| Agent Memory | memória do médico e de cada paciente |
| Workers Observability | logs e tracing, com spans por passo da emissão e por ferramenta do PrescriberAgent |
| Workflows | emissão durável com esperas por evento |
| Workers AI | DeepSeek V4.1 Flash (PrescriberAgent), Clef (decisões de resposta fixa) |
| D1, R2, KV, Secrets Store | dados, PDFs, sessões, chaves |
| Email Service | e-mails de `apotheca@voither.com` |
| Worker Loader | Code Mode no MCP |
| MCP, MCP Apps, A2A | acesso por assistentes e por outros agentes |
| pdf-lib, fontkit, qrcode-generator | PDF, fontes embutidas, QR |
| PKI.js, asn1js, node-forge | CMS, PAdES, cadeia ICP-Brasil, A1 |
| Vitest com pool de Workers | testes no runtime da Cloudflare |

## Comandos

| Comando | O que roda |
|---|---|
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` | `vitest run` |
| `npm run deploy` | `wrangler deploy` |
| `npm run build:ui` | `node scripts/mcp-app.mjs` |

## Estrutura do repositório

```
src/
  index.ts            rotas, OAuth, exportações do Worker
  acesso/             MCP, MCP App, A2A, RPC, páginas, SNCR
  agentes/            PrescriberAgent, PrescriberPaciente, memória, montagem dos documentos
  diretorio/          diretório de cada médico: certificado, SNCR, assinatura, pendências
  workflows/          EmissaoWorkflow
  validador/          regras normativas por tipo de documento
  catalogo/           apresentações, lista 344, CID, decisão com o Clef
  render/             PDF: layout do Apotheca e modelos oficiais da Anvisa
  assinatura/         A1, PSC (OAuth PKCE), PAdES
  validacao/          verificação da assinatura e da cadeia ICP-Brasil
  sncr/               cliente da API do SNCR e estoque
  entrega/            e-mails, página de validação, pasta do paciente
  dados/              acesso ao D1, eventos encadeados
  dominio/            tipos, estados e transições
  cripto/             cifra AES-GCM
  ia/                 Clef e interpretação do pedido
ui/                   MCP App (documento mostrado na conversa)
assets/anvisa/        modelos eletrônicos oficiais da Anvisa (RCE, NRA, NRB, NRB2)
migrations/           esquema do D1
test/                 testes no runtime de Workers
docs/                 desenho do sistema, especificação do SNCR, marca e exemplos
```

## Normas de referência

- **Portaria SVS/MS 344/1998** — substâncias sujeitas a controle especial, listas, tipos de receita e limites.
- **RDC Anvisa 1.000/2025** — receituário eletrônico de controlados e SNCR.
- **RDC Anvisa 471/2021** — antimicrobianos (receita de retenção).
- **RDC Anvisa 11/2011** — talidomida.
- **Lei 9.965/2000** — esteroides anabolizantes.
- **Lei 14.063/2020** — assinaturas eletrônicas em documentos de saúde.
- **Resolução CFM 2.299/2021** — documentos médicos eletrônicos.
- **Resolução CFM 2.381/2024** — tipos e conteúdo mínimo dos documentos médicos.
- **IN ITI 07/2019** e **ADE-ICP-04.01** — assinatura em nuvem e OIDs de documentos de saúde.
- **Portarias GM/MS 6.100/2024 e 6.093/2024** — registro eletrônico de prescrição na RNDS (envio preparado, desligado).

## Sobre este repositório

- **Estado do código:** este repositório é a própria fonte do Apotheca, no commit `53463c2` de 08/12/2026, sem trocas.
- **Uso:** público para leitura; todos os direitos reservados. Veja [Licença e uso](#licença-e-uso).

## Licença e uso

Copyright © 2026 IREAJE (CNPJ 54.252.646/0001-95) e Gustavo Mendes e Silva. **Todos os direitos reservados.**

Este código está público para transparência e leitura. Nenhuma licença de uso é concedida:

- não é permitido copiar, modificar, integrar em outro sistema, hospedar, redistribuir ou usar comercialmente este código, no todo ou em parte;
- não são aceitas contribuições (pull requests, issues ou sugestões de código);
- o uso do Apotheca como serviço acontece só pelo endereço oficial, para médicos cadastrados.

O texto completo está em [LICENSE](LICENSE). Pedidos de autorização: **doctor@drgustavomendes.com**.

<p align="center"><img src="docs/marca/apotheca.svg" alt="" width="28"><br><sub>Apotheca</sub></p>
