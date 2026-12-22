/**
 * Andamento do pedido, para a página do médico (/home).
 *
 * O PrescriberPaciente anota cada ferramenta que usa (começo e fim, com um resumo curto do resultado); o PrescriberAgent
 * lê essas anotações enquanto o pedido corre e as transforma em passos com nome de gente ("Vendo as receitas
 * anteriores"). A página nunca vê nome de ferramenta, de agente, de modelo nem caminho de armazenamento.
 */

export type Fase = "inicio" | "fim" | "erro";

/** O que o PrescriberPaciente guarda de cada ferramenta usada (só o que a página mostra). */
export interface EventoAndamento {
  f: string;
  fase: Fase;
  detalhe?: string;
  /** Quando a busca do paciente achou mais de um cadastro. */
  candidatos?: { slug?: string; nome: string }[];
  /** memoria: de quem (medico ou paciente). */
  de?: string;
}

export interface Passo { texto: string; estado: "feito" | "agora" | "espera"; detalhe?: string }

const ROTULO: Record<string, string> = {
  paciente: "Procurando no cadastro do consultório",
  cadastrar_paciente: "Cadastrando no consultório",
  completar_cadastro: "Gravando os dados no cadastro",
  pedir_dados_ao_paciente: "Pedindo por e-mail os dados que faltam",
  historico: "Vendo as receitas anteriores",
  perguntar_patient_agent: "Vendo as consultas e os arquivos",
  medicamento: "Escolhendo a apresentação",
  terminologia: "Escolhendo a apresentação",
  cid: "Procurando o CID-10",
  pesquisar_web: "Pesquisando em fontes oficiais",
  conferir: "Conferindo pelas regras da Anvisa",
  emitir: "Assinando com o certificado digital",
};

export function rotulo(ev: Pick<EventoAndamento, "f" | "de">): string {
  if (ev.f === "memoria") return ev.de === "medico" ? "Vendo como você costuma prescrever" : "Vendo os pedidos anteriores";
  return ROTULO[ev.f] ?? "Preparando o documento";
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const texto = (v: unknown, max = 90) => {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Resumo de uma ferramenta para a página. Nunca lança erro: sem resumo, o passo fica só com o nome. */
export function resumir(f: string, fase: Fase, a: unknown, r?: unknown): EventoAndamento {
  const ev: EventoAndamento = { f, fase };
  try {
    const arg = (a ?? {}) as Record<string, unknown>;
    const res = (r ?? {}) as Record<string, any>;
    if (f === "memoria") ev.de = arg.de === "medico" ? "medico" : "paciente";
    if (fase !== "fim") return ev;
    switch (f) {
      case "paciente": {
        if (Array.isArray(res.candidatos)) {
          const c = res.candidatos as { slug?: string; nome?: string }[];
          ev.detalhe = c.length > 1 ? `${plural(c.length, "cadastro", "cadastros")} com esse nome` : "Não achei no cadastro";
          if (c.length > 1) ev.candidatos = c.filter((x) => x.nome).slice(0, 6).map((x) => ({ ...(x.slug ? { slug: String(x.slug) } : {}), nome: String(x.nome) }));
          break;
        }
        const falta = [res.cpf === "faltando" && "CPF", res.nascimento === "faltando" && "data de nascimento", res.endereco === "faltando" && "endereço"].filter(Boolean);
        ev.detalhe = [texto(res.nome), falta.length ? `sem ${falta.join(", ")} no cadastro` : ""].filter(Boolean).join(" · ");
        break;
      }
      case "cadastrar_paciente":
        if (res.ok && res.nome) ev.detalhe = texto(res.nome);
        break;
      case "historico": {
        if (Array.isArray(res.documentos)) {
          const n = res.documentos.length;
          ev.detalhe = n ? plural(n, "documento anterior", "documentos anteriores") : "Nenhum documento anterior";
        }
        break;
      }
      case "medicamento":
        ev.detalhe = texto(arg.termo, 60) || undefined;
        break;
      case "cid": {
        const lista = Array.isArray(r) ? (r as any[]) : Array.isArray(res.resultados) ? res.resultados : [];
        const p = lista[0];
        if (p?.codigo) ev.detalhe = texto(`${p.codigo}${p.descricao ? ` · ${p.descricao}` : ""}`);
        break;
      }
      case "conferir": {
        if (Array.isArray(res.documentos)) {
          const n = res.documentos.reduce((s: number, d: any) => s + (Array.isArray(d?.recusas) ? d.recusas.length : 0), 0);
          ev.detalhe = res.pronto ? "Nada falta" : plural(n, "ponto a acertar", "pontos a acertar");
        } else if (res.paciente) ev.detalhe = "Falta confirmar o paciente";
        break;
      }
      case "pedir_dados_ao_paciente":
        if (Array.isArray(res.faltam)) ev.detalhe = `Falta: ${res.faltam.join(", ")}`;
        break;
      case "emitir":
        ev.detalhe = res.emitido ? "Assinado" : res.simulacao ? "Teste: nada foi emitido" : undefined;
        break;
    }
  } catch { /* sem resumo */ }
  if (!ev.detalhe) delete ev.detalhe;
  return ev;
}

/** Os passos que a página mostra, montados a partir das anotações. */
export class Caminho {
  passos: Passo[] = [];
  candidatos: { slug?: string; nome: string }[] | null = null;

  constructor(anexos: string[] = []) {
    if (anexos.length) this.passos.push({ texto: anexos.length > 1 ? "Lendo os anexos" : "Lendo o anexo", estado: "feito", detalhe: anexos.join(", ") });
    this.passos.push({ texto: "Lendo o pedido", estado: "agora" });
  }

  aplicar(ev: EventoAndamento) {
    const t = rotulo(ev);
    const ultimo = this.passos[this.passos.length - 1];
    if (ev.f === "paciente" && ev.fase === "fim") this.candidatos = ev.candidatos?.length ? ev.candidatos : null;
    if (ev.fase === "inicio") {
      if (ultimo && ultimo.texto === t) { ultimo.estado = "agora"; return; }
      for (const p of this.passos) if (p.estado === "agora") p.estado = "feito";
      this.passos.push({ texto: t, estado: "agora" });
      return;
    }
    for (let i = this.passos.length - 1; i >= 0; i--) {
      const p = this.passos[i]!;
      if (p.texto !== t) continue;
      if (ev.detalhe) p.detalhe = ev.detalhe;
      if (i < this.passos.length - 1 || ev.fase === "fim") p.estado = "feito";
      return;
    }
  }

  /** Fecha os passos em curso: feitos, ou o último esperando o médico. */
  terminar(esperando: boolean) {
    for (const p of this.passos) if (p.estado === "agora") p.estado = "feito";
    if (esperando && this.passos.length) this.passos[this.passos.length - 1]!.estado = "espera";
  }

  acrescentar(texto: string, detalhe?: string) {
    this.passos.push({ texto, estado: "feito", ...(detalhe ? { detalhe } : {}) });
  }
}
