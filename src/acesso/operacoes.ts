import { getAgentByName } from "agents";
import type { Env } from "../env";
import { diretorio, type EntradaPedido } from "../diretorio";
import { historico as historicoPaciente } from "../dados/historico";
import type { EntradaPrescricao, PrescriberAgent, RespostaPrescricao } from "../agentes/prescriber";
import { buscar, cid } from "../catalogo";
import { documentoPorCodigo, mudarEstado, obterDocumento } from "../dados/documentos";
import { cadeiaValida } from "../dados/eventos";
import { obterMedico, prescritor } from "../dados/medicos";
import { gravar, paraRegistro, porCpf, type DadosPaciente } from "../dados/pacientes";
import { interpretarPedido } from "../ia/interpretar";
import { montar } from "../agentes/montagem";
import { validar } from "../validador";
import { inutilizar } from "../sncr/estoque";
import { linkSncr } from "./sncr";
import type { Registro } from "../dominio/tipos";
import { avisarCancelamento, type AvisoCancelamento } from "../entrega";

/** Operações expostas a MCP, A2A e RPC. Sempre no escopo de um médico autenticado. */
export function operacoes(env: Env, medico_id: string) {
  const agente = async () => diretorio(env, medico_id);
  const doMedico = async (idOuCodigo: string) => {
    const d = (await obterDocumento(env.DB, idOuCodigo)) ?? (await documentoPorCodigo(env.DB, idOuCodigo.toUpperCase()));
    if (!d || d.medico_id !== medico_id) throw new Error("documento não encontrado");
    return d;
  };
  return {
    /** A chamada única: o PrescriberAgent recebe o pedido, resolve o que falta, pede o ok do DoctorAgent e devolve a receita. */
    async prescrever(a: { texto: string; chave?: string; paciente?: EntradaPrescricao["paciente"]; origem?: EntradaPrescricao["origem"]; simular?: boolean; modelo?: string }): Promise<RespostaPrescricao> {
      if (!a.texto?.trim()) throw new Error("pedido vazio");
      const chave = (a.chave?.trim() || `auto-${crypto.randomUUID()}`).slice(0, 120);
      // Coordenador do médico; ele passa o pedido ao PrescriberPaciente do paciente.
      const p = await getAgentByName<Env, PrescriberAgent>(env.PRESCRIBER, medico_id);
      return p.prescrever({ medico_id, texto: a.texto, chave, paciente: a.paciente, origem: a.origem ?? "rpc", simular: a.simular, modelo: a.modelo });
    },
    /** Recebe o pedido do médico em texto livre e emite todos os documentos. */
    async pedido(a: { texto: string; chave?: string; paciente?: EntradaPedido["paciente"]; origem?: EntradaPedido["origem"] }) {
      return (await agente()).pedido({ texto: a.texto, origem: a.origem ?? "mcp", chave: a.chave ?? `auto:${crypto.randomUUID()}`, paciente: a.paciente });
    },
    /** Mostra como o pedido seria emitido, sem gravar nada. */
    async previa(a: { texto: string; paciente_cpf?: string }) {
      const medico = await obterMedico(env.DB, medico_id);
      if (!medico) throw new Error("médico não cadastrado");
      const est = await interpretarPedido(env, a.texto);
      const cpf = a.paciente_cpf ?? est.paciente.cpf;
      const linha = cpf ? await porCpf(env.DB, medico_id, cpf) : null;
      const pac = linha ? paraRegistro(linha) : { id: "previa", nome: est.paciente.nome ?? "", cpf };
      const r = await montar(env, est, prescritor(medico), pac, "previa", new Date().toISOString());
      return r.map((x) => ({ tipo: x.tipo, registro: x.registro, recusas: [...x.recusas, ...validar({ ...x.registro, documento_id: "previa", codigo: "previa" } as Registro, x.tipo)] }));
    },
    async documento(a: { id: string }) {
      const d = await doMedico(a.id);
      const ev = await env.DB.prepare("SELECT em, quem, tipo, dados_json FROM eventos WHERE documento_id = ? ORDER BY id").bind(d.id).all();
      const reg = JSON.parse(d.registro_json) as Registro;
      return {
        id: d.id, codigo: d.codigo, acesso: reg.acesso ?? null, tipo: d.tipo, estado: d.estado, numero_sncr: d.numero_sncr, link: `${env.BASE_URL}/d/${d.codigo}`,
        recusas: d.recusas_json ? JSON.parse(d.recusas_json) : [], registro: JSON.parse(d.registro_json), eventos: ev.results,
        cadeia_integra: await cadeiaValida(env.DB, d.id),
      };
    },
    /** Cancela. Se já estava assinado, o paciente é avisado por e-mail (o resultado volta em `email`). */
    async cancelar(a: { id: string; motivo: string }): Promise<{ id: string; estado: string; email?: AvisoCancelamento }> {
      const d = await doMedico(a.id);
      if (d.estado === "rascunho" || d.estado === "validado" || d.estado === "aguardando_numeracao" || d.estado === "numerado" || d.estado === "aguardando_assinatura") {
        try { await (await env.EMISSAO.get(d.id)).terminate(); } catch {}
        if (d.numero_sncr) await inutilizar(env.DB, d.tipo, d.numero_sncr);
        await env.DB.prepare("UPDATE documentos SET estado = 'cancelado' WHERE id = ?").bind(d.id).run();
        return { id: d.id, estado: "cancelado" };
      }
      if (d.estado === "cancelado") return { id: d.id, estado: d.estado };
      const estado = await mudarEstado(env.DB, d.id, "cancelado", medico_id, { motivo: a.motivo });
      return { id: d.id, estado, email: await avisarCancelamento(env, d.id) };
    },
    async catalogo(a: { termo: string; tipo?: "medicamento" | "cid" }) {
      return a.tipo === "cid" ? cid(env, a.termo) : buscar(env, a.termo);
    },
    /** Grava ou completa os dados do paciente e retoma os documentos que esperavam esses dados. */
    async paciente(a: DadosPaciente & { retomar?: boolean }) {
      const p = await gravar(env.DB, medico_id, a);
      let retomados: string[] = [];
      if (a.retomar !== false) {
        const r = await env.DB.prepare("SELECT id, registro_json FROM documentos WHERE paciente_id = ? AND estado = 'rascunho' AND recusas_json IS NOT NULL").bind(p.id).all<{ id: string; registro_json: string }>();
        for (const d of r.results) {
          const reg = JSON.parse(d.registro_json) as Registro;
          reg.paciente = { ...reg.paciente, ...paraRegistro(p) };
          await env.DB.prepare("UPDATE documentos SET registro_json = ? WHERE id = ?").bind(JSON.stringify(reg), d.id).run();
          await (await agente()).retomar(d.id);
          retomados.push(d.id);
        }
      }
      let historico: unknown[] = [];
      if (p.cpf) historico = await historicoPaciente(env.DB, medico_id, p.cpf, 20);
      return { paciente: paraRegistro(p), retomados, historico };
    },
    async numeracao() {
      const a = await agente();
      const e = await a.estado();
      return { ...e.sncr, esperando: e.esperando.numeracao, pagina: await linkSncr(env, medico_id) };
    },
    async sessao() {
      const a = await agente();
      const e = await a.estado();
      return { ...e.assinatura, esperando: e.esperando.assinatura, autorizar: e.assinatura.sessao_ativa ? null : (await a.abrirSessaoAssinatura()) || null, provedor_configurado: !!(env.PSC_BASE && env.PSC_CLIENT_ID) };
    },
  };
}
export type Operacoes = ReturnType<typeof operacoes>;
