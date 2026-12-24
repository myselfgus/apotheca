import { NOTIFICACOES, RECEITAS, type Recusa, type Registro, type TipoDocumento } from "../dominio/tipos";
import { tipoPorLista } from "../catalogo";

/** Duração máxima de tratamento por documento, em dias (Portaria SVS/MS 344/1998; RDC 471/2021). */
export const DURACAO_MAXIMA: Partial<Record<TipoDocumento, number>> = {
  NRA: 30, NRB: 60, NRB2: 30, NRR: 30, NRT: 30, RCE: 60,
};
/** Continuidade de tratamento em RCE para antiepilépticos e antiparkinsonianos: até 6 meses. */
const DURACAO_RCE_CONTINUO = 180;

/** Linhas que o texto livre ocupa no espaço da prescrição do modelo da Anvisa, na menor letra usada. */
const LINHAS_MODELO = 24, LETRAS_LINHA = 100;
export const cabeNoModelo = (t: string) => t.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / LETRAS_LINHA)), 0) <= LINHAS_MODELO;

const vazio = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);
const cpfValido = (cpf: string) => {
  const d = cpf.replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +d[9] && dv(10) === +d[10];
};

export function validar(r: Registro, tipo: TipoDocumento = r.tipo): Recusa[] {
  const rec: Recusa[] = [];
  const falta = (campo: string, regra: string, onde: Recusa["onde_buscar"]) => rec.push({ campo, regra, onde_buscar: onde });

  // CFM 2.299/2021, art. 3: identificação do médico e do paciente, data e hora.
  const p = r.prescritor;
  if (vazio(p?.nome)) falta("prescritor.nome", "CFM 2.299/2021 art. 3: nome do médico", "medico");
  if (vazio(p?.conselho) || vazio(p?.numero) || vazio(p?.uf)) falta("prescritor.registro", "CFM 2.299/2021 art. 3: número no conselho e UF", "medico");
  if (vazio(p?.local?.endereco)) falta("prescritor.local.endereco", "CFM 2.299/2021 art. 3: endereço do médico", "medico");
  if (vazio(p?.cpf)) falta("prescritor.cpf", "RDC 1.000/2025: numeração SNCR vinculada ao CPF do prescritor", "medico");
  if (vazio(r.paciente?.nome)) falta("paciente.nome", "CFM 2.299/2021 art. 3: nome do paciente", "paciente");
  if (vazio(r.paciente?.cpf) && vazio(r.paciente?.cns)) falta("paciente.documento", "CFM 2.299/2021 art. 3: documento do paciente (CPF ou CNS)", "paciente");
  else if (r.paciente.cpf && !cpfValido(r.paciente.cpf)) falta("paciente.cpf", "CPF do paciente com dígito verificador inválido", "paciente");
  if (vazio(r.emitido_em)) falta("emitido_em", "CFM 2.299/2021 art. 3: data e hora", "pedido");

  if (RECEITAS.includes(tipo)) {
    if (vazio(r.itens)) falta("itens", "Receita sem medicamento", "pedido");
    for (const [i, it] of (r.itens ?? []).entries()) {
      if (vazio(it.descricao)) falta(`itens[${i}].descricao`, "Medicamento sem nome, concentração e forma", "catalogo");
      if (it.texto_livre && (tipo === "RCE" || ["NRA", "NRB", "NRB2"].includes(tipo)) && !cabeNoModelo(it.texto_livre))
        falta(`itens[${i}].texto_livre`, "O texto não cabe no espaço da prescrição do receituário oficial: o médico precisa encurtar ou dividir em mais de uma receita", "pedido");
      if (!it.texto_livre && vazio(it.dose) && vazio(it.instrucoes)) falta(`itens[${i}].posologia`, "Posologia ausente", "receita_anterior");
      if (!it.texto_livre && vazio(it.quantidade)) falta(`itens[${i}].quantidade`, "Quantidade ausente (em algarismos e por extenso para controlados)", "receita_anterior");
      if (tipo !== "RECEITA_SIMPLES" && tipo !== "RET") {
        const esperado = it.lista_344 ? tipoPorLista(it.lista_344) : null;
        if (esperado && esperado !== tipo) falta(`itens[${i}].lista_344`, `Substância da lista ${it.lista_344} exige ${esperado}, não ${tipo}`, "catalogo");
      }
      const continuo = tipo === "RCE" && /^N0[34]/i.test(it.atc ?? "");
      const max = continuo ? DURACAO_RCE_CONTINUO : DURACAO_MAXIMA[tipo];
      if (max && it.duracao_dias && it.duracao_dias > max)
        falta(`itens[${i}].duracao_dias`, `Duração acima de ${max} dias para ${tipo} (Portaria 344/1998)`, "pedido");
    }
    // O mesmo medicamento em dois itens soma a duração e passa do limite: um item por medicamento.
    const vistos = new Map<string, number>();
    for (const [i, it] of (r.itens ?? []).entries()) {
      const chave = it.ingrediente_id || it.descricao?.toLowerCase().trim();
      if (!chave) continue;
      if (vistos.has(chave)) falta(`itens[${i}]`, "O mesmo medicamento aparece mais de uma vez no documento: um item por medicamento, dentro do limite de duração", "pedido");
      else vistos.set(chave, i);
    }
    // Lei 9.965/2000, art. 1º, § 1º: receita de esteroide anabolizante (lista C5) traz o CID.
    if ((r.itens ?? []).some((it) => (it.lista_344 ?? "").toUpperCase() === "C5") && vazio(r.motivo?.codigo))
      falta("motivo", "Lei 9.965/2000: receita de anabolizante (lista C5) exige o CID", "pedido");
  }

  if (NOTIFICACOES.includes(tipo)) {
    // Portaria 344/1998: uma substância por notificação; endereço completo do paciente.
    if ((r.itens?.length ?? 0) > 1) falta("itens", "Notificação de receita admite um só medicamento", "pedido");
    const e = r.paciente?.endereco;
    if (!e || vazio(e.logradouro) || vazio(e.numero) || vazio(e.cidade) || vazio(e.uf))
      falta("paciente.endereco", "Portaria 344/1998 e RDC 1.000/2025: notificação exige endereço completo do paciente", "paciente");
    if (vazio(r.sncr?.numero) && r.assinatura) falta("sncr.numero", "RDC 1.000/2025: notificação sem número SNCR", "pedido");
  }
  if (tipo === "RCE") {
    const e = r.paciente?.endereco;
    if (!e || vazio(e.logradouro) || vazio(e.cidade)) falta("paciente.endereco", "Portaria 344/1998: receita de controle especial exige endereço do paciente", "paciente");
  }
  if (tipo === "RET") {
    // RDC 471/2021, art. 6: nome, idade e sexo do paciente.
    if (vazio(r.paciente?.nascimento)) falta("paciente.nascimento", "RDC 471/2021: idade do paciente", "paciente");
    if (vazio(r.paciente?.sexo)) falta("paciente.sexo", "RDC 471/2021: sexo do paciente", "paciente");
  }
  if (tipo === "NRR" || tipo === "NRT") {
    if (vazio(r.paciente?.sexo)) falta("paciente.sexo", "Retinoides/talidomida: sexo do paciente define o termo de responsabilidade", "paciente");
  }

  switch (tipo) {
    case "ATESTADO_AFASTAMENTO":
      if (!r.afastamento?.dias || r.afastamento.dias < 1) falta("afastamento.dias", "Atestado sem número de dias de afastamento", "pedido");
      if (vazio(r.afastamento?.inicio)) falta("afastamento.inicio", "Atestado sem data de início", "pedido");
      break;
    case "ATESTADO_ACOMPANHAMENTO":
      if (vazio(r.texto)) falta("texto", "Atestado de acompanhamento sem identificação do acompanhante", "pedido");
      break;
    case "DECLARACAO_COMPARECIMENTO":
      if (vazio(r.comparecimento?.data) || vazio(r.comparecimento?.inicio) || vazio(r.comparecimento?.fim))
        falta("comparecimento", "Declaração sem data e horário de início e fim", "pedido");
      break;
    case "SOLICITACAO_EXAMES":
      if (vazio(r.exames)) falta("exames", "Solicitação sem exame", "pedido");
      break;
    case "ENCAMINHAMENTO":
      if (vazio(r.destino)) falta("destino", "Encaminhamento sem especialidade ou serviço de destino", "pedido");
      if (vazio(r.texto)) falta("texto", "Encaminhamento sem motivo", "pedido");
      break;
    case "RELATORIO_CIRCUNSTANCIADO": case "RELATORIO_ESPECIALIZADO": case "LAUDO": case "PARECER": case "ATESTADO_SAUDE": case "DOCUMENTO_LIVRE":
      if (vazio(r.texto)) falta("texto", "Documento sem conteúdo", "pedido");
      break;
    case "TERMO":
      if (vazio(r.texto)) falta("texto", "Termo sem medicamento de referência", "pedido");
      break;
  }
  return rec;
}
