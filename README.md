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

O **Apotheca** é o serviço de prescrição e documentos médicos da Voither. Ele recebe um pedido em linguagem natural (*"sertralina 50 mg, um de manhã, 60 dias, para a Maria"*), completa o que falta com o cadastro, o catálogo de medicamentos e as receitas anteriores, confere o resultado pelas normas brasileiras e entrega um PDF com assinatura ICP-Brasil, numerado pela Anvisa quando o medicamento é controlado.

É um único Cloudflare Worker, sem formulário de receita. A tela é montada pelo servidor em [A2UI 1.0](https://a2ui.org), e o mesmo serviço aparece em quatro lugares: no endereço próprio, dentro da página do médico, dentro da página do paciente e como ferramenta de outros agentes por MCP, A2A e RPC.

<p align="center"><img src="docs/telas/medico-documento.png" alt="Página do médico com uma receita emitida e assinada" width="88%"></p>
<p align="center"><sub>Página do médico depois de um pedido. Todas as telas deste README usam dados fictícios.</sub></p>

## Sumário

**Entender**
[Visão geral](#visão-geral) ·
[Na Voither](#na-voither) ·
[Arquitetura](#arquitetura) ·
[Micro frontends](#micro-frontends) ·
[Conexões entre Workers](#conexões-entre-workers) ·
[Interface em A2UI](#interface-em-a2ui)

**Usar**
[Começando](#começando) ·
[Página do médico](#página-do-médico) ·
[Página do paciente](#página-do-paciente) ·
[Texto livre](#texto-livre) ·
[Referência da API](#referência-da-api)

**Por dentro**
[Do pedido ao documento](#do-pedido-ao-documento) ·
[Agentes e modelos](#agentes-e-modelos) ·
[Emissão durável](#emissão-durável) ·
[Documentos e regras](#documentos-e-regras) ·
[Numeração SNCR](#numeração-sncr) ·
[Assinatura digital](#assinatura-digital) ·
[Verificação pública](#verificação-pública)

**Operar**
[Erros e recuperação](#erros-e-recuperação) ·
[Observabilidade](#observabilidade) ·
[Dados](#dados) ·
[Segurança e privacidade](#segurança-e-privacidade) ·
[Configuração](#configuração) ·
[Desenvolvimento](#desenvolvimento)

**Referência**
[Identidade visual](#identidade-visual) ·
[Normas](#normas-de-referência) ·
[Glossário](#glossário) ·
[Sobre esta cópia](#sobre-esta-cópia) ·
[Autoria](#autoria)

## Visão geral

| Pergunta | Resposta |
|---|---|
| Quem pede | O médico, pela página dele, por voz, por um assistente de IA (MCP) ou por outro agente (A2A, RPC). |
| Quem interpreta | O PrescriberPaciente, um agente por paciente de cada médico. |
| Quem decide se está conforme | O validador, em código determinístico. Nenhum modelo de IA decide conformidade. |
| Quem libera a emissão | O DoctorAgent, agente do médico, em outro Worker. Sem o ok dele nada é emitido. |
| Quem numera os controlados | O SNCR da Anvisa, em produção. |
| Quem assina | O certificado ICP-Brasil do médico, no padrão PAdES. |
| O que o paciente recebe | E-mail com o PDF (se houver e-mail no cadastro), o documento na página dele e o aviso "Receita pronta" na caixa de mensagens. |

### Garantias do sistema

Estas propriedades valem para qualquer canal e são sustentadas por código ou pelo banco, não por instrução a modelo.

| Garantia | Como é sustentada |
|---|---|
| Um pedido repetido não emite duas vezes | Chave de idempotência única em `pedidos` e no agente do paciente. |
| Um número SNCR não vale para dois documentos | `UNIQUE (tipo, numero)` no estoque e `UNIQUE` em `documentos.numero_sncr`. |
| Um documento só muda de estado por caminho previsto | Tabela de transições em `src/dominio/estados.ts` e atualização condicionada ao estado lido. |
| O histórico não se altera | Eventos só de acréscimo, com gatilhos no banco e cadeia de hashes. |
| Falha de aviso não desfaz emissão | Entrega, pasta e caixa vêm depois do documento assinado. |
| O paciente só vê o que é dele | A identidade vem do servidor, nunca do navegador. |

### Fora do escopo

O Apotheca não mantém o cadastro oficial do paciente, a agenda, a consulta nem os pagamentos. Ele também não tem fluxo para o paciente pedir receita. O envio à RNDS está preparado no código e **desligado** (`RNDS_ATIVO=false`).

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
| <img src="docs/marca/ward.svg" alt="" height="22"> | Voither Ward | gestão | cornalina `#B64E10` | |
| <img src="docs/marca/polypress.svg" alt="" height="22"> | Voither Polypress | mídia | turmalina `#A8347F` | [WorkerMultimodalMedia](https://github.com/myselfgus/WorkerMultimodalMedia) |

Infraestrutura comum aos módulos: [WorkerDevelopWorker](https://github.com/myselfgus/WorkerDevelopWorker), [TrainingNewTrainees](https://github.com/myselfgus/TrainingNewTrainees), [LinguisticClinicalCorpus](https://github.com/myselfgus/LinguisticClinicalCorpus), [StageRTT](https://github.com/myselfgus/StageRTT), [StageMCP](https://github.com/myselfgus/StageMCP).

## Começando

### Como médico

1. Abra [`/home`](https://apotheca.exemplo.org/home) e entre com o login da equipe (Cloudflare Access).
2. Instale o certificado A1 uma vez em `/certificado`.
3. Para medicamentos controlados, entre no gov.br pelo botão que o próprio Apotheca mostra. Ele traz um lote de números do SNCR.
4. Escreva ou fale o pedido, por exemplo: *"atestado de 3 dias para a Maria, a partir de hoje"*.

### Por um assistente de IA (MCP)

O servidor MCP fica em `/mcp`, com OAuth 2.1 e registro dinâmico de cliente. Em um cliente que aceite MCP remoto, basta o endereço:

```bash
claude mcp add --transport http apotheca https://apotheca.exemplo.org/mcp
```

O navegador abre o login do médico, e a conversa passa a ter as ferramentas `prescrever` e `cancelar`.

### No código

```bash
npm install
npm run typecheck
npm run test
```

Os testes correm no runtime de Workers, com D1, R2 e KV locais. Não precisam de conta na Cloudflare nem de credencial. Veja [Desenvolvimento](#desenvolvimento).

## Arquitetura

### Contexto

Quem usa o Apotheca e de quais sistemas ele depende.

```mermaid
flowchart TB
  medico(["Médico"])
  paciente(["Paciente"])
  farmacia(["Farmácia ou terceiro"])
  agentes(["Assistentes e agentes externos"])

  apotheca["<b>Voither Apotheca</b><br/>pedido em linguagem natural<br/>vira documento assinado"]

  subgraph voither["Outros Workers da Voither"]
    doctor["dr-doctor<br/>página e agente do médico"]
    clientes["dr-clientes<br/>cadastro, login e página do paciente"]
    wsk["wsk<br/>agente, pasta e caixa do paciente"]
  end

  subgraph externos["Sistemas externos"]
    sncr["SNCR · Anvisa<br/>via gov.br"]
    icp["ICP-Brasil<br/>certificado do médico"]
    modelos["Modelos de IA<br/>via AI Gateway"]
  end

  medico -->|"pede, corrige, cancela"| apotheca
  paciente -->|"lê e baixa"| apotheca
  farmacia -->|"confere o QR"| apotheca
  agentes -->|"MCP · A2A"| apotheca
  apotheca <-->|"service bindings"| voither
  apotheca -->|"numeração"| sncr
  apotheca -->|"assinatura e cadeia"| icp
  apotheca -->|"interpretação e voz"| modelos

  classDef topazio stroke:#AB7306,stroke-width:4px
  class apotheca topazio
```

### Contêineres

O que existe dentro do Worker e onde cada parte guarda estado.

```mermaid
flowchart LR
  subgraph entrada["Entradas"]
    pagm["Página do médico"]
    pagp["Página do paciente"]
    prot["MCP · A2A · RPC"]
    pub["/d · /sncr · /certificado"]
  end

  subgraph estado["Agentes · Durable Objects"]
    pr["PrescriberAgent<br/>um por médico"]
    pp["PrescriberPaciente<br/>um por paciente do médico"]
    ap["ApothecaDoPaciente<br/>um por paciente"]
  end

  subgraph nucleo["Núcleo determinístico"]
    mont["montagem"]
    val["validador"]
    dir["diretório do médico"]
  end

  wf[["EmissaoWorkflow<br/>um por documento"]]

  subgraph dados["Armazenamento"]
    db[("D1 apotheca")]
    ct[("D1 clinical-terminology")]
    r2[("R2 apotheca-docs")]
    kv[("KV")]
  end

  pagm --> pr
  prot --> pr
  pagp --> ap
  pub --> dir
  pub --> db
  pr --> pp
  pp --> mont
  mont --> ct
  mont --> val
  pp --> dir
  dir --> wf
  dir --> db
  wf --> db
  wf --> r2
  ap --> db
  pub --> kv

  classDef topazio stroke:#AB7306,stroke-width:2px
  class pr,pp,ap,wf topazio
```

### Decisões de projeto

| Decisão | Motivo | Custo aceito |
|---|---|---|
| O modelo interpreta, o código decide | Conformidade precisa ser repetível e auditável. | Regra nova exige mudança de código e teste. |
| Um Workflow por documento | A espera pela Anvisa ou pela assinatura pode durar dias e sobrevive a reinícios. | Cada passo precisa tolerar repetição. |
| Um agente por paciente de cada médico | A conversa continua entre pedidos ("muda para 50 mg") sem misturar pacientes. | Os pedidos do mesmo paciente correm em fila. |
| Tela por mensagens A2UI | Médico e paciente usam o mesmo catálogo, e o servidor nunca manda HTML gerado por modelo. | Componente novo precisa existir antes no catálogo. |
| Páginas inteiras compostas por service binding | Cada Worker publica sozinho, e a página fica no mesmo domínio e na mesma sessão. | A página de fora precisa repassar pedido, WebSocket e cabeçalhos. |
| Estoque próprio de números do SNCR | O acesso à Anvisa dura cerca de 5 minutos. | O médico entra no gov.br quando o estoque baixa. |

## Micro frontends

A mesma interface do Apotheca aparece dentro de dois outros produtos. Cada um é um Worker com publicação própria, e a composição acontece **no servidor, por rota**: a página de fora reserva `/area/apotheca/*` e repassa o pedido ao Apotheca por service binding. O navegador vê um só domínio.

```mermaid
flowchart LR
  subgraph nav["Navegador"]
    subgraph md["Página do médico"]
      if1["iframe da aba Apotheca"]
    end
    subgraph us["Página do paciente"]
      if2["iframe da aba Apotheca"]
    end
    direto["Endereço próprio<br/>/home e /paciente"]
  end

  subgraph hosp["Workers que hospedam"]
    doctor["dr-doctor<br/>confere o Access"]
    clientes["dr-clientes<br/>confere a sessão"]
  end

  subgraph apo["Worker apotheca"]
    e1["ApothecaPagina"]
    e2["ApothecaPacientePagina"]
    rotas["rotas próprias"]
    arq["publico/<br/>catálogo A2UI compartilhado"]
  end

  if1 -->|"/area/apotheca/*"| doctor
  if2 -->|"/area/apotheca/*"| clientes
  doctor -->|"x-apotheca-email"| e1
  clientes -->|"userId e slugs"| e2
  direto --> rotas
  e1 --> arq
  e2 --> arq
  rotas --> arq

  classDef topazio stroke:#AB7306,stroke-width:3px
  classDef esmeralda stroke:#00764F,stroke-width:2px
  classDef safira stroke:#3A58C3,stroke-width:2px
  class e1,e2,rotas,arq topazio
  class doctor esmeralda
  class clientes safira
```

### Como um pedido atravessa a aba

```mermaid
sequenceDiagram
    autonumber
    participant N as iframe
    participant H as Worker que hospeda
    participant E as entrypoint do Apotheca
    participant A as agente (Durable Object)

    N->>H: GET /area/apotheca/
    H->>H: confere a sessão e a origem
    H->>E: pedido sem Cookie e sem Authorization, com a identidade à parte
    E-->>H: página
    H-->>N: página no mesmo domínio
    N->>H: WebSocket /area/apotheca/ws
    H->>E: repassa o upgrade
    E->>A: instância escolhida pela identidade
    A-->>N: mensagens A2UI
```

### Contrato de cada aba

| | Aba do médico | Aba do paciente |
|---|---|---|
| Hospeda | `dr-doctor` | `dr-clientes` |
| Entrypoint | `ApothecaPagina.fetch(request)` | `ApothecaPacientePagina.pagina(request, identidade)` |
| Identidade | Cabeçalho `x-apotheca-email`, apagado se vier do navegador e reescrito por quem hospeda. O Apotheca confere o e-mail em `MEDICOS_ACCESS`. | `{ userId, slugs, base }`, montado da sessão. O nome do agente nasce do `userId`. |
| Métodos | `GET`, `HEAD`, WebSocket e `POST` da mesma origem (áudio, anexo, cancelar) | `GET`, `HEAD` e WebSocket |
| Permissões do iframe | Microfone, copiar e tela cheia | As padrão |
| Moldura | Quem hospeda troca `X-Frame-Options: DENY` por `SAMEORIGIN` | O Apotheca já responde `SAMEORIGIN` |
| Conta | O botão de usuário do Apotheca não aparece | Igual |
| Abas trocadas | O iframe carrega na primeira abertura e continua vivo | Igual. Recarrega só depois de erro |

### O que é compartilhado e o que não é

- **Compartilhado entre as duas páginas do Apotheca:** `a2ui.js`, `componentes.js`, `componentes.css` e o visor `pdfjs/`. Um componente novo aparece no médico e no paciente na mesma publicação.
- **Não compartilhado com quem hospeda:** biblioteca, estilo, estado e código. Não há Module Federation nem pacote comum. O contrato é HTTP, WebSocket e identidade.
- **Caminhos relativos:** a página pede `ws`, `recentes` e `pdf/<código>` sem barra inicial. Por isso funciona em `/home`, `/paciente` e `/area/apotheca` sem mudança.
- **Falha isolada:** se o Apotheca não responder, só a aba mostra erro. O paciente continua vendo as outras partes da página dele. Os PDFs com código do Apotheca saem da lista de documentos até a situação deles poder ser conferida.

O cartão que aparece na conversa de um assistente de IA é um terceiro tipo de tela embutida, feito com MCP Apps (`ui://apotheca/documento.html`). O código dele está em `ui/` e não usa os arquivos das páginas.

## Conexões entre Workers

Os Workers se chamam por **service binding com entrypoint nomeado**. Essas chamadas não passam pela internet, e um entrypoint não tem endereço público.

```mermaid
flowchart LR
  subgraph chama["Quem chama"]
    d1["dr-doctor"]
    w1["wsk"]
    c1["dr-clientes"]
  end
  subgraph rx["Voither Apotheca"]
    pag["ApothecaPagina"]
    rpc["ApothecaRpc"]
    pac["ApothecaPaciente"]
    pacp["ApothecaPacientePagina"]
    nuc["núcleo, agentes<br/>e emissão"]
  end
  subgraph usa["O que o Apotheca chama"]
    d2["dr-doctor<br/>DoctorRPC"]
    w2["wsk<br/>WskRPC"]
    c2["dr-clientes<br/>ClientesRPC"]
  end

  d1 -->|"aba do médico"| pag
  d1 -->|"prescrever, cancelar, numeração"| rpc
  w1 -->|"prescrever"| rpc
  c1 -->|"lista, PDF, sair"| pac
  c1 -->|"aba do paciente"| pacp
  pag --> nuc
  rpc --> nuc
  pac --> nuc
  pacp --> nuc
  nuc -->|"ok antes de emitir"| d2
  nuc -->|"dados, pasta, caixa"| w2
  nuc -->|"login e cadastro"| c2

  classDef topazio stroke:#AB7306,stroke-width:3px
  classDef esmeralda stroke:#00764F,stroke-width:2px
  classDef safira stroke:#3A58C3,stroke-width:2px
  class rpc,pag,pac,pacp,nuc topazio
  class d1,d2 esmeralda
  class c1,c2,w1,w2 safira
```

### O que o Apotheca oferece

| Entrypoint | Quem usa | Operações | Limite |
|---|---|---|---|
| `ApothecaRpc` | `dr-doctor`, `wsk` | `prescrever`, `pedido`, `previa`, `documento`, `cancelar`, `paciente`, `numeracao`, `sncr`, `sessao`, `cadastrarMedico` | O médico é um argumento. Quem chama precisa ser de confiança. |
| `ApothecaPagina` | `dr-doctor` | A página do pedido, com WebSocket | Só para e-mail da lista de médicos. |
| `ApothecaPaciente` | `dr-clientes` | `documentos`, `pdf`, `encerrarSessoes` | Não prescreve, não cancela e não lista por médico. |
| `ApothecaPacientePagina` | `dr-clientes` | A página de receitas, com WebSocket | Só com identidade montada no servidor. |

### O que o Apotheca usa

| Binding | Para quê | Se estiver fora |
|---|---|---|
| `DR_DOCTOR` → `DoctorRPC` | `conferirPrescricao` antes de **cada** emissão. O DoctorAgent confere que o pedido é do médico dele, registra o que vai sair e devolve o ok. | Nada é emitido. |
| `DR_CLIENTES` → `ClientesRPC` | Troca do código de login do paciente, dado que falta e gravação da resposta no cadastro. | A entrada direta do paciente volta à tela inicial. A lista de receitas de quem já entrou continua. |
| `WSK` → `WskRPC` | Dados do paciente, cadastro novo, cópia do PDF na pasta, "Receita pronta" e pergunta ao médico. | O documento sai mesmo assim. A falha da pasta e a da caixa ficam registradas nos eventos. |

### Mensagens entre os agentes

O DoctorAgent e o PatientAgent trocam mensagens por assunto, como e-mail. O Apotheca participa em dois pontos:

- depois da entrega, abre o assunto **"Receita pronta"** na caixa do paciente, com identificador fixo por documento, para que a repetição do passo não duplique o aviso;
- quando o paciente faz uma pergunta clínica, oferece mandá-la ao médico e só envia se ele escolher.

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

A página é uma linha de pedido e, embaixo, os documentos.

| Recurso | Como funciona |
|---|---|
| **Texto** | O pedido em frase livre, até 8.000 caracteres. |
| **Texto livre** | Três botões, **Receita livre**, **Controle especial livre** e **Documento livre**, para imprimir exatamente o que foi escrito. Veja [Texto livre](#texto-livre). |
| **Ditado** | O áudio é transcrito pelo Whisper large v3 turbo e vira texto no campo. |
| **Conversa por voz** | Conversa contínua com o Gemini Live. O modelo de voz só tem duas ferramentas, enviar e parar o pedido. Quem prescreve continua sendo o PrescriberAgent. |
| **Anexos** | Até 4 arquivos de até 10 MB, convertidos em texto. Entram até 6.000 caracteres de cada um. |
| **Andamento** | Cada passo aparece em linguagem comum enquanto o agente trabalha. |
| **Opções** | Quando falta uma escolha, as alternativas viram botões. |
| **Parar** | Interrompe o pedido. O que já foi emitido permanece. |
| **Recentes** | Em lista, tabela ou quadro. A escolha fica guardada no aparelho. |
| **Busca por paciente** | `@` e o nome mostram só os documentos daquele paciente. |
| **Canceladas** | Aba só do médico, com data e motivo. O PDF cancelado abre só para leitura. |
| **Cancelar** | No documento aberto, com confirmação e motivo opcional. |

Ao tocar no campo no celular a tela fica fixa, sem zoom.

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

## Do pedido ao documento

```mermaid
sequenceDiagram
    autonumber
    actor M as Médico
    participant C as Canal
    participant P as PrescriberPaciente
    participant V as Montagem e validador
    participant D as DoctorAgent
    participant W as EmissaoWorkflow
    participant X as SNCR e certificado
    actor Pa as Paciente

    M->>C: "Agoxom, caixa de 28, à noite, para a Maria"
    C->>P: prescrever(texto, paciente, chave)
    P->>P: cadastro, catálogo, receitas anteriores, memória
    P-->>C: andamento em A2UI
    P->>V: documentos montados
    alt falta algo
        V-->>P: recusas {campo, regra, onde_buscar}
        P->>P: busca o que falta e monta de novo
    else conforme
        V-->>P: sem recusas
    end
    P->>D: conferirPrescricao(documentos)
    D-->>P: ok
    P->>W: um workflow por documento
    W->>X: número SNCR, se controlado
    W->>X: hash do PDF para assinar
    W->>W: embute a assinatura e registra
    W->>Pa: e-mail, pasta e "Receita pronta"
    P-->>C: documento em A2UI
    C-->>M: "Emitido e assinado"
```

### Estados da resposta

`prescrever` espera a emissão por até 75 segundos e devolve um destes estados. A emissão não depende dessa espera.

| `estado` | Significado | O que quem chamou faz |
|---|---|---|
| `emitido` | Documentos assinados, com link e código de acesso. | Nada. |
| `aguardando` | Falta entrar no gov.br ou autorizar a assinatura. Vem com `pendencias[].url`. | Mostrar o link. A emissão continua sozinha depois. |
| `aguardando_paciente` | Falta um dado que foi pedido ao próprio paciente. | Nada, ou informar o dado. |
| `pendente` | Falta algo que só o médico decide, ou o pedido não terminou. Vem com `mensagem` e, às vezes, `opcoes`. | Responder. |
| `em_andamento` | Passou de 75 segundos e a emissão segue em segundo plano. | Repetir com a **mesma chave** para ver a situação. |

### Como o pedido é completado

Quando o médico não diz a dose ou a posologia, a ordem é: o que ele escreveu, a prescrição anterior do mesmo paciente e, por fim, a posologia registrada no catálogo e na bula. A falta de dose não interrompe o pedido.

- **Marca.** O nome comercial fica como o médico disse.
- **Liberação prolongada.** "Frontal XR" não é trocado pelo Frontal comum. XR, XL, SR, CR, ER, LP, LA e OD contam como medicamento diferente do comum. Se o médico pediu ação prolongada e ela não existe no catálogo, o agente mostra as opções e não troca por conta própria.
- **Repetição.** Se o mesmo medicamento saiu nos últimos 30 dias, o agente precisa dizer se é correção (`substitui`) ou receita nova antes de emitir.

### Paciente sem cadastro ou com dado faltando

Para um paciente novo bastam nome e e-mail. CPF, nascimento, sexo e endereço só são exigidos no documento que precisa deles. O CEP completa o endereço, e o CPF é conferido pelos dígitos.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> aguardando_paciente: pede o dado por e-mail
    aguardando_paciente --> aguardando_paciente: confere a cada 30 min
    aguardando_paciente --> emissao: dado chegou
    aguardando_paciente --> avisar_medico: 72 h sem resposta
    emissao --> [*]
    avisar_medico --> [*]
```

## Texto livre

Para fórmula manipulada, produto fora do catálogo ou documento que não cabe nos tipos previstos. O corpo sai no PDF **palavra por palavra**, com as linhas do médico.

<p align="center"><img src="docs/telas/medico-texto-livre.png" alt="Campo do pedido no modo Receita livre, com uma fórmula manipulada fictícia" width="80%"></p>

A primeira linha é o nome do paciente e o resto é o conteúdo, até 8.000 caracteres. Nesse modo, Enter cria uma linha nova.

```mermaid
flowchart TD
  botao["Médico escolhe o modo"] --> modo{"modo"}
  modo -->|"Receita livre"| rs["RECEITA_SIMPLES"]
  modo -->|"Controle especial livre"| rce["RCE"]
  modo -->|"Documento livre"| dl["DOCUMENTO_LIVRE"]
  rs --> busca["Procura no catálogo toda<br/>substância ou marca citada"]
  rce --> busca
  busca --> contr{"cita controlado?"}
  contr -->|"sim"| muda["Usa o receituário<br/>da lista mais restritiva"]
  contr -->|"não"| fica["Mantém o tipo escolhido"]
  muda --> cabe{"cabe no modelo oficial?"}
  fica --> cabe
  cabe -->|"não"| recusa["Recusa: encurtar ou dividir"]
  cabe -->|"sim"| emite["Validador, DoctorAgent e emissão"]
  dl --> emite
```

| Regra | Detalhe |
|---|---|
| O modelo não reescreve | Pelo botão, o corpo entra direto no documento. Por frase comum, MCP ou A2A, o texto livre montado pelo agente é comparado com o pedido e recusado se não for cópia literal. |
| Controlado citado vai ao receituário certo | Trechos de 1 a 5 palavras são comparados com princípios ativos e marcas do catálogo. |
| Limite do modelo da Anvisa | RCE, NRA, NRB e NRB2 aceitam até 24 linhas de 100 caracteres. A letra diminui até caber, e nada é cortado. |
| Dose e quantidade | Não são exigidas em separado, porque fazem parte do texto. |
| O que continua valendo | Identificação do médico e do paciente, endereço quando exigido, numeração, assinatura e registro. |

## Agentes e modelos

| Agente | Onde vive | O que faz |
|---|---|---|
| **PrescriberAgent** | Durable Object, um por médico | Recebe cada pedido, identifica o paciente, passa ao PrescriberPaciente, transmite o andamento e retoma pedidos que esperam o paciente. |
| **PrescriberPaciente** | Subagente, um por paciente de cada médico | Transforma o pedido em documentos, um pedido de cada vez, em até 30 passos. |
| **ApothecaDoPaciente** | Durable Object, um por paciente | Monta a página de receitas e conversa sobre elas. Só lê documentos. |
| **DoctorAgent** | Worker `dr-doctor` | Agente do médico. Libera cada emissão. |
| **PatientAgent** | Worker `wsk` | Agente do paciente. Dono da pasta e da caixa de mensagens. |

### Ferramentas do PrescriberPaciente

| Grupo | Ferramentas |
|---|---|
| Paciente | `paciente`, `cadastrar_paciente`, `completar_cadastro`, `pedir_dados_ao_paciente`, `historico`, `perguntar_patient_agent` |
| Medicamento e terminologia | `medicamento`, `posologia`, `cid`, `terminologia` (só consulta), `pesquisar_web` |
| Médico | `memoria`, `oferecer_opcoes` |
| Documento | `conferir`, `emitir` |

Uma simulação roda num subagente à parte: confere tudo, mas não emite, não cadastra e não escreve ao paciente.

### Modelos e reservas

| Tarefa | Modelo | Reserva | Sem nenhum dos dois |
|---|---|---|---|
| Prescrever | Claude Haiku 5.5 | DeepSeek V4.1 Flash | `pendente`, com o motivo |
| Ler o pedido em JSON | Claude Haiku 5.5 | GLM-5.3 | Erro "não foi possível interpretar o pedido" |
| Decisões de resposta fixa | Gemini Decision 2 | Clef 2 | Mantém o valor que já havia |
| Página do paciente | Claude Haiku 5.5 | DeepSeek V4.1 Flash | A lista continua, só a conversa para |
| Conversa por voz | Gemini Live | Ditado por gravação | Texto |
| Ditado | Whisper large v3 turbo | | Texto |
| Pesquisa na internet | Busca da Anthropic, até 5 por consulta | | O agente segue sem ela |

As chamadas passam pelo AI Gateway, com cache de prompt. Nas decisões de resposta fixa, confiança abaixo de 0,6 não muda nada.

**Memória.** O Agent Memory tem um perfil do médico e um de cada paciente, sem CPF. Ela ajuda a completar, mas não substitui o que o médico escreveu.

**Diretório do médico.** Não é um agente. É a parte do código que guarda certificado, autorizações, acesso ao SNCR e documentos esperando.

## Emissão durável

Cada documento corre num **Workflow** próprio (`apotheca-emissao`). Nenhum processo fica aberto durante as esperas.

```mermaid
flowchart TD
    V["validar"] --> C{"controlado?"}
    C -- sim --> N["numerar"]
    C -- não --> M["montar o PDF"]
    N -- "reservado" --> M
    N -- "não há" --> EN(["espera o evento sncr<br/>até 7 dias por vez"])
    EN --> N
    M --> A["assinar o hash"]
    A -- "autorizado" --> R["registrar o PDF assinado"]
    A -- "sem autorização" --> EA(["espera o evento assinatura<br/>até 7 dias por vez"])
    EA --> A
    R --> E["entregar"]
    E --> S["substituir o anterior,<br/>se for correção"]
    S --> X["caixa: Receita pronta"]

    V -. "regra não atendida" .-> F1["para · recusas gravadas"]
    N -. "esgotou as esperas" .-> F2["para · sem número"]
    A -. "esgotou as esperas" .-> F3["para · sem assinatura"]
    X -. "5 novas tentativas" .-> F4["evento caixa:falha<br/>documento continua válido"]

    classDef falha stroke:#AF283D,stroke-dasharray:4 3
    class F1,F2,F3,F4 falha
```

| Passo | Faz | Por que pode repetir |
|---|---|---|
| `validar` | Confere as regras e grava recusas. | Só age em `rascunho`. |
| `numerar-n` | Reserva um número do estoque. | Se o documento já tem número, devolve o mesmo. |
| `montar` | Gera o PDF com o espaço da assinatura em `pre/<id>.pdf`. | Sobrescreve a mesma chave. |
| `assinar-n` | Assina o SHA-256 com o certificado. | O hash é o do PDF já preparado. |
| `registrar` | Embute a assinatura, grava em `docs/<médico>/<id>.pdf` e marca o número como usado. | Mesma chave no R2, e o estado só muda uma vez. |
| `entregar` | Envia o e-mail, copia para a pasta e grava o resultado. | O estado só muda se ainda for `assinado`. Uma falha entre o envio e a gravação pode repetir o e-mail. |
| `substituir` | Retira o documento corrigido. | Só age sobre `entregue` ou `assinado`. |
| `caixa` | Abre "Receita pronta". | Identificador fixo por documento. |

### Ciclo de vida

```mermaid
stateDiagram-v2
    [*] --> rascunho
    rascunho --> validado
    validado --> aguardando_numeracao: controlado sem estoque
    validado --> numerado: controlado
    validado --> aguardando_assinatura: comum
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

As transições são fixas em `src/dominio/estados.ts`, e a gravação só acontece se o estado ainda for o que foi lido. A única exceção é o cancelamento antes da assinatura, que encerra o workflow e vai direto a `cancelado`.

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

## Documentos e regras

### Tipos

| Documento | Código | Número SNCR | Layout |
|---|---|:---:|---|
| Notificação de Receita A (amarela) | `NRA` | sim | modelo oficial da Anvisa |
| Notificação de Receita B (azul) | `NRB` | sim | modelo oficial da Anvisa |
| Notificação de Receita B2 | `NRB2` | sim | modelo oficial da Anvisa |
| Notificação de Receita de Retinoides | `NRR` | sim | Apotheca, sem marca |
| Notificação de Receita de Talidomida | `NRT` | sim | Apotheca, sem marca |
| Receita de Controle Especial | `RCE` | sim | modelo oficial da Anvisa |
| Receita sujeita à retenção | `RET` | sim | Apotheca |
| Termo de responsabilidade | `TERMO` | | Apotheca |
| Receita | `RECEITA_SIMPLES` | | Apotheca |
| Atestado médico, de acompanhamento e de saúde | `ATESTADO_*` | | Apotheca |
| Declaração de comparecimento | `DECLARACAO_COMPARECIMENTO` | | Apotheca |
| Solicitação de exames | `SOLICITACAO_EXAMES` | | Apotheca |
| Encaminhamento | `ENCAMINHAMENTO` | | Apotheca |
| Relatório circunstanciado e especializado | `RELATORIO_*` | | Apotheca |
| Laudo e parecer | `LAUDO`, `PARECER` | | Apotheca |
| Documento em texto livre | `DOCUMENTO_LIVRE` | | Apotheca |

São 20 tipos, todos com assinatura qualificada ICP-Brasil. Notificações e Receitas de Controle Especial levam **um medicamento por documento**: um pedido com três controlados vira três documentos.

### Regras conferidas antes de emitir

| Regra | Fundamento |
|---|---|
| Nome, conselho, número, UF e endereço do médico | CFM 2.299/2021, art. 3 |
| Nome e documento do paciente (CPF com dígito válido, ou CNS), data e hora | CFM 2.299/2021, art. 3 |
| Numeração vinculada ao CPF do prescritor | RDC 1.000/2025 |
| Medicamento com nome, concentração e forma, posologia e quantidade | CFM 2.381/2024 |
| A lista da substância define a receita: A1 a A3 em NRA, B1 em NRB, B2 em NRB2, C1, C4 e C5 em RCE, C2 em retinoides, C3 em talidomida | Portaria SVS/MS 344/1998 |
| Duração máxima: NRA 30 dias, NRB 60, NRB2 30, retinoides 30, talidomida 30, RCE 60 | Portaria SVS/MS 344/1998 |
| RCE de antiepilépticos (ATC N03) e antiparkinsonianos (N04) até 180 dias | Portaria SVS/MS 344/1998 |
| O mesmo medicamento não aparece duas vezes no documento | evita somar durações acima do limite |
| Anabolizante (lista C5) traz o CID | Lei 9.965/2000, art. 1º |
| Notificação: um medicamento, endereço completo do paciente e número SNCR | Portaria 344/1998 e RDC 1.000/2025 |
| Receita de Controle Especial: endereço do paciente | Portaria 344/1998 |
| Receita de retenção: nascimento e sexo do paciente | RDC 471/2021, art. 6 |
| Retinoides e talidomida: sexo do paciente, que define o termo | RDC 11/2011 e regulamentação dos retinoides |
| Texto livre em modelo oficial: até 24 linhas de 100 caracteres | espaço do modelo da Anvisa |

### Formato do PDF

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

## Numeração SNCR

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

- O acesso dura cerca de 5 minutos. O código renova quando o SNCR devolve um token de renovação, mas não conta com isso. Por isso cada entrada traz o **maior lote possível**, que serve para muitas emissões.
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

## Verificação pública

`https://apotheca.exemplo.org/d/<código>/<acesso>` mostra a validação e o PDF assinado. A verificação confere a integridade do PDF, a assinatura e a cadeia do certificado até a raiz da ICP-Brasil.

- O mesmo QR pode ser lido no validar.iti.gov.br: o endereço responde no formato do VALIDAR.
- Dez códigos errados bloqueiam o documento por uma hora.
- O link do arquivo vale 10 minutos.
- Documento cancelado ou substituído aparece como tal.

## Referência da API

### Endereços

| Endereço | Método | Autenticação | Para quê |
|---|---|---|---|
| `/` | GET | | Escolha entre médico e paciente |
| `/home` e `/home/*` | GET, POST, WS | Cloudflare Access | Página do médico |
| `/entrar-paciente` | GET | Código de uso único | Volta do login do paciente |
| `/paciente` e `/paciente/*` | GET, WS | Cookie de sessão | Página do paciente |
| `/paciente/sair` | POST | Cookie, mesma origem | Encerra as sessões do paciente |
| `/mcp` | Streamable HTTP | OAuth | Ferramentas para assistentes |
| `/a2a` | POST | OAuth | Agent2Agent 1.0 em JSON-RPC |
| `/.well-known/agent-card.json` | GET | | Cartão do agente |
| `/authorize`, `/token`, `/register` | | OAuth 2.1 | Escopo `documentos`, token de 1 hora |
| `/d/<código>/<acesso>` | GET | Código de acesso | Verificação pública |
| `/sncr`, `/sncr/entrar` | GET | Link assinado | Estoque e entrada pelo gov.br |
| `/certificado` | GET, POST | Cloudflare Access | Instalação do A1 |
| `/saude` | GET | | `{"ok": true}` |

O endereço `.br` existe porque a Anvisa exige um retorno nesse domínio. Ele atende só a volta do SNCR, a verificação e `/saude`. O resto é redirecionado (308) ao endereço principal.

### Rotas da página do médico

Valem depois de `/home` e de `/area/apotheca`.

| Rota | Método | Resposta |
|---|---|---|
| `ws` | WebSocket | Pedido e telas A2UI |
| `voz` | WebSocket | Conversa por voz: PCM de 16 kHz na ida e 24 kHz na volta |
| `recentes?vista=&canceladas=&paciente=` | GET | Mensagens A2UI dos documentos |
| `pacientes` | GET | Nomes para a busca com `@` |
| `pdf/<código>?baixar=1` | GET | PDF assinado |
| `cancelar/<código>` | POST | Situação e resultado do e-mail |
| `ouvir` | POST | Texto do áudio, até 25 MB |
| `anexo` | POST | Texto do arquivo, até 10 MB |

### WebSocket da página

O navegador manda `pedido` ou `parar`. O servidor devolve mensagens A2UI e um `fim`.

```json
[
  { "tipo": "pedido", "chave": "k-01", "texto": "sertralina 50 mg, um de manhã, 60 dias, para a Maria" },
  { "tipo": "pedido", "chave": "k-02", "texto": "Maria Exemplo da Silva",
    "livre": { "modo": "receita", "corpo": "Minoxidil 5%\nVeículo capilar qsp 60 mL\nAplicar 1 mL à noite." } },
  { "tipo": "fim", "espera": false, "emitido": true, "resumo": "Emitido e assinado: Receita de Maria Exemplo da Silva." }
]
```

`livre.modo` aceita `receita`, `controle_especial` e `documento`.

### MCP

| Ferramenta | Entrada | Saída |
|---|---|---|
| `prescrever` | `texto`, `paciente` (`slug`, `cpf` ou `nome`), `chave` | Resposta de [`prescrever`](#estados-da-resposta), em texto, em `structuredContent` e em cartão |
| `cancelar` | `id` (id ou código), `motivo` | `estado` e `email` (`enviado`, `sem_email` ou `falhou`) |

### A2A

Métodos `SendMessage` e `GetTask`. Os nomes da versão 0.3, `message/send` e `tasks/get`, também são aceitos. Não há streaming nem notificação push.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "pedido-2026-12-23-01",
      "role": "ROLE_USER",
      "parts": [
        { "text": "Hemograma e TSH para a Maria Exemplo" },
        { "data": { "paciente": { "nome": "Maria Exemplo da Silva" }, "chave": "pedido-2026-12-23-01" } }
      ]
    }
  }
}
```

| `estado` | Estado da tarefa |
|---|---|
| `emitido` | `TASK_STATE_COMPLETED` |
| `em_andamento` | `TASK_STATE_WORKING` |
| `aguardando`, `aguardando_paciente`, `pendente` | `TASK_STATE_INPUT_REQUIRED` |

### RPC

```ts
// wrangler.jsonc de quem chama:
// { "binding": "APOTHECA", "service": "apotheca", "entrypoint": "ApothecaRpc" }

const r = await env.APOTHECA.prescrever("CRM-SP-000000", {
  texto: "Receita de sertralina 50 mg, um de manhã, 60 dias",
  paciente: { slug: "maria-exemplo" },
  chave: "consulta-0142-receita",
});

if (r.estado === "aguardando") mostrarLinks(r.pendencias);
```

### Idempotência e limites

Mande sempre uma `chave` própria e estável. Repetir a mesma chave devolve a situação atual do pedido e nunca emite de novo. Sem chave, cada chamada é um pedido novo. No A2A, a falta de `chave` usa o `messageId`.

| Limite | Valor |
|---|---|
| Pedido pela página | 8.000 caracteres |
| Chave | 120 caracteres |
| Anexos | 4 por pedido, 10 MB cada |
| Áudio do ditado | 25 MB |
| Espera síncrona de `prescrever` | 75 s |
| Passos do agente por pedido | 30 |
| Certificado A1 | 64 KB |
| Tentativas erradas de código de acesso | 10 por hora por documento |

## Erros e recuperação

### Princípios

1. **Recusa não é falha.** Quando falta algo, a resposta diz o campo, a regra e onde buscar.
2. **Nada é emitido pela metade.** Antes da assinatura o documento não vale. Depois dela, nenhuma falha o invalida.
3. **O que pode ser repetido é repetido.** Passo de workflow, modelo reserva e reconexão agem sem pedir nada ao médico.
4. **O que depende de pessoa espera.** Login do gov.br, assinatura e dado do paciente viram uma espera com aviso.
5. **Na dúvida, não mostra.** Sem identidade conferida ou sem poder conferir a situação, o documento não aparece.

### Para onde vai cada problema

```mermaid
flowchart TD
  ini["Algo não saiu como esperado"] --> q1{"é regra ou dado<br/>que falta?"}
  q1 -->|"sim"| q2{"quem tem a resposta?"}
  q2 -->|"cadastro, catálogo<br/>ou receita anterior"| ag["O agente busca<br/>e tenta de novo"]
  q2 -->|"médico"| op["Estado pendente,<br/>com opções"]
  q2 -->|"paciente"| pac["Estado aguardando_paciente<br/>até 72 h"]
  q1 -->|"não"| q3{"depende de login<br/>ou autorização?"}
  q3 -->|"sim"| esp["Estado aguardando,<br/>com link e e-mail"]
  q3 -->|"não"| q4{"é modelo de IA?"}
  q4 -->|"sim"| res["Modelo reserva"]
  q4 -->|"não"| q5{"é passo do workflow?"}
  q5 -->|"sim"| ret["Repetição automática<br/>com espera crescente"]
  q5 -->|"não"| log["Erro na resposta<br/>e registro no log"]

  classDef auto stroke:#00764F,stroke-width:2px
  classDef pessoa stroke:#AB7306,stroke-width:2px
  classDef falha stroke:#AF283D,stroke-width:2px
  class ag,res,ret auto
  class op,pac,esp pessoa
  class log falha
```

Verde resolve sozinho. Topázio espera uma pessoa. Rubi volta para quem chamou.

### Recusas do validador

```json
{
  "campo": "paciente.endereco",
  "regra": "Portaria 344/1998: receita de controle especial exige endereço do paciente",
  "onde_buscar": "paciente"
}
```

| `onde_buscar` | Quem resolve |
|---|---|
| `paciente` | O cadastro. Se faltar lá, o próprio paciente ou o médico. |
| `medico` | O cadastro do médico no Apotheca. |
| `catalogo` | A busca de medicamento, com outra apresentação ou outro tipo de receita. |
| `receita_anterior` | O histórico e, depois, a posologia registrada. |
| `pedido` | O médico. |

| Campo | Causa | Solução |
|---|---|---|
| `paciente.cpf` | Dígito verificador errado | Corrigir no cadastro |
| `paciente.endereco` | Controlado sem endereço | Informar o CEP e o número |
| `paciente.nascimento`, `paciente.sexo` | Antimicrobiano, retinoide ou talidomida | Completar o cadastro |
| `itens[n].posologia`, `itens[n].quantidade` | Nada no pedido, no histórico nem no catálogo | Dizer a posologia |
| `itens[n].lista_344` | Tipo de receita diferente do que a lista exige | O agente troca o tipo |
| `itens[n].duracao_dias` | Duração acima do limite do tipo | Reduzir a duração |
| `itens[n]` | Mesmo medicamento duas vezes | Juntar em um item |
| `itens[n].texto_livre` | Texto maior que o modelo oficial | Encurtar ou dividir |
| `texto_livre` | O agente mudou o texto do médico | O agente refaz com a cópia literal |
| `motivo` | Anabolizante sem CID | Informar o CID |

### Falhas do pedido

| Mensagem | O que houve | O que fazer |
|---|---|---|
| "O PrescriberAgent não terminou (…)" | O modelo e a reserva falharam, ou passaram os 30 passos. | Repetir. Nada foi emitido. |
| "O pedido não terminou" | Erro inesperado durante o pedido pela página. | Ver os recentes antes de repetir. |
| "DoctorAgent não está ligado ao Apotheca" | Falta o binding `DR_DOCTOR`. | Corrigir a configuração. |
| "Mais de um paciente com esse nome" | Nome ambíguo. | Escolher um dos botões. |
| "Você parou o pedido. Nada foi emitido." | O médico tocou em parar. | Nada. |
| "Pedido parado esperando o paciente" (e-mail) | Passaram 72 horas sem o dado. | Informar o dado e pedir de novo. |
| "chave de idempotência usada por outro médico" | Chave repetida entre médicos. | Usar uma chave própria. |

### Falhas da emissão

As falhas comuns de passo são repetidas pelo padrão do [Workflows](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/): 5 novas tentativas, a partir de 10 segundos, com espera crescente. Estas não são repetidas:

| Erro | Estado em que o documento fica | Recuperação |
|---|---|---|
| `recusas: <campos>` | `rascunho` | Completar os dados do paciente retoma o documento. |
| `numeração SNCR não obtida` | `aguardando_numeracao` | Entrar no gov.br e retomar. |
| `assinatura não autorizada` | `aguardando_assinatura` | Renovar o certificado ou a autorização e retomar. |
| `documento não encontrado`, `documento de outro médico` | sem mudança | Erro de chamada. |

Outros casos:

| Situação | Comportamento |
|---|---|
| O paciente não tem e-mail | O documento vai só para a pasta, e a resposta diz isso. |
| A cópia na pasta falha | O erro fica no evento `entrega`. O documento está válido e no R2. |
| O aviso "Receita pronta" falha | 5 novas tentativas a partir de 1 minuto. Depois, evento `caixa:falha`. |
| Duas operações disputam o mesmo documento | A segunda recebe "mudou de estado durante a operação". |
| Mudança de estado proibida | `TransicaoInvalida: transição inválida: <atual> → <próximo>`. |

### SNCR

| Situação | Comportamento |
|---|---|
| Acesso vencido (401) | O acesso guardado é apagado, e o médico recebe o link do gov.br. |
| Um tipo de receita é recusado pela Anvisa | O erro fica guardado para aquele tipo. Os outros continuam. |
| Cota ou lote esgotado (204) | O tipo volta sem números. Nada é inventado. |
| Link de entrada vencido, depois de 30 dias | 403 "Link vencido". A página do médico gera outro. |
| Retorno do gov.br sem `session_id` | 400. Basta entrar de novo. |
| Estoque baixo | Um e-mail por dia, no máximo. |

### Certificado e assinatura

| Situação | Resposta |
|---|---|
| Senha errada, arquivo inválido, sem chave ou sem certificado | 400 com o motivo. Nada é guardado. |
| CPF do certificado diferente do CPF do médico | 400. |
| Certificado vencido | 400 na instalação. |
| Autorização em nuvem recusada ou vencida (401) | A autorização é apagada, e o documento volta a esperar. |
| Assinatura maior que o espaço reservado de 16.384 bytes | O passo falha, e o PDF não é alterado. |

### HTTP e WebSocket

| Código | Onde | Significado |
|---|---|---|
| 303 | `/paciente`, `/entrar-paciente` | Sem sessão ou código inválido. Volta à entrada, sem expor o código. |
| 308 | endereço `.br`, `/home` | Vai ao endereço certo. |
| 400 | `ouvir`, `anexo`, `/certificado`, SNCR | Arquivo ou parâmetro ausente. |
| 401 | `/mcp`, `/a2a`, arquivos de `/paciente` | Sem token ou sem sessão. |
| 403 | páginas, `cancelar`, `/sncr` | Login fora da lista, outra origem ou link vencido. |
| 404 | `pdf`, `/d` | Não existe **ou não é seu**. A resposta é a mesma. |
| 405 | páginas, `/a2a` | Método não aceito. |
| 409 | `cancelar` | Já dispensado ou em estado que não admite cancelamento. |
| 413 | `ouvir`, `anexo` | Arquivo acima do limite. |
| 422 | `anexo` | Arquivo sem texto legível. |
| 426 | `ws`, `voz` | A rota só aceita WebSocket. |
| 429 | `/d` no formato do VALIDAR | Dez códigos errados. Libera em uma hora. |
| 502 | `ouvir`, `anexo`, `cancelar` | O serviço de trás falhou. |
| 503 | abas | O Worker que hospeda não alcançou o Apotheca. |
| 4403 | fechamento do WebSocket | A conexão não corresponde ao dono do agente. |

### JSON-RPC (A2A)

| Código | Mensagem |
|---|---|
| `-32602` | mensagem sem partes |
| `-32601` | método não suportado |
| `-32001` | tarefa não encontrada, ou de outro médico |
| `-32603` | erro interno, com a descrição |

### No navegador

| Situação | O que a pessoa vê |
|---|---|
| Conexão caiu no meio do pedido | "A ligação caiu… O pedido continua". Reconecta sozinho, de 500 ms até 15 s entre tentativas. |
| Login venceu | "Sua entrada terminou", com o botão para entrar. |
| Voz não abriu | "A conversa por voz não abriu agora", e o microfone passa a gravar para o ditado. |
| Recentes não carregaram | A lista é limpa. Documentos de outro paciente nunca ficam na tela. |
| Modelo do paciente falhou | "Não consegui responder agora", com as receitas ainda visíveis. |

### Diagnóstico rápido

| Sintoma | Primeiro lugar a olhar | Causa mais comum |
|---|---|---|
| Controlado parado em "aguardando" | `/sncr` | Estoque vazio |
| Todo documento parado na assinatura | `/certificado` | Certificado vencido ou ausente |
| Emitido, mas o paciente não recebeu | Tabela `entregas` e evento `entrega` | Cadastro sem e-mail |
| Médico vê "Sem acesso" | Log `access_jwt` e `MEDICOS_ACCESS` | E-mail fora da lista ou `ACCESS_AUD` errado |
| Aba com erro e `/home` funcionando | Log do Worker que hospeda | Binding ou sessão da página de fora |
| Pedido termina sem documento | Log `prescriber_turno` | Falha dos dois modelos |

## Observabilidade

Logs, logs de invocação e traces estão ligados no Workers Observability.

| Span | Atributos |
|---|---|
| `apotheca.prescrever` | médico, origem, simulação, tipo de subagente |
| `prescriber.paciente.pedido`, `prescriber.paciente.retomada` | identificadores do pedido |
| `prescriber.<ferramenta>` | uma por ferramenta chamada |
| `emissao.<passo>` | documento, médico e nome do passo |

Os spans acima levam **só identificadores**. O tracing dos agentes (OTLP), ligado ao mesmo painel, é diferente: por decisão do projeto ele grava também o **conteúdo** das chamadas de modelo e das ferramentas, que inclui dados clínicos. Quem tem acesso ao painel precisa ter acesso a esses dados.

| Rótulo no log | Significado |
|---|---|
| `access_jwt` | JWT do Access recusado |
| `prescriber_turno` | O turno do agente não terminou |
| `leitura_do_pedido_claude` | A leitura caiu para a reserva |
| `gemini_decision_failed` | A decisão caiu para a reserva |
| `memoria.recall` (aviso) | Seguiu sem memória |
| `pagina_pedido`, `pagina_anexo`, `pagina_ouvir`, `pagina_cancelar` | Falha em rota da página |
| `voz_abrir`, `voz_fechou` | Conversa por voz não abriu ou caiu |
| `email_cancelamento` | O e-mail de cancelamento falhou |
| `apotheca_paciente_*` | Página do paciente: `ws`, `modelo`, `pedido_dados`, `completar`, `pergunta` |

A trilha de auditoria fica no banco. A operação `documento` do RPC devolve os eventos e `cadeia_integra`, que recalcula a cadeia de hashes. O cancelamento antes da assinatura muda o estado sem criar evento.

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

### Fronteiras de confiança

```mermaid
flowchart LR
  subgraph publico["Não confiável"]
    nav["Navegador"]
    ext["Agente externo"]
    mod["Resposta de modelo"]
  end
  subgraph borda["Conferência na borda"]
    acc["JWT do Access"]
    ses["Sessão do paciente"]
    oau["OAuth"]
  end
  subgraph dentro["Confiável"]
    nuc["Núcleo e workflow"]
    seg["Segredos cifrados"]
  end
  subgraph irmaos["Workers da Voither"]
    host["dr-doctor · dr-clientes · wsk"]
  end
  nav --> acc --> nuc
  nav --> ses --> nuc
  ext --> oau --> nuc
  mod -->|"esquema e validador"| nuc
  host -->|"service binding"| nuc
  nuc --- seg
```

### Entradas e login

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
| Também protege | `/authorize` (OAuth do MCP e do A2A) e `/certificado` | |
| Sair | Encerra o login do Access | Encerra a sessão aqui e na página do paciente |

As duas páginas também aparecem **dentro** dos outros módulos, como aba. Nesse caso a conta é a da página de fora e o botão de usuário do Apotheca não aparece.

**Identidade**
- O JWT do Access é conferido de novo no Worker: assinatura RS256, emissor, validade e audiência. As chaves ficam em cache por 10 minutos.
- A identidade do paciente vem sempre do servidor.
- O cookie do paciente é `HttpOnly`, `Secure` e `SameSite=Lax`, e o banco guarda só o SHA-256 dele.
- Cancelar e sair só aceitam chamada da mesma origem.

**Segredos**
- A senha do certificado A1 não é guardada, e a do gov.br nunca passa pelo Apotheca.
- Chave privada e tokens do SNCR e do PSC ficam cifrados com AES-GCM, com a chave no Secrets Store.
- Credenciais nunca entram em prompt.

**Limites da IA**
- O modelo não decide conformidade, não assina e não escreve o conteúdo da receita na tela.
- A consulta livre do agente ao catálogo aceita só `SELECT`, no banco de terminologia.
- O agente do paciente não tem ferramenta que altere documento, e pergunta clínica não é respondida por modelo.
- Uma simulação confere tudo, mas não emite, não cadastra e não escreve ao paciente.

**Exposição**
- A verificação pública exige código **e** código de acesso.
- Documento de outro paciente responde 404, igual a documento que não existe.
- O e-mail de cancelamento não cita o medicamento.

## Configuração

### Variáveis

| Variável | Uso |
|---|---|
| `BASE_URL` | Endereço principal |
| `ACCESS_EQUIPE`, `ACCESS_AUD` | Equipe e audiência do Cloudflare Access |
| `MEDICOS_ACCESS` | JSON que leva o e-mail do login ao CRM |
| `SNCR_BASE`, `SNCR_TOKEN_URL`, `SNCR_RETORNO_BASE` | API da Anvisa e retorno `.br` |
| `PSC_BASE`, `PSC_NOME`, `PSC_CLIENT_ID` | Certificado em nuvem. Sem `PSC_CLIENT_ID`, desligado |
| `DR_CLIENTES_MEDICO`, `MEDICO_PAGINA` | Médico ligado ao cadastro do consultório e página dele |
| `MODELO_PRESCRITOR`, `MODELO_INTERPRETACAO` e os pares `_RESERVA` | Modelos e reservas |
| `MODELO_PESQUISA`, `MODELO_VOZ` | Pesquisa e voz |
| `AI_GATEWAY_ID` | Gateway das chamadas de modelo |
| `EMAIL_REMETENTE`, `MANTENEDORA_CNPJ` | Remetente e mantenedora |
| `RNDS_ATIVO` | Envio à RNDS (`false`) |

O formato da assinatura fica no KV, em `config:assinatura`: vazio (padrão), `ad-rb` ou `ad-rb-pbad`.

### Recursos na Cloudflare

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
| Workers AI e AI Gateway | | `AI` |
| Agent Memory | `apotheca` | `MEMORIA` |
| Worker Loader | Code Mode do MCP | `LOADER` |
| Envio de e-mail | | `EMAIL` |
| Arquivos estáticos | `publico/` | `ASSETS` |
| Tracing dos agentes | OTLP | `OTLP` |
| Secrets Store | chave de cifra, gateway, voz | `CHAVE_CIFRA`, `CF_AIG_TOKEN`, `GEMINI_API_KEY` |

## Desenvolvimento

### Comandos

| Comando | O que faz |
|---|---|
| `npm run typecheck` | Confere os tipos |
| `npm run test` | Roda os testes no runtime de Workers |
| `npm run build:ui` | Gera o cartão do MCP App a partir de `ui/` |
| `node scripts/pagina.mjs` | Gera `a2ui.js` e `pdfjs/` em `publico/home/` |
| `node scripts/verificacao.mjs <d1> <kv>` | Gera a configuração de um Worker de verificação, com banco próprio |
| `node scripts/e2e.mjs <base> <médico> <chave>` | Percorre OAuth, MCP, A2A e estados num Worker de verificação |
| `npx wrangler d1 migrations apply apotheca --remote` | Aplica o esquema do banco |
| `npm run deploy` | Publica o Worker |

### Testes

São **141 testes em 16 arquivos**, com Vitest e o pool de Workers.

| Área | Arquivos |
|---|---|
| Regras, estados e montagem | `validador`, `dominio`, `dados`, `do-paciente` |
| Assinatura e PDF | `a1`, `psc`, `pdf`, `compor`, `verificacao` |
| Emissão e diretório | `diretorio`, `caixa` |
| Páginas e entradas | `medico-recentes`, `paciente-pagina`, `paciente-pedidos`, `entrada-paciente` |
| Protocolos | `mcp` |

Modelos, SNCR, PSC e os Workers vizinhos são simulados. O funcionamento com a Anvisa e com os provedores de IA não é coberto por eles.

### Como mudar algo

| Mudança | Onde |
|---|---|
| Regra normativa | `src/validador/index.ts`, com teste em `test/validador.test.ts` |
| Tipo de documento | `src/dominio/tipos.ts`, validador, `src/render/` e pasta em `src/entrega/` |
| Componente de tela | `publico/home/componentes.js` e as telas em `src/pagina/tela.ts` ou `src/paciente/tela.ts` |
| Passo da emissão | `src/workflows/emissao.ts`. O passo precisa tolerar repetição |
| Entrypoint | `src/acesso/rpc.ts` e a exportação em `src/index.ts`. Publicar o Apotheca antes de quem chama |

### Tecnologia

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

### Estrutura do repositório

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

## Normas de referência

- **Portaria SVS/MS 344/1998**: substâncias sujeitas a controle especial, listas, tipos de receita e limites.
- **RDC Anvisa 1.000/2025**: receituário eletrônico de controlados e SNCR.
- **RDC Anvisa 471/2021**: antimicrobianos (receita de retenção).
- **RDC Anvisa 11/2011**: talidomida.
- **Lei 9.965/2000**: esteroides anabolizantes.
- **Lei 14.063/2020**: assinaturas eletrônicas em documentos de saúde.
- **Resolução CFM 2.299/2021**: documentos médicos eletrônicos.
- **Resolução CFM 2.381/2024**: tipos e conteúdo mínimo dos documentos médicos.
- **IN ITI 07/2019** e **ADE-ICP-04.01**: assinatura em nuvem e OIDs de documentos de saúde.
- **Portarias GM/MS 6.100/2024 e 6.093/2024**: registro eletrônico de prescrição na RNDS (envio preparado, desligado).

## Glossário

| Termo | Significado |
|---|---|
| **A2A** | Agent2Agent, protocolo de conversa entre agentes |
| **A2UI** | Protocolo em que o servidor descreve a tela com dados |
| **Binding** | Ligação de um Worker a um recurso ou a outro Worker |
| **Durable Object** | Objeto com estado próprio e uma só instância por nome |
| **Entrypoint** | Classe que um Worker expõe a outros por service binding |
| **ICP-Brasil** | Infraestrutura brasileira de chaves públicas |
| **MCP** | Model Context Protocol, ferramentas para assistentes de IA |
| **NRA, NRB, NRB2** | Notificações de receita A, B e B2 |
| **PAdES** | Assinatura digital embutida no PDF |
| **PSC** | Prestador de serviço de confiança, que guarda certificado em nuvem |
| **RCE, RET** | Receita de controle especial e receita sujeita à retenção |
| **SNCR** | Sistema Nacional de Controle de Receituários, da Anvisa |
| **Slug** | Identificador do paciente no cadastro do consultório |

## Sobre esta cópia

O código é o que está em produção em 23/12/2026. Endereços, contas e identificadores da instalação foram trocados por exemplos (`exemplo.org`, `exemplo.med.br`, `definido-na-implantacao`). Para publicar, é preciso preencher o `wrangler.jsonc` com os próprios valores.

## Autoria

Criado e mantido por **Gustavo Mendes e Silva**, IREAJE. Contato: **doctor@drgustavomendes.com**.

<p align="center"><img src="docs/marca/apotheca.svg" alt="" width="28"><br><sub>Apotheca</sub></p>
