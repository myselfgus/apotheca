import { PDFDocument, PDFName, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { NOME_TIPO, NOTIFICACOES, OID_CNES, OID_CPF_PACIENTE, OID_TIPO, type Registro } from "../dominio/tipos";

const A4: [number, number] = [595.28, 841.89];
const M = 42;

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

const dataBr = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const soData = (iso: string) => new Date(iso.length === 10 ? iso + "T12:00:00-03:00" : iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const endereco = (e?: Registro["paciente"]["endereco"]) => e ? [e.logradouro && `${e.logradouro}, ${e.numero}`, e.complemento, e.bairro, e.cidade && `${e.cidade}/${e.uf}`, e.cep && `CEP ${e.cep}`].filter(Boolean).join(" — ") : "";
const mascaraCpf = (c?: string) => c ? c.replace(/\D/g, "").replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "";

class Escritor {
  y = A4[1] - M;
  constructor(public doc: PDFDocument, public pagina: PDFPage, public f: PDFFont, public fb: PDFFont) {}
  linhas(texto: string, tam: number, fonte: PDFFont, largura: number): string[] {
    const out: string[] = [];
    for (const par of texto.split("\n")) {
      let atual = "";
      for (const p of par.split(" ")) {
        const t = atual ? `${atual} ${p}` : p;
        if (fonte.widthOfTextAtSize(t, tam) > largura && atual) { out.push(atual); atual = p; } else atual = t;
      }
      out.push(atual);
    }
    return out;
  }
  texto(t: string, o: { tam?: number; negrito?: boolean; x?: number; largura?: number; cor?: number } = {}) {
    const tam = o.tam ?? 10, fonte = o.negrito ? this.fb : this.f, x = o.x ?? M, largura = o.largura ?? A4[0] - x - M;
    for (const l of this.linhas(t, tam, fonte, largura)) {
      if (this.y < M + 60) { this.pagina = this.doc.addPage(A4); this.y = A4[1] - M; }
      this.pagina.drawText(l, { x, y: this.y - tam, size: tam, font: fonte, color: rgb(o.cor ?? 0, o.cor ?? 0, o.cor ?? 0) });
      this.y -= tam * 1.35;
    }
  }
  espaco(n = 8) { this.y -= n; }
  regua() { this.pagina.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.6, color: rgb(0.6, 0.6, 0.6) }); this.y -= 8; }
  caixa(titulo: string, linhas: string[]) {
    this.texto(titulo.toUpperCase(), { tam: 8, negrito: true, cor: 0.35 });
    for (const l of linhas.filter(Boolean)) this.texto(l, { tam: 10 });
    this.espaco(6);
  }
}

export async function renderizar(r: Registro, baseUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const e = new Escritor(doc, doc.addPage(A4), f, fb);
  const p = r.prescritor, pac = r.paciente;
  const controlado = NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE" || r.tipo === "RET";

  e.texto(NOME_TIPO[r.tipo], { tam: 15, negrito: true });
  if (r.sncr?.numero) e.texto(`Número: ${r.sncr.numero}`, { tam: 11, negrito: true });
  if (NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE") e.texto("Documento eletrônico com numeração do Sistema Nacional de Controle de Receituários (SNCR/Anvisa).", { tam: 8, cor: 0.35 });
  e.espaco(4); e.regua();

  e.caixa("Identificação do emitente", [
    `${p.nome} — ${p.conselho} ${p.numero}/${p.uf}${p.rqe ? ` — RQE ${p.rqe}` : ""}${p.especialidade ? ` — ${p.especialidade}` : ""}`,
    [p.local.nome, p.local.endereco, p.local.telefone].filter(Boolean).join(" — "),
    p.local.cnes ? `CNES ${p.local.cnes}` : "",
  ]);
  const idade = pac.nascimento ? Math.floor((Date.now() - new Date(pac.nascimento).getTime()) / 31557600000) : null;
  e.caixa("Paciente", [
    pac.nome,
    [pac.cpf && `CPF ${mascaraCpf(pac.cpf)}`, pac.cns && `CNS ${pac.cns}`].filter(Boolean).join(" — "),
    [idade !== null && r.tipo === "RET" ? `${idade} anos` : "", r.tipo === "RET" || r.tipo === "NRR" || r.tipo === "NRT" ? (pac.sexo === "F" ? "Sexo feminino" : pac.sexo === "M" ? "Sexo masculino" : "") : ""].filter(Boolean).join(" — "),
    controlado ? endereco(pac.endereco) : "",
    pac.responsavel ? `Responsável: ${pac.responsavel.nome}${pac.responsavel.cpf ? ` — CPF ${mascaraCpf(pac.responsavel.cpf)}` : ""}` : "",
  ]);
  e.regua();

  if (r.itens?.length) {
    e.texto(r.tipo === "RECEITA_SIMPLES" ? "Prescrição" : "Prescrição", { tam: 8, negrito: true, cor: 0.35 });
    r.itens.forEach((it, i) => {
      e.texto(`${i + 1}. ${it.descricao}${it.via ? ` — uso ${it.via}` : ""}`, { negrito: true, tam: 11 });
      const q = it.quantidade ? (controlado ? quantidadePorExtenso(it.quantidade) : it.quantidade) : "";
      if (q) e.texto(`Quantidade: ${q}`, { x: M + 14 });
      const poso = [it.dose, it.frequencia, it.duracao_dias ? `por ${it.duracao_dias} dias` : ""].filter(Boolean).join(", ");
      if (poso) e.texto(poso, { x: M + 14 });
      if (it.instrucoes) e.texto(it.instrucoes, { x: M + 14 });
      e.espaco(6);
    });
  }
  if (r.exames?.length) { e.texto("Exames solicitados", { tam: 8, negrito: true, cor: 0.35 }); r.exames.forEach((x) => e.texto(`• ${x}`)); e.espaco(6); }
  if (r.motivo && r.tipo !== "ATESTADO_AFASTAMENTO") e.texto(`Indicação clínica: ${r.motivo.sistema} ${r.motivo.codigo}${r.motivo.descricao ? ` — ${r.motivo.descricao}` : ""}`);
  if (r.tipo === "ATESTADO_AFASTAMENTO" && r.afastamento) {
    e.texto(`Atesto, para os devidos fins, que ${pac.nome} esteve sob meus cuidados e necessita de ${r.afastamento.dias} (${extenso(r.afastamento.dias)}) dia(s) de afastamento de suas atividades a partir de ${soData(r.afastamento.inicio)}.`, { tam: 11 });
    if (r.motivo) e.texto(`CID-10: ${r.motivo.codigo} (informado com autorização do paciente).`);
  }
  if (r.tipo === "DECLARACAO_COMPARECIMENTO" && r.comparecimento)
    e.texto(`Declaro que ${pac.nome} compareceu a atendimento médico em ${soData(r.comparecimento.data)}, das ${r.comparecimento.inicio} às ${r.comparecimento.fim}.`, { tam: 11 });
  if (r.destino) e.texto(`Encaminho a: ${r.destino}`, { negrito: true, tam: 11 });
  if (r.texto) { e.espaco(4); e.texto(r.texto, { tam: 11 }); }
  if (r.tipo === "TERMO") {
    e.espaco(10);
    e.texto("Assinatura do paciente ou responsável: _________________________________________", { tam: 10 });
    e.texto("O paciente assina este termo à parte, no próprio documento ou por assinatura eletrônica avançada/qualificada (RDC 1.000/2025).", { tam: 8, cor: 0.35 });
  }
  if (r.substitui) e.texto(`Este documento substitui o documento ${r.substitui}.`, { tam: 9, cor: 0.35 });

  e.espaco(12); e.regua();
  e.texto(`Emitido em ${dataBr(r.emitido_em)} (horário de Brasília) por ${p.nome}, com assinatura eletrônica qualificada ICP-Brasil.`, { tam: 9 });
  e.texto(`Código de verificação: ${r.codigo} — ${baseUrl}/d/${r.codigo}`, { tam: 9 });
  e.texto("Validação da assinatura: https://validar.iti.gov.br", { tam: 9 });
  if (NOTIFICACOES.includes(r.tipo) || r.tipo === "RCE") {
    e.espaco(6);
    e.caixa("Identificação do comprador / Identificação do fornecedor", ["Preenchido pela farmácia na dispensação."]);
  }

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
  const { assinatura: _a, ...semAssinatura } = r;
  await doc.attach(new TextEncoder().encode(JSON.stringify(semAssinatura, null, 2)), "registro.json", {
    mimeType: "application/json", description: "Registro estruturado do documento", creationDate: new Date(r.emitido_em),
  });
  return doc.save({ useObjectStreams: false });
}
