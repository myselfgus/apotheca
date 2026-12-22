import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { avisarReceitaPronta, idAssuntoReceitaPronta } from "../src/caixa";
import { criarDocumento } from "../src/dados/documentos";
import type { Estado, TipoDocumento } from "../src/dominio/tipos";
import { registro, semearMedico } from "./apoio";

const db = () => (env as any).DB as D1Database;
const MED = "CRM-SP-123456";
const ids: Record<string, string> = {};

/** Caixa fictícia: guarda assuntos por id, como o wsk faz (idempotente). */
function caixaFicticia() {
  const assuntos = new Map<string, { slug: string; referencia?: string; texto?: string }>();
  const chamadas: Array<{ slug: string; id: string }> = [];
  return {
    assuntos, chamadas,
    receitaPronta: async (slug: string, p: { id: string; referencia?: string; texto?: string }) => {
      chamadas.push({ slug, id: p.id });
      if (!assuntos.has(p.id)) assuntos.set(p.id, { slug, referencia: p.referencia, texto: p.texto });
      return { ok: true, repetida: chamadas.filter((c) => c.id === p.id).length > 1 };
    },
  };
}
const comCaixa = (wsk: unknown) => ({ DB: db(), WSK: wsk }) as any;

async function doc(nome: string, paciente_id: string, tipo: TipoDocumento, estado: Estado) {
  const d = await criarDocumento(db(), { medico_id: MED, paciente_id, pedido_id: "ped_1", tipo, registro: registro({ tipo, itens: [{ descricao: `remédio ${nome}` }] }) });
  await db().prepare("UPDATE documentos SET estado = ?, pdf_key = ? WHERE id = ?").bind(estado, `docs/${nome}.pdf`, d.id).run();
  ids[nome] = d.id;
}

beforeAll(async () => {
  await semearMedico(db());
  await db().prepare("INSERT INTO pacientes (id, medico_id, cpf, nome, externo_id) VALUES ('pac_caixa', ?, '9', 'Paciente Fictício', 'paciente-ficticio')").bind(MED).run();
  await db().prepare("INSERT INTO pacientes (id, medico_id, cpf, nome, externo_id) VALUES ('pac_sem_slug', ?, '8', 'Sem Slug', NULL)").bind(MED).run();
  await doc("pronta", "pac_caixa", "RECEITA_SIMPLES", "entregue");
  await doc("assinada", "pac_caixa", "RCE", "assinado");
  await doc("cancelada", "pac_caixa", "RECEITA_SIMPLES", "cancelado");
  await doc("substituida", "pac_caixa", "RECEITA_SIMPLES", "substituido");
  await doc("rascunho", "pac_caixa", "RECEITA_SIMPLES", "rascunho");
  await doc("atestado", "pac_caixa", "ATESTADO_AFASTAMENTO", "entregue");
  await doc("semslug", "pac_sem_slug", "RECEITA_SIMPLES", "entregue");
});

describe("caixa do paciente: receita pronta (Parte E)", () => {
  it("receita emitida avisa uma vez, com id estável e referência sem código", async () => {
    const caixa = caixaFicticia();
    const r = await avisarReceitaPronta(comCaixa(caixa), ids.pronta!);
    expect(r).toEqual({ avisado: true, slug: "paciente-ficticio", assunto_id: idAssuntoReceitaPronta(ids.pronta!) });
    expect(caixa.chamadas).toEqual([{ slug: "paciente-ficticio", id: `receita-pronta-${ids.pronta}` }]);
    const assunto = caixa.assuntos.get(`receita-pronta-${ids.pronta}`)!;
    expect(assunto.referencia).toBe(ids.pronta);
    expect(assunto.texto).toContain("aba Apotheca");
    // Sem código do documento nem código de acesso no assunto.
    const linha = await db().prepare("SELECT codigo, registro_json FROM documentos WHERE id = ?").bind(ids.pronta).first<any>();
    expect(JSON.stringify(assunto)).not.toContain(linha.codigo);
    expect(JSON.stringify(assunto)).not.toContain(JSON.parse(linha.registro_json).acesso);
  });

  it("repetir o aviso não duplica o assunto (mesmo id)", async () => {
    const caixa = caixaFicticia();
    await avisarReceitaPronta(comCaixa(caixa), ids.assinada!);
    await avisarReceitaPronta(comCaixa(caixa), ids.assinada!);
    expect(caixa.assuntos.size).toBe(1);
    expect([...caixa.assuntos.keys()]).toEqual([`receita-pronta-${ids.assinada}`]);
  });

  it("falha da caixa lança para o workflow tentar de novo, sem tocar no documento", async () => {
    const caixa = { receitaPronta: async () => { throw new Error("caixa fora do ar"); } };
    await expect(avisarReceitaPronta(comCaixa(caixa), ids.pronta!)).rejects.toThrow("caixa fora do ar");
    const d = await db().prepare("SELECT estado, pdf_key FROM documentos WHERE id = ?").bind(ids.pronta).first<any>();
    expect(d).toEqual({ estado: "entregue", pdf_key: "docs/pronta.pdf" });
  });

  it("cancelada, substituída, rascunho e atestado não criam receita pronta", async () => {
    const caixa = caixaFicticia();
    expect(await avisarReceitaPronta(comCaixa(caixa), ids.cancelada!)).toEqual({ avisado: false, motivo: "nao_emitida" });
    expect(await avisarReceitaPronta(comCaixa(caixa), ids.substituida!)).toEqual({ avisado: false, motivo: "nao_emitida" });
    expect(await avisarReceitaPronta(comCaixa(caixa), ids.rascunho!)).toEqual({ avisado: false, motivo: "nao_emitida" });
    expect(await avisarReceitaPronta(comCaixa(caixa), ids.atestado!)).toEqual({ avisado: false, motivo: "nao_e_receita" });
    expect(caixa.chamadas).toEqual([]);
  });

  it("sem slug ou sem caixa: não avisa e não quebra", async () => {
    const caixa = caixaFicticia();
    expect(await avisarReceitaPronta(comCaixa(caixa), ids.semslug!)).toEqual({ avisado: false, motivo: "sem_slug" });
    expect(await avisarReceitaPronta({ DB: db() } as any, ids.pronta!)).toEqual({ avisado: false, motivo: "sem_caixa" });
    expect(await avisarReceitaPronta(comCaixa(caixa), "doc_inexistente")).toEqual({ avisado: false, motivo: "documento_nao_encontrado" });
    expect(caixa.chamadas).toEqual([]);
  });
});
