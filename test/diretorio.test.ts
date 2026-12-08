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
