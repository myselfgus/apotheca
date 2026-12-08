import { PDFDocument, PDFName, PDFString, PDFHexString, PDFNumber, PDFArray, PDFDict } from "pdf-lib";

/** Tamanho reservado para o CMS (bytes). Certificado ICP-Brasil + carimbo de tempo cabem com folga. */
const TAMANHO_ASSINATURA = 16384;

export interface PdfPreparado { pdf: Uint8Array; byteRange: [number, number, number, number]; hashBase64: string }

const latin1 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return s; };
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** Acrescenta campo de assinatura com espaço reservado e devolve o hash SHA-256 dos intervalos assinados. */
export async function prepararPdf(entrada: Uint8Array, p: { nome: string; motivo: string; local?: string; filtro?: { Filter: string; SubFilter: string } }): Promise<PdfPreparado> {
  const doc = await PDFDocument.load(entrada);
  const ctx = doc.context;
  const sig = ctx.obj({
    Type: "Sig", Filter: p.filtro?.Filter ?? "Adobe.PPKLite", SubFilter: p.filtro?.SubFilter ?? "ETSI.CAdES.detached",
    ByteRange: PDFArray.withContext(ctx),
    Contents: PDFHexString.of("0".repeat(TAMANHO_ASSINATURA * 2)),
    Name: PDFString.of(p.nome), Reason: PDFString.of(p.motivo), M: PDFString.fromDate(new Date()),
    ...(p.local ? { Location: PDFString.of(p.local) } : {}),
  }) as PDFDict;
  const br = sig.get(PDFName.of("ByteRange")) as PDFArray;
  for (const n of [0, 9999999999, 9999999999, 9999999999]) br.push(PDFNumber.of(n));
  const sigRef = ctx.register(sig);
  const pagina = doc.getPages()[0];
  const widget = ctx.register(ctx.obj({
    Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [0, 0, 0, 0], V: sigRef, T: PDFString.of("Assinatura"), F: 132, P: pagina.ref,
  }));
  pagina.node.set(PDFName.of("Annots"), ctx.obj([...(pagina.node.Annots()?.asArray() ?? []), widget]));
  doc.catalog.set(PDFName.of("AcroForm"), ctx.obj({ Fields: [widget], SigFlags: 3 }));

  const bytes = await doc.save({ useObjectStreams: false });
  // Busca em latin1 verdadeiro (1 byte = 1 caractere) e altera só os bytes do ByteRange: os fluxos binários ficam intactos.
  const texto = latin1(bytes);
  const brAtual = /\/ByteRange \[ ?0 9999999999 9999999999 9999999999 ?\]/.exec(texto);
  if (!brAtual) throw new Error("PAdES: marcador de ByteRange não encontrado");
  const inicioContents = texto.indexOf("<" + "0".repeat(TAMANHO_ASSINATURA * 2) + ">");
  if (inicioContents < 0) throw new Error("PAdES: espaço da assinatura não encontrado");
  const fimContents = inicioContents + TAMANHO_ASSINATURA * 2 + 2;
  const byteRange: [number, number, number, number] = [0, inicioContents, fimContents, bytes.length - fimContents];
  const novoBr = `/ByteRange [${byteRange.join(" ")}]`.padEnd(brAtual[0].length, " ");
  for (let i = 0; i < novoBr.length; i++) bytes[brAtual.index + i] = novoBr.charCodeAt(i);
  const assinado = new Uint8Array(byteRange[1] + byteRange[3]);
  assinado.set(bytes.subarray(0, byteRange[1]), 0);
  assinado.set(bytes.subarray(byteRange[2]), byteRange[1]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", assinado));
  return { pdf: bytes, byteRange, hashBase64: b64(hash) };
}

/** Grava o CMS (base64) no espaço reservado. */
export function embutirAssinatura(p: PdfPreparado, cmsBase64: string): Uint8Array {
  const cms = Uint8Array.from(atob(cmsBase64), (c) => c.charCodeAt(0));
  if (cms.length > TAMANHO_ASSINATURA) throw new Error(`PAdES: assinatura com ${cms.length} bytes excede o espaço reservado`);
  const hex = [...cms].map((b) => b.toString(16).padStart(2, "0")).join("").padEnd(TAMANHO_ASSINATURA * 2, "0");
  const out = p.pdf.slice();
  const pos = p.byteRange[1] + 1;
  for (let i = 0; i < hex.length; i++) out[pos + i] = hex.charCodeAt(i);
  return out;
}
