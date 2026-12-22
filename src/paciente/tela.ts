/**
 * Mensagens A2UI 1.0 da página do paciente. O agente manda; a página desenha com o mesmo catálogo da página do
 * médico (publico/home/componentes.js): Tela, Aviso, Opcao, Campo, Lista, Tabela, Quadro, Documento. Os dados vêm
 * sempre do banco (documentosDoPaciente); o modelo nunca escreve receita, dose ou data na tela. Sem código de
 * acesso e sem nome do paciente no cartão.
 */
import type { ReceitaDoPaciente } from "../dados/do-paciente";
import { filtrar, linhasDoItem, type EstadoPagina } from "./conversa";
import { CATALOGO } from "../pagina/tela";

export const SUPERFICIE = "receitas";

type Msg = Record<string, unknown>;
const ligado = (caminho: string) => ({ "@path": caminho });

const dataSP = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
};

const idReceita = (codigo: string) => `receita_${codigo.replace(/[^A-Za-z0-9_]/g, "")}`;

const pdfDe = (r: ReceitaDoPaciente) => ({ pdf: `pdf/${r.codigo}`, titulo: `${r.tipo} de ${dataSP(r.data)}` });

function documento(r: ReceitaDoPaciente, formato: "linha" | "folha"): Msg {
  return {
    id: idReceita(r.codigo),
    component: "Documento",
    formato,
    tipo: r.tipo,
    data: dataSP(r.data),
    linhas: r.itens.flatMap(linhasDoItem),
    codigo: r.codigo,
    pdf: `pdf/${r.codigo}`,
    abrir: { event: { name: "abrir_documento", context: pdfDe(r) } },
  };
}

function linhasTabela(receitas: ReceitaDoPaciente[]) {
  return receitas.map((r) => ({
    ...pdfDe(r),
    data: dataSP(r.data),
    tipo: r.tipo,
    itens: r.itens.map((it) => linhasDoItem(it).join(" — ")).join("; "),
  }));
}

function contagem(n: number, soMes: boolean): string {
  if (!n) return soMes ? "Nenhuma receita neste mês." : "Nenhuma receita por aqui ainda.";
  return `${n} ${n === 1 ? "receita" : "receitas"}${soMes ? " neste mês" : ""}`;
}

export interface TelaPaciente {
  receitas: ReceitaDoPaciente[];
  estado: EstadoPagina;
  /** Resposta curta da conversa, quando houver. */
  resposta?: string;
  /** Mostra o botão de mandar a pergunta ao Dr. Gustavo (pergunta clínica). */
  oferecerMedico?: boolean;
  /** Dado que falta, do pedido em aberto no dr-clientes (sem id/referência na tela). */
  campoFaltando?: { campo: string; rotulo: string };
}

/**
 * A tela inteira, montada do banco. Com `criar`, abre a superfície; sem, atualiza a mesma.
 * Se o modelo falhar, esta tela continua sendo mandada igual: as receitas não dependem dele.
 */
export function tela(t: TelaPaciente, criar = false): Msg[] {
  const visiveis = filtrar(t.receitas, t.estado);
  const { vista, soMes } = t.estado;
  const componentes: Msg[] = [
    {
      id: "root",
      component: "Tela",
      titulo: "Suas receitas",
      detalhe: contagem(visiveis.length, soMes),
      children: [...(t.resposta ? ["resposta"] : []), ...(t.campoFaltando ? ["campo"] : []), "vista"],
    },
    vista === "tabela"
      ? { id: "vista", component: "Tabela", linhas: ligado("/linhas") }
      : { id: "vista", component: vista === "quadro" ? "Quadro" : "Lista", children: visiveis.map((r) => idReceita(r.codigo)) },
    ...(vista === "tabela" ? [] : visiveis.map((r) => documento(r, vista === "quadro" ? "folha" : "linha"))),
  ];
  if (t.resposta) {
    componentes.push({ id: "resposta", component: "Aviso", mensagem: ligado("/resposta"), tom: "anda", opcoes: t.oferecerMedico ? ["mandar"] : [] });
    if (t.oferecerMedico)
      componentes.push({ id: "mandar", component: "Opcao", rotulo: "Mandar para o Dr. Gustavo", detalhe: "", escolher: { event: { name: "mandar_ao_medico", context: {} } } });
  }
  if (t.campoFaltando)
    componentes.push({
      id: "campo",
      component: "Campo",
      titulo: "Falta um dado seu",
      campo: t.campoFaltando.campo,
      rotulo: t.campoFaltando.rotulo,
      enviar: { event: { name: "completar_campo", context: { campo: t.campoFaltando.campo } } },
    });
  return [
    ...(criar ? [{ createSurface: { surfaceId: SUPERFICIE, catalogId: CATALOGO } }] : []),
    { updateComponents: { surfaceId: SUPERFICIE, components: componentes } },
    {
      updateDataModel: {
        surfaceId: SUPERFICIE,
        path: "/",
        value: { resposta: t.resposta ?? "", linhas: linhasTabela(visiveis) },
      },
    },
  ];
}
