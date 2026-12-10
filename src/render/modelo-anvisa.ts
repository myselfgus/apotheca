import { PDFDocument, PDFName, PDFString, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import qrcode from "qrcode-generator";
import { NOME_TIPO, OID_CNES, OID_CPF_PACIENTE, OID_TIPO, type ItemReceita, type Registro, type TipoDocumento } from "../dominio/tipos";
import { LAYOUT_ANVISA } from "./modelos-anvisa-layout";
import * as F from "./fontes";

/**
 * Receituários eletrônicos no modelo oficial da Anvisa (RDC 1.000/2025): o PDF publicado pela Anvisa é o fundo,
 * sem nenhuma mudança de layout, e os dados entram nos campos dele. Modelos em assets/anvisa/, guardados no R2.
 */
export const TIPOS_MODELO_ANVISA: TipoDocumento[] = ["RCE", "NRA", "NRB", "NRB2"];
export const chaveModelo = (tipo: TipoDocumento) => `modelos/anvisa/${tipo}.pdf`;

const TINTA = rgb(0.04, 0.04, 0.05);
const de64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const TROCAS: Record<string, string> = { "≤": "<=", "≥": ">=", "→": "->", "×": "x", "−": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "…": "...", "\t": " " };
function limpar(t: string, f: PDFFont) {
  const tem = new Set(f.getCharacterSet());
  return [...t.normalize("NFC")].map((c) => (tem.has(c.codePointAt(0)!) ? c : TROCAS[c] ?? "?")).join("");
}
const mascaraCpf = (c: string) => c.replace(/\D/g, "").replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
const UNIDADES = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
function extenso(n: number): string {
  if (n < 20) return UNIDADES[n];
  if (n < 100) return DEZENAS[Math.floor(n / 10)] + (n % 10 ? ` e ${UNIDADES[n % 10]}` : "");
  if (n === 100) return "cem";
  if (n < 1000) return CENTENAS[Math.floor(n / 100)] + (n % 100 ? ` e ${extenso(n % 100)}` : "");
  return String(n);
}
/** "9 ampolas" → "9 (nove) ampolas": quantidade em algarismos e por extenso. */
export function quantidadeExtenso(q: string) {
  return q.replace(/^(\d+)\b(?!\s*\()/, (m) => `${m} (${extenso(Number(m))})`);
}

/** Nome, concentração e forma do item (campos separados quando vieram do catálogo; senão, da descrição). */
export const unidades = (t: string) => t.replace(/\b(\d[\d.,]*)\s*(MG|MCG|ML|G)\b/g, (_, n, u) => `${n} ${u === "ML" ? "mL" : u.toLowerCase()}`).replace(/\bMG\b/g, "mg");
export function partesDoItem(it: ItemReceita): { nome: string; concentracao: string; forma: string } {
  if (it.substancia) return { nome: it.substancia, concentracao: unidades(it.concentracao ?? ""), forma: it.forma ?? "" };
  const [antes, depois = ""] = it.descricao.split(" — ");
  const m = /^(.*?)\s+((?:\(?[\d.,]+(?:\s*\+\s*[\d.,]+)*\)?\s*(?:mg|mcg|µg|g|UI|ml|mL|%)(?:\/\s*\d*\s*\w+)?(?:\s+em\s+[\d.,]*\s*\w+)?)(?:.*)?)$/i.exec(antes.trim());
  const forma = depois.replace(/\s*\(([^)]*)\)\s*$/, "").trim();
  const marca = /\(([^)]*)\)\s*$/.exec(depois)?.[1];
  const nome = (m ? m[1] : antes).trim();
  return { nome: marca ? `${nome} (${marca})` : nome, concentracao: m ? m[2].trim() : "", forma };
}

class Campos {
  constructor(private p: PDFPage, private H: number, private reg: PDFFont, private forte: PDFFont) {}
  /** Texto numa linha sobre a linha de base `base`, reduzindo a fonte até `min` para caber em `largura`. Devolve se coube. */
  linha(t: string, x: number, base: number, largura: number, tam = 10, forte = false, min = 7, desenhar = true) {
    const f = forte ? this.forte : this.reg;
    let s = tam; const txt = limpar(t, f);
    while (s > min && f.widthOfTextAtSize(txt, s) > largura) s -= 0.25;
    const coube = f.widthOfTextAtSize(txt, s) <= largura;
    if (desenhar) this.p.drawText(txt, { x, y: this.H - base, size: s, font: f, color: TINTA });
    return coube;
  }
  /** Parágrafo quebrado em `largura`, a partir de `topo`, até `fundo`. */
  bloco(t: string, x: number, topo: number, largura: number, fundo: number, tam = 10, entrelinha = 1.3) {
    const f = this.reg;
    let y = topo;
    for (const par of t.split("\n").map((l) => limpar(l, f))) {
      let linha = "";
      for (const pal of par.split(/\s+/)) {
        const tenta = linha ? `${linha} ${pal}` : pal;
        if (f.widthOfTextAtSize(tenta, tam) <= largura) { linha = tenta; continue; }
        if (linha && y + tam <= fundo) { this.p.drawText(linha, { x, y: this.H - y - tam * 0.8, size: tam, font: f, color: TINTA }); y += tam * entrelinha; }
        linha = pal;
      }
      if (linha && y + tam <= fundo) { this.p.drawText(linha, { x, y: this.H - y - tam * 0.8, size: tam, font: f, color: TINTA }); y += tam * entrelinha; }
    }
    return y;
  }
}

function desenharQr(p: PDFPage, H: number, conteudo: string, x0: number, topo: number, lado: number) {
  const q = qrcode(0, "M"); q.addData(conteudo); q.make();
  const n = q.getModuleCount(), m = lado / n, y0 = H - topo - lado;
  for (let l = 0; l < n; l++) { let c = 0; while (c < n) { if (!q.isDark(l, c)) { c++; continue; } const ini = c; while (c < n && q.isDark(l, c)) c++; p.drawRectangle({ x: x0 + ini * m, y: y0 + lado - (l + 1) * m, width: (c - ini) * m + 0.05, height: m + 0.05, color: rgb(0, 0, 0) }); } }
}

function enderecoPaciente(e?: Registro["paciente"]["endereco"]) {
  if (!e) return "";
  const cep = e.cep?.replace(/\D/g, "").replace(/^(\d{5})(\d{3})$/, "$1-$2");
  return [[e.logradouro, e.numero].filter(Boolean).join(", "), e.complemento, e.bairro, [e.cidade, e.uf].filter(Boolean).join("/"), cep ? `CEP ${cep}` : ""].filter(Boolean).join(" · ");
}
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export async function renderizarModeloAnvisa(r: Registro, baseUrl: string, modelo: Uint8Array): Promise<Uint8Array> {
  const L = LAYOUT_ANVISA[r.tipo as "RCE" | "NRA" | "NRB" | "NRB2"];
  if (!L) throw new Error(`sem modelo oficial para ${r.tipo}`);
  const doc = await PDFDocument.load(modelo);
  doc.registerFontkit(fontkit);
  const [reg, forte] = await Promise.all([doc.embedFont(de64(F.NUNITO_400), { subset: true }), doc.embedFont(de64(F.NUNITO_700), { subset: true })]);
  const p = doc.getPage(0);
  // Os modelos têm a página deslocada (MediaBox começa em y≈7,8): o topo vem da MediaBox, não da altura.
  const mb = p.getMediaBox();
  const H = mb.y + mb.height;
  const c = new Campos(p, H, reg, forte);
  const pr = r.prescritor, pac = r.paciente;
  /** Linha de base do rótulo do modelo (para escrever o valor ao lado dele) e topo da linha logo abaixo. */
  const base = (rot: readonly number[]) => rot[3] - (rot[3] - rot[1]) * 0.24;
  const abaixo = (rot: readonly number[]) => rot[3] + 3;
  const sob = (rot: readonly number[], tam: number) => abaixo(rot) + tam * 0.8;

  // Número SNCR
  c.linha(r.sncr?.numero ?? "", L.numero[2] + 8, base(L.numero), L.caixa_numero[2] - L.numero[2] - 14, 13, true);

  // Emitente
  const dirEmit = L.caixa_emitente[2] - 8;
  const largEmit = dirEmit - L.prescritor[0];
  c.linha(`${pr.tratamento ? `${pr.tratamento} ` : ""}${pr.nome}`, L.prescritor[0], sob(L.prescritor, 10), largEmit, 10, true);
  c.linha(`${pr.conselho} ${pr.numero} / ${pr.uf}${pr.rqe ? ` · RQE ${pr.rqe}` : ""}`, L.inscricao[0], sob(L.inscricao, 10), largEmit, 10);
  // Endereço do local de atendimento: uma linha; se não couber, duas em letra menor, sem invadir o telefone.
  const endMed = pr.local.endereco;
  if (c.linha(endMed, 0, 0, largEmit, 10, false, 7.5, false)) c.linha(endMed, L.endereco[0], sob(L.endereco, 10), largEmit, 10, false, 7.5);
  else c.bloco(endMed, L.endereco[0], abaixo(L.endereco) - 1, largEmit, L.telefone[1] - 2, 8, 1.15);
  if (pr.local.telefone) c.linha(pr.local.telefone, L.telefone[2] + 6, base(L.telefone), dirEmit - L.telefone[2] - 6, 10);

  // Paciente
  const dirPac = L.caixa_paciente[2] - 8;
  const largPac = dirPac - L.pac_nome[0];
  c.linha(pac.nome, L.pac_nome[0], sob(L.pac_nome, 10), largPac, 10, true);
  c.linha(pac.cpf ? mascaraCpf(pac.cpf) : "", L.pac_cpf[0], sob(L.pac_cpf, 10), largPac, 10);
  c.bloco(enderecoPaciente(pac.endereco), L.pac_endereco[0], abaixo(L.pac_endereco), largPac, L.caixa_paciente[3] - 4, 9.5, 1.25);

  // Prescrição: um medicamento por receituário eletrônico.
  const it = r.itens?.[0];
  if (it) {
    const dirPresc = L.caixa_prescricao[2] - 10;
    const partes = partesDoItem(it);
    const xNome = L.med[2] + 6;
    if (c.linha(partes.nome, 0, 0, dirPresc - xNome, 12, true, 8, false)) c.linha(partes.nome, xNome, base(L.med), dirPresc - xNome, 12, true, 8);
    else c.bloco(partes.nome, L.med[0], abaixo(L.med), dirPresc - L.med[0], L.conc[1] - 1, 8, 1.1);
    c.linha(partes.concentracao, L.conc[2] + 6, base(L.conc), dirPresc - L.conc[2] - 6, 12);
    c.linha([partes.forma, it.via ? `uso ${it.via}` : ""].filter(Boolean).join(" · "), L.forma[2] + 6, base(L.forma), dirPresc - L.forma[2] - 6, 12);
    c.linha(it.quantidade ? quantidadeExtenso(it.quantidade) : "", L.qtd[2] + 6, base(L.qtd), dirPresc - L.qtd[2] - 6, 12);
    const regime = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
    // Instrução que só repete a posologia (ex.: "Tomar 1 comprimido à noite") não entra de novo.
    const palavras = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const noRegime = new Set(palavras(regime));
    const repete = !!it.instrucoes && palavras(it.instrucoes).filter((w) => !["tomar", "usar", "de", "a", "o", "ao", "por"].includes(w)).every((w) => noRegime.has(w));
    const poso = [regime, repete ? "" : it.instrucoes ?? ""].filter(Boolean).join(".\n");
    const fundo = L.caixa_prescricao[3] - (r.motivo ? 26 : 8);
    c.bloco(poso, L.poso[0], abaixo(L.poso) + 4, dirPresc - L.poso[0], fundo, 12, 1.4);
    if (r.motivo) c.linha(`Indicação: CID-10 ${r.motivo.codigo}${r.motivo.descricao ? ` · ${r.motivo.descricao}` : ""}`, L.poso[0], L.caixa_prescricao[3] - 10, dirPresc - L.poso[0], 10);
  }

  // Rodapé do modelo
  const url = `${baseUrl}/d/${r.codigo}${r.acesso ? `/${r.acesso}` : ""}`;
  const xRod = (rot: readonly number[]) => rot[2] + 6;
  const limRod = L.qr[0] - 10;
  c.linha(`Apotheca · ${new URL(baseUrl).host}`, xRod(L.plataforma), base(L.plataforma), limRod - xRod(L.plataforma), 8.5);
  c.linha(`Assinatura digital ICP-Brasil de ${pr.nome} · ${dataHora(r.emitido_em)}`, xRod(L.assinatura), base(L.assinatura), limRod - xRod(L.assinatura), 8.5);
  c.linha(`${url.replace(/^https?:\/\//, "")}${r.acesso ? ` · código de acesso ${r.acesso.slice(0, 3)} ${r.acesso.slice(3)}` : ""}`, xRod(L.verificar), base(L.verificar), limRod - xRod(L.verificar), 8.5, true);
  // QR do modelo (o desenho de exemplo é coberto): abre a validação deste documento.
  const [qx0, qy0, qx1, qy1] = L.qr;
  p.drawRectangle({ x: qx0 - 2, y: H - qy1 - 2, width: qx1 - qx0 + 4, height: qy1 - qy0 + 4, color: rgb(1, 1, 1) });
  const lado = Math.min(qx1 - qx0, qy1 - qy0), qx = qx0 + (qx1 - qx0 - lado) / 2, qy = qy0 + (qy1 - qy0 - lado) / 2;
  desenharQr(p, H, url, qx, qy, lado);
  const ctx = doc.context;
  const annot = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [qx, H - qy - lado, qx + lado, H - qy], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }));
  p.node.set(PDFName.of("Annots"), ctx.obj([annot]));

  // Metadados ITI de documento de saúde e registro estruturado anexo (como nos demais documentos).
  const info = (doc as unknown as { getInfoDict(): import("pdf-lib").PDFDict }).getInfoDict();
  info.set(PDFName.of(OID_TIPO[r.tipo]), PDFString.of(NOME_TIPO[r.tipo]));
  info.set(PDFName.of("2.16.76.1.4.2.2.1"), PDFString.of(pr.numero));
  info.set(PDFName.of("2.16.76.1.4.2.2.2"), PDFString.of(pr.uf));
  if (pr.especialidade) info.set(PDFName.of("2.16.76.1.4.2.2.3"), PDFString.of(pr.especialidade));
  if (pac.cpf) info.set(PDFName.of(OID_CPF_PACIENTE), PDFString.of(pac.cpf.replace(/\D/g, "")));
  if (pr.local.cnes) info.set(PDFName.of(OID_CNES), PDFString.of(pr.local.cnes));
  doc.setTitle(`${NOME_TIPO[r.tipo]} — ${pac.nome}`);
  doc.setAuthor(pr.nome);
  doc.setProducer("Apotheca");
  doc.setCreationDate(new Date(r.emitido_em));
  const { assinatura: _a, acesso: _c, ...semAssinatura } = r;
  await doc.attach(new TextEncoder().encode(JSON.stringify(semAssinatura, null, 2)), "registro.json", {
    mimeType: "application/json", description: "Registro estruturado do documento", creationDate: new Date(r.emitido_em),
  });
  return doc.save({ useObjectStreams: false });
}
