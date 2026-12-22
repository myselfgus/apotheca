import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import * as F from "./fontes";

/**
 * Receita de Controle Especial (RCE e notificações) num PDF único: página 1 = receituário simples no layout do
 * Apotheca; depois a Receita de Controle Especial no modelo oficial da Anvisa em DUAS vias identificadas, porque a
 * farmácia imprime a prescrição e precisa das duas (1ª via fica retida na farmácia, 2ª via é do paciente).
 *
 * O modelo oficial entra como documento BASE (AcroForm, metadados, anexos e object streams preservados); as vias
 * são a própria página oficial e cópias dela, com o rótulo da via no alto. Nada do formulário é redesenhado:
 * campos, QR, numeração SNCR e assinatura ficam intactos. A composição vem ANTES da assinatura PAdES, que vale
 * para o arquivo inteiro.
 */
export const VIAS_CONTROLE_ESPECIAL = [
  { rotulo: "1ª via — retenção da farmácia" },
  { rotulo: "2ª via — orientação ao paciente" },
] as const;

const de64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function comporComVias(
  via: Uint8Array,
  oficial: Uint8Array,
  vias: readonly { rotulo: string }[] = VIAS_CONTROLE_ESPECIAL,
): Promise<Uint8Array> {
  const base = await PDFDocument.load(oficial);
  const origem = await PDFDocument.load(oficial);
  const porVia = origem.getPageCount();
  // Uma via é a página original; as demais são cópias dela, na mesma ordem.
  const copias = await base.copyPages(
    origem,
    Array.from({ length: porVia * (vias.length - 1) }, (_, i) => i % porVia),
  );
  for (const p of copias) base.addPage(p);

  base.registerFontkit(fontkit);
  const fonte = await base.embedFont(de64(F.LEXEND_500), { subset: true });
  const tinta = rgb(0.32, 0.32, 0.36);
  base.getPages().forEach((p, i) => {
    const rotulo = vias[Math.floor(i / porVia)]?.rotulo;
    if (!rotulo) return;
    const mb = p.getMediaBox();
    const topo = mb.y + mb.height;
    let x = 26;
    for (const c of rotulo.toUpperCase()) {
      p.drawText(c, { x, y: topo - 16, size: 7, font: fonte, color: tinta });
      x += fonte.widthOfTextAtSize(c, 7) + 0.56;
    }
  });

  // O receituário simples é a página 1 do arquivo.
  const viaDoc = await PDFDocument.load(via);
  const [primeira] = await base.copyPages(viaDoc, [0]);
  base.insertPage(0, primeira);
  return base.save({ useObjectStreams: false });
}
