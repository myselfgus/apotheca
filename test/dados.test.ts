import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { cadeiaValida, registrarEvento } from "../src/dados/eventos";
import { criarDocumento, criarPedido, mudarEstado } from "../src/dados/documentos";
import { receberLote, reservar, saldo, marcarUsado, inutilizar } from "../src/sncr/estoque";
import { semearMedico, registro } from "./apoio";

const db = () => (env as any).DB as D1Database;
beforeAll(async () => { await semearMedico(db()); });

describe("eventos", () => {
  it("encadeia por hash e bloqueia alteração", async () => {
    await registrarEvento(db(), { documento_id: "doc_x", quem: "a", tipo: "criado", dados: { b: 1, a: 2 } });
    await registrarEvento(db(), { documento_id: "doc_x", quem: "a", tipo: "estado:validado" });
    expect(await cadeiaValida(db(), "doc_x")).toBe(true);
    await expect(db().prepare("UPDATE eventos SET tipo = 'x' WHERE documento_id = 'doc_x'").run()).rejects.toThrow(/só acréscimo/);
    await expect(db().prepare("DELETE FROM eventos WHERE documento_id = 'doc_x'").run()).rejects.toThrow(/só acréscimo/);
  });
});

describe("pedidos e documentos", () => {
  it("pedido é idempotente pela chave", async () => {
    const a = await criarPedido(db(), { medico_id: "CRM-SP-123456", origem: "mcp", texto: "t", chave: "k-idem" });
    const b = await criarPedido(db(), { medico_id: "CRM-SP-123456", origem: "mcp", texto: "t", chave: "k-idem" });
    expect(b).toEqual({ id: a.id, novo: false });
  });
  it("estado só muda por transição válida e registra evento", async () => {
    const d = await criarDocumento(db(), { medico_id: "CRM-SP-123456", paciente_id: "pac_1", pedido_id: "ped_1", tipo: "LAUDO", registro: registro({ tipo: "LAUDO", texto: "x" }) });
    await mudarEstado(db(), d.id, "validado", "t");
    await expect(mudarEstado(db(), d.id, "entregue", "t")).rejects.toThrow(/transição inválida/);
    expect(await cadeiaValida(db(), d.id)).toBe(true);
  });
});

async function docs(n: number, prefixo: string) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await criarDocumento(db(), { medico_id: "CRM-SP-123456", paciente_id: "pac_1", pedido_id: "ped_1", tipo: "NRA", registro: registro({ tipo: "NRA" }) })).id);
  return ids;
}

describe("estoque SNCR", () => {
  it("reservas concorrentes nunca repetem número", async () => {
    await receberLote(db(), "CRM-SP-123456", "NRA", Array.from({ length: 20 }, (_, i) => `SPA${String(i).padStart(6, "0")}`));
    expect(await receberLote(db(), "CRM-SP-123456", "NRA", ["SPA000000"])).toBe(0);
    const ids = await docs(25, "c");
    const r = await Promise.all(ids.map((d) => reservar(db(), "CRM-SP-123456", "NRA", d)));
    const dados = r.filter(Boolean);
    expect(dados.length).toBe(20);
    expect(new Set(dados).size).toBe(20);
    expect(r.filter((x) => x === null).length).toBe(5);
    expect((await saldo(db(), "CRM-SP-123456")).NRA ?? 0).toBe(0);
  });
  it("reserva é idempotente por documento e marca uso/inutiliza", async () => {
    await receberLote(db(), "CRM-SP-123456", "RCE", ["R1", "R2"]);
    const [doc_r] = await docs(1, "r");
    const n1 = await reservar(db(), "CRM-SP-123456", "RCE", doc_r);
    expect(await reservar(db(), "CRM-SP-123456", "RCE", doc_r)).toBe(n1);
    await marcarUsado(db(), "RCE", n1!);
    expect(await reservar(db(), "CRM-SP-123456", "RCE", doc_r)).toBe(n1);
    await inutilizar(db(), "RCE", "R2");
    expect((await saldo(db(), "CRM-SP-123456")).RCE ?? 0).toBe(0);
  });
});
