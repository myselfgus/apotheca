import { encerrarSessoesPaciente } from "../src/paciente/entrada";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index";
import { criarDocumento } from "../src/dados/documentos";
import { documentosDoPaciente } from "../src/dados/do-paciente";
import type { Env } from "../src/env";
import {
  COOKIE_PACIENTE,
  criarSessaoPaciente,
  rotasEntradaPaciente,
  sessaoPacienteAtual,
} from "../src/paciente/entrada";
import { registro, semearMedico } from "./apoio";

const db = () => (env as any).DB as D1Database;
const MED = "CRM-SP-123456";
const ORIGEM = "https://apotheca.exemplo.org";
const codigos: Record<string, string> = {};
const trocas = new Map<string, { userId: string; slugs: string[] }>();
const encerrados: string[] = [];
let paginaChamadas: Array<{ caminho: string; userId: string; slugs: string[]; base?: string }> = [];

const clientes = {
  async trocarCodigoEntrada(codigo: unknown) {
    const identidade = typeof codigo === "string" ? trocas.get(codigo) : undefined;
    if (!identidade) return null;
    trocas.delete(codigo as string); // uso único, como o dr-clientes
    return identidade;
  },
  async encerrarSessoes(userId: unknown) {
    encerrados.push(String(userId));
    return { ok: true as const, encerradas: 1 };
  },
};

const ambiente = () =>
  ({
    ...(env as any),
    BASE_URL: ORIGEM,
    DR_CLIENTES: clientes,
    ASSETS: { fetch: async () => new Response("não encontrado", { status: 404 }) },
  }) as Env;

/** Página falsa: devolve só as receitas dos slugs da identidade recebida, como a página real. */
const paginaFalsa = async (request: Request, _env: Env, identidade: { userId: string; slugs: string[]; base?: string }) => {
  const caminho = new URL(request.url).pathname;
  paginaChamadas.push({ caminho, userId: identidade.userId, slugs: identidade.slugs, base: identidade.base });
  const { receitas } = await documentosDoPaciente(db(), MED, identidade.slugs);
  return Response.json({ userId: identidade.userId, base: identidade.base, receitas: receitas.map((r) => r.codigo) });
};

const pedir = (caminho: string, init: RequestInit = {}) =>
  rotasEntradaPaciente(new Request(`${ORIGEM}${caminho}`, init), ambiente(), paginaFalsa);

const cookieDe = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0]!;

async function entrar(codigo: string) {
  const r = (await pedir(`/entrar-paciente?codigo=${codigo}`))!;
  return { r, cookie: cookieDe(r) };
}

beforeAll(async () => {
  await semearMedico(db());
  for (const [id, cpf, slug] of [
    ["pac_c2a", "31", "ana-c2"],
    ["pac_c2b", "32", "bia-c2"],
  ] as const)
    await db().prepare("INSERT INTO pacientes (id, medico_id, cpf, nome, externo_id) VALUES (?,?,?,?,?)").bind(id, MED, cpf, id, slug).run();
  for (const [nome, paciente_id] of [
    ["ana", "pac_c2a"],
    ["bia", "pac_c2b"],
  ] as const) {
    const d = await criarDocumento(db(), {
      medico_id: MED,
      paciente_id,
      pedido_id: "ped_1",
      tipo: "RECEITA_SIMPLES",
      registro: registro({ tipo: "RECEITA_SIMPLES", itens: [{ descricao: `remédio fictício ${nome}` }] }),
    });
    await db().prepare("UPDATE documentos SET estado = 'entregue', pdf_key = ? WHERE id = ?").bind(`docs/${nome}-c2.pdf`, d.id).run();
    codigos[nome] = d.codigo;
  }
});

describe("Parte C: entrada na raiz", () => {
  it("/ mostra Entrar como médico (/home) e Entrar como paciente (login único)", async () => {
    const r = (await pedir("/"))!;
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('href="/home">Entrar como médico</a>');
    expect(html).toContain('href="https://user.exemplo.org/entrar?voltar=apotheca">Entrar como paciente</a>');
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await pedir("/", { method: "POST" }))!.status).toBe(405);
  });

  it("erro de entrada é frase curta, sem vazar motivo", async () => {
    const html = await (await pedir("/?erro=entrada"))!.text();
    expect(html).toContain("Não consegui confirmar sua entrada. Tente de novo.");
    expect(html).not.toContain("codigo");
  });
});

describe("Parte C: troca do código e sessão própria", () => {
  it("troca válida cria sessão, redireciona sem o código e o cookie não tem Domain", async () => {
    trocas.set("codigo-valido-ana-123456", { userId: "user-ana", slugs: ["ana-c2"] });
    const { r, cookie } = await entrar("codigo-valido-ana-123456");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/paciente/");
    expect(r.headers.get("location")).not.toContain("codigo");
    const setCookie = r.headers.get("set-cookie")!;
    expect(setCookie).toContain(`${COOKIE_PACIENTE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Max-Age=34560000");
    expect(setCookie.toLowerCase()).not.toContain("domain=");
    // No banco fica só o hash: o token do cookie não aparece em nenhuma linha.
    const token = cookie.split("=")[1]!;
    const linhas = await db().prepare("SELECT hash, user_id, slugs_json FROM paciente_sessoes WHERE user_id = 'user-ana'").all<any>();
    expect(linhas.results).toHaveLength(1);
    expect(linhas.results[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(linhas.results)).not.toContain(token);
    // Já com sessão, a raiz manda o paciente direto para /paciente/.
    const raiz = await (await pedir("/", { headers: { cookie } }))!.text();
    expect(raiz).toContain('href="/paciente/">Entrar como paciente</a>');
  });

  it("código reusado, vencido, inventado ou malformado não entra", async () => {
    trocas.set("codigo-uma-vez-1234567", { userId: "user-ana", slugs: ["ana-c2"] });
    expect((await entrar("codigo-uma-vez-1234567")).r.headers.get("location")).toBe("/paciente/");
    for (const codigo of ["codigo-uma-vez-1234567", "codigo-vencido-12345678", "codigo-inventado-123456", "curto", "com espaço no meio 123"])
      expect((await pedir(`/entrar-paciente?codigo=${encodeURIComponent(codigo)}`))!.headers.get("location")).toBe("/?erro=entrada");
    expect((await pedir("/entrar-paciente"))!.headers.get("location")).toBe("/?erro=entrada");
    expect((await pedir("/entrar-paciente?codigo=a&codigo=b"))!.headers.get("location")).toBe("/?erro=entrada");
    expect((await pedir("/entrar-paciente?codigo=codigo-valido-ana-123456", { method: "POST" }))!.status).toBe(405);
  });

  it("identidade inválida vinda da troca não cria sessão", async () => {
    trocas.set("codigo-identidade-ruim1", { userId: "../outro", slugs: ["ana-c2"] });
    trocas.set("codigo-sem-slug-1234567", { userId: "user-x", slugs: [] });
    for (const codigo of ["codigo-identidade-ruim1", "codigo-sem-slug-1234567"])
      expect((await pedir(`/entrar-paciente?codigo=${codigo}`))!.headers.get("location")).toBe("/?erro=entrada");
  });

  it("sessão vencida não vale e é apagada; renovação estende a validade", async () => {
    const agora = Date.now();
    const cookie = (await criarSessaoPaciente(db(), { userId: "user-renova", slugs: ["ana-c2"] }, agora - 2 * 24 * 60 * 60 * 1000)).split(";")[0]!;
    const pedido = new Request(`${ORIGEM}/paciente/`, { headers: { cookie } });
    const sessao = await sessaoPacienteAtual(pedido, db(), { renovar: true, agora });
    expect(sessao?.identidade.userId).toBe("user-renova");
    expect(sessao?.cookie).toContain("Max-Age=34560000");
    const linha = await db().prepare("SELECT expira_em FROM paciente_sessoes WHERE user_id = 'user-renova'").first<any>();
    expect(linha.expira_em).toBe(agora + 400 * 24 * 60 * 60 * 1000);

    const vencido = (await criarSessaoPaciente(db(), { userId: "user-vencido", slugs: ["ana-c2"] }, agora - 401 * 24 * 60 * 60 * 1000)).split(";")[0]!;
    expect(await sessaoPacienteAtual(new Request(`${ORIGEM}/paciente/`, { headers: { cookie: vencido } }), db(), { agora })).toBeNull();
    expect(await db().prepare("SELECT hash FROM paciente_sessoes WHERE user_id = 'user-vencido'").first()).toBeNull();
  });
});

describe("Parte C: página direta do paciente", () => {
  it("sem sessão não mostra receita: documento vai para a entrada, resto 401", async () => {
    paginaChamadas = [];
    for (const caminho of ["/paciente", "/paciente/", "/paciente/index.html"]) {
      const r = (await pedir(caminho))!;
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe("/");
    }
    for (const caminho of ["/paciente/ws", `/paciente/pdf/${codigos.ana}`, "/paciente/app.js"]) {
      const r = (await pedir(caminho))!;
      expect(r.status).toBe(401);
      expect(await r.text()).not.toContain(codigos.ana);
    }
    expect(paginaChamadas).toEqual([]);
  });

  it("com sessão mostra só as dele; paciente do endereço/corpo não muda nada", async () => {
    trocas.set("codigo-pagina-ana-12345", { userId: "user-ana", slugs: ["ana-c2"] });
    const { cookie } = await entrar("codigo-pagina-ana-12345");
    paginaChamadas = [];
    const r = (await pedir("/paciente/?slug=bia-c2&userId=user-bia", { headers: { cookie } }))!;
    const corpo = await r.json();
    expect(corpo).toEqual({ userId: "user-ana", base: "/paciente", receitas: [codigos.ana] });
    expect(JSON.stringify(corpo)).not.toContain(codigos.bia);
    const pdf = (await pedir(`/paciente/pdf/${codigos.bia}?slug=bia-c2`, { headers: { cookie } }))!;
    expect((await pdf.json()).receitas).toEqual([codigos.ana]);
    expect(paginaChamadas.every((c) => c.userId === "user-ana" && c.slugs.join() === "ana-c2" && c.base === "/paciente")).toBe(true);
  });

  it("cookie inventado não entra e é apagado", async () => {
    const r = (await pedir("/paciente/", { headers: { cookie: `${COOKIE_PACIENTE}=${"a".repeat(43)}` } }))!;
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/?erro=entrada");
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("Parte C: sair nos dois lugares", () => {
  it("sair apaga a sessão daqui, limpa o cookie e chama encerrarSessoes", async () => {
    trocas.set("codigo-sair-ana-1234567", { userId: "user-sair", slugs: ["ana-c2"] });
    const { cookie } = await entrar("codigo-sair-ana-1234567");
    expect((await pedir("/paciente/", { headers: { cookie } }))!.status).toBe(200);
    const r = (await pedir("/paciente/sair", { method: "POST", headers: { cookie, origin: ORIGEM } }))!;
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/");
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(encerrados).toContain("user-sair");
    expect(await db().prepare("SELECT hash FROM paciente_sessoes WHERE user_id = 'user-sair'").first()).toBeNull();
    expect((await pedir("/paciente/", { headers: { cookie } }))!.status).toBe(303);
    expect((await pedir("/paciente/sair", { headers: { cookie } }))!.status).toBe(405);
  });

  it("sair na página do paciente encerra aqui, por user_id ou slug antigo, sem tocar em outro paciente", async () => {
    trocas.set("codigo-fora-ana-1234567", { userId: "user-fora", slugs: ["ana-fora"] });
    trocas.set("codigo-fora-ana-antiga1", { userId: "user-fora-antigo", slugs: ["ana-fora-antiga"] });
    trocas.set("codigo-fora-bia-1234567", { userId: "user-bia-fora", slugs: ["bia-fora"] });
    const ana = await entrar("codigo-fora-ana-1234567");
    const antiga = await entrar("codigo-fora-ana-antiga1");
    const bia = await entrar("codigo-fora-bia-1234567");
    expect(await encerrarSessoesPaciente(db(), "user-fora", ["ana-fora", "ana-fora-antiga"])).toEqual({ encerradas: 2 });
    expect((await pedir("/paciente/", { headers: { cookie: ana.cookie } }))!.status).toBe(303);
    expect((await pedir("/paciente/", { headers: { cookie: antiga.cookie } }))!.status).toBe(303);
    expect((await pedir("/paciente/", { headers: { cookie: bia.cookie } }))!.status).toBe(200);
    expect(await encerrarSessoesPaciente(db(), "", [])).toEqual({ encerradas: 0 });
  });

  it("sair de outro site não encerra nada", async () => {
    trocas.set("codigo-sair-csrf-123456", { userId: "user-csrf", slugs: ["ana-c2"] });
    const { cookie } = await entrar("codigo-sair-csrf-123456");
    const r = (await pedir("/paciente/sair", { method: "POST", headers: { cookie, origin: "https://exemplo.invalid" } }))!;
    expect(r.status).toBe(403);
    expect((await pedir("/paciente/", { headers: { cookie } }))!.status).toBe(200);
  });
});

describe("Parte C: rotas existentes intocadas", () => {
  it("a entrada nova não intercepta nenhuma rota de antes", async () => {
    for (const caminho of [
      "/d/ABC123",
      "/d/ABC123/123456",
      "/d/ABC123/123456/pdf",
      "/home",
      "/home/ws",
      "/home/recentes",
      "/authorize",
      "/autorizar",
      "/certificado",
      "/sncr",
      "/sncr/entrar",
      "/entrar/sncr/medico/123e4567-e89b-12d3-a456-426614174000",
      "/mcp",
      "/a2a",
      "/saude",
      "/token",
      "/register",
      "/.well-known/agent-card.json",
      "/paciente-foo",
      "/entrar-paciente/extra",
      "/area/apotheca",
    ])
      expect(await pedir(caminho), caminho).toBeNull();
  });

  it("o worker responde como antes nas rotas do médico, do QR e do OAuth", async () => {
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as any;
    const chamar = (caminho: string, init: RequestInit = {}) => worker.fetch(new Request(`${ORIGEM}${caminho}`, init), ambiente(), ctx);
    expect((await chamar("/saude")).status).toBe(200);
    expect((await chamar("/home")).status).toBe(403); // sem login do Access, como hoje
    expect((await chamar("/authorize")).status).toBe(403);
    expect((await chamar("/certificado")).status).toBe(403);
    const qr = await chamar("/d/ZZZZZZ");
    expect(await qr.text()).toContain("Documento não encontrado");
    expect((await chamar("/sncr")).status).not.toBe(404);
    expect([401, 403]).toContain((await chamar("/mcp")).status);
    expect([401, 403]).toContain((await chamar("/a2a", { method: "POST", body: "{}" })).status);
    // E a raiz nova responde pelo worker inteiro.
    expect(await (await chamar("/")).text()).toContain("Entrar como paciente");
  });
});
