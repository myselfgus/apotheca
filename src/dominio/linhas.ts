import type { Registro } from "./tipos";

/** O conteúdo de um documento em linhas curtas, para mostrar ao médico (o emitido e os recentes). */
export function linhasDoRegistro(r: Partial<Registro>): string[] {
  const reg = r as Partial<Registro> & { exames?: string[]; afastamento?: { dias: number; inicio: string }; destino?: string };
  return [
    ...(reg.titulo ? [reg.titulo] : []),
    ...(reg.itens ?? []).map((i) => [i.descricao, [i.dose, i.frequencia, i.duracao_dias ? `por ${i.duracao_dias} dias` : ""].filter(Boolean).join(", "), i.quantidade].filter(Boolean).join(" · ")),
    ...(reg.exames ?? []),
    ...(reg.afastamento ? [`${reg.afastamento.dias} dia(s) de afastamento a partir de ${reg.afastamento.inicio.split("-").reverse().join("/")}`] : []),
    ...(reg.destino ? [`Para: ${reg.destino}`] : []),
    ...(reg.motivo ? [`CID-10 ${reg.motivo.codigo}${reg.motivo.descricao ? ` · ${reg.motivo.descricao}` : ""}`] : []),
    ...(reg.texto && !(reg.itens?.length) ? [reg.texto.slice(0, 280)] : []),
    ...(reg.substitui ? [`Substitui o documento ${reg.substitui}`] : []),
  ];
}
