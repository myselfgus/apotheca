/**
 * Mensagens A2UI 1.0 (a2ui.org) da página do pedido. O PrescriberAgent manda; a página desenha com o catálogo da
 * Apotheca (publico/home/componentes.js), o mesmo da página do paciente (src/paciente/tela.ts).
 */
import type { DocumentoEmitido } from "../agentes/prescriber";
import type { Passo } from "./passos";

export const CATALOGO = "https://apotheca.exemplo.org/a2ui/v1/catalogo.json";

type Msg = Record<string, unknown>;
const ligado = (caminho: string) => ({ "@path": caminho });

export interface OpcaoAviso { rotulo: string; detalhe?: string; acao: { name: string; context: Record<string, string> } }

/** Começo do pedido: o eco do que o médico pediu e o andamento. */
export function comeco(sid: string, eco: string, anexos: string[], passos: Passo[]): Msg[] {
  return [
    { createSurface: { surfaceId: sid, catalogId: CATALOGO } },
    { updateComponents: { surfaceId: sid, components: [
      { id: "root", component: "Tela", children: ["eco", "andamento"] },
      { id: "eco", component: "Pedido", texto: eco, anexos },
      { id: "andamento", component: "Andamento", titulo: ligado("/andamento/titulo"), passos: ligado("/andamento/passos"), ativo: ligado("/andamento/ativo"), tom: ligado("/andamento/tom"), resumo: ligado("/andamento/resumo") },
    ] } },
    { updateDataModel: { surfaceId: sid, path: "/", value: { andamento: { titulo: "Preparando o documento", passos, ativo: true, tom: "anda", resumo: "" } } } },
  ];
}

export function andamento(sid: string, passos: Passo[]): Msg[] {
  return [{ updateDataModel: { surfaceId: sid, path: "/andamento/passos", value: passos } }];
}

const resumo = (passos: Passo[]) => `Feito em ${passos.length} ${passos.length === 1 ? "etapa" : "etapas"}. Ver o caminho`;

/** O pedido parou: falta algo que só o médico dá (ou o paciente, ou um login). */
export function aviso(sid: string, a: { titulo: string; mensagem: string; tom?: "falta" | "anda"; opcoes?: OpcaoAviso[] }, passos: Passo[]): Msg[] {
  const opcoes = a.opcoes ?? [];
  const ids = opcoes.map((_, i) => `opcao_${i}`);
  return [
    { updateComponents: { surfaceId: sid, components: [
      { id: "root", component: "Tela", children: ["eco", "aviso", "andamento"] },
      { id: "aviso", component: "Aviso", titulo: a.titulo, mensagem: a.mensagem, tom: a.tom ?? "falta", opcoes: ids },
      ...opcoes.map((o, i) => ({ id: ids[i], component: "Opcao", rotulo: o.rotulo, detalhe: o.detalhe ?? "", escolher: { event: o.acao } })),
    ] } },
    { updateDataModel: { surfaceId: sid, path: "/andamento", value: { titulo: "", passos, ativo: true, tom: a.tom ?? "falta", resumo: "" } } },
  ];
}

/** Documentos emitidos: o PDF em destaque e o caminho recolhido embaixo. */
export function documentos(sid: string, docs: DocumentoEmitido[], envio: string, passos: Passo[]): Msg[] {
  const ids = docs.map((d) => `doc_${d.codigo.replace(/[^A-Za-z0-9_]/g, "")}`);
  return [
    { updateComponents: { surfaceId: sid, components: [
      { id: "root", component: "Tela", children: [...ids, "andamento"] },
      ...docs.map((d, i) => ({
        id: ids[i], component: "Documento", estado: "Emitido e assinado", tipo: d.nome, paciente: d.paciente, linhas: d.linhas,
        envio, codigo: d.codigo, acesso: d.acesso ?? "", pdf: `pdf/${d.codigo}`,
        abrir: { event: { name: "abrir_documento", context: { pdf: `pdf/${d.codigo}`, titulo: `${d.nome} de ${d.paciente}` } } },
      })),
    ] } },
    { updateDataModel: { surfaceId: sid, path: "/andamento", value: { titulo: "Emitido", passos, ativo: false, tom: "anda", resumo: resumo(passos) } } },
  ];
}

export type Vista = "lista" | "tabela" | "quadro";
export const VISTAS: Vista[] = ["lista", "tabela", "quadro"];
export interface Recente { codigo: string; tipo: string; paciente: string; data: string; linhas: string[]; pdf: string; cancelavel: boolean }

/** Recentes do médico em lista, tabela ou quadro, com os mesmos componentes da página do paciente. A página abre a superfície. */
export function recentes(sid: string, docs: Recente[], vista: Vista): Msg[] {
  const id = (d: Recente) => `recente_${d.codigo.replace(/[^A-Za-z0-9_]/g, "")}`;
  const titulo = (d: Recente) => `${d.tipo} de ${d.paciente}`;
  return [
    { updateComponents: { surfaceId: sid, components: [
      { id: "root", component: "Tela", children: ["vista"] },
      vista === "tabela"
        ? { id: "vista", component: "Tabela", linhas: ligado("/linhas") }
        : { id: "vista", component: vista === "lista" ? "Lista" : "Quadro", children: docs.map(id) },
      ...(vista === "tabela" ? [] : docs.map((d) => ({
        id: id(d), component: "Documento", formato: vista === "lista" ? "linha" : "folha", tipo: d.tipo, paciente: d.paciente, data: d.data, linhas: d.linhas, codigo: d.codigo, pdf: d.pdf,
        abrir: { event: { name: "abrir_documento", context: { pdf: d.pdf, titulo: titulo(d) } } },
      }))),
    ] } },
    { updateDataModel: { surfaceId: sid, path: "/", value: { linhas: docs.map((d) => ({ pdf: d.pdf, titulo: titulo(d), data: d.data, paciente: d.paciente, tipo: d.tipo, itens: d.linhas.join("; ") })) } } },
  ];
}
