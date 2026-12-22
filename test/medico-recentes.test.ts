import { env as ambiente } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { criarDocumento } from "../src/dados/documentos";
import type { Estado } from "../src/dominio/tipos";
import { paginaNoMedico } from "../src/pagina/rotas";
import { paginaDoPaciente } from "../src/pagina/paciente-rotas";
import { operacoes } from "../src/acesso/operacoes";
import { gravar } from "../src/dados/pacientes";
import { registro, semearMedico } from "./apoio";

const MED = "CRM-SP-123456";
const db = () => (ambiente as any).DB as D1Database;
const env = () => new Proxy(ambiente as any, { get: (a, k) => (k === "MEDICOS_ACCESS" ? JSON.stringify({ "medico@exemplo.test": MED, "outro@exemplo.test": "CRM-SP-999" }) : k === "EMAIL" ? correio : k === "EMAIL_REMETENTE" ? "apotheca@exemplo.test" : a[k]) });
/** Correio de mentira: nada sai de verdade. */
const enviados: any[] = []; let quebrado = false;
const correio = { send: async (m: unknown) => { if (quebrado) throw new Error("fora do ar"); enviados.push(m); return { messageId: "x" }; } };
const cod: Record<string, string> = {};
const estado = async (nome: string) => (await db().prepare("SELECT estado FROM documentos WHERE codigo = ?").bind(cod[nome]).first<{ estado: string }>())!.estado;
const pedir = (caminho: string, init: RequestInit = {}, email = "medico@exemplo.test") =>
  paginaNoMedico(new Request(`https://md.exemplo.test/area/apotheca${caminho}`, { ...init, headers: { ...(init.headers as object), "x-apotheca-email": email } }), env());
const cancelar = (nome: string, extra: { email?: string; headers?: Record<string, string>; corpo?: object } = {}) =>
  pedir(`/cancelar/${cod[nome]}`, { method: "POST", body: JSON.stringify(extra.corpo ?? {}), headers: { "content-type": "application/json", ...extra.headers } }, extra.email);

beforeAll(async () => {
  await semearMedico(db());
  for (const [nome, e] of [["a", "entregue"], ["b", "assinado"], ["c", "dispensado"], ["d", "aguardando_assinatura"]] as [string, Estado][]) {
    const d = await criarDocumento(db(), { medico_id: MED, paciente_id: "pac_1", pedido_id: "ped_1", tipo: "RECEITA_SIMPLES", registro: registro({ itens: [{ descricao: `remédio fictício ${nome}` }] as never }) });
    await db().prepare("UPDATE documentos SET estado = ?, pdf_key = 'docs/x.pdf' WHERE id = ?").bind(e, d.id).run();
    cod[nome] = d.codigo;
  }
});

describe("recentes do médico", () => {
  it("lista, tabela e quadro usam os componentes da página; vista desconhecida vira quadro", async () => {
    for (const [v, comp] of [["lista", "Lista"], ["tabela", "Tabela"], ["quadro", "Quadro"], ["x", "Quadro"]]) {
      const r = (await (await pedir(`/recentes?vista=${v}`)).json()) as any;
      expect(r.total).toBe(3);
      expect(r.mensagens[0].updateComponents.components.map((c: any) => c.component)).toContain(comp);
      expect(JSON.stringify(r)).toContain("remédio fictício a");
      expect(r.sem_cancelar).toEqual([`pdf/${cod.c}`]);
    }
  });
});

describe("cancelar pela página do médico", () => {
  it("recusa GET, formulário, outro site e outro médico, sem mudar nada", async () => {
    expect((await pedir(`/cancelar/${cod.a}`)).status).toBe(405);
    expect((await cancelar("a", { headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect((await cancelar("a", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await cancelar("a", { email: "outro@exemplo.test" })).status).toBe(404);
    expect(await estado("a")).toBe("entregue");
  });
  it("cancela o assinado com o motivo, tira dos recentes e guarda o evento", async () => {
    const r = await cancelar("a", { corpo: { motivo: "dose errada" }, headers: { "sec-fetch-site": "same-origin" } });
    expect(await r.json()).toEqual({ estado: "cancelado", email: "sem_email" });
    expect(enviados).toHaveLength(0);
    expect(await estado("a")).toBe("cancelado");
    const ev = await db().prepare("SELECT quem, dados_json FROM eventos WHERE tipo = 'estado:cancelado' AND documento_id = (SELECT id FROM documentos WHERE codigo = ?)").bind(cod.a).first<any>();
    expect(ev.quem).toBe(MED);
    expect(ev.dados_json).toContain("dose errada");
    expect(((await (await pedir("/recentes")).json()) as any).total).toBe(2);
    expect((await pedir(`/pdf/${cod.a}?baixar=1`)).status).toBe(404);
    const c = (await (await pedir("/recentes?canceladas=1&vista=lista")).json()) as any;
    expect([c.total, c.cancelados, c.sem_cancelar]).toEqual([1, [`pdf/${cod.a}`], [`pdf/${cod.a}`]]);
    expect(JSON.stringify(c)).toContain("Motivo: dose errada");
    expect(JSON.stringify(c)).toMatch(/Cancelado em \d\d\/\d\d\/\d{4}/);
    expect(((await (await pedir("/recentes?canceladas=1", {}, "outro@exemplo.test")).json()) as any).total).toBe(0);
  });
  it("não cancela o que a farmácia já dispensou nem o que ainda não foi assinado", async () => {
    expect((await cancelar("c")).status).toBe(409);
    expect((await cancelar("d")).status).toBe(409);
    expect([await estado("c"), await estado("d")]).toEqual(["dispensado", "aguardando_assinatura"]);
  });
  it("a página do paciente não tem como cancelar", async () => {
    const agente = { __unsafe_ensureInitialized: async () => {}, definirIdentidade: async () => ({ ok: true }) };
    const e = { APOTHECA_PACIENTE: { idFromName: (n: string) => n, get: () => agente, getByName: () => agente } } as never;
    const pede = (method: string) => paginaDoPaciente(new Request(`https://a.exemplo.test/paciente/cancelar/${cod.b}`, { method }), e, { userId: "u1", slugs: ["ficticio"], base: "/paciente" });
    expect((await pede("POST")).status).toBe(405);
    expect((await pede("GET")).status).toBe(404);
    expect(await estado("b")).toBe("assinado");
  });
});

describe("e-mail de cancelamento e busca por paciente", () => {
  let ana = "";
  const novo = async (nome: string, e: Estado, paciente_id: string) => {
    const d = await criarDocumento(db(), { medico_id: MED, paciente_id, pedido_id: "ped_1", tipo: "RECEITA_SIMPLES", registro: registro({ itens: [{ descricao: "zolpidex fictício 10 mg" }] as never }) });
    await db().prepare("UPDATE documentos SET estado = ?, pdf_key = 'docs/x.pdf' WHERE id = ?").bind(e, d.id).run();
    cod[nome] = d.codigo; return d.id;
  };
  beforeAll(async () => {
    ana = (await gravar(db(), MED, { nome: "Ána Fictícia", cpf: "39053344705", email: "ana@exemplo.test" })).id;
    await db().prepare("UPDATE medicos SET email = 'medico@exemplo.test' WHERE id = ?").bind(MED).run();
    await novo("e1", "entregue", ana); await novo("e2", "assinado", ana); await novo("e3", "entregue", ana);
  });
  it("avisa uma vez, com cópia oculta ao médico, sem o nome do medicamento", async () => {
    expect(await (await cancelar("e1")).json()).toEqual({ estado: "cancelado", email: "enviado" });
    await cancelar("e1");
    await operacoes(env(), MED).cancelar({ id: cod.e1!, motivo: "de novo" });
    expect(enviados).toHaveLength(1);
    const m = enviados[0];
    expect([m.to, m.bcc, m.replyTo]).toEqual(["ana@exemplo.test", "medico@exemplo.test", "medico@exemplo.test"]);
    expect(m.subject).toContain("Receita cancelada");
    expect(m.text).toContain("não deve mais ser usada");
    expect(JSON.stringify(m)).not.toMatch(/zolpidex/i);
    expect(m.attachments).toBeUndefined();
  });
  it("a ferramenta cancelar também avisa; se o e-mail falha, o cancelamento fica e a falha volta", async () => {
    expect((await operacoes(env(), MED).cancelar({ id: cod.e2!, motivo: "x" })).email).toBe("enviado");
    quebrado = true;
    expect(await (await cancelar("e3")).json()).toEqual({ estado: "cancelado", email: "falhou" });
    quebrado = false;
    expect(await estado("e3")).toBe("cancelado");
  });
  it("rascunho cancelado não avisa ninguém", async () => {
    const id = await novo("e4", "rascunho", ana); const antes = enviados.length;
    expect((await operacoes(env(), MED).cancelar({ id, motivo: "x" })).email).toBeUndefined();
    expect(enviados).toHaveLength(antes);
  });
  it("lista só os pacientes do médico e filtra os documentos de um", async () => {
    const { pacientes } = (await (await pedir("/pacientes")).json()) as any;
    expect(pacientes.map((p: any) => p.nome).sort()).toEqual(["Maria de Souza", "Ána Fictícia"].sort());
    expect(JSON.stringify(pacientes)).not.toMatch(/39053344705|exemplo\.test/);
    expect(((await (await pedir("/pacientes", {}, "outro@exemplo.test")).json()) as any).pacientes).toEqual([]);
    const doDe = async (q: string, email?: string) => ((await (await pedir(`/recentes?${q}`, {}, email)).json()) as any).total;
    expect(await doDe(`paciente=${ana}`)).toBe(0);
    expect(await doDe(`paciente=${ana}&canceladas=1`)).toBe(4);
    expect(await doDe("paciente=pac_1")).toBe(2);
    expect(await doDe("paciente=pac_1", "outro@exemplo.test")).toBe(0);
  });
});
