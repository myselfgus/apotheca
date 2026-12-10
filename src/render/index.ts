import { unidades } from "./modelo-anvisa";
import { LineCapStyle, PDFDocument, PDFName, PDFString, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import qrcode from "qrcode-generator";
import { NOME_TIPO, NOTIFICACOES, OID_CNES, OID_CPF_PACIENTE, OID_TIPO, type Registro } from "../dominio/tipos";
import * as F from "./fontes";

const A4: [number, number] = [595.28, 841.89];
const M = 48;
const LARGURA = A4[0] - 2 * M;

// Cores do site (Filete): tinta, tinta apagada, linha, os três fios e o topázio do Apotheca.
const TINTA = rgb(10 / 255, 10 / 255, 10 / 255);
const APAGADA = rgb(82 / 255, 82 / 255, 91 / 255);
const LINHA = rgb(228 / 255, 228 / 255, 231 / 255);
const FIOS: RGB[] = [rgb(45 / 255, 91 / 255, 138 / 255), rgb(178 / 255, 79 / 255, 55 / 255), rgb(138 / 255, 109 / 255, 18 / 255)];
const TOPAZIO = rgb(135 / 255, 88 / 255, 6 / 255);
/** Cor do logo do Apotheca (Rx). */
const COR_MARCA = rgb(171 / 255, 115 / 255, 6 / 255);

const extenso = (n: number): string => {
  const u = ["zero","um","dois","três","quatro","cinco","seis","sete","oito","nove","dez","onze","doze","treze","quatorze","quinze","dezesseis","dezessete","dezoito","dezenove"];
  const d = ["","","vinte","trinta","quarenta","cinquenta","sessenta","setenta","oitenta","noventa"];
  const c = ["","cento","duzentos","trezentos","quatrocentos","quinhentos","seiscentos","setecentos","oitocentos","novecentos"];
  if (n < 20) return u[n];
  if (n < 100) return d[Math.floor(n / 10)] + (n % 10 ? " e " + u[n % 10] : "");
  if (n === 100) return "cem";
  if (n < 1000) return c[Math.floor(n / 100)] + (n % 100 ? " e " + extenso(n % 100) : "");
  return String(n);
};
/** "60 comprimidos" → "60 (sessenta) comprimidos" — controlados exigem quantidade por extenso. */
export function quantidadePorExtenso(q: string): string {
  return q.replace(/^(\d+)(?![\d\s]*\()/, (_, n) => `${n} (${extenso(+n)})`);
}

const dataBr = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const horaBr = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const soData = (iso: string) => new Date(iso.length === 10 ? iso + "T12:00:00-03:00" : iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const endereco = (e?: Registro["paciente"]["endereco"]) => e ? [e.logradouro && `${e.logradouro}, ${e.numero}`, e.complemento, e.bairro, e.cidade && `${e.cidade}/${e.uf}`, e.cep && `CEP ${e.cep}`].filter(Boolean).join(" · ") : "";
const mascaraCpf = (c?: string) => c ? c.replace(/\D/g, "").replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "";
const PROFISSAO: Record<string, string> = { CRM: "Médico", CRO: "Cirurgião-dentista", CRMV: "Médico-veterinário", COREN: "Enfermeiro" };
const PROFISSAO_F: Record<string, string> = { CRM: "Médica", CRO: "Cirurgiã-dentista", CRMV: "Médica-veterinária", COREN: "Enfermeira" };
const de64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Marca do Apotheca: Rx (viewBox 6.3 2.4 12.333 18.3), em traço. */
const TACA = ["M6.3 20.7L6.3 2.4L11.87 2.4A4.376 4.376 0 0 1 11.87 11.152L6.3 11.152", "M11.074 11.152L18.633 20.7", "M18.633 12.743L12.665 20.7"];
const LARG_MARCA = 12.333;

interface Fontes {
  nomeFino: PDFFont; nome: PDFFont; rotulo: PDFFont; rotuloForte: PDFFont;
  titulo: PDFFont; texto: PDFFont; textoForte: PDFFont; numero: PDFFont; numeroForte: PDFFont;
}

async function carregarFontes(doc: PDFDocument): Promise<Fontes> {
  doc.registerFontkit(fontkit);
  const e = (b: string) => doc.embedFont(de64(b), { subset: true });
  const [nomeFino, nome, rotulo, rotuloForte, titulo, texto, textoForte, numero, numeroForte] = await Promise.all([
    e(F.LEXEND_150), e(F.LEXEND_200), e(F.LEXEND_300), e(F.LEXEND_500), e(F.COMMISSIONER_300),
    e(F.NUNITO_400), e(F.NUNITO_700), e(F.FAMILJEN_400), e(F.FAMILJEN_500),
  ]);
  return { nomeFino, nome, rotulo, rotuloForte, titulo, texto, textoForte, numero, numeroForte };
}

/** Troca o que a fonte não tem por equivalente simples, para nada sair como quadrado vazio. */
const TROCAS: Record<string, string> = { "≤": "<=", "≥": ">=", "→": "->", "←": "<-", "×": "x", "−": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "…": "...", "\t": " " };
function limpar(t: string, f: PDFFont): string {
  const tem = new Set(f.getCharacterSet());
  return [...t.normalize("NFC")].map((c) => (tem.has(c.codePointAt(0)!) || c === "\n" ? c : TROCAS[c] ?? "?")).join("");
}

class Escritor {
  y = A4[1] - M;
  pagina: PDFPage;
  /** Modelo oficial da Anvisa (notificações e receituário de controle especial): sem logotipo, marca-d'água nem cabeçalho comercial. */
  constructor(public doc: PDFDocument, public f: Fontes, public oficial = false) { this.pagina = doc.addPage(A4); if (!oficial) marcaDagua(this.pagina); }

  /** Texto com espaçamento entre letras (em fração do tamanho, como letter-spacing em em). */
  larguraEspacada(t: string, fonte: PDFFont, tam: number, esp = 0) {
    return fonte.widthOfTextAtSize(t, tam) + Math.max(0, [...t].length - 1) * esp * tam;
  }
  escrever(t: string, x: number, y: number, fonte: PDFFont, tam: number, cor: RGB, esp = 0, pagina = this.pagina) {
    t = limpar(t, fonte);
    if (!esp) { pagina.drawText(t, { x, y, size: tam, font: fonte, color: cor }); return; }
    for (const c of t) { pagina.drawText(c, { x, y, size: tam, font: fonte, color: cor }); x += fonte.widthOfTextAtSize(c, tam) + esp * tam; }
  }
  linhas(texto: string, tam: number, fonte: PDFFont, largura: number): string[] {
    const out: string[] = [];
    for (const par of limpar(texto, fonte).split("\n")) {
      let atual = "";
      for (const p of par.split(" ")) {
        const t = atual ? `${atual} ${p}` : p;
        if (fonte.widthOfTextAtSize(t, tam) > largura && atual) { out.push(atual); atual = p; } else atual = t;
      }
      out.push(atual);
    }
    return out;
  }
  novaPagina() { this.pagina = this.doc.addPage(A4); if (!this.oficial) marcaDagua(this.pagina); this.y = A4[1] - M; }
  garantir(altura: number) { if (this.y - altura < M + 24) this.novaPagina(); }
  paragrafo(t: string, o: { fonte?: PDFFont; tam?: number; x?: number; cor?: RGB; entrelinha?: number } = {}) {
    const fonte = o.fonte ?? this.f.texto, tam = o.tam ?? 10.5, x = o.x ?? M, cor = o.cor ?? TINTA;
    const passo = tam * (o.entrelinha ?? 1.45);
    for (const l of this.linhas(t, tam, fonte, A4[0] - M - x)) {
      this.garantir(passo);
      this.pagina.drawText(l, { x, y: this.y - tam, size: tam, font: fonte, color: cor });
      this.y -= passo;
    }
  }
  rotulo(t: string) {
    this.garantir(28);
    this.escrever(t.toUpperCase(), M, this.y - 7.5, this.f.rotuloForte, 7.5, APAGADA, 0.08);
    this.y -= 15;
  }
  espaco(n = 8) { this.y -= n; }
  regua(y = this.y, pagina = this.pagina) { pagina.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.6, color: LINHA }); }
}

/** Taça do Apotheca bem clara no fundo da página, centrada um pouco abaixo do meio. */
function marcaDagua(p: PDFPage) {
  const esc = 15.5, alt = 18.3 * esc, larg = LARG_MARCA * esc;
  const x = (A4[0] - larg) / 2 - 6.3 * esc, yTopo = A4[1] / 2 + alt / 2 - 40;
  for (const d of TACA) p.drawSvgPath(d, { x, y: yTopo + 2.4 * esc, scale: esc, borderColor: COR_MARCA, borderWidth: 0.55, borderOpacity: 0.06, borderLineCap: LineCapStyle.Round });
}

/** Área clicável (link) num retângulo da página. */
function link(doc: PDFDocument, p: PDFPage, x: number, y: number, w: number, h: number, url: string) {
  const ctx = doc.context;
  const a = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [x, y, x + w, y + h], Border: [0, 0, 0], F: 4, A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }));
  p.node.set(PDFName.of("Annots"), ctx.obj([...(p.node.Annots()?.asArray() ?? []), a]));
}

/** Fio do cabeçalho: cinza na maior parte e, no fim, os três fios de luz do site (azul, terracota, ocre). */
function fio(p: PDFPage, y: number) {
  const x0 = M, x1 = A4[0] - M, n = 160;
  const mistura = (a: RGB, b: RGB, t: number) => rgb(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t);
  const paradas: Array<[number, RGB]> = [[0, LINHA], [0.62, LINHA], [0.8, FIOS[0]], [0.92, FIOS[1]], [1, FIOS[2]]];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    let k = 0; while (k < paradas.length - 2 && t > paradas[k + 1][0]) k++;
    const [ta, ca] = paradas[k], [tb, cb] = paradas[k + 1];
    const cor = mistura(ca, cb, Math.min(1, Math.max(0, (t - ta) / (tb - ta))));
    p.drawLine({ start: { x: x0 + (x1 - x0) * (i / n), y }, end: { x: x0 + (x1 - x0) * ((i + 1) / n) + 0.2, y }, thickness: 0.7, color: cor });
  }
}

function cabecalho(e: Escritor, r: Registro) {
  const p = r.prescritor, f = e.f, dir = A4[0] - M;
  const tam = 20, esp = -0.065;
  const trat = p.tratamento ? `${p.tratamento} ` : "";
  const wTrat = trat ? e.larguraEspacada(trat, f.nomeFino, tam, esp) : 0;
  const wNome = e.larguraEspacada(p.nome, f.nome, tam, esp);
  const yNome = e.y - tam;
  if (trat) e.escrever(trat, dir - wNome - wTrat, yNome, f.nomeFino, tam, APAGADA, esp);
  e.escrever(p.nome, dir - wNome, yNome, f.nome, tam, TINTA, esp);
  // Marca do Apotheca no canto superior esquerdo, na mesma linha do nome.
  const tamA = 22, escT = 1.32;
  const xTexto = M + LARG_MARCA * escT + 7;
  for (const d of TACA) e.pagina.drawSvgPath(d, { x: M - 6.3 * escT, y: yNome - 3 + 18.3 * escT + 2.4 * escT, scale: escT, borderColor: COR_MARCA, borderWidth: 1.05, borderLineCap: LineCapStyle.Round });
  e.escrever("Apotheca", xTexto, yNome, f.nome, tamA, TINTA, esp);
  const yFio = yNome - 12;
  fio(e.pagina, yFio);
  const prof = [(/^dra\.?$/i.test(p.tratamento ?? "") ? PROFISSAO_F : PROFISSAO)[p.conselho] ?? "", p.especialidade ?? ""].filter(Boolean).join(" · ");
  let y = yFio - 17;
  if (prof) { e.escrever(prof, dir - e.larguraEspacada(prof, f.rotulo, 12, 0.01), y, f.rotulo, 12, APAGADA, 0.01); y -= 15; }
  const reg = `${p.conselho} ${p.numero}/${p.uf}${p.rqe ? ` · RQE ${p.rqe}` : ""}`;
  e.escrever(reg, dir - e.larguraEspacada(reg, f.numero, 10, 0.06), y, f.numero, 10, APAGADA, 0.06);
  y -= 13;
  const local = [p.local.nome, p.local.endereco, p.local.telefone].filter(Boolean).join(" · ");
  if (local) for (const l of e.linhas(local, 8, f.texto, LARGURA * 0.75)) {
    e.escrever(l, dir - f.texto.widthOfTextAtSize(l, 8), y, f.texto, 8, APAGADA);
    y -= 10.5;
  }
  if (p.local.cnes) { const c = `CNES ${p.local.cnes}`; e.escrever(c, dir - f.texto.widthOfTextAtSize(c, 8), y, f.texto, 8, APAGADA); y -= 10.5; }
  e.y = y - 22;
}

/** Identificação do emitente no modelo oficial: texto, sem marca e sem o fio colorido. */
function cabecalhoOficial(e: Escritor, r: Registro) {
  const p = r.prescritor;
  e.rotulo("Identificação do emitente");
  e.paragrafo(`${p.nome} · ${p.conselho} ${p.numero}/${p.uf}${p.rqe ? ` · RQE ${p.rqe}` : ""}`, { fonte: e.f.textoForte, tam: 11.5 });
  const local = [p.local.nome, p.local.endereco, p.local.telefone].filter(Boolean).join(" · ");
  if (local) e.paragrafo(local, { tam: 9.5, cor: APAGADA });
  if (p.local.cnes) e.paragrafo(`CNES ${p.local.cnes}`, { tam: 9.5, cor: APAGADA });
  e.espaco(6); e.regua(); e.espaco(14);
}

/** QR code em vetor (módulos pretos agrupados por linha), com a marca do Apotheca no centro. Correção de erro alta (H). */
function desenharQr(p: PDFPage, conteudo: string, x: number, y: number, lado: number, comTaca = true) {
  if (!comTaca) {
    const q = qrcode(0, "M"); q.addData(conteudo); q.make();
    const n = q.getModuleCount(), m = lado / n;
    for (let l = 0; l < n; l++) { let c = 0; while (c < n) { if (!q.isDark(l, c)) { c++; continue; } const ini = c; while (c < n && q.isDark(l, c)) c++; p.drawRectangle({ x: x + ini * m, y: y + lado - (l + 1) * m, width: (c - ini) * m + 0.05, height: m + 0.05, color: rgb(0, 0, 0) }); } }
    return;
  }
  const q = qrcode(0, "H");
  q.addData(conteudo);
  q.make();
  const n = q.getModuleCount(), m = lado / n;
  // Área central livre para a marca: ~22% do lado, alinhada aos módulos (cabe na correção H, que recupera até 30%).
  const livre = Math.round(n * 0.22) | 1, ini0 = Math.floor((n - livre) / 2), fim0 = ini0 + livre;
  const noCentro = (l: number, c: number) => l >= ini0 && l < fim0 && c >= ini0 && c < fim0;
  for (let l = 0; l < n; l++) {
    let c = 0;
    while (c < n) {
      if (!q.isDark(l, c) || noCentro(l, c)) { c++; continue; }
      const ini = c; while (c < n && q.isDark(l, c) && !noCentro(l, c)) c++;
      p.drawRectangle({ x: x + ini * m, y: y + lado - (l + 1) * m, width: (c - ini) * m + 0.05, height: m + 0.05, color: rgb(0, 0, 0) });
    }
  }
  // Taça escura, centrada na área livre.
  const caixa = livre * m, alt = caixa * 0.86, esc = alt / 18.3, larg = LARG_MARCA * esc;
  const cx = x + ini0 * m + (caixa - larg) / 2, topo = y + lado - ini0 * m - (caixa - alt) / 2;
  for (const d of TACA) p.drawSvgPath(d, { x: cx - 6.3 * esc, y: topo + 2.4 * esc, scale: esc, borderColor: TINTA, borderWidth: 1.6, borderLineCap: LineCapStyle.Round });
}

function marcaApotheca(e: Escritor, p: PDFPage, xDir: number, yBase: number) {
  const tam = 11, esc = 0.78;
  const w = e.larguraEspacada("Apotheca", e.f.nome, tam, -0.065);
  const xTexto = xDir - w;
  e.escrever("Apotheca", xTexto, yBase, e.f.nome, tam, TINTA, -0.065, p);
  const altura = 18.3 * esc, xTaca = xTexto - LARG_MARCA * esc - 5;
  for (const d of TACA) p.drawSvgPath(d, { x: xTaca - 6.3 * esc, y: yBase - 2.5 + altura + 2.4 * esc, scale: esc, borderColor: COR_MARCA, borderWidth: 1.15, borderLineCap: LineCapStyle.Round });
}

/** Endereço da página de validação: com o código de acesso no caminho, abre direto pelo QR ou por um toque. */
export const urlValidacao = (baseUrl: string, r: Pick<Registro, "codigo" | "acesso">) => `${baseUrl}/d/${r.codigo}${r.acesso ? `/${r.acesso}` : ""}`;

/** Rodapé fixo no pé da última página: QR, código de acesso, emissão e a marca do Apotheca. */
function rodape(e: Escritor, r: Registro, baseUrl: string) {
  const ALTURA = 134;
  if (e.y - ALTURA < M) e.novaPagina();
  const p = e.pagina, f = e.f;
  const topo = M + ALTURA;
  e.regua(topo, p);
  const url = urlValidacao(baseUrl, r);
  const lado = 94, xQr = M, yQr = topo - 14 - lado;
  desenharQr(p, url, xQr, yQr, lado, !e.oficial);
  link(e.doc, p, xQr, yQr, lado, lado, url);

  const x = xQr + lado + 16, largura = A4[0] - M - x;
  let y = topo - 16;
  if (r.acesso) {
    e.escrever("CÓDIGO DE ACESSO", x, y - 7, f.rotuloForte, 7, APAGADA, 0.08, p);
    y -= 11;
    e.escrever(`${r.acesso.slice(0, 3)} ${r.acesso.slice(3)}`, x, y - 20, f.numeroForte, 20, TINTA, 0.06, p);
    y -= 28;
  }
  const curto = url.replace(/^https?:\/\//, "");
  const instrucao = `Aponte a câmera do celular para o QR code, ou toque nele, para ver a validação deste documento em ${curto}. Na farmácia, o QR também pode ser lido no validar.iti.gov.br ou no aplicativo Validar QR Code, informando o código de acesso.`;
  for (const l of e.linhas(instrucao, 8, f.texto, largura)) {
    p.drawText(l, { x, y: y - 8, size: 8, font: f.texto, color: APAGADA });
    if (l.includes(curto.slice(0, 20))) link(e.doc, p, x, y - 10, largura, 10.5, url);
    y -= 10.5;
  }
  y -= 3;
  const quem = `${r.prescritor.tratamento ? r.prescritor.tratamento + " " : ""}${r.prescritor.nome}`;
  const emissao = `Emitido em ${dataBr(r.emitido_em)}, às ${horaBr(r.emitido_em)} (horário de Brasília), por ${quem}, com assinatura digital ICP-Brasil.`;
  for (const l of e.linhas(emissao, 8, f.texto, largura)) { p.drawText(l, { x, y: y - 8, size: 8, font: f.texto, color: APAGADA }); y -= 10.5; }

  if (!e.oficial) marcaApotheca(e, p, A4[0] - M, M - 2);
  e.escrever(`Documento ${r.codigo}`, M, M - 2, f.numero, 7.5, APAGADA, 0.04, p);
}

export async function renderizar(r: Registro, baseUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await carregarFontes(doc);
  const e = new Escritor(doc, f, NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE");
  const p = r.prescritor, pac = r.paciente;
  const controlado = NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE" || r.tipo === "RET";

  if (e.oficial) cabecalhoOficial(e, r); else cabecalho(e, r);

  // Título do documento
  const tamT = 26;
  e.escrever(r.tipo === "RCE" ? "Receituário de Controle Especial" : NOME_TIPO[r.tipo], M, e.y - tamT, f.titulo, tamT, TINTA, -0.02);
  e.y -= tamT + 8;
  if (r.sncr?.numero) {
    e.escrever(`Número ${r.sncr.numero}`, M, e.y - 11, f.numeroForte, 11, TINTA, 0.04);
    e.y -= 16;
  }
  if (NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE")
    e.paragrafo("Documento eletrônico com numeração do Sistema Nacional de Controle de Receituários (SNCR/Anvisa).", { tam: 8, cor: APAGADA });
  e.espaco(14);

  // Paciente
  e.rotulo("Paciente");
  e.paragrafo(pac.nome, { fonte: f.textoForte, tam: 12.5 });
  const idade = pac.nascimento ? Math.floor((Date.now() - new Date(pac.nascimento).getTime()) / 31557600000) : null;
  const dados = [
    [pac.cpf && `CPF ${mascaraCpf(pac.cpf)}`, pac.cns && `CNS ${pac.cns}`].filter(Boolean).join(" · "),
    [idade !== null && r.tipo === "RET" ? `${idade} anos` : "", r.tipo === "RET" || r.tipo === "NRR" || r.tipo === "NRT" ? (pac.sexo === "F" ? "Sexo feminino" : pac.sexo === "M" ? "Sexo masculino" : "") : ""].filter(Boolean).join(" · "),
    controlado ? endereco(pac.endereco) : "",
    pac.responsavel ? `Responsável: ${pac.responsavel.nome}${pac.responsavel.cpf ? ` · CPF ${mascaraCpf(pac.responsavel.cpf)}` : ""}` : "",
  ].filter(Boolean);
  for (const d of dados) e.paragrafo(d, { tam: 9.5, cor: APAGADA });
  e.espaco(16);

  if (r.itens?.length) {
    e.rotulo("Prescrição");
    r.itens.forEach((it, i) => {
      e.garantir(48);
      const n = `${i + 1}.`;
      e.escrever(n, M, e.y - 11.5, f.numeroForte, 11, TINTA);
      e.paragrafo(`${it.descricao}${it.via ? ` · uso ${it.via}` : ""}`, { fonte: f.textoForte, tam: 11.5, x: M + 18 });
      const q = it.quantidade ? (controlado ? quantidadePorExtenso(it.quantidade) : it.quantidade) : "";
      if (q) e.paragrafo(`Quantidade: ${q}`, { x: M + 18, tam: 10.5 });
      const poso = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
      if (poso) e.paragrafo(poso, { x: M + 18, tam: 10.5 });
      if (it.instrucoes) e.paragrafo(it.instrucoes, { x: M + 18, tam: 10.5, cor: APAGADA });
      e.espaco(10);
    });
  }
  if (r.exames?.length) { e.rotulo("Exames solicitados"); r.exames.forEach((x) => e.paragrafo(`•  ${x}`, { tam: 10.5 })); e.espaco(10); }
  if (r.motivo && r.tipo !== "ATESTADO_AFASTAMENTO") e.paragrafo(`Indicação clínica: ${r.motivo.sistema} ${r.motivo.codigo}${r.motivo.descricao ? ` · ${r.motivo.descricao}` : ""}`, { tam: 10 });
  if (r.tipo === "ATESTADO_AFASTAMENTO" && r.afastamento) {
    e.paragrafo(`Atesto, para os devidos fins, que ${pac.nome} esteve sob meus cuidados e necessita de ${r.afastamento.dias} (${extenso(r.afastamento.dias)}) dia(s) de afastamento de suas atividades a partir de ${soData(r.afastamento.inicio)}.`, { tam: 11.5, entrelinha: 1.6 });
    if (r.motivo) e.paragrafo(`CID-10: ${r.motivo.codigo} (informado com autorização do paciente).`, { tam: 10 });
  }
  if (r.tipo === "DECLARACAO_COMPARECIMENTO" && r.comparecimento)
    e.paragrafo(`Declaro que ${pac.nome} compareceu a atendimento médico em ${soData(r.comparecimento.data)}, das ${r.comparecimento.inicio} às ${r.comparecimento.fim}.`, { tam: 11.5, entrelinha: 1.6 });
  if (r.destino) { e.rotulo("Encaminhamento"); e.paragrafo(r.destino, { fonte: f.textoForte, tam: 11.5 }); e.espaco(6); }
  if (r.texto) { e.espaco(4); e.paragrafo(r.texto, { tam: 11, entrelinha: 1.6 }); }
  if (r.tipo === "TERMO") {
    e.espaco(14);
    e.paragrafo("Assinatura do paciente ou responsável: _________________________________________", { tam: 10 });
    e.paragrafo("O paciente assina este termo à parte, no próprio documento ou por assinatura eletrônica avançada ou qualificada (RDC 1.000/2025).", { tam: 8, cor: APAGADA });
  }
  if (r.substitui) e.paragrafo(`Este documento substitui o documento ${r.substitui}.`, { tam: 9, cor: APAGADA });
  if (NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE") {
    e.espaco(14);
    e.rotulo("Identificação do comprador / Identificação do fornecedor");
    e.paragrafo("Preenchido pela farmácia na dispensação.", { tam: 9.5, cor: APAGADA });
  }

  rodape(e, r, baseUrl);

  // Metadados ITI de documento de saúde e registro estruturado anexo.
  const info = (doc as unknown as { getInfoDict(): import("pdf-lib").PDFDict }).getInfoDict();
  info.set(PDFName.of(OID_TIPO[r.tipo]), PDFString.of(NOME_TIPO[r.tipo]));
  info.set(PDFName.of("2.16.76.1.4.2.2.1"), PDFString.of(p.numero));
  info.set(PDFName.of("2.16.76.1.4.2.2.2"), PDFString.of(p.uf));
  if (p.especialidade) info.set(PDFName.of("2.16.76.1.4.2.2.3"), PDFString.of(p.especialidade));
  if (pac.cpf) info.set(PDFName.of(OID_CPF_PACIENTE), PDFString.of(pac.cpf.replace(/\D/g, "")));
  if (p.local.cnes) info.set(PDFName.of(OID_CNES), PDFString.of(p.local.cnes));
  doc.setTitle(`${NOME_TIPO[r.tipo]} — ${pac.nome}`);
  doc.setAuthor(p.nome);
  doc.setProducer("Apotheca");
  doc.setCreationDate(new Date(r.emitido_em));
  const { assinatura: _a, acesso: _c, ...semAssinatura } = r;
  await doc.attach(new TextEncoder().encode(JSON.stringify(semAssinatura, null, 2)), "registro.json", {
    mimeType: "application/json", description: "Registro estruturado do documento", creationDate: new Date(r.emitido_em),
  });
  return doc.save({ useObjectStreams: false });
}

/**
 * Orientações ao paciente: folha à parte, no layout do Apotheca, que acompanha um receituário no modelo oficial da Anvisa
 * (RCE, notificações). Não é receita, não é assinada e não muda o documento oficial; explica como usar o medicamento e
 * como a farmácia confere a receita.
 */
export async function renderizarOrientacoes(r: Registro, baseUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await carregarFontes(doc);
  const e = new Escritor(doc, f, false);
  const pac = r.paciente, pr = r.prescritor;
  const quem = `${pr.tratamento ? pr.tratamento + " " : ""}${pr.nome}`;
  const nomeDoc = r.tipo === "RCE" ? "Receita de Controle Especial" : NOME_TIPO[r.tipo];
  cabecalho(e, r);

  const tamT = 26;
  e.escrever("Orientações ao paciente", M, e.y - tamT, f.titulo, tamT, TINTA, -0.02);
  e.y -= tamT + 8;
  e.paragrafo(`Esta folha acompanha a ${nomeDoc}${r.sncr?.numero ? ` número ${r.sncr.numero}` : ""}, emitida em ${dataBr(r.emitido_em)} por ${quem}. Ela não é a receita e não substitui o documento.`, { tam: 10, cor: APAGADA });
  e.espaco(14);

  e.rotulo("Paciente");
  e.paragrafo(pac.nome, { fonte: f.textoForte, tam: 12.5 });
  e.espaco(14);

  if (r.itens?.length) {
    e.rotulo(r.itens.length > 1 ? "Seus medicamentos" : "Seu medicamento");
    for (const it of r.itens) {
      e.garantir(60);
      e.paragrafo(`${unidades(it.descricao)}${it.via ? ` · uso ${it.via}` : ""}`, { fonte: f.textoForte, tam: 11.5 });
      const como = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
      if (como) e.paragrafo(`Como usar: ${como}.`, { tam: 11 });
      if (it.instrucoes) e.paragrafo(it.instrucoes, { tam: 11 });
      if (it.quantidade) e.paragrafo(`Quantidade na receita: ${quantidadePorExtenso(it.quantidade)}.`, { tam: 10.5, cor: APAGADA });
      e.espaco(10);
    }
  }

  e.rotulo("Na farmácia");
  for (const t of [
    "Leve a receita, impressa ou aberta no celular. Esta folha de orientações não vale como receita.",
    r.acesso
      ? `O farmacêutico confere a receita pelo QR code dela ou pelo código de acesso ${r.acesso.slice(0, 3)} ${r.acesso.slice(3)}.`
      : `O farmacêutico confere a receita pelo QR code dela ou pelo código ${r.codigo}.`,
    ...(r.sncr?.numero ? ["A receita tem numeração do Sistema Nacional de Controle de Receituários (Anvisa); a farmácia registra a entrega do medicamento nesse sistema."] : []),
  ]) e.paragrafo(t, { tam: 10.5 });
  e.espaco(14);

  e.rotulo("Dúvidas");
  e.paragrafo(`Fale com o consultório${pr.local.telefone ? ` pelo telefone ${pr.local.telefone}` : ""}. Não mude a dose nem pare o medicamento por conta própria.`, { tam: 10.5 });

  // Rodapé: QR da receita (não desta folha) e o lembrete de que a receita é o outro documento.
  const ALTURA = 110;
  if (e.y - ALTURA < M) e.novaPagina();
  const p = e.pagina, topo = M + ALTURA;
  e.regua(topo, p);
  const url = urlValidacao(baseUrl, r);
  const lado = 80, yQr = topo - 14 - lado;
  desenharQr(p, url, M, yQr, lado, true);
  link(e.doc, p, M, yQr, lado, lado, url);
  const x = M + lado + 16, largura = A4[0] - M - x;
  let y = topo - 16;
  for (const l of e.linhas(`O QR code abre a ${nomeDoc} em ${url.replace(/^https?:\/\//, "")}.`, 8.5, f.texto, largura)) {
    p.drawText(l, { x, y: y - 8.5, size: 8.5, font: f.texto, color: APAGADA }); y -= 11;
  }
  marcaApotheca(e, p, A4[0] - M, M - 2);
  e.escrever(`Orientações do documento ${r.codigo}`, M, M - 2, f.numero, 7.5, APAGADA, 0.04, p);

  doc.setTitle(`Orientações ao paciente — ${pac.nome}`);
  doc.setAuthor(pr.nome);
  doc.setProducer("Apotheca");
  doc.setCreationDate(new Date(r.emitido_em));
  return doc.save();
}
