import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { criarDocumento, mudarEstado, novoAcesso } from "../src/dados/documentos";
import { arquivoValidador, validacaoComCodigo, verificacao } from "../src/entrega";
import { semearMedico, registro } from "./apoio";

const e = () => env as any;
const ITI = "application/validador-iti+json";
let codigo = "", acesso = "";

beforeAll(async () => {
  await semearMedico(e().DB);
  const d = await criarDocumento(e().DB, { medico_id: "CRM-SP-123456", paciente_id: "pac_1", pedido_id: "ped_1", tipo: "RECEITA_SIMPLES", registro: registro({ itens: [{ descricao: "x" }] }) });
  codigo = d.codigo; acesso = d.registro.acesso!;
  await e().DOCS.put(`docs/teste/${d.id}.pdf`, new TextEncoder().encode("%PDF-1.7 teste"));
  await e().DB.prepare("UPDATE documentos SET pdf_key = ? WHERE id = ?").bind(`docs/teste/${d.id}.pdf`, d.id).run();
  for (const s of ["validado", "aguardando_assinatura", "assinado"] as const) await mudarEstado(e().DB, d.id, s, "teste");
});

const url = (q: string) => new URL(`https://apotheca.drgustavo.med.br/d/${codigo}/?${q}`);

describe("código de acesso", () => {
  it("tem 6 dígitos", () => {
    for (let i = 0; i < 200; i++) expect(novoAcesso()).toMatch(/^\d{6}$/);
    expect(acesso).toMatch(/^\d{6}$/);
  });
});

describe("VALIDAR (ITI): QR code com _format e _secretCode", () => {
  it("código certo: JSON com a URL do PDF assinado, e o PDF abre por essa URL", async () => {
    const r = await verificacao(e(), codigo, url(`_format=${encodeURIComponent(ITI)}&_secretCode=${acesso}`));
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const j = await r.json() as any;
    expect(j.version).toBe("1.0.0");
    const u = new URL(j.prescription.signatureFiles[0].url);
    const m = /^\/d\/([A-Z0-9]+)\/arquivo\/([0-9a-f]{32})\.pdf$/.exec(u.pathname)!;
    expect(m[1]).toBe(codigo);
    const pdf = await arquivoValidador(e(), m[1], m[2]);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(await pdf.text()).toContain("%PDF");
  });
  it("aceita a URL como o VALIDAR monta (o + do _format sem codificar vira espaço)", async () => {
    const montada = new URL(`https://apotheca.drgustavo.med.br/d/${codigo}/${acesso}?_secretCode=${acesso}&_format=application/validador-iti+json`);
    const r = await validacaoComCodigo(e(), codigo, acesso, montada, new Request("https://x"));
    expect(r.headers.get("content-type")).toContain("application/json");
    expect((await r.json() as any).prescription.signatureFiles[0].url).toMatch(/\/arquivo\/[0-9a-f]{32}\.pdf$/);
  });
  it("código errado: 401", async () => {
    const errado = acesso === "000000" ? "111111" : "000000";
    const r = await verificacao(e(), codigo, url(`_format=${encodeURIComponent(ITI)}&_secretCode=${errado}`));
    expect(r.status).toBe(401);
  });
  it("documento que não existe: 404", async () => {
    const r = await verificacao(e(), "ZZZZZZZZZZ", new URL(`https://x/d/ZZZZZZZZZZ?_format=${encodeURIComponent(ITI)}&_secretCode=123456`));
    expect(r.status).toBe(404);
  });
  it("link de arquivo inventado não abre", async () => {
    const r = await arquivoValidador(e(), codigo, "0".repeat(32));
    expect(r.status).toBe(404);
  });
  it("página pública com o código certo leva à página de validação, e o QR com código também", async () => {
    const r = await verificacao(e(), codigo, url(`c=${acesso.slice(0, 3)}%20${acesso.slice(3)}`));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`https://apotheca.drgustavo.med.br/d/${codigo}/${acesso}`);
    const pag = await validacaoComCodigo(e(), codigo, acesso, new URL(`https://apotheca.drgustavo.med.br/d/${codigo}/${acesso}`), new Request("https://x"));
    const html = await pag.text();
    expect(html).toContain("Conferência");
    expect(html).toContain("validar.iti.gov.br");
    const pdf = await validacaoComCodigo(e(), codigo, acesso, new URL(`https://x/d/${codigo}/${acesso}/pdf`), new Request("https://x"), true);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const iti = await validacaoComCodigo(e(), codigo, acesso, new URL(`https://x/d/${codigo}/${acesso}/?_format=${encodeURIComponent(ITI)}&_secretCode=${acesso}`), new Request("https://x"));
    expect((await iti.json() as any).version).toBe("1.0.0");
    const sem = await verificacao(e(), codigo, url(""));
    expect(await sem.text()).toContain("código de acesso de 6 dígitos");
  });
  it("bloqueia depois de 10 tentativas erradas", async () => {
    const errado = acesso === "999999" ? "888888" : "999999";
    for (let i = 0; i < 10; i++) await verificacao(e(), codigo, url(`_format=${encodeURIComponent(ITI)}&_secretCode=${errado}`));
    const r = await verificacao(e(), codigo, url(`_format=${encodeURIComponent(ITI)}&_secretCode=${acesso}`));
    expect(r.status).toBe(429);
    await e().OAUTH_KV.delete(`tentativas:${codigo}`);
  });
});
