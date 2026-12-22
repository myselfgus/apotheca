import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { criarDocumento } from "../src/dados/documentos";
import { documentosDoPaciente, pdfDoPaciente, respostaPdfDoPaciente, slugsLimpos } from "../src/dados/do-paciente";
import type { Estado, ItemReceita, TipoDocumento } from "../src/dominio/tipos";
import { registro, semearMedico } from "./apoio";

const db = () => (env as any).DB as D1Database;
const docs = () => (env as any).DOCS as R2Bucket;
const MED = "CRM-SP-123456";
const cod: Record<string, string> = {};

/** Item como a montagem grava quando o medicamento vem do catálogo: marca no fim da substância e da descrição. */
const ITEM_COMPLETO: ItemReceita = {
  descricao: "substância fictícia 10 mg — comprimido revestido (MARCAFICTICIA)",
  substancia: "substância fictícia (MARCAFICTICIA)",
  concentracao: "10 mg", forma: "comprimido revestido", via: "oral",
  dose: "1 comprimido", frequencia: "1 vez ao dia", duracao_dias: 30,
  quantidade: "30 comprimidos", instrucoes: "tomar pela manhã",
};

async function doc(nome: string, paciente_id: string, tipo: TipoDocumento, estado: Estado, pdf = true, itens?: ItemReceita[]) {
  const d = await criarDocumento(db(), { medico_id: MED, paciente_id, pedido_id: "ped_1", tipo, registro: registro({ tipo, itens: itens ?? [{ descricao: `remédio ${nome}` }] }) });
  await db().prepare("UPDATE documentos SET estado = ?, pdf_key = ? WHERE id = ?").bind(estado, pdf ? `docs/${nome}.pdf` : null, d.id).run();
  cod[nome] = d.codigo;
}

beforeAll(async () => {
  await semearMedico(db());
  for (const [id, cpf, slug] of [["pac_a", "1", "ana-a"], ["pac_b", "2", "bia-b"], ["pac_s", "3", null]])
    await db().prepare("INSERT INTO pacientes (id, medico_id, cpf, nome, externo_id) VALUES (?,?,?,?,?)").bind(id, MED, cpf, id, slug).run();
  await doc("a1", "pac_a", "RCE", "entregue", true, [ITEM_COMPLETO, { descricao: "outra substância fictícia 5 mg — cápsula", dose: "1 cápsula" }]);
  await doc("a2", "pac_a", "RECEITA_SIMPLES", "cancelado");
  await doc("a3", "pac_a", "ATESTADO_AFASTAMENTO", "entregue");
  await doc("a4", "pac_a", "ATESTADO_AFASTAMENTO", "substituido");
  await doc("a5", "pac_a", "NRA", "aguardando_assinatura", false);
  await doc("b1", "pac_b", "RCE", "entregue");
  await doc("b2", "pac_b", "RCE", "cancelado");
  await doc("s1", "pac_s", "RCE", "entregue");
  await docs().put("docs/a1.pdf", "%PDF-ficticio");
});

describe("receitas do próprio paciente", () => {
  it("mostra só as receitas válidas dele e os códigos cancelados ou substituídos dele", async () => {
    const r = await documentosDoPaciente(db(), MED, ["ana-a"]);
    expect(r.receitas.map((x) => x.codigo)).toEqual([cod.a1]);
    expect(r.receitas[0]).toMatchObject({ tipo: "Receita de Controle Especial" });
    expect(r.invalidos.sort()).toEqual([cod.a2, cod.a4].sort());
  });
  it("não devolve o código de acesso da farmácia", async () => {
    const r = await documentosDoPaciente(db(), MED, ["ana-a"]);
    expect(r.receitas[0]).not.toHaveProperty("acesso");
    expect(JSON.stringify(r)).not.toContain('"acesso"');
  });
  it("itens estruturados, dos campos gravados no registro", async () => {
    const r = await documentosDoPaciente(db(), MED, ["ana-a"]);
    expect(r.receitas[0]!.itens).toEqual([
      {
        descricao: "substância fictícia 10 mg — comprimido revestido (MARCAFICTICIA)",
        nome_comercial: "MARCAFICTICIA", substancia: "substância fictícia",
        concentracao: "10 mg", forma: "comprimido revestido", via: "oral",
        dose: "1 comprimido", frequencia: "1 vez ao dia", duracao_dias: 30,
        quantidade: "30 comprimidos", instrucoes: "tomar pela manhã",
      },
      // Sem os campos do catálogo gravados, o que não existe vem null — nada é deduzido da descrição.
      {
        descricao: "outra substância fictícia 5 mg — cápsula",
        nome_comercial: null, substancia: null, concentracao: null, forma: null,
        via: null, dose: "1 cápsula", frequencia: null, duracao_dias: null,
        quantidade: null, instrucoes: null,
      },
    ]);
  });
  it("cadastro unificado: junta os apelidos do mesmo paciente", async () => {
    expect((await documentosDoPaciente(db(), MED, ["ana-a", "bia-b"])).receitas).toHaveLength(2);
  });
  it("sem slug, slug malformado ou outro médico: nada", async () => {
    for (const s of [[], undefined, "ana-a", ["%"], ["ana_a"], [""], [null]]) expect(await documentosDoPaciente(db(), MED, s)).toEqual({ receitas: [], invalidos: [] });
    expect((await documentosDoPaciente(db(), "CRM-SP-999", ["ana-a"])).receitas).toEqual([]);
    expect((await documentosDoPaciente(db(), "", ["ana-a"])).receitas).toEqual([]);
    expect(slugsLimpos(["a", "a", "b"])).toEqual(["a", "b"]);
  });
  it("PDF: só o dele, válido e receita", async () => {
    expect(await pdfDoPaciente(db(), MED, ["ana-a"], cod.a1)).toEqual({ chave: "docs/a1.pdf", nome: `rce-${cod.a1}.pdf` });
    for (const c of [cod.b1, cod.a2, cod.a3, cod.a4, cod.a5, cod.s1, "abc", undefined]) expect(await pdfDoPaciente(db(), MED, ["ana-a"], c)).toBeNull();
    expect(await pdfDoPaciente(db(), MED, [], cod.a1)).toBeNull();
  });
  it("PDF: código em minúsculas abre só a dele", async () => {
    expect(await pdfDoPaciente(db(), MED, ["ana-a"], cod.a1!.toLowerCase())).toEqual({ chave: "docs/a1.pdf", nome: `rce-${cod.a1}.pdf` });
    expect(await pdfDoPaciente(db(), MED, ["ana-a"], cod.b1!.toLowerCase())).toBeNull();
    expect(await pdfDoPaciente(db(), MED, ["bia-b"], cod.a1!.toLowerCase())).toBeNull();
  });
  it("PDF na tela e para baixar: muda só o content-disposition", async () => {
    const ler = await respostaPdfDoPaciente(db(), docs(), MED, ["ana-a"], cod.a1!.toLowerCase());
    const baixar = await respostaPdfDoPaciente(db(), docs(), MED, ["ana-a"], cod.a1, true);
    expect(ler.status).toBe(200);
    expect(baixar.status).toBe(200);
    expect(ler.headers.get("content-disposition")).toBe(`inline; filename="rce-${cod.a1}.pdf"`);
    expect(baixar.headers.get("content-disposition")).toBe(`attachment; filename="rce-${cod.a1}.pdf"`);
    for (const r of [ler, baixar]) {
      expect(r.headers.get("content-type")).toBe("application/pdf");
      expect(r.headers.get("cache-control")).toBe("private, no-store");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    }
    expect(await ler.text()).toBe("%PDF-ficticio");
    expect(await baixar.text()).toBe("%PDF-ficticio");
  });
  it("PDF para baixar não vaza: outro paciente, cancelado e atestado dão 404", async () => {
    for (const [slugs, c] of [[["bia-b"], cod.a1], [["ana-a"], cod.b1], [["ana-a"], cod.a2!.toLowerCase()], [["ana-a"], cod.a3], [[], cod.a1]] as const)
      expect((await respostaPdfDoPaciente(db(), docs(), MED, [...slugs], c, true)).status).toBe(404);
  });
});
