import { nomeEAtivo, partesDoItem } from "./modelo-anvisa";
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
const endereco = (e?: Registro["paciente"]["endereco"]) => e ? [[e.logradouro, e.numero].filter(Boolean).join(", "), e.complemento, e.bairro, e.cidade && `${e.cidade}/${e.uf}`, e.cep && `CEP ${e.cep}`].filter(Boolean).join(" · ") : "";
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
  /** Voz simbólica (League Spartan) e corpo em Commissioner: hierarquia do receituário simples. */
  destaque: PDFFont; destaqueForte: PDFFont; corpo: PDFFont; corpoForte: PDFFont;
}

async function carregarFontes(doc: PDFDocument): Promise<Fontes> {
  doc.registerFontkit(fontkit);
  const e = (b: string) => doc.embedFont(de64(b), { subset: true });
  const [nomeFino, nome, rotulo, rotuloForte, titulo, texto, textoForte, numero, numeroForte, destaque, destaqueForte, corpo, corpoForte] = await Promise.all([
    e(F.LEXEND_150), e(F.LEXEND_200), e(F.LEXEND_300), e(F.LEXEND_500), e(F.COMMISSIONER_300),
    e(F.NUNITO_400), e(F.NUNITO_700), e(F.FAMILJEN_400), e(F.FAMILJEN_500),
    e(F.LEAGUE_SPARTAN_600), e(F.LEAGUE_SPARTAN_700), e(F.COMMISSIONER_400), e(F.COMMISSIONER_600),
  ]);
  return { nomeFino, nome, rotulo, rotuloForte, titulo, texto, textoForte, numero, numeroForte, destaque, destaqueForte, corpo, corpoForte };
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
  constructor(public doc: PDFDocument, public f: Fontes, public oficial = false, public tamanho: [number, number] = A4) {
    this.pagina = doc.addPage(tamanho);
    this.y = tamanho[1] - M;
    if (!oficial) marcaDagua(this.pagina, tamanho[0], tamanho[1]);
  }
  /** Largura da página atual: o receituário simples é mais estreito, para o celular. */
  get largura() { return this.pagina.getSize().width; }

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
  novaPagina() { this.pagina = this.doc.addPage(this.tamanho); if (!this.oficial) marcaDagua(this.pagina, this.tamanho[0], this.tamanho[1]); this.y = this.tamanho[1] - M; }
  garantir(altura: number) { if (this.y - altura < M + 24) this.novaPagina(); }
  paragrafo(t: string, o: { fonte?: PDFFont; tam?: number; x?: number; cor?: RGB; entrelinha?: number } = {}) {
    const fonte = o.fonte ?? this.f.texto, tam = o.tam ?? 10.5, x = o.x ?? M, cor = o.cor ?? TINTA;
    const passo = tam * (o.entrelinha ?? 1.45);
    for (const l of this.linhas(t, tam, fonte, this.largura - M - x)) {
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
  regua(y = this.y, pagina = this.pagina) { pagina.drawLine({ start: { x: M, y }, end: { x: this.largura - M, y }, thickness: 0.6, color: LINHA }); }
}

/** Taça do Apotheca bem clara no fundo da página, centrada um pouco abaixo do meio. */
function marcaDagua(p: PDFPage, larguraPag = A4[0], alturaPag = A4[1]) {
  const esc = 15.5, alt = 18.3 * esc, larg = LARG_MARCA * esc;
  const x = (larguraPag - larg) / 2 - 6.3 * esc, yTopo = alturaPag / 2 + alt / 2 - 40;
  for (const d of TACA) p.drawSvgPath(d, { x, y: yTopo + 2.4 * esc, scale: esc, borderColor: COR_MARCA, borderWidth: 0.55, borderOpacity: 0.06, borderLineCap: LineCapStyle.Round });
}

/** Área clicável (link) num retângulo da página. */
function link(doc: PDFDocument, p: PDFPage, x: number, y: number, w: number, h: number, url: string) {
  const ctx = doc.context;
  const a = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [x, y, x + w, y + h], Border: [0, 0, 0], F: 4, A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }));
  p.node.set(PDFName.of("Annots"), ctx.obj([...(p.node.Annots()?.asArray() ?? []), a]));
}

/** Fio do cabeçalho: cinza na maior parte e, no fim, os três fios de luz do site (azul, terracota, ocre). */
function fio(p: PDFPage, y: number, larguraPag = A4[0]) {
  const x0 = M, x1 = larguraPag - M, n = 160;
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
  const p = r.prescritor, f = e.f, dir = e.largura - M;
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
  fio(e.pagina, yFio, e.largura);
  const prof = [(/^dra\.?$/i.test(p.tratamento ?? "") ? PROFISSAO_F : PROFISSAO)[p.conselho] ?? "", p.especialidade ?? ""].filter(Boolean).join(" · ");
  let y = yFio - 17;
  if (prof) { e.escrever(prof, dir - e.larguraEspacada(prof, f.rotulo, 12, 0.01), y, f.rotulo, 12, APAGADA, 0.01); y -= 15; }
  const reg = `${p.conselho} ${p.numero}/${p.uf}${p.rqe ? ` · RQE ${p.rqe}` : ""}`;
  e.escrever(reg, dir - e.larguraEspacada(reg, f.numero, 10, 0.06), y, f.numero, 10, APAGADA, 0.06);
  y -= 13;
  // Só o endereço do consultório — sem o nome e sem o telefone: o nome já aparece na linha de cima.
  const local = p.local.endereco ?? "";
  if (local) for (const l of e.linhas(local, 9.5, f.corpo, (e.largura - 2 * M) * 0.75)) {
    e.escrever(l, dir - f.corpo.widthOfTextAtSize(l, 9.5), y, f.corpo, 9.5, APAGADA);
    y -= 12;
  }
  if (p.local.cnes) { const c = `CNES ${p.local.cnes}`; e.escrever(c, dir - f.corpo.widthOfTextAtSize(c, 9.5), y, f.corpo, 9.5, APAGADA); y -= 12; }
  e.y = y - 22;
}

/** Identificação do emitente no modelo oficial: texto, sem marca e sem o fio colorido. */
function cabecalhoOficial(e: Escritor, r: Registro) {
  const p = r.prescritor;
  e.rotulo("Identificação do emitente");
  e.paragrafo(`${p.nome} · ${p.conselho} ${p.numero}/${p.uf}${p.rqe ? ` · RQE ${p.rqe}` : ""}`, { fonte: e.f.textoForte, tam: 11.5 });
  // Só o endereço do consultório — sem o nome e sem o telefone: o nome já aparece na linha de cima.
  const local = p.local.endereco ?? "";
  if (local) e.paragrafo(local, { tam: 9.5, cor: APAGADA });
  if (p.local.cnes) e.paragrafo(`CNES ${p.local.cnes}`, { tam: 9.5, cor: APAGADA });
  e.espaco(6); e.regua(); e.espaco(14);
}

/** QR code em vetor (módulos pretos agrupados por linha), com a marca do Apotheca no centro. Correção de erro alta (H). */
function desenharQr(p: PDFPage, conteudo: string, x: number, y: number, lado: number, comTaca = true) {
  // Zona de silêncio de 4 módulos e módulos nítidos: QR limpo e minimalista, sem perder leitura.
  const margem = 5;
  const tintaQr = rgb(0.2, 0.21, 0.24);
  const q = qrcode(0, comTaca ? "H" : "M");
  q.addData(conteudo);
  q.make();
  const n = q.getModuleCount(), m = lado / (n + margem * 2);
  const x0 = x + margem * m, y0 = y + margem * m;
  // Área central livre para a marca: ~22% do lado (cabe na correção H, que recupera até 30%).
  const livre = Math.round(n * 0.22) | 1, ini0 = Math.floor((n - livre) / 2), fim0 = ini0 + livre;
  const noCentro = (l: number, c: number) => comTaca && l >= ini0 && l < fim0 && c >= ini0 && c < fim0;
  for (let l = 0; l < n; l++) {
    let c = 0;
    while (c < n) {
      if (!q.isDark(l, c) || noCentro(l, c)) { c++; continue; }
      const ini = c; while (c < n && q.isDark(l, c) && !noCentro(l, c)) c++;
      p.drawRectangle({ x: x0 + ini * m, y: y0 + (n - l - 1) * m, width: (c - ini) * m + 0.05, height: m + 0.05, color: tintaQr });
    }
  }
  if (!comTaca) return;
  // Taça escura, centrada na área livre.
  const caixa = livre * m, alt = caixa * 0.86, esc = alt / 18.3, larg = LARG_MARCA * esc;
  const cx = x0 + ini0 * m + (caixa - larg) / 2, topo = y0 + (n - ini0) * m - (caixa - alt) / 2;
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
  // QR plano no rodapé (sem a taça no centro): minimalista e legível até em tela de celular.
  desenharQr(p, url, xQr, yQr, lado, false);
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
  const instrucao = `Validação em ${curto}.`;
  for (const l of e.linhas(instrucao, 8, f.texto, largura)) {
    p.drawText(l, { x, y: y - 8, size: 8, font: f.texto, color: APAGADA });
    if (l.includes(curto.slice(0, 20))) link(e.doc, p, x, y - 10, largura, 10.5, url);
    y -= 10.5;
  }
  y -= 3;
  const quem = `${r.prescritor.tratamento ? r.prescritor.tratamento + " " : ""}${r.prescritor.nome}`;
  const emissao = `Emitido em ${dataBr(r.emitido_em)}, às ${horaBr(r.emitido_em)}, por ${quem}, com assinatura digital ICP-Brasil.`;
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
  if (r.titulo) e.paragrafo(r.titulo, { fonte: f.titulo, tam: tamT, entrelinha: 1.15 });
  else {
    e.escrever(r.tipo === "RCE" ? "Receituário de Controle Especial" : NOME_TIPO[r.tipo], M, e.y - tamT, f.titulo, tamT, TINTA, -0.02);
    e.y -= tamT + 8;
  }
  if (r.sncr?.numero) {
    e.escrever(`Número ${r.sncr.numero}`, M, e.y - 11, f.numeroForte, 11, TINTA, 0.04);
    e.y -= 16;
  }
  if (NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE")
    e.paragrafo("Documento eletrônico com numeração do Sistema Nacional de Controle de Receituários (SNCR/Anvisa).", { tam: 8, cor: APAGADA });
  e.espaco(14);

  // Paciente
  e.rotulo("Paciente");
  e.paragrafo(pac.nome, { fonte: f.corpoForte, tam: 13 });
  const idade = pac.nascimento ? Math.floor((Date.now() - new Date(pac.nascimento).getTime()) / 31557600000) : null;
  const dados = [
    [pac.cpf && `CPF ${mascaraCpf(pac.cpf)}`, pac.cns && `CNS ${pac.cns}`].filter(Boolean).join(" · "),
    [idade !== null && r.tipo === "RET" ? `${idade} anos` : "", r.tipo === "RET" || r.tipo === "NRR" || r.tipo === "NRT" ? (pac.sexo === "F" ? "Sexo feminino" : pac.sexo === "M" ? "Sexo masculino" : "") : ""].filter(Boolean).join(" · "),
    controlado ? endereco(pac.endereco) : "",
    pac.responsavel ? `Responsável: ${pac.responsavel.nome}${pac.responsavel.cpf ? ` · CPF ${mascaraCpf(pac.responsavel.cpf)}` : ""}` : "",
  ].filter(Boolean);
  for (const d of dados) e.paragrafo(d, { tam: 12, cor: APAGADA, fonte: f.corpo });
  e.espaco(16);

  if (r.itens?.length) {
    e.escrever("PRESCRIÇÃO", M, e.y - 9.5, f.destaque, 9.5, APAGADA, 0.16);
    e.y -= 18;
    r.itens.forEach((it, i) => {
      // Texto livre: palavra por palavra, com as linhas do médico.
      if (it.texto_livre) { e.paragrafo(it.texto_livre, { fonte: f.corpo, tam: 11.5, entrelinha: 1.5 }); e.espaco(10); return; }
      e.garantir(48);
      const n = `${i + 1}.`;
      e.escrever(n, M, e.y - 11.5, f.numeroForte, 11, TINTA);
      e.paragrafo(`${it.descricao}${it.via ? ` · uso ${it.via}` : ""}`, { fonte: f.corpoForte, tam: 11.5, x: M + 18 });
      const q = it.quantidade ? (controlado ? quantidadePorExtenso(it.quantidade) : it.quantidade) : "";
      if (q) e.paragrafo(`Quantidade: ${q}`, { x: M + 18, tam: 10.5 });
      const poso = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
      if (poso) e.paragrafo(poso, { x: M + 18, tam: 10.5 });
      if (it.instrucoes) e.paragrafo(it.instrucoes, { x: M + 18, tam: 10.5, cor: APAGADA, fonte: f.corpo });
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
 * Via do paciente: primeira página do PDF de um receituário no modelo oficial da Anvisa (RCE, notificações),
 * no layout do Apotheca, com marca d'água. Traz o medicamento (concentração e forma), como usar, a quantidade
 * por extenso e como a farmácia confere a receita (QR code, código de acesso, numeração SNCR). Deixa claro,
 * no alto, que não é a receita válida — a receita é o modelo oficial numerado no SNCR, nas páginas seguintes —
 * e não tem assinatura nem espaço de assinatura.
 */
/**
 * Página 1 do PDF de controle especial e das notificações: receituário simples no layout do Apotheca,
 * como uma receita comum — cabeçalho do médico e do consultório, paciente, prescrição com apresentação,
 * quantidade e posologia, data e assinatura do prescritor. Sem texto ensinando a usar, a ir à farmácia ou
 * a conferir o QR: as vias oficiais da Anvisa vêm nas páginas seguintes do mesmo PDF.
 */
/**
 * Receituário simples do Apotheca — o MESMO documento do receituário avulso: A4, mesmo cabeçalho, mesma
 * hierarquia League Spartan/Commissioner, mesmo rodapé enxuto e QR. É a página 1 do PDF de controle especial
 * e das notificações, sem estreitar, sem mudar proporção e sem formato de celular (ordem do Dr. Gustavo).
 */
export async function renderizarReceitaSimples(r: Registro, baseUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await carregarFontes(doc);
  const e = new Escritor(doc, f, false);
  const pac = r.paciente, pr = r.prescritor;
  cabecalho(e, r);

  const tamT = 26;
  e.escrever("Receita", M, e.y - tamT, f.titulo, tamT, TINTA, -0.02);
  e.y -= tamT + 8;
  e.espaco(14);

  e.rotulo("Paciente");
  e.paragrafo(pac.nome, { fonte: f.corpoForte, tam: 13 });
  const idade = pac.nascimento ? Math.floor((Date.now() - new Date(pac.nascimento).getTime()) / 31557600000) : null;
  for (const d of [
    [pac.cpf && `CPF ${mascaraCpf(pac.cpf)}`, pac.cns && `CNS ${pac.cns}`].filter(Boolean).join(" · "),
    idade !== null ? `${idade} anos` : "",
    endereco(pac.endereco),
  ].filter(Boolean) as string[]) e.paragrafo(d, { tam: 12, cor: APAGADA, fonte: f.corpo });
  e.espaco(16);

  if (r.itens?.length) {
    e.escrever("PRESCRIÇÃO", M, e.y - 9.5, f.destaque, 9.5, APAGADA, 0.16);
    e.y -= 18;
    r.itens.forEach((it, i) => {
      // Texto livre: palavra por palavra, com as linhas do médico.
      if (it.texto_livre) { e.paragrafo(it.texto_livre, { fonte: f.corpo, tam: 11.5, entrelinha: 1.5 }); e.espaco(10); return; }
      e.garantir(48);
      e.escrever(`${i + 1}.`, M, e.y - 11.5, f.numeroForte, 11, TINTA);
      const partes = partesDoItem(it);
      // Nome comercial primeiro, em negrito; princípio ativo depois, entre parênteses e em corpo menor.
      const { nome, ativo } = nomeEAtivo(it);
      e.paragrafo([`${nome}${ativo ? ` (${ativo})` : ""}`, partes.concentracao, partes.forma, it.via ? `uso ${it.via}` : ""].filter(Boolean).join(" · "), { fonte: f.corpoForte, tam: 11.5, x: M + 18 });
      if (it.quantidade) e.paragrafo(`Quantidade: ${quantidadePorExtenso(it.quantidade)}`, { x: M + 18, tam: 10.5, fonte: f.corpo });
      const poso = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
      if (poso) e.paragrafo(`Posologia: ${poso}`, { x: M + 18, tam: 10.5, fonte: f.corpo });
      if (it.instrucoes) e.paragrafo(it.instrucoes, { x: M + 18, tam: 10.5, cor: APAGADA, fonte: f.corpo });
      e.espaco(10);
    });
  }

  e.espaco(16);
  e.garantir(96);
  e.paragrafo(dataBr(r.emitido_em), { tam: 11, fonte: f.corpo });
  const yAss = e.y - 40;
  e.pagina.drawLine({ start: { x: M, y: yAss }, end: { x: M + 230, y: yAss }, thickness: 0.6, color: LINHA });
  e.escrever(`${pr.tratamento ? `${pr.tratamento} ` : ""}${pr.nome}`, M, yAss - 13, f.corpoForte, 10.5, TINTA);
  e.escrever(`${pr.conselho} ${pr.numero}/${pr.uf}${pr.especialidade ? ` · ${pr.especialidade}` : ""}`, M, yAss - 24, f.corpo, 8.5, APAGADA, 0.04);

  // O mesmo rodapé do receituário avulso: QR, código de acesso, validação e identificação do documento.
  rodape(e, r, baseUrl);

  doc.setTitle(`Receita — ${pac.nome}`);
  doc.setAuthor(pr.nome);
  doc.setProducer("Apotheca");
  doc.setCreationDate(new Date(r.emitido_em));
  return doc.save({ useObjectStreams: false });
}
