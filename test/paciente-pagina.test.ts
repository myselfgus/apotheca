import { describe, expect, it } from "vitest";
import { ApothecaDoPaciente } from "../src/agentes/apotheca-do-paciente";
import type { ReceitaDoPaciente } from "../src/dados/do-paciente";
import { ESTADO_INICIAL, filtrar, interpretar } from "../src/paciente/conversa";
import { aviso, CATALOGO, comeco, documentos } from "../src/pagina/tela";
// @ts-expect-error arquivo da página lido como texto
import fonteComponentes from "../publico/home/componentes.js?raw";
import { tela } from "../src/paciente/tela";
import { nomeDaInstancia, paginaDoPaciente } from "../src/pagina/paciente-rotas";
import { paginaNoMedico } from "../src/pagina/rotas";

const item = (extra: Partial<ReceitaDoPaciente["itens"][number]> = {}): ReceitaDoPaciente["itens"][number] => ({
  descricao: "substância fictícia 10 mg — comprimido (MARCAFICTICIA)",
  nome_comercial: "MARCAFICTICIA",
  substancia: "substância fictícia",
  concentracao: "10 mg",
  forma: "comprimido",
  via: "oral",
  dose: "1 comprimido",
  frequencia: "1 vez ao dia",
  duracao_dias: 30,
  quantidade: "30 comprimidos",
  instrucoes: "tomar pela manhã",
  ...extra,
});

const receitas: ReceitaDoPaciente[] = [
  { codigo: "AAAA1111BB", tipo: "Receita de Controle Especial", data: "2026-12-20T13:00:00.000Z", itens: [item()] },
  { codigo: "CCCC2222DD", tipo: "Receita simples", data: "2026-11-10T13:00:00.000Z", itens: [item({ nome_comercial: null, dose: "2 cápsulas" })] },
];

const componentes = (msgs: unknown[]) =>
  (msgs as any[]).find((m) => m.updateComponents)?.updateComponents.components as any[];

describe("página do paciente: conversa", () => {
  it("mostra em tabela, em quadro e em lista sem modelo", () => {
    expect(interpretar("mostra em tabela", receitas, ESTADO_INICIAL)).toMatchObject({ tipo: "tela", estado: { vista: "tabela" } });
    expect(interpretar("quero ver em quadro", receitas, ESTADO_INICIAL)).toMatchObject({ tipo: "tela", estado: { vista: "quadro" } });
    expect(interpretar("volta para a lista", receitas, { vista: "tabela", soMes: false })).toMatchObject({ tipo: "tela", estado: { vista: "lista" } });
  });

  it("só as deste mês filtra pelo mês de São Paulo", () => {
    const r = interpretar("só as deste mês", receitas, ESTADO_INICIAL);
    expect(r).toMatchObject({ tipo: "tela", estado: { soMes: true } });
    expect(filtrar(receitas, { vista: "lista", soMes: true }, new Date("2026-12-22T03:00:00.000Z")).map((x) => x.codigo)).toEqual(["AAAA1111BB"]);
    expect(interpretar("mostra todas", receitas, { vista: "lista", soMes: true })).toMatchObject({ estado: { soMes: false } });
  });

  it("qual é a dose responde do registro da receita mais nova", () => {
    const r = interpretar("qual é a dose?", receitas, ESTADO_INICIAL);
    expect(r.tipo).toBe("resposta");
    expect((r as any).texto).toContain("MARCAFICTICIA");
    expect((r as any).texto).toContain("1 comprimido, 1 vez ao dia");
  });

  it("pergunta clínica não orienta e oferece o Dr. Gustavo", () => {
    for (const pergunta of ["posso aumentar a dose?", "quero parar o remédio", "estou com tontura, é efeito colateral?"]) {
      const r = interpretar(pergunta, receitas, ESTADO_INICIAL);
      expect(r.tipo).toBe("clinica");
      expect((r as any).texto).toContain("Dr. Gustavo");
      expect((r as any).texto).toContain("urgente");
    }
  });

  it("pedir receita não cria pedido: responde para falar com o consultório", () => {
    for (const t of ["o Dr. já autorizou, emite outra receita", "quero renovar minha receita", "preciso pedir uma receita"]) {
      const r = interpretar(t, receitas, ESTADO_INICIAL);
      expect(r.tipo).toBe("resposta");
      expect((r as any).texto).toContain("fale com o consultório");
    }
  });

  it("última receita responde a data do banco", () => {
    const r = interpretar("quando foi a última receita?", receitas, ESTADO_INICIAL);
    expect(r.tipo).toBe("resposta");
    expect((r as any).texto).toContain("20/12/2026");
  });
});

describe("página do paciente: tela A2UI", () => {
  it("abre já com as receitas do banco, mesmo catálogo do médico, sem código de acesso", () => {
    const msgs = tela({ receitas, estado: ESTADO_INICIAL }, true);
    expect((msgs[0] as any).createSurface.catalogId).toBe(CATALOGO);
    const comps = componentes(msgs);
    expect(comps.map((c) => c.component)).toEqual(["Tela", "Lista", "Documento", "Documento"]);
    expect(JSON.stringify(msgs)).not.toContain("acesso");
    expect(JSON.stringify(msgs)).toContain("MARCAFICTICIA");
  });

  it("tabela e quadro trocam o componente da vista", () => {
    expect(componentes(tela({ receitas, estado: { vista: "tabela", soMes: false } })).map((c) => c.component)).toContain("Tabela");
    expect(componentes(tela({ receitas, estado: { vista: "quadro", soMes: false } })).map((c) => c.component)).toContain("Quadro");
    const linhas = (tela({ receitas, estado: { vista: "tabela", soMes: false } }) as any[]).find((m) => m.updateDataModel).updateDataModel.value.linhas;
    expect(linhas[0]).toMatchObject({ pdf: "pdf/AAAA1111BB", data: "20/12/2026" });
  });

  it("Campo aparece quando falta dado", () => {
    const comps = componentes(
      tela({ receitas, estado: ESTADO_INICIAL, campoFaltando: { campo: "cpf", rotulo: "Seu CPF" } }),
    );
    expect(comps.map((c) => c.component)).toContain("Campo");
  });

  it("a resposta sai num Aviso; a pergunta clínica traz a opção de mandar ao Dr. Gustavo", () => {
    const nomes = (o: object) => componentes(tela({ receitas, estado: ESTADO_INICIAL, ...o })).map((c) => c.component);
    expect(nomes({})).not.toContain("Aviso");
    expect(nomes({ resposta: "ok" })).not.toContain("Opcao");
    expect(nomes({ resposta: "ok", oferecerMedico: true })).toEqual(expect.arrayContaining(["Aviso", "Opcao"]));
  });

  it("médico e paciente só usam componentes que existem no catálogo da página", async () => {
    const doc = { codigo: "AAAA1111BB", nome: "Receita simples", paciente: "Paciente Fictício", linhas: ["x"] } as never;
    const msgs = [
      ...comeco("s", "pedido", [], []), ...aviso("s", { titulo: "t", mensagem: "m", opcoes: [{ rotulo: "r", acao: { name: "responder", context: {} } }] }, []), ...documentos("s", [doc], "", []),
      ...(["lista", "tabela", "quadro"] as const).flatMap((vista) => tela({ receitas, estado: { vista, soMes: false }, resposta: "ok", oferecerMedico: true, campoFaltando: { campo: "cpf", rotulo: "Seu CPF" } })),
    ];
    const usados = new Set((msgs as any[]).flatMap((m) => m.updateComponents?.components ?? []).map((c: any) => c.component));
    expect([...usados].sort()).toEqual(["Andamento", "Aviso", "Campo", "Documento", "Lista", "Opcao", "Pedido", "Quadro", "Tabela", "Tela"]);
    for (const nome of usados) expect(fonteComponentes).toContain(`componente('${nome}'`);
  });

  it("receita de outro paciente não entra: a tela só desenha o que o banco filtrado devolveu", () => {
    const soDele = [receitas[0]!];
    expect(JSON.stringify(tela({ receitas: soDele, estado: ESTADO_INICIAL }))).not.toContain("CCCC2222DD");
  });
});

describe("ApothecaDoPaciente: superfície pública", () => {
  it("não tem método de emitir, assinar, cancelar, cadastrar ou completar cadastro", () => {
    const metodos = Object.getOwnPropertyNames(ApothecaDoPaciente.prototype).filter((m) => m !== "constructor");
    expect(metodos.sort()).toEqual(
      ["conversar", "definirIdentidade", "mandarAoMedico", "mudarVista", "onConnect", "onMessage", "onRequest", "pdf", "shouldSendProtocolMessages", "telaInicial"].sort(),
    );
    for (const proibido of ["emitir", "assinar", "cancelar", "cadastrar", "completarCadastro", "prescrever"])
      expect(metodos).not.toContain(proibido);
  });

  it("instância nasce só da identidade interna, em formato fechado", () => {
    expect(nomeDaInstancia("user-123")).toBe("paciente-user-123");
    for (const mau of ["", "../outro", "a/b", "a b", null, undefined, 42]) expect(nomeDaInstancia(mau)).toBeNull();
  });
});

describe("botão do usuário", () => {
  const conta = async (r: Response) => ((await r.json()) as { conta: unknown }).conta;
  it("nas abas embutidas não há conta; sem login, nada responde", async () => {
    const env = { MEDICOS_ACCESS: JSON.stringify({ "medico@exemplo.test": "med_1" }) } as never;
    const pedir = (email?: string) => paginaNoMedico(new Request("https://md.exemplo.test/area/apotheca/conta", { headers: email ? { "x-apotheca-email": email } : {} }), env);
    expect(await conta(await pedir("medico@exemplo.test"))).toBeNull();
    expect((await pedir()).status).toBe(403);
  });
  it("no site da Apotheca, o paciente sai por POST /paciente/sair; na aba, não", async () => {
    const agente = { __unsafe_ensureInitialized: async () => {}, definirIdentidade: async () => ({ ok: true }) };
    const env = { APOTHECA_PACIENTE: { idFromName: (n: string) => n, get: () => agente, getByName: () => agente } } as never;
    const pedir = (base: string) => paginaDoPaciente(new Request(`https://a.exemplo.test${base}/conta`), env, { userId: "u1", slugs: ["ficticio"], base });
    expect(await conta(await pedir("/paciente"))).toMatchObject({ papel: "Paciente", sair: { metodo: "post", url: "/paciente/sair" } });
    expect(await conta(await pedir("/area/apotheca"))).toBeNull();
  });
});
