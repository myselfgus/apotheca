import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderizarReceitaSimples } from "../src/render";
import { renderizarModeloAnvisa } from "../src/render/modelo-anvisa";
import { VIAS_CONTROLE_ESPECIAL, comporComVias } from "../src/render/compor";
import { registro } from "./apoio";

const URL = "https://apotheca.exemplo.med.br";

const registroRce = () =>
  registro({
    tipo: "RCE",
    itens: [
      {
        descricao: "losartana 50 mg — comprimido (Cozaar)",
        dose: "1 comprimido",
        frequencia: "a cada 12 horas",
        quantidade: "60 comprimidos",
        via: "oral",
      },
    ],
    sncr: { numero: "SP0000123" },
    acesso: "654321",
    motivo: { sistema: "CID-10", codigo: "I10", descricao: "Hipertensão essencial" },
  });

/** Modelo oficial de teste: uma página, no tamanho do modelo da Anvisa. */
async function modeloOficial() {
  const m = await PDFDocument.create();
  m.addPage([595.5, 842.25]);
  return m.save();
}

describe("PDF de controle especial", () => {
  it("um arquivo só: receituário simples na página 1 e as duas vias oficiais identificadas depois", async () => {
    const reg = registroRce();
    const via = await renderizarReceitaSimples(reg, URL);
    const oficial = await renderizarModeloAnvisa(reg, URL, new Uint8Array(await modeloOficial()));
    const doc = await PDFDocument.load(await comporComVias(via, oficial));

    expect(doc.getPageCount()).toBe(3);
    const dims = doc.getPages().map((p) => [p.getSize().width, p.getSize().height]);
    // Página 1 é estreita de propósito: leitura no celular (fit-to-width).
    expect(dims[0][0]).toBeCloseTo(595.28, 0);
    expect(dims[0][1]).toBeCloseTo(841.89, 0); // receituário simples (A4)
    expect(dims[1][0]).toBeCloseTo(595.5, 1); // 1ª via, modelo oficial
    expect(dims[2][0]).toBeCloseTo(595.5, 1); // 2ª via, modelo oficial
    expect(dims[1]).toEqual(dims[2]);

    expect(VIAS_CONTROLE_ESPECIAL.map((v) => v.rotulo)).toEqual([
      "1ª via — retenção da farmácia",
      "2ª via — orientação ao paciente",
    ]);
  });
});
