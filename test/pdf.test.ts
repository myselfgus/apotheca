import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFRawStream, PDFArray, decodePDFRawStream } from "pdf-lib";
import { renderizar } from "../src/render";
import { embutirAssinatura, prepararPdf } from "../src/assinatura/pades";
import { TIPOS } from "../src/dominio/tipos";
import { registro } from "./apoio";

const item = { descricao: "sertralina 50 mg — comprimido", dose: "1 comprimido", frequencia: "pela manhã", quantidade: "60 comprimidos", lista_344: "C1", via: "oral" };
const completo = (tipo: any) => registro({
  tipo, itens: [item], sncr: { numero: "SP0000001" }, exames: ["Hemograma completo", "TSH"], texto: "Texto do documento com acentuação: ação, coração, não.",
  afastamento: { dias: 3, inicio: "2026-12-07" }, comparecimento: { data: "2026-12-07", inicio: "14:00", fim: "15:00" }, destino: "Neurologia",
  motivo: { sistema: "CID-10", codigo: "F32.1", descricao: "Episódio depressivo moderado" },
});

describe("render", () => {
  it.each(TIPOS)("gera PDF válido para %s com metadados ITI e registro anexo", async (tipo) => {
    const pdf = await renderizar(completo(tipo), "https://apotheca.drgustavo.med.br");
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    const info = (doc as any).getInfoDict();
    expect(info.get(PDFName.of("2.16.76.1.4.2.2.1"))?.decodeText?.() ?? String(info.get(PDFName.of("2.16.76.1.4.2.2.1")))).toContain("123456");
    expect(new TextDecoder("latin1").decode(pdf)).toContain("registro.json");
  });
});

describe("PAdES", () => {
  it("ByteRange cobre o arquivo todo menos a assinatura e o hash confere", async () => {
    const pdf = await renderizar(completo("NRA"), "https://x.med.br");
    const p = await prepararPdf(pdf, { nome: "Dra. Teste", motivo: "teste" });
    const [a, b, c, d] = p.byteRange;
    expect(a).toBe(0); expect(c + d).toBe(p.pdf.length);
    expect(String.fromCharCode(p.pdf[b])).toBe("<"); expect(String.fromCharCode(p.pdf[c - 1])).toBe(">");
    const texto = new TextDecoder("latin1").decode(p.pdf);
    expect(texto).toContain(`/ByteRange [${p.byteRange.join(" ")}]`);
    const cobertos = new Uint8Array(b + d); cobertos.set(p.pdf.subarray(0, b)); cobertos.set(p.pdf.subarray(c), b);
    const h = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", cobertos))));
    expect(h).toBe(p.hashBase64);

    const cms = btoa(String.fromCharCode(...new Uint8Array(2000).fill(0xab)));
    const final = embutirAssinatura(p, cms);
    expect(final.length).toBe(p.pdf.length);
    expect(new TextDecoder("latin1").decode(final.subarray(b + 1, b + 9))).toBe("abababab");
    // A área assinada não muda ao embutir.
    expect(final.subarray(0, b)).toEqual(p.pdf.subarray(0, b));
    expect(final.subarray(c)).toEqual(p.pdf.subarray(c));
    await PDFDocument.load(final);
  });
  it("preserva o conteúdo da página (fluxos binários intactos)", async () => {
    const pdf = await renderizar(completo("RCE"), "https://x.med.br");
    const conteudo = async (bytes: Uint8Array) => {
      const d = await PDFDocument.load(bytes);
      const c = d.getPages()[0].node.Contents()!;
      const lista = c instanceof PDFArray ? c.asArray().map((r) => d.context.lookup(r)) : [c];
      return lista.map((x) => Buffer.from(decodePDFRawStream(x as PDFRawStream).decode()).toString("latin1")).join("");
    };
    const antes = await conteudo(pdf);
    const p = await prepararPdf(pdf, { nome: "x", motivo: "y" });
    const final = embutirAssinatura(p, btoa(String.fromCharCode(...new Uint8Array(1500).fill(0x30))));
    expect(antes).toContain("Tj");
    expect(await conteudo(final)).toBe(antes);
  });
  it("recusa assinatura maior que o espaço", async () => {
    const p = await prepararPdf(await renderizar(completo("LAUDO"), "https://x.med.br"), { nome: "x", motivo: "y" });
    expect(() => embutirAssinatura(p, btoa("a".repeat(20000)))).toThrow(/excede/);
  });
});
