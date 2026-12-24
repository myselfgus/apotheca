import type { Env } from "../env";
import { classificar, cid as buscarCid, listaPorNome, resolver, tipoPorLista, ehRet } from "../catalogo";
import { controleNoTexto } from "../catalogo/texto-livre";
import { NOTIFICACOES, type ItemReceita, type PacienteRegistro, type Prescritor, type Recusa, type Registro, type TipoDocumento } from "../dominio/tipos";
import type { PedidoEstruturado } from "../ia/interpretar";
import { dataDoComparecimento, ehData, hojeSaoPaulo, hora } from "../ia/decisoes";

export type Rascunho = { tipo: TipoDocumento; registro: Omit<Registro, "documento_id" | "codigo">; recusas: Recusa[] };

/** Última posologia usada para o mesmo ingrediente com este paciente. */
async function receitaAnterior(env: Env, paciente_id: string, ingrediente_id: string) {
  return env.DB.prepare(
    `SELECT di.dose, di.frequencia, di.duracao_dias, di.quantidade, di.instrucoes, di.via FROM documento_itens di
     JOIN documentos d ON d.id = di.documento_id
     WHERE d.paciente_id = ? AND di.ingrediente_id = ? AND d.estado IN ('assinado','entregue','dispensado')
     ORDER BY d.criado_em DESC LIMIT 1`).bind(paciente_id, ingrediente_id).first<Partial<ItemReceita>>();
}

export async function montar(env: Env, est: PedidoEstruturado, prescritor: Prescritor, paciente: PacienteRegistro, pedido_id: string, agora: string): Promise<Rascunho[]> {
  const base = { pedido_id, prescritor, paciente, emitido_em: agora };
  const out: Rascunho[] = [];
  const receitas = new Map<TipoDocumento, { itens: ItemReceita[]; recusas: Recusa[]; motivo?: Registro["motivo"]; substitui?: string }>();

  for (const d of est.documentos) {
    let motivo: Registro["motivo"];
    if (d.cid) {
      const c = (await buscarCid(env, d.cid))[0];
      if (c) motivo = { sistema: "CID-10", codigo: c.codigo, descricao: c.descricao };
    }
    if (d.itens?.length) {
      for (const it of d.itens) {
        const rec: Recusa[] = [];
        // Texto livre: sai como o médico escreveu, sem catálogo. O receituário é o que ele pediu, a não ser que o texto
        // cite substância que por lei vai em outro.
        if (it.texto_livre?.trim()) {
          const texto_livre = it.texto_livre.trim();
          const { lista, ret } = await controleNoTexto(env, texto_livre);
          const tipo: TipoDocumento = lista ? tipoPorLista(lista) : d.tipo_sugerido === "RCE" ? "RCE" : ret ? "RET" : "RECEITA_SIMPLES";
          const item: ItemReceita = { descricao: texto_livre, texto_livre, lista_344: lista };
          if (NOTIFICACOES.includes(tipo) || tipo === "RCE") {
            out.push({ tipo, registro: { ...base, tipo, itens: [item], motivo, substitui: d.substitui }, recusas: rec });
            if (tipo === "NRR" || tipo === "NRT") out.push({ tipo: "TERMO", registro: { ...base, tipo: "TERMO", texto: termoTexto(tipo, item, paciente) }, recusas: [] });
          } else {
            const g = receitas.get(tipo) ?? { itens: [], recusas: [] };
            g.itens.push(item); g.motivo = g.motivo ?? motivo; g.substitui = g.substitui ?? d.substitui;
            receitas.set(tipo, g);
          }
          continue;
        }
        const ap = await resolver(env, it);
        let item: ItemReceita = {
          descricao: [it.medicamento, it.concentracao, it.forma].filter(Boolean).join(" "), via: it.via, dose: it.dose,
          frequencia: it.frequencia, duracao_dias: it.duracao_dias, quantidade: it.quantidade, instrucoes: it.instrucoes,
        };
        let tipo: TipoDocumento = d.tipo_sugerido && d.tipo_sugerido !== "TERMO" ? d.tipo_sugerido : "RECEITA_SIMPLES";
        if ("candidatos" in ap) {
          // Sem apresentação escolhida, o tipo vem da substância, para o documento ficar no receituário certo.
          const l = await listaPorNome(env, it.medicamento);
          tipo = l.lista ? tipoPorLista(l.lista) : tipoPorLista(null, { ret: await ehRet(env, l.ingrediente ?? it.medicamento) });
          item.lista_344 = l.lista;
          // Produto que não está no catálogo e o médico pediu assim mesmo: sai com o nome que ele disse.
          const fora = it.fora_do_catalogo && !ap.candidatos.length;
          if (fora) {
            const c = await controleNoTexto(env, item.descricao);
            item = { ...item, lista_344: c.lista ?? l.lista, substancia: it.medicamento, concentracao: it.concentracao, forma: it.forma };
            tipo = item.lista_344 ? tipoPorLista(item.lista_344) : d.tipo_sugerido === "RCE" ? "RCE" : c.ret ? "RET" : tipo;
          } else rec.push({ campo: `medicamento:${it.medicamento}`, regra: ap.candidatos.length ? `Mais de uma apresentação possível: ${ap.candidatos.slice(0, 5).map((c) => [c.marca, c.concentracao, c.forma].filter(Boolean).join(" ")).join("; ")}` : "Medicamento não encontrado no catálogo", onde_buscar: "catalogo" });
        } else {
          tipo = await classificar(env, ap);
          const atc = ap.ingrediente_id ? (await env.CT.prepare("SELECT atc FROM drug_ingredients WHERE id = ?").bind(ap.ingrediente_id).first<{ atc: string | null }>().catch(() => null))?.atc ?? null : null;
          item = { ...item, apresentacao_id: ap.apresentacao_id, ingrediente_id: ap.ingrediente_id, lista_344: ap.lista_344, atc,
            descricao: `${[ap.ingrediente, ap.concentracao].filter(Boolean).join(" ")}${ap.forma ? ` — ${ap.forma}` : ""}${ap.marca && ap.marca.toLowerCase() !== ap.ingrediente.toLowerCase() ? ` (${ap.marca})` : ""}`, via: item.via ?? ap.via,
            substancia: `${ap.ingrediente}${ap.marca && ap.marca.toLowerCase() !== ap.ingrediente.toLowerCase() ? ` (${ap.marca})` : ""}`, concentracao: ap.concentracao || undefined, forma: ap.forma || undefined };
          if (!item.dose || !item.quantidade) {
            const ant = await receitaAnterior(env, paciente.id, ap.ingrediente_id);
            if (ant) item = { ...ant, ...Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== "")) } as ItemReceita;
          }
        }
        // Notificações e o receituário de controle especial eletrônico (modelo da Anvisa) levam um medicamento cada, com número SNCR próprio.
        if (NOTIFICACOES.includes(tipo) || tipo === "RCE") {
          out.push({ tipo, registro: { ...base, tipo, itens: [item], motivo, substitui: d.substitui }, recusas: rec });
          if (tipo === "NRR" || tipo === "NRT") {
            out.push({ tipo: "TERMO", registro: { ...base, tipo: "TERMO", texto: termoTexto(tipo, item, paciente) }, recusas: [] });
          }
        } else {
          const g = receitas.get(tipo) ?? { itens: [], recusas: [] };
          g.itens.push(item); g.recusas.push(...rec); g.motivo = g.motivo ?? motivo; g.substitui = g.substitui ?? d.substitui;
          receitas.set(tipo, g);
        }
      }
      continue;
    }
    const tipo: TipoDocumento | undefined = d.tipo_sugerido ?? (d.exames?.length ? "SOLICITACAO_EXAMES" : d.afastamento_dias ? "ATESTADO_AFASTAMENTO" : d.destino ? "ENCAMINHAMENTO" : d.comparecimento ? "DECLARACAO_COMPARECIMENTO" : undefined);
    if (!tipo) { out.push({ tipo: "RELATORIO_CIRCUNSTANCIADO", registro: { ...base, tipo: "RELATORIO_CIRCUNSTANCIADO", texto: d.texto }, recusas: [{ campo: "tipo", regra: "Tipo de documento não identificado no pedido", onde_buscar: "pedido" }] }); continue; }
    // Dia de hoje em São Paulo (agora vem em UTC: depois das 21h a data UTC já é o dia seguinte).
    const hoje = hojeSaoPaulo(new Date(agora));
    const c = d.comparecimento;
    const dataComparecimento = !c?.data ? hoje : ehData(c.data) ? c.data : ((await dataDoComparecimento(env, c.data, hoje).catch(() => undefined)) ?? ""); // sem dia certo, o validador pede a data
    out.push({
      tipo,
      registro: {
        ...base, tipo, motivo, exames: d.exames, texto: d.texto, titulo: tipo === "DOCUMENTO_LIVRE" ? d.titulo : undefined, destino: d.destino, substitui: d.substitui,
        afastamento: d.afastamento_dias ? { dias: d.afastamento_dias, inicio: hoje } : undefined,
        comparecimento: c ? { data: dataComparecimento, inicio: hora(c.inicio) ?? "", fim: hora(c.fim) ?? "" } : undefined,
      },
      recusas: [],
    });
  }
  for (const [tipo, g] of receitas) out.push({ tipo, registro: { ...base, tipo, itens: g.itens, motivo: g.motivo, substitui: g.substitui }, recusas: g.recusas });
  return out;
}

function termoTexto(tipo: TipoDocumento, item: ItemReceita, paciente: PacienteRegistro): string {
  const subst = item.descricao;
  if (tipo === "NRT")
    return `Termo de responsabilidade/esclarecimento para uso de talidomida (RDC 11/2011).\nMedicamento: ${subst}.\nDeclaro que recebi do médico as informações sobre os riscos do medicamento, em especial a teratogenicidade, e me comprometo a seguir as medidas de prevenção de gravidez e a não compartilhar o medicamento.`;
  return `Termo de consentimento de risco para uso de retinoide sistêmico.\nMedicamento: ${subst}.\n${paciente.sexo === "F" ? "Declaro estar ciente do risco de malformação fetal, que não estou grávida e que usarei método contraceptivo eficaz durante o tratamento e por pelo menos 1 mês após o término." : "Declaro estar ciente dos riscos do medicamento e que não o compartilharei com outras pessoas."}`;
}
