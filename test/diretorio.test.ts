import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { diretorio } from "../src/diretorio";
import { decifrar } from "../src/cripto/cifra";
import { semearMedico } from "./apoio";

const SEGREDO = "segredo-de-teste";
const e = () => ({ ...(env as any), CHAVE_CIFRA: { get: async () => SEGREDO }, SNCR_BASE: "https://sncr.teste/api/v1", PSC_BASE: "", PSC_CLIENT_ID: "",
  EMISSAO: { get: async () => ({ sendEvent: async () => undefined }) } });

describe("diretório do médico", () => {
  beforeAll(async () => { await semearMedico((env as any).DB); });

  it("começa vazio, sem certificado nem acesso", async () => {
    const est = await diretorio(e(), "CRM-SP-123456").estado();
    expect(est.assinatura.certificado_a1).toBeNull();
    expect(est.sncr.sessao_ativa).toBe(false);
    expect(est.esperando).toEqual({ numeracao: 0, assinatura: 0 });
  });

  it("entrada no SNCR é de uso único", async () => {
    const d = diretorio(e(), "CRM-SP-123456");
    const url = new URL(await d.entrarSncr());
    const retorno = decodeURIComponent(url.searchParams.get("client_url") ?? url.toString());
    const nonce = /\/([0-9a-f-]{36})$/.exec(retorno)![1];
    const n = await (env as any).DB.prepare("SELECT count(*) n FROM diretorio_fluxos WHERE nonce = ?").bind(nonce).first();
    expect(n.n).toBe(1);
    await expect(d.concluirSncr("nonce-inexistente", "s")).rejects.toThrow(/desconhecido ou expirado/);
  });

  it("remover o A1 apaga a chave guardada", async () => {
    const d = diretorio(e(), "CRM-SP-123456");
    await d.removerA1();
    expect((await d.estado()).assinatura.certificado_a1).toBeNull();
  });
});

describe("substituição de documento", () => {
  beforeAll(async () => {
    const db = (env as any).DB;
    await semearMedico(db);
    await db.prepare("INSERT OR IGNORE INTO pacientes (id, medico_id, cpf, nome) VALUES ('pac_2','CRM-SP-123456','52998224725','Outro Paciente')").run();
    const doc = (id: string, codigo: string, pac: string, estado: string) =>
      db.prepare("INSERT OR IGNORE INTO documentos (id, codigo, medico_id, paciente_id, pedido_id, tipo, estado, registro_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind(id, codigo, "CRM-SP-123456", pac, "ped_1", "RECEITA_SIMPLES", estado, "{}").run();
    await doc("doc_ok", "ANTIGO0001", "pac_1", "entregue");
    await doc("doc_rasc", "ANTIGO0002", "pac_1", "rascunho");
    await doc("doc_outro", "ANTIGO0003", "pac_2", "entregue");
  });
  const conferir = async (codigo: string) => (await import("../src/diretorio")).conferirSubstituicao(e(), "CRM-SP-123456", "pac_1", codigo);

  it("aceita documento entregue do mesmo paciente", async () => {
    expect(await conferir("antigo0001")).toEqual({ id: "doc_ok" });
  });
  it("recusa documento de outro paciente", async () => {
    expect(await conferir("ANTIGO0003")).toMatchObject({ campo: "substitui", regra: expect.stringMatching(/outro paciente/) });
  });
  it("recusa documento que ainda não foi assinado", async () => {
    expect(await conferir("ANTIGO0002")).toMatchObject({ campo: "substitui", regra: expect.stringMatching(/rascunho/) });
  });
  it("recusa código que não existe", async () => {
    expect(await conferir("NAOEXISTE1")).toMatchObject({ campo: "substitui", regra: expect.stringMatching(/não encontrado/) });
  });
});
