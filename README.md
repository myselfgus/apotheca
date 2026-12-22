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
  <img alt="A2UI 1.0" src="https://img.shields.io/badge/interface-A2UI%201.0-AB7306?style=flat-square">
  <img alt="MCP e A2A" src="https://img.shields.io/badge/protocolos-MCP%20%C2%B7%20A2A-AB7306?style=flat-square">
</p>

<p align="center">
  <a href="#autoria">Autoria</a>
</p>

---

O **Apotheca** emite documentos médicos a partir do pedido do médico, do jeito que ele fala: *"sertralina 50 mg, um de manhã, 60 dias, para a Maria"*. O sistema completa o que falta com o cadastro do paciente, o catálogo de medicamentos e as receitas anteriores. Depois confere tudo pelas normas brasileiras, pede a numeração da Anvisa quando o medicamento é controlado, monta o PDF, assina com o certificado ICP-Brasil do médico, entrega ao paciente e registra cada passo.

Não há formulário de receita. Há uma linha de pedido, por texto, voz ou anexo, e a tela é **montada pelo agente** em A2UI: ela mostra o andamento, pergunta só o que falta e termina com o documento assinado. O paciente tem a própria página, desenhada com os mesmos componentes, para ler, baixar, compartilhar e imprimir as receitas dele. O mesmo serviço atende outros agentes por MCP, A2A e RPC.

<p align="center"><img src="docs/telas/medico-documento.png" alt="Página do médico com uma receita emitida e assinada" width="88%"></p>
<p align="center"><sub>Página do médico depois de um pedido. Todas as telas deste README usam dados fictícios.</sub></p>

## Sumário

- [Visão geral](#visão-geral)
- [Na Voither](#na-voither)
- [Integração com os outros módulos](#integração-com-os-outros-módulos)
- [O que o Apotheca emite](#o-que-o-apotheca-emite)
- [Entradas e login](#entradas-e-login)
- [Interface em A2UI](#interface-em-a2ui)
- [Página do médico](#página-do-médico)
- [Página do paciente](#página-do-paciente)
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
- [Recursos na Cloudflare](#recursos-na-cloudflare)
- [Tecnologia](#tecnologia)
- [Comandos](#comandos)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Normas de referência](#normas-de-referência)
- [Sobre esta cópia](#sobre-esta-cópia)
- [Autoria](#autoria)

## Visão geral

| Pergunta | Resposta |
|---|---|
| Quem pede | O médico, na página dele, na página do Voither Praticien, por um assistente de IA (MCP) ou por outro agente (A2A, RPC). |
| Quem interpreta | O PrescriberPaciente, um agente por paciente de cada médico, com Claude Haiku 5.5. |
| Quem decide se está conforme | O validador, em código determinístico. Nenhum modelo de IA decide conformidade. |
| Quem dá o ok antes de emitir | O DoctorAgent, agente do médico. |
| Quem numera os controlados | O SNCR da Anvisa, em produção. |
| Quem assina | O certificado ICP-Brasil do médico, no padrão PAdES. |
| Como a tela é feita | Mensagens A2UI 1.0 enviadas pelo agente e desenhadas com o catálogo de componentes do Apotheca. |
| O que o paciente recebe | E-mail com o PDF, o documento na página dele e um aviso "Receita pronta" na caixa de mensagens. |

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

Infraestrutura comum aos módulos: [WorkerDevelopWorker](https://github.com/myselfgus/WorkerDevelopWorker), [TrainingNewTrainees](https://github.com/myselfgus/TrainingNewTrainees), [LinguisticClinicalCorpus](https://github.com/myselfgus/LinguisticClinicalCorpus), [StageRTT](https://github.com/myselfgus/StageRTT), [StageMCP](https://github.com/myselfgus/StageMCP).

## Integração com os outros módulos

O Apotheca não guarda o cadastro do consultório nem conversa com o paciente em nome do médico. Cada assunto tem um dono, e os Workers se chamam por **service binding com ponto de entrada nomeado**, sem passar pela internet.

```mermaid
flowchart LR
  medico(["Médico"])
  paciente(["Paciente"])
  ia(["Assistentes e agentes externos"])

  subgraph praticien["Voither Praticien"]
    doctor["dr-doctor<br/>DoctorAgent · página do médico"]
  end
  subgraph utente["Voither Utente"]
    clientes["dr-clientes<br/>cadastro · login · página do paciente"]
    wsk["wsk<br/>PatientAgent · pasta e caixa de mensagens"]
  end
  subgraph rx["Voither Apotheca"]
    apotheca["apotheca"]
  end

  medico --> doctor
  medico --> apotheca
  paciente --> clientes
  paciente --> apotheca
  ia -->|"MCP · A2A"| apotheca

  doctor -->|"ApothecaRpc: prescrever, cancelar, numeração"| apotheca
  doctor -->|"ApothecaPagina: aba do médico"| apotheca
  clientes -->|"ApothecaPaciente: documentos e PDF"| apotheca
  clientes -->|"ApothecaPacientePagina: aba do paciente"| apotheca
  wsk -->|"ApothecaRpc"| apotheca

  apotheca -->|"DoctorRPC: conferirPrescricao"| doctor
  apotheca -->|"ClientesRPC: cadastro, login, dado que falta"| clientes
  apotheca -->|"WskRPC: dados, pasta, Receita pronta, pergunta"| wsk

  classDef topazio stroke:#AB7306,stroke-width:4px
  classDef esmeralda stroke:#00764F,stroke-width:2px
  classDef safira stroke:#3A58C3,stroke-width:2px
  class apotheca topazio
  class doctor esmeralda
  class clientes,wsk safira
```

### O que o Apotheca oferece

| Ponto de entrada | Quem usa | O que faz | Limite |
|---|---|---|---|
| `ApothecaRpc` | Workers do médico | `prescrever`, `pedido`, `previa`, `documento`, `cancelar`, `paciente`, `numeracao`, `sncr`, `sessao`, `cadastrarMedico` | Só por service binding. |
| `ApothecaPagina` | `dr-doctor` | A página do pedido dentro da aba Apotheca do médico, WebSocket incluído. | O `dr-doctor` confere o login e informa o médico. |
| `ApothecaPaciente` | `dr-clientes` | `documentos`, `pdf`, `encerrarSessoes` | Não prescreve, não cancela e não lista por médico. |
| `ApothecaPacientePagina` | `dr-clientes` | A página de receitas dentro da aba Apotheca do paciente. | A identidade vem da sessão no servidor, nunca do navegador. |

### O que o Apotheca pede aos outros

| Ligação | Uso |
|---|---|
| `DR_DOCTOR` → `DoctorRPC` | Conferência do DoctorAgent antes de **cada** emissão. |
| `DR_CLIENTES` → `ClientesRPC` | Troca do código de uso único do login do paciente; pedido de dado que falta e gravação da resposta no cadastro. |
| `WSK` → `WskRPC` | Dados do paciente para a receita, cadastro novo, cópia do PDF na pasta, aviso "Receita pronta" e pergunta do paciente ao médico. |

### Mensagens entre os agentes

O DoctorAgent e o PatientAgent trocam mensagens por assunto, como e-mail. Cada pessoa fala só com o próprio agente, que avisa o que chegou. O Apotheca participa em dois pontos:

- quando um documento é entregue, abre o assunto **"Receita pronta"** na caixa do paciente. O identificador é fixo por documento, então repetir o passo não duplica o aviso, e uma falha no aviso nunca desfaz a emissão;
- quando o paciente faz uma pergunta clínica na página de receitas, o agente não responde: oferece mandar a pergunta ao médico, e só envia se o paciente escolher.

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

## Entradas e login

O endereço principal abre com uma escolha: entrar como médico ou como paciente. São dois caminhos separados, com identidades que não se misturam.

<p align="center"><img src="docs/telas/entrada.png" alt="Tela de entrada com as opções médico e paciente" width="70%"></p>

```mermaid
sequenceDiagram
    autonumber
    actor M as Médico
    actor P as Paciente
    participant A as Apotheca
    participant Z as Cloudflare Access
    participant C as dr-clientes (login do paciente)
    participant D as D1 apotheca

    rect rgba(0, 118, 79, 0.08)
    M->>A: /home
    A->>Z: login do médico
    Z-->>A: JWT assinado (RS256)
    A->>A: confere assinatura, emissor, validade e audiência
    A->>A: e-mail do login leva ao CRM
    A-->>M: página do pedido
    end

    rect rgba(58, 88, 195, 0.08)
    P->>A: entrar como paciente
    A->>C: login único da página do paciente
    C-->>P: volta com código de uso único
    P->>A: /entrar-paciente?codigo=…
    A->>C: trocarCodigoEntrada (service binding)
    C-->>A: usuário e cadastros dele
    A->>D: guarda só o SHA-256 do token
    A-->>P: cookie HttpOnly e página de receitas
    end
```

| | Médico | Paciente |
|---|---|---|
| Endereço | `/home` | `/paciente` |
| Quem confere | Cloudflare Access, com o JWT validado de novo no Worker | Login único da página do paciente |
| Sessão | A do Access | Própria do Apotheca, até 400 dias, renovada no máximo uma vez por dia |
| Também protege | `/authorize` (OAuth do MCP e do A2A) e `/certificado` | — |
| Sair | Encerra o login do Access | Encerra a sessão aqui e na página do paciente |

As duas páginas também aparecem **dentro** dos outros módulos, como aba. Nesse caso a conta é a da página de fora e o botão de usuário do Apotheca não aparece.

## Interface em A2UI

A interface usa **[A2UI 1.0](https://a2ui.org)**, um protocolo em que o agente descreve a tela com mensagens de dados e o navegador desenha com componentes já conhecidos. O agente nunca envia HTML nem código. A página do médico e a do paciente usam o **mesmo catálogo**.

```mermaid
flowchart LR
  subgraph servidor["No Worker"]
    ag1["PrescriberAgent"] --> t1["pagina/tela.ts"]
    ag2["ApothecaDoPaciente"] --> t2["paciente/tela.ts"]
    db[("D1<br/>documentos reais")] --> t1
    db --> t2
  end
  t1 -->|"mensagens A2UI<br/>por WebSocket"| mp
  t2 -->|"mensagens A2UI<br/>por WebSocket"| mp
  subgraph navegador["No navegador"]
    mp["MessageProcessor"] --> sup["superfície A2UI"]
    cat["catálogo v1<br/>10 componentes Lit"] --> sup
    sup --> tela["tela"]
  end
  tela -->|"ação escolhida pela pessoa"| ag1
  tela -->|"ação escolhida pela pessoa"| ag2
```

### As três mensagens

| Mensagem | O que faz no Apotheca |
|---|---|
| `createSurface` | Abre uma superfície e diz qual catálogo ela usa. Cada pedido tem a sua (`pedido_<chave>`); há uma para os recentes e uma para as receitas do paciente. |
| `updateComponents` | Define a árvore de componentes. Trocar de lista para tabela é mandar outra árvore. |
| `updateDataModel` | Atualiza só os dados. O andamento muda passo a passo sem redesenhar o resto. |

Exemplo do começo de um pedido, como sai de `src/pagina/tela.ts`:

```json
[
  { "createSurface": { "surfaceId": "pedido_1", "catalogId": "https://apotheca.exemplo.org/a2ui/v1/catalogo.json" } },
  { "updateComponents": { "surfaceId": "pedido_1", "components": [
    { "id": "root", "component": "Tela", "children": ["eco", "andamento"] },
    { "id": "eco", "component": "Pedido", "texto": "sertralina 50 mg, um de manhã, 60 dias, para a Maria", "anexos": [] },
    { "id": "andamento", "component": "Andamento",
      "titulo": { "@path": "/andamento/titulo" }, "passos": { "@path": "/andamento/passos" },
      "ativo": { "@path": "/andamento/ativo" }, "tom": { "@path": "/andamento/tom" }, "resumo": { "@path": "/andamento/resumo" } }
  ] } },
  { "updateDataModel": { "surfaceId": "pedido_1", "path": "/",
    "value": { "andamento": { "titulo": "Preparando o documento", "passos": [], "ativo": true, "tom": "anda", "resumo": "" } } } }
]
```

Os campos com `@path` ficam ligados ao modelo de dados. Quando chega um passo novo, só `/andamento/passos` é enviado.

### O catálogo

| Componente | Para quê | Médico | Paciente |
|---|---|:---:|:---:|
| `Tela` | Raiz da superfície, com título e detalhe opcionais. | ✓ | ✓ |
| `Pedido` | O eco do que foi pedido, com os anexos. | ✓ | |
| `Andamento` | Os passos em linguagem comum, recolhidos quando termina. | ✓ | |
| `Aviso` | O que falta, ou a resposta da conversa, com opções. | ✓ | ✓ |
| `Opcao` | Um botão que devolve uma escolha pronta ao agente. | ✓ | ✓ |
| `Documento` | O documento em três formatos: grande, linha e folha. | ✓ | ✓ |
| `Lista` | Documentos em linhas. | ✓ | ✓ |
| `Tabela` | Data, paciente (só para o médico), documento e itens. | ✓ | ✓ |
| `Quadro` | Miniaturas das folhas. | ✓ | ✓ |
| `Campo` | Um único dado do cadastro que falta. | | ✓ |

### As ações

| Ação | Resultado |
|---|---|
| `abrir_documento` | Abre o visor de PDF no próprio navegador, sem ida ao agente. |
| `responder` | Devolve ao agente a opção escolhida. |
| `escolher_paciente` | Resolve qual paciente, quando há mais de um possível. |
| `abrir_link` | Leva ao login do gov.br ou à autorização da assinatura. |
| `completar_campo` | Envia o dado que faltava no cadastro do paciente. |
| `mandar_ao_medico` | Manda a pergunta clínica do paciente ao médico. |

### Regras da interface

- **O modelo não escreve receita na tela.** Medicamento, dose, data e paciente vêm do banco. O modelo participa da conversa, não do conteúdo do documento.
- **A tela não depende do modelo.** Se ele falhar, a lista de receitas aparece igual, porque é montada por código.
- **Catálogo fechado.** Um componente que não existe no catálogo não é desenhado.
- **Uma superfície por assunto.** Pedidos, recentes e receitas não se sobrescrevem.

O `scripts/pagina.mjs` empacota o `@a2ui/lit`, o `@a2ui/web_core` e o Lit em `publico/home/a2ui.js`, e o visor em `publico/home/pdfjs/`. Nada é buscado de CDN.

## Página do médico

A página é uma linha de pedido e, embaixo, os documentos dele.

| Recurso | Como funciona |
|---|---|
| **Texto** | O pedido em frase livre. |
| **Ditado** | O áudio é transcrito pelo Whisper large v3 turbo e vira texto no campo. |
| **Conversa por voz** | Conversa contínua com o Gemini Live, por WebSocket. O modelo de voz só tem duas ferramentas: enviar o pedido e parar o pedido. Quem prescreve continua sendo o PrescriberAgent. |
| **Anexos** | Até 4 arquivos de até 10 MB, convertidos em texto para o pedido. |
| **Andamento** | Cada passo do agente aparece em linguagem comum enquanto ele trabalha. |
| **Opções** | Quando falta uma escolha, as alternativas viram botões. |
| **Parar** | Interrompe o pedido em andamento. |
| **Recentes** | Em lista, tabela ou quadro. A escolha fica guardada no aparelho. |
| **Busca por paciente** | `@` e o nome no campo do pedido mostram só os documentos daquele paciente. |
| **Canceladas** | Aba à parte, só do médico, com data e motivo. O PDF cancelado abre só para leitura. |
| **Cancelar** | No documento aberto, com confirmação e motivo opcional. |

<p align="center"><img src="docs/telas/medico-vistas-e-cancelar.png" alt="Recentes em lista, tabela e quadro, e a confirmação de cancelamento" width="100%"></p>
<p align="center"><img src="docs/telas/medico-busca-e-canceladas.png" alt="Busca de paciente com arroba e aba de canceladas" width="100%"></p>

### Baixar, compartilhar e imprimir

| Ação | iPhone e iPad | Computador |
|---|---|---|
| Baixar | Abre as opções do aparelho, com "Salvar em Arquivos" | "Salvar como", ou download direto quando o navegador não oferece |
| Compartilhar | Folha de compartilhamento do sistema, com o PDF | Compartilhamento do navegador, quando existe |
| Imprimir | Abre as opções do aparelho, com "Imprimir" | Páginas em 300 dpi na janela de impressão |

O arquivo baixado é sempre o PDF assinado, byte a byte. A assinatura digital vale para o arquivo, não para o papel.

## Página do paciente

Cada paciente tem o seu agente, o `ApothecaDoPaciente`, num Durable Object próprio. Ele mostra só as receitas válidas **daquele** paciente.

<p align="center"><img src="docs/telas/paciente-lista.png" alt="Página do paciente com as receitas em lista" width="88%"></p>

- Lista, tabela ou quadro, com o filtro "Só as deste mês".
- Ler, baixar, compartilhar e imprimir o PDF assinado.
- Perguntas sobre as próprias receitas, como "quando foi a última?" ou "como eu tomo?". A resposta repete o que está escrito na receita.
- Completar um dado que falta no cadastro, um por vez, quando há um pedido em aberto.
- Mandar uma pergunta ao médico.

```mermaid
flowchart TD
  msg["Mensagem do paciente"] --> regra{"regra em código<br/>resolve?"}
  regra -- sim --> tela["Atualiza a tela<br/>com dados do banco"]
  regra -- não --> clinica{"pergunta clínica?"}
  clinica -- sim --> oferta["Oferece mandar<br/>ao médico"]
  oferta -->|"paciente escolhe"| wsk["WskRPC: pergunta<br/>na caixa do DoctorAgent"]
  clinica -- não --> modelo["Modelo responde só com<br/>as receitas do próprio paciente"]
  modelo --> tela
```

**O que ela não faz.** O agente do paciente não tem ferramenta para solicitar, emitir, assinar ou cancelar documento. Quem pede uma receita por ali é orientado a falar com o consultório. Documentos cancelados e o código de acesso da farmácia não aparecem nessa página.

## Como um pedido vira documento

```mermaid
sequenceDiagram
    autonumber
    actor M as Médico
    participant C as Canal (página, voz, MCP, A2A, DoctorAgent)
    participant P as PrescriberAgent e PrescriberPaciente
    participant D as DoctorAgent
    participant W as Workflow de emissão
    participant S as SNCR (Anvisa)
    participant A as Certificado ICP-Brasil
    participant K as PatientAgent (wsk)
    actor Pa as Paciente

    M->>C: "Agoxom, caixa de 28, à noite, para a Maria"
    C->>P: prescrever(texto, paciente)
    P->>P: cadastro, catálogo, receitas anteriores, memória
    P-->>C: andamento em A2UI, passo a passo
    P->>P: monta e confere pelas regras
    P->>D: conferirPrescricao(documentos)
    D-->>P: ok
    P->>W: emitir
    W->>S: número SNCR (controlados)
    S-->>W: número do estoque do médico
    W->>W: PDF no modelo do tipo
    W->>A: hash do PDF para assinar
    A-->>W: assinatura CMS
    W->>W: PDF assinado (PAdES) e registro
    W->>Pa: e-mail com link, código de acesso e PDF
    W->>K: cópia na pasta do paciente
    W->>W: se for correção, substitui o anterior
    W->>K: assunto "Receita pronta"
    P-->>C: documento em A2UI
    C-->>M: "Emitido e assinado"
```

A resposta ao pedido chega em até 75 segundos com um destes estados:

| Estado | Significado |
|---|---|
| `emitido` | Documentos assinados, com link e código. |
| `aguardando` | Falta entrar no gov.br (numeração) ou autorizar a assinatura. A emissão continua sozinha depois. |
| `aguardando_paciente` | Falta um dado que foi pedido ao próprio paciente. |
| `pendente` | Falta algo que só o médico pode dar. A resposta diz o campo, a regra e onde buscar. |
| `em_andamento` | A emissão continua em segundo plano. |

### Como o pedido é completado

Quando o médico não diz a dose ou a posologia, o agente procura nesta ordem:

1. o que o médico escreveu ou falou no pedido;
2. a prescrição anterior do mesmo paciente;
3. a posologia registrada no catálogo e na bula da Anvisa.

O nome de marca é mantido como o médico disse. O agente avisa quando o mesmo medicamento já foi emitido nos últimos 30 dias e distingue correção de receita nova. Tudo passa pelo validador e pelo DoctorAgent antes de sair.

## Arquitetura

Um único Worker na Cloudflare atende as páginas, os protocolos e a emissão. O estado de cada conversa vive em Durable Objects, a emissão corre num Workflow durável e os documentos ficam em D1 e R2.

```mermaid
flowchart TB
    subgraph Entradas
        HOME["Página do médico<br/>/home · A2UI"]
        PAC["Página do paciente<br/>/paciente · A2UI"]
        MCP["MCP e MCP App<br/>/mcp"]
        A2A["A2A<br/>/a2a"]
        RPC["RPC entre Workers"]
        PUB["Público<br/>/d · /sncr · /certificado"]
    end

    subgraph Agentes
        PR["PrescriberAgent<br/>um por médico"]
        PP["PrescriberPaciente<br/>um por paciente do médico"]
        AP["ApothecaDoPaciente<br/>um por paciente"]
    end

    subgraph Emissao["Emissão"]
        VA["validador"]
        DIR["diretório do médico<br/>certificado · SNCR · pendências"]
        WF[["EmissaoWorkflow"]]
        RE["render PDF"]
        AS["assinatura PAdES"]
        EN["entrega e caixa"]
    end

    subgraph Dados
        DB[("D1 apotheca")]
        CT[("D1 clinical-terminology")]
        R2[("R2 apotheca-docs")]
        KV[("KV")]
        SS["Secrets Store"]
        MEM["Agent Memory"]
    end

    subgraph Voither
        DOC["dr-doctor"]
        WSK["wsk"]
        CLI["dr-clientes"]
    end

    subgraph Externos
        IA["AI Gateway e Workers AI"]
        SN["SNCR · gov.br"]
        PSC["PSC ICP-Brasil"]
        MAIL["Cloudflare Email"]
    end

    HOME --> PR
    MCP --> PR
    A2A --> PR
    RPC --> PR
    PAC --> AP
    PUB --> DIR
    PUB --> DB
    PR --> PP
    PP --> VA
    PP --> DOC
    PP --> WSK
    PP --> CT
    PP --> IA
    PP --> MEM
    PP --> WF
    AP --> DB
    AP --> CLI
    AP --> WSK
    AP --> IA
    WF --> VA
    WF --> DIR
    WF --> RE
    WF --> AS
    WF --> EN
    WF --> DB
    WF --> R2
    DIR --> SN
    DIR --> PSC
    DIR --> SS
    EN --> MAIL
    EN --> WSK
    MCP --> KV
```

## Agentes

| Agente | Onde vive | O que faz |
|---|---|---|
| **PrescriberAgent** | Durable Object, um por médico | Coordena. Recebe cada pedido, identifica o paciente, passa ao PrescriberPaciente dele, transmite o andamento à página e retoma pedidos que esperam o paciente. |
| **PrescriberPaciente** | Subagente do PrescriberAgent, um por paciente de cada médico | Transforma o pedido em documentos. A conversa continua entre pedidos do mesmo paciente ("muda para 50 mg" se refere ao anterior), e eles correm um de cada vez. |
| **ApothecaDoPaciente** | Durable Object, um por paciente | Monta a página de receitas e conversa sobre elas. Só lê documentos. |
| **DoctorAgent** | Worker `dr-doctor` | Agente do médico. Confere a prescrição e dá o ok antes de cada emissão. |
| **PatientAgent** | Worker `wsk` | Agente do paciente. Dono da pasta e da caixa de mensagens dele. |

### Ferramentas do PrescriberPaciente

| Grupo | Ferramentas |
|---|---|
| Paciente | `paciente`, `cadastrar_paciente`, `completar_cadastro`, `pedir_dados_ao_paciente`, `historico`, `perguntar_patient_agent` |
| Medicamento e terminologia | `medicamento`, `posologia`, `cid`, `terminologia` (só consulta), `pesquisar_web` |
| Médico | `memoria`, `oferecer_opcoes` |
| Documento | `conferir`, `emitir` |

Uma simulação roda num subagente à parte: confere tudo, mas não emite, não cadastra e não escreve ao paciente.

### Modelos

| Tarefa | Modelo | Reserva |
|---|---|---|
| Prescrever (PrescriberPaciente) | Claude Haiku 5.5 | DeepSeek V4.1 Flash |
| Ler o pedido em JSON estruturado | Claude Haiku 5.5 | GLM-5.3 |
| Decisões de resposta fixa | Gemini Decision 2 | Clef 2 |
| Conversa por voz | Gemini Live | — |
| Ditado | Whisper large v3 turbo | — |
| Pesquisa na internet | busca da Anthropic, até 5 por consulta, com fontes | — |

As chamadas externas passam pelo AI Gateway, com cache de prompt. Nas decisões de resposta fixa (apresentação do medicamento, tipo de documento sem medicamento, dia do comparecimento), confiança abaixo de 0,6 não muda o que já havia.

**Memória.** O Agent Memory tem dois perfis: o do médico, com o jeito como ele costuma prescrever, e o de cada paciente, com o que foi pedido e emitido. Os pedidos concluídos entram nos dois, sem CPF. A memória ajuda a completar, mas não substitui o que o médico escreveu.

**Diretório do médico.** Não é um agente. É a parte que guarda o que cada médico precisa para emitir: certificado e autorizações cifrados, acesso ao SNCR, logins em andamento e documentos esperando.

## Emissão: o workflow

Cada documento corre num **Workflow** durável (`apotheca-emissao`). Os passos sobrevivem a reinícios, e a espera pela Anvisa ou pela assinatura não segura nenhum processo aberto.

```mermaid
flowchart TD
    V["validar<br/>regras do tipo"] --> C{controlado?}
    C -- sim --> N["numerar<br/>reserva número SNCR do estoque"]
    N -- sem estoque --> EN(["espera o evento sncr<br/>até 7 dias por tentativa"])
    EN --> N
    C -- não --> M
    N --> M["montar<br/>PDF pronto para assinatura"]
    M --> A["assinar<br/>hash SHA-256 ao certificado"]
    A -- sem autorização --> EA(["espera o evento assinatura<br/>médico autoriza no app"])
    EA --> A
    A --> R["registrar<br/>PAdES embutido, R2, número usado"]
    R --> E["entregar<br/>e-mail, pasta do paciente"]
    E --> S["substituir<br/>se for correção, retira o anterior"]
    S --> X["caixa<br/>Receita pronta ao paciente"]
```

## Ciclo de vida de um documento

As transições são fixas no código (`src/dominio/estados.ts`). Qualquer outra é recusada. A única exceção é o cancelamento antes da assinatura, descrito em [Cancelamento](#cancelamento).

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

Cada mudança gera um evento numa tabela **só de acréscimo**. Gatilhos do banco impedem alterar ou apagar, e cada evento leva o hash do anterior, formando uma cadeia verificável.

### Correção

Quando o médico corrige um pedido ("na verdade, faz com 2 caixas"), o documento novo aponta qual ele substitui. O código confere que o antigo é do mesmo médico e do mesmo paciente e que já foi assinado ou entregue. O antigo só sai quando o novo é entregue, e a página de verificação do antigo mostra que ele foi substituído.

### Cancelamento

O médico cancela pela página, pela ferramenta `cancelar` do MCP ou por RPC. É sempre a mesma operação.

```mermaid
flowchart LR
  pede["Médico confirma<br/>o cancelamento"] --> est{"estado"}
  est -- "dispensado" --> nao["Recusa"]
  est -- "antes de assinar" --> fim["Encerra o workflow<br/>e inutiliza o número SNCR"]
  est -- "assinado ou entregue" --> can["Marca como cancelado"]
  can --> pag["Sai da página<br/>do paciente"]
  can --> ver["Verificação pública<br/>mostra cancelado"]
  can --> mail["E-mail ao paciente<br/>uma única vez"]
```

O e-mail avisa que o documento deixou de valer, sem citar o nome do medicamento, e vai com cópia oculta ao médico. O resultado (`enviado`, `sem_email` ou `falhou`) volta para quem cancelou.

### Paciente sem cadastro ou com dado faltando

Para um paciente novo bastam nome e e-mail: o cadastro e o PatientAgent são criados no consultório. CPF, nascimento, sexo e endereço só são exigidos no documento que precisa deles. O CEP completa o endereço, e o CPF é conferido pelos dígitos.

O que faltar e o médico não deu é pedido ao próprio paciente, que responde pela página dele. O pedido fica em `aguardando_paciente`, é conferido a cada 30 minutos por até 72 horas e continua sozinho quando os dados chegam. Se não chegarem, o médico é avisado.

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
    AP->>SN: /auth/login?client_url=apotheca.exemplo.med.br
    SN->>GB: login
    M->>GB: conta gov.br de sempre
    GB-->>SN: autorizado
    SN-->>AP: session_id (uso único)
    AP->>SN: /auth/token
    SN-->>AP: access_token (cerca de 5 min)
    AP->>SN: RCE e RET (1.000 por pedido) · notificações (lotes de 10, dentro da cota da VISA)
    SN-->>AP: faixas e saldos
    AP->>AP: estoque no D1, pronto para as próximas emissões
    AP-->>DA: estoque atualizado
```

- O SNCR não oferece conexão permanente: o acesso dura poucos minutos e não tem renovação. Por isso cada entrada traz o **maior lote possível**, que serve para muitas emissões.
- O estoque fica na tabela `numeracoes`, com estados `livre`, `reservado`, `usado` e `inutilizado`. Um número nunca é usado duas vezes (`UNIQUE (tipo, numero)`).
- Quando o estoque de um tipo fica baixo, o médico recebe um e-mail por dia com o botão para entrar de novo.
- Um documento sem número espera o evento `sncr` no workflow e continua sozinho quando o estoque chega.
- O endereço de retorno do login precisa terminar em `.br`, como a Anvisa exige.

| Tipo | Repõe quando restam menos de | Lote por pedido |
|---|:---:|---|
| RCE e RET | 100 | até 1.000 |
| NRA, NRB, NRB2, retinoides, talidomida | 3 | 10 |

## Assinatura digital

Todo documento sai com **assinatura qualificada ICP-Brasil** do médico, no padrão **PAdES** (assinatura embutida no PDF, validável no [validar.iti.gov.br](https://validar.iti.gov.br)).

| Forma | Como funciona | Situação |
|---|---|---|
| Certificado A1 | O médico envia o `.pfx` ou `.p12` e a senha em `/certificado`, depois do login. A senha só abre o arquivo naquele momento e não é guardada. A chave privada fica cifrada (AES-GCM). | em uso |
| Certificado em nuvem (PSC) | OAuth 2 com PKCE (S256) no prestador de confiança (IN ITI 07/2019). O médico autoriza no app do certificado; o Apotheca envia só o hash do PDF. | no código, aguardando credencial do prestador |

O PDF leva os metadados do ITI para documento de saúde: tipo do documento (`2.16.76.1.12.1.1` prescrição, `.2` atestado, `.3` solicitação de exame, `.11` relatório), CRM e UF do médico, CPF do paciente e CNES quando houver. O registro estruturado vai anexado ao PDF (`registro.json`).

## O documento

Os controlados que têm modelo eletrônico oficial saem num **PDF único**, assinado inteiro:

| Tipo | Página 1 | Depois |
|---|---|---|
| Receita de Controle Especial | Receituário no layout do Apotheca, com as orientações de uso | Modelo oficial da Anvisa, identificado como 1ª via (farmácia) e 2ª via (paciente) |
| Notificações A, B e B2 | Receituário no layout do Apotheca, com as orientações de uso | Uma folha no modelo oficial da Anvisa |

O modelo da Anvisa entra como fundo, sem mudança de layout, cor ou estrutura, e os dados preenchem os campos. Os demais documentos usam só o layout do Apotheca.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/exemplos/receita.png" alt="Receita no layout do Apotheca" width="100%"><br><sub>Receita · layout do Apotheca</sub></td>
    <td align="center" width="50%"><img src="docs/exemplos/receita-controle-especial.png" alt="Receita de Controle Especial no modelo oficial da Anvisa" width="100%"><br><sub>Receita de Controle Especial · modelo oficial da Anvisa</sub></td>
  </tr>
</table>

<sub>Exemplos com dados fictícios.</sub>

Todo documento tem:

- **QR code** que abre a página de verificação;
- **código de acesso** de seis dígitos, para a farmácia ou o paciente;
- **data e hora** de emissão no horário de Brasília;
- número SNCR, quando controlado, com instrução para registrar a dispensação em sncr.anvisa.gov.br.

## Verificação pública

`https://apotheca.exemplo.org/d/<código>/<acesso>` mostra a validação e o PDF assinado. A verificação confere a integridade do PDF, a assinatura e a cadeia do certificado até a raiz da ICP-Brasil.

- O mesmo QR pode ser lido no validar.iti.gov.br: o endereço responde no formato do VALIDAR.
- Dez códigos errados bloqueiam o documento por uma hora.
- O link do arquivo vale 10 minutos.
- Documento cancelado ou substituído aparece como tal.

## Pontos de acesso

| Ponto | Endereço | Para quê |
|---|---|---|
| Entrada | `/` | Escolha entre médico e paciente. |
| Médico | `/home` | Página do pedido. |
| Paciente | `/paciente` | Receitas do paciente. |
| MCP | `/mcp` | Ferramentas `prescrever` e `cancelar` para assistentes de IA, com OAuth. |
| A2A | `/a2a` | Protocolo Agent2Agent 1.0 em JSON-RPC: `SendMessage` e `GetTask`. Cartão em `/.well-known/agent-card.json`. |
| OAuth | `/authorize`, `/token`, `/register` | Autorização de MCP e A2A, escopo `documentos`. |
| RPC | pontos de entrada nomeados | Veja [Integração com os outros módulos](#integração-com-os-outros-módulos). |
| Verificação | `/d/<código>/<acesso>` | Página pública do documento. |
| SNCR | `/sncr`, `/sncr/entrar` | Situação da numeração e entrada pelo gov.br, com links assinados. |
| Certificado | `/certificado` | Instalação do A1 pelo médico. |
| Saúde | `/saude` | Situação do Worker. |

O endereço `.br` existe porque a Anvisa exige um retorno nesse domínio. Ele atende só a volta do SNCR, a verificação e a saúde; o resto é redirecionado ao endereço principal.

**MCP App.** O resultado de `prescrever` aparece como cartão dentro da conversa do assistente, com o documento e botões para as escolhas que faltam. O código está em `ui/`.

**Idempotência.** Repetir um pedido com a mesma chave devolve o que já foi emitido, sem emitir de novo.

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
    paciente_sessoes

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
    paciente_sessoes {
        text hash PK "SHA-256 do cookie"
        text user_id
        text slugs_json
        int criado_em
        int expira_em
        int ultimo_uso_em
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
| D1 `clinical-terminology` | Catálogo: apresentações, ingredientes, posologia, lista da Portaria 344, ATC, CID-10. Só leitura. |
| R2 `apotheca-docs` | PDFs assinados, PDFs aguardando assinatura (apagados depois) e modelos oficiais da Anvisa. |
| D1 `diretorio`, `diretorio_fluxos`, `diretorio_esperando` | Diretório de cada médico: certificado e autorizações cifrados, logins em andamento, documentos esperando. |
| Durable Objects | Conversa e pedidos de cada médico e paciente; estado da página de cada paciente. |
| Agent Memory `apotheca` | Perfis do médico e de cada paciente. |
| KV | Sessões OAuth, avisos, tentativas de código e situação do SNCR. |
| Secrets Store | Chave de cifra e credenciais dos modelos. |

## Segurança e privacidade

**Identidade**
- O JWT do Cloudflare Access é conferido de novo no Worker: assinatura, emissor, validade e audiência.
- A identidade do paciente vem sempre do servidor. O navegador nunca informa de quem são as receitas.
- O cookie do paciente é `HttpOnly`, `Secure` e `SameSite=Lax`, e o banco guarda só o hash dele.
- O cancelamento só aceita chamada da mesma origem.

**Segredos**
- Credenciais e tokens nunca entram em prompt de modelo.
- A senha do certificado A1 não é guardada, e a do gov.br nunca passa pelo Apotheca.
- Chave privada e tokens do SNCR e do PSC ficam cifrados com AES-GCM, com a chave no Secrets Store.

**Limites da IA**
- O modelo não decide conformidade nem assina.
- Nada é emitido sem o pedido do médico e o ok do DoctorAgent.
- O agente do paciente não tem ferramenta que altere documento.
- Pergunta clínica do paciente não é respondida por modelo.

**Registro**
- Eventos só de acréscimo, encadeados por hash.
- O tracing leva identificadores, nunca nome ou CPF.
- A página pública só abre com código **e** código de acesso.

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

A página do paciente usa as mesmas cores. Médico e paciente veem o mesmo Apotheca.

## Recursos na Cloudflare

Lido do `wrangler.jsonc`.

| Recurso | Nome | Binding |
|---|---|---|
| D1 | `apotheca` | `DB` |
| D1 | `clinical-terminology` | `CT` |
| R2 | `apotheca-docs` | `DOCS` |
| KV | sessões e avisos | `OAUTH_KV` |
| Durable Object | `PrescriberAgent` | `PRESCRIBER` |
| Durable Object | `ApothecaDoPaciente` | `APOTHECA_PACIENTE` |
| Workflow | `apotheca-emissao` | `EMISSAO` |
| Service binding | `dr-clientes`, `wsk`, `dr-doctor` | `DR_CLIENTES`, `WSK`, `DR_DOCTOR` |
| Workers AI e AI Gateway | — | `AI` |
| Agent Memory | `apotheca` | `MEMORIA` |
| Worker Loader | Code Mode do MCP | `LOADER` |
| Envio de e-mail | — | `EMAIL` |
| Arquivos estáticos | `publico/` | `ASSETS` |
| Tracing dos agentes | OTLP | `OTLP` |
| Secrets Store | chave de cifra, gateway, voz | `CHAVE_CIFRA`, `CF_AIG_TOKEN`, `GEMINI_API_KEY` |

## Tecnologia

| Camada | Uso |
|---|---|
| Cloudflare Workers, Durable Objects, Workflows | aplicação, estado dos agentes, emissão durável |
| Agents SDK e Think | agentes e subagentes |
| A2UI 1.0 (`@a2ui/lit`, `@a2ui/web_core`) e Lit | interface montada pelos agentes |
| pdf.js | visor, miniaturas e impressão |
| MCP, MCP Apps, A2A | acesso por assistentes e por outros agentes |
| Cloudflare Access e OAuth Provider | login do médico e autorização dos clientes |
| pdf-lib, fontkit, qrcode-generator | PDF, fontes embutidas, QR |
| PKI.js, asn1js, node-forge | CMS, PAdES, cadeia ICP-Brasil, A1 |
| Zod | esquemas de ferramentas e componentes |
| Vitest com pool de Workers | testes no runtime da Cloudflare |

## Comandos

| Comando | O que roda |
|---|---|
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` | `vitest run` |
| `npm run build:ui` | gera o HTML do MCP App a partir de `ui/` |
| `node scripts/pagina.mjs` | gera `publico/home/a2ui.js` e `publico/home/pdfjs/` |
| `npm run deploy` | `wrangler deploy` |

São 140 testes em 16 arquivos. Eles cobrem validador, estados, assinatura, PDF, composição, diretório, MCP, entrada do paciente, as duas páginas em A2UI, caixa de mensagens e verificação.

## Estrutura do repositório

```
src/
  index.ts            rotas, OAuth, exportações do Worker
  caixa.ts            assunto "Receita pronta" na caixa do paciente
  rastreio.ts         spans do tracing
  acesso/             login do médico, MCP, MCP App, A2A, RPC, SNCR, operações
  agentes/            PrescriberAgent, PrescriberPaciente, ApothecaDoPaciente, memória
  pagina/             página do médico: rotas, telas A2UI, passos, voz
  paciente/           página do paciente: entrada, conversa, telas A2UI, pedidos de dado
  diretorio/          certificado, SNCR, assinatura e pendências de cada médico
  workflows/          EmissaoWorkflow
  validador/          regras normativas por tipo de documento
  catalogo/           apresentações, lista 344, CID
  render/             PDF: layout do Apotheca, modelos da Anvisa, composição
  assinatura/         A1, PSC (OAuth PKCE), PAdES
  validacao/          verificação da assinatura e da cadeia ICP-Brasil
  sncr/               cliente da API do SNCR e estoque
  entrega/            e-mails, página de verificação, pasta do paciente
  dados/              acesso ao D1, histórico, receitas do paciente, eventos
  dominio/            tipos, estados e transições
  cripto/             cifra AES-GCM
  ia/                 leitura do pedido, decisões, pesquisa
publico/
  home/               página do médico e catálogo A2UI
  paciente/           página do paciente
ui/                   MCP App
assets/anvisa/        modelos eletrônicos oficiais (RCE, NRA, NRB, NRB2)
migrations/           esquema do D1
scripts/              geração da interface e verificações
test/                 testes no runtime de Workers
docs/                 especificação do SNCR, marca, exemplos e telas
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

## Sobre esta cópia

O código é o que está em produção em 22/12/2026. Endereços, contas e identificadores da instalação foram trocados por exemplos (`exemplo.org`, `exemplo.med.br`, `definido-na-implantacao`). Para publicar, é preciso preencher o `wrangler.jsonc` com os próprios valores.

## Autoria

Criado e mantido por **Gustavo Mendes e Silva**, IREAJE. Contato: **doctor@drgustavomendes.com**.

<p align="center"><img src="docs/marca/apotheca.svg" alt="" width="28"><br><sub>Apotheca</sub></p>
