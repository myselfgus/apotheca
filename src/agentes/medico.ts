import { Agent, getAgentByName } from "agents";
import type { Env } from "../env";
import { cifrar, decifrar } from "../cripto/cifra";
import { criarDocumento, criarPedido, documentosDoPedido, gravarRecusas, novoId, pedidoPorChave } from "../dados/documentos";
import { obterMedico, prescritor } from "../dados/medicos";
import { buscarNoConsultorio, gravar, paraRegistro, porCpf, porNome } from "../dados/pacientes";
import { CONTROLADOS, type Recusa, type TipoDocumento } from "../dominio/tipos";
import { interpretarPedido, type PedidoEstruturado } from "../ia/interpretar";
import { SessaoExpirada, pedirLote, renovar, trocarSessao, urlLogin } from "../sncr/cliente";
import { LIMIAR, precisaRepor, receberLote, reservar, saldo } from "../sncr/estoque";
import { AutorizacaoExpirada, assinarHashes, pkce, trocarCodigo, urlAutorizacao } from "../assinatura/psc";
import { completarCadeia } from "../validacao/cadeia";
import { assinarHash as assinarComA1, lerP12, POLITICA_PADES_AD_RB, type ModoAssinatura, type TitularA1 } from "../assinatura/a1";
import { validar } from "../validador";
import { avisarMedico } from "../entrega";
import { linkEntrarSncr } from "../acesso/sncr";
import { montar } from "./montagem";
import type { PacienteAgent } from "./paciente";

interface Token { cifrado: string; expira_em: number; renovacao?: string }
interface EstadoMedico {
  sncr?: Token;
  psc?: Token & { alias?: string };
  /** Certificado A1 do médico: chave e cadeia cifradas com a chave do Secrets Store. */
  a1?: { cifrado: string; titular: TitularA1 };
  esperando: { sncr: string[]; assinatura: string[] };
  fluxos: Record<string, { tipo: "sncr" | "psc"; verifier?: string; criado: number }>;
}

export type Pendencia = { precisa: "sncr" | "assinatura"; url: string };
const SNCR_TIPOS = new Set<TipoDocumento>(CONTROLADOS);

export interface EntradaPedido {
  texto: string; origem: "voz" | "chat" | "mcp" | "a2a" | "rpc"; chave: string;
  paciente?: { cpf?: string; nome?: string; cns?: string; nascimento?: string; sexo?: string; email?: string; telefone?: string; endereco?: any; externo_id?: string };
  estruturado?: PedidoEstruturado;
}

export class MedicoAgent extends Agent<Env, EstadoMedico> {
  initialState: EstadoMedico = { esperando: { sncr: [], assinatura: [] }, fluxos: {} };
  private get medicoId() { return this.name; }

  private async segredo() { return this.env.CHAVE_CIFRA.get(); }
  private async token(t?: Token) { return t && t.expira_em > Date.now() + 15_000 ? decifrar(await this.segredo(), t.cifrado) : null; }
  private limparFluxos(f: EstadoMedico["fluxos"]) {
    const limite = Date.now() - 30 * 60_000;
    return Object.fromEntries(Object.entries(f).filter(([, v]) => v.criado > limite));
  }

  /** Entrada única: recebe o pedido do médico e dispara um fluxo de emissão por documento. */
  async pedido(e: EntradaPedido) {
    const medico = await obterMedico(this.env.DB, this.medicoId);
    if (!medico) throw new Error(`médico não cadastrado: ${this.medicoId}`);
    const existente = await pedidoPorChave(this.env.DB, e.chave);
    if (existente) {
      if (existente.medico_id !== this.medicoId) throw new Error("chave de idempotência usada por outro médico");
      return { pedido_id: existente.id, repetido: true, documentos: await this.resumo(existente.id) };
    }
    const est = e.estruturado ?? (await interpretarPedido(this.env, e.texto));

    // Paciente: dados enviados, cadastro do médico ou cadastro do consultório.
    const pedPac = { ...est.paciente, ...Object.fromEntries(Object.entries(e.paciente ?? {}).filter(([, v]) => v)) } as EntradaPedido["paciente"] & {};
    let linha = pedPac.cpf ? await porCpf(this.env.DB, this.medicoId, pedPac.cpf) : null;
    if (!linha && pedPac.nome && !pedPac.cpf) {
      const achados = await porNome(this.env.DB, this.medicoId, pedPac.nome);
      if (achados.length === 1) linha = achados[0];
    }
    const termo = pedPac.cpf || pedPac.nome;
    // Dados que já vieram do PatientAgent (externo_id = slug) não precisam de nova busca no cadastro do consultório.
    const doConsultorio = termo && !pedPac.externo_id ? await buscarNoConsultorio(this.env, termo, this.medicoId).catch(() => null) : null;
    if (doConsultorio || pedPac.nome || linha) {
      linha = await gravar(this.env.DB, this.medicoId, {
        ...(doConsultorio ?? {}), ...(linha ? {} : {}), nome: doConsultorio?.nome ?? linha?.nome ?? pedPac.nome!,
        cpf: pedPac.cpf ?? doConsultorio?.cpf ?? linha?.cpf ?? undefined,
        cns: pedPac.cns, nascimento: pedPac.nascimento ?? doConsultorio?.nascimento, sexo: pedPac.sexo ?? doConsultorio?.sexo,
        email: pedPac.email ?? doConsultorio?.email, telefone: pedPac.telefone ?? doConsultorio?.telefone, endereco: pedPac.endereco ?? doConsultorio?.endereco,
        externo_id: pedPac.externo_id ?? doConsultorio?.externo_id,
      });
    }
    if (!linha) {
      const recusa: Recusa = { campo: "paciente", regra: "Paciente não identificado no pedido nem no cadastro", onde_buscar: "paciente" };
      const ped = await criarPedido(this.env.DB, { medico_id: this.medicoId, origem: e.origem, texto: e.texto, chave: e.chave, estruturado: est });
      return { pedido_id: ped.id, repetido: false, documentos: [], recusas: [recusa] };
    }
    const ped = await criarPedido(this.env.DB, { medico_id: this.medicoId, paciente_id: linha.id, origem: e.origem, texto: e.texto, chave: e.chave, estruturado: est });
    if (!ped.novo) {
      // Pedido repetido: documento que ficou em rascunho sem recusas (a emissão não chegou a começar) é retomado.
      for (const d of await this.resumo(ped.id)) if (d.estado === "rascunho" && !d.recusas.length) await this.retomar(d.id).catch(() => undefined);
      return { pedido_id: ped.id, repetido: true, documentos: await this.resumo(ped.id) };
    }

    const agora = new Date().toISOString();
    const rascunhos = await montar(this.env, est, prescritor(medico), paraRegistro(linha), ped.id, agora);
    for (const r of rascunhos) {
      const doc = await criarDocumento(this.env.DB, { medico_id: this.medicoId, paciente_id: linha.id, pedido_id: ped.id, tipo: r.tipo, registro: r.registro });
      const recusas = [...r.recusas, ...validar({ ...r.registro, documento_id: doc.id, codigo: doc.codigo } as any, r.tipo)];
      if (recusas.length) { await gravarRecusas(this.env.DB, doc.id, recusas); continue; }
      await this.env.EMISSAO.create({ id: doc.id, params: { documento_id: doc.id, medico_id: this.medicoId } });
    }
    if (linha.cpf) {
      const pa = await getAgentByName<Env, PacienteAgent>(this.env.PACIENTE, `${this.medicoId}:${linha.cpf}`);
      await pa.registrarPedido(ped.id).catch(() => undefined);
    }
    return { pedido_id: ped.id, repetido: false, documentos: await this.resumo(ped.id) };
  }

  /** Reenvia um documento com recusas depois que o dado faltante foi corrigido no registro. */
  async retomar(documento_id: string) {
    await gravarRecusas(this.env.DB, documento_id, null);
    try { await this.env.EMISSAO.create({ id: documento_id, params: { documento_id, medico_id: this.medicoId } }); }
    catch { const i = await this.env.EMISSAO.get(documento_id); const s = await i.status(); if (s.status === "errored" || s.status === "terminated") await i.restart(); }
  }

  async resumo(pedido_id: string) {
    return (await documentosDoPedido(this.env.DB, pedido_id)).map((d) => ({
      id: d.id, tipo: d.tipo, estado: d.estado, codigo: d.codigo, recusas: d.recusas_json ? (JSON.parse(d.recusas_json) as Recusa[]) : [],
    }));
  }

  // ---------- SNCR ----------

  async entrarSncr(): Promise<string> {
    const nonce = crypto.randomUUID();
    this.setState({ ...this.state, fluxos: { ...this.limparFluxos(this.state.fluxos), [nonce]: { tipo: "sncr", criado: Date.now() } } });
    return urlLogin(this.env.SNCR_BASE, `${this.env.SNCR_RETORNO_BASE || this.env.BASE_URL}/entrar/sncr/${encodeURIComponent(this.medicoId)}/${nonce}`);
  }

  async concluirSncr(nonce: string, session_id: string) {
    if (this.state.fluxos[nonce]?.tipo !== "sncr") throw new Error("pedido de entrada desconhecido ou expirado");
    const t = await trocarSessao(this.env.SNCR_BASE, session_id);
    const { [nonce]: _, ...fluxos } = this.state.fluxos;
    const chave = await this.segredo();
    this.setState({ ...this.state, fluxos, sncr: { cifrado: await cifrar(chave, t.access_token), expira_em: t.expira_em, renovacao: t.refresh_token ? await cifrar(chave, t.refresh_token) : undefined } });
    await this.env.OAUTH_KV.put(`sncr-token-campos:${this.medicoId}`, JSON.stringify({ em: new Date().toISOString(), campos: t.campos }), { expirationTtl: 90 * 86400 });
    // O acesso do SNCR vence em minutos e não se renova: cada entrada já enche o estoque para muito tempo.
    // RCE e RET vêm em blocos de 1.000 por pedido; notificações em lotes de até 50 por dia (todas somadas),
    // primeiro os tipos que têm documento esperando.
    const esperando = this.state.esperando.sncr;
    const tiposEsperando = new Set<string>();
    for (const id of esperando) {
      const d = await this.env.DB.prepare("SELECT tipo FROM documentos WHERE id = ?").bind(id).first<{ tipo: string }>();
      if (d) tiposEsperando.add(d.tipo);
    }
    const atual = await saldo(this.env.DB, this.medicoId);
    const erros: string[] = [];
    const tentar = async (tipo: string) => this.repor(tipo).catch((e) => { erros.push(`${tipo}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400)); return false; });
    for (const tipo of ["RCE", "RET"]) if (tiposEsperando.has(tipo) || (atual[tipo] ?? 0) < LIMIAR[tipo]) await tentar(tipo);
    const notificacoes = ["NRA", "NRB", "NRR", "NRB2", "NRT"].sort((a, b) => Number(tiposEsperando.has(b)) - Number(tiposEsperando.has(a)));
    for (const tipo of notificacoes) {
      if (!tiposEsperando.has(tipo) && (atual[tipo] ?? 0) >= LIMIAR[tipo]) continue;
      if (await tentar(tipo)) break; // limite diário de 50 somando as notificações
    }
    const depois = await saldo(this.env.DB, this.medicoId);
    await this.env.OAUTH_KV.put(`sncr-ultimo:${this.medicoId}`, JSON.stringify({ em: new Date().toISOString(), erros, saldo: depois }), { expirationTtl: 90 * 86400 });
    for (const id of esperando) await (await this.env.EMISSAO.get(id)).sendEvent({ type: "sncr", payload: {} }).catch(() => undefined);
    this.setState({ ...this.state, esperando: { ...this.state.esperando, sncr: [] } });
    return { ok: true, saldo: await saldo(this.env.DB, this.medicoId), valida_ate: new Date(t.expira_em).toISOString(), erros };
  }

  /** Acesso do SNCR em vigor; renova pelo refresh_token quando o SNCR deu um. */
  private async tokenSncr(): Promise<string | null> {
    const atual = await this.token(this.state.sncr);
    if (atual || !this.state.sncr?.renovacao) return atual;
    try {
      const chave = await this.segredo();
      const n = await renovar(this.env.SNCR_TOKEN_URL, await decifrar(chave, this.state.sncr.renovacao));
      this.setState({ ...this.state, sncr: { cifrado: await cifrar(chave, n.access_token), expira_em: n.expira_em, renovacao: n.refresh_token ? await cifrar(chave, n.refresh_token) : this.state.sncr.renovacao } });
      return n.access_token;
    } catch {
      return null;
    }
  }

  private async repor(tipo: string) {
    const token = await this.tokenSncr();
    if (!token) return false;
    const medico = (await obterMedico(this.env.DB, this.medicoId))!;
    try {
      const numeros = await pedirLote(this.env.SNCR_BASE, token, {
        // "documento" é o número no conselho (exemplo da Anvisa: conselho CRM, documento 67665, uf SP), não o CPF.
        tipo, conselho: medico.conselho, documento: medico.numero, uf: medico.uf, cnpj: this.env.MANTENEDORA_CNPJ,
        quantidade: tipo === "RCE" || tipo === "RET" ? undefined : 50,
      });
      await receberLote(this.env.DB, this.medicoId, tipo, numeros);
      return numeros.length > 0;
    } catch (e) {
      if (e instanceof SessaoExpirada) { this.setState({ ...this.state, sncr: undefined }); return false; }
      throw e;
    }
  }

  /** Diagnóstico: GET nos caminhos dados com a autorização do SNCR em vigor (não pede número). */
  async sondarSncr(caminhos: string[]) {
    const token = await this.token(this.state.sncr);
    if (!token) return { erro: "sem autorização do SNCR em vigor" };
    const out: Record<string, string> = {};
    for (const c of caminhos.slice(0, 30)) {
      const r = await fetch(`${this.env.SNCR_BASE.replace(/\/api\/v1$/, "")}${c}`, { headers: { authorization: `Bearer ${token}` } }).catch((e) => null);
      out[c] = r ? `${r.status} ${(await r.text()).slice(0, 1500)}` : "falhou";
    }
    return out;
  }

  /** Estoque abaixo do limiar: repõe se a entrada ainda vale; senão avisa o médico uma vez por dia. */
  private async avisarEstoqueBaixo(tipo: string) {
    if (await this.repor(tipo).catch(() => false)) return;
    const dia = new Date().toISOString().slice(0, 10);
    const chave = `aviso-sncr:${this.medicoId}:${dia}`;
    if (await this.env.OAUTH_KV.get(chave)) return;
    await this.env.OAUTH_KV.put(chave, "1", { expirationTtl: 2 * 86400 });
    await avisarMedico(this.env, this.medicoId, "estoque", await linkEntrarSncr(this.env, this.medicoId)).catch(() => false);
  }

  /** Reserva o número SNCR do documento; se não houver estoque nem sessão, devolve o link para o médico entrar. */
  async reservarNumero(documento_id: string, tipo: TipoDocumento): Promise<{ numero: string } | Pendencia> {
    if (!SNCR_TIPOS.has(tipo)) throw new Error(`${tipo} não usa numeração SNCR`);
    let numero = await reservar(this.env.DB, this.medicoId, tipo, documento_id);
    if (!numero && (await this.repor(tipo))) numero = await reservar(this.env.DB, this.medicoId, tipo, documento_id);
    if (numero) {
      if (await precisaRepor(this.env.DB, this.medicoId, tipo)) this.ctx.waitUntil(this.avisarEstoqueBaixo(tipo));
      return { numero };
    }
    if (!this.state.esperando.sncr.includes(documento_id))
      this.setState({ ...this.state, esperando: { ...this.state.esperando, sncr: [...this.state.esperando.sncr, documento_id] } });
    return { precisa: "sncr", url: await this.entrarSncr() };
  }

  // ---------- Assinatura (PSC) ----------

  async abrirSessaoAssinatura(escopo: "signature_session" | "single_signature" = "signature_session"): Promise<string> {
    if (!this.env.PSC_BASE || !this.env.PSC_CLIENT_ID) return "";
    const medico = (await obterMedico(this.env.DB, this.medicoId))!;
    const { verifier, challenge } = await pkce();
    const state = crypto.randomUUID();
    this.setState({ ...this.state, fluxos: { ...this.limparFluxos(this.state.fluxos), [state]: { tipo: "psc", verifier, criado: Date.now() } } });
    return urlAutorizacao(this.env.PSC_BASE, {
      client_id: this.env.PSC_CLIENT_ID, redirect_uri: `${this.env.BASE_URL}/autorizar`, state: `${this.medicoId}.${state}`,
      challenge, escopo, cpf: medico.cpf, lifetime: escopo === "signature_session" ? 43200 : undefined, psc: this.env.PSC_NOME || undefined,
    });
  }

  async concluirAssinatura(state: string, code: string) {
    const f = this.state.fluxos[state];
    if (f?.tipo !== "psc" || !f.verifier) throw new Error("autorização desconhecida ou expirada");
    const t = await trocarCodigo(this.env.PSC_BASE, {
      client_id: this.env.PSC_CLIENT_ID, client_secret: this.env.PSC_CLIENT_SECRET, code, redirect_uri: `${this.env.BASE_URL}/autorizar`, verifier: f.verifier, psc: this.env.PSC_NOME || undefined,
    });
    const { [state]: _, ...fluxos } = this.state.fluxos;
    const esperando = this.state.esperando.assinatura;
    this.setState({ ...this.state, fluxos, esperando: { ...this.state.esperando, assinatura: [] }, psc: { cifrado: await cifrar(await this.segredo(), t.access_token), expira_em: t.expira_em } });
    for (const id of esperando) await (await this.env.EMISSAO.get(id)).sendEvent({ type: "assinatura", payload: {} }).catch(() => undefined);
    return { ok: true, valida_ate: new Date(t.expira_em).toISOString() };
  }

  // ---------- Certificado A1 ----------

  /** Instala o A1 enviado pelo médico. A senha só serve para abrir o arquivo aqui e não é guardada. */
  async instalarA1(p12Base64: string, senha: string) {
    const medico = (await obterMedico(this.env.DB, this.medicoId))!;
    const a = lerP12(Uint8Array.from(atob(p12Base64), (c) => c.charCodeAt(0)), senha);
    if (!a.titular.cpf || a.titular.cpf !== medico.cpf.replace(/\D/g, ""))
      throw new Error(`O certificado não está no CPF deste médico${a.titular.tipo === "e-CNPJ" ? " (como responsável pela empresa)" : ""}.`);
    if (new Date(a.titular.valido_ate).getTime() < Date.now()) throw new Error("O certificado está vencido.");
    const cifrado = await cifrar(await this.segredo(), JSON.stringify({ pkcs8: a.pkcs8, cadeia: a.cadeia }));
    this.setState({ ...this.state, a1: { cifrado, titular: a.titular } });
    // Documentos que esperavam assinatura seguem agora.
    const esperando = this.state.esperando.assinatura;
    this.setState({ ...this.state, esperando: { ...this.state.esperando, assinatura: [] } });
    for (const id of esperando) await (await this.env.EMISSAO.get(id)).sendEvent({ type: "assinatura", payload: {} }).catch(() => undefined);
    return a.titular;
  }

  async removerA1() {
    const { a1: _, ...resto } = this.state;
    this.setState(resto as EstadoMedico);
    return { ok: true };
  }

  /** Assina o hash do PDF: com o A1 instalado, na hora; senão, com o certificado em nuvem. */
  async assinar(documento_id: string, hashBase64: string, modo: ModoAssinatura = ""): Promise<{ cms: string } | Pendencia> {
    if (this.state.a1 && new Date(this.state.a1.titular.valido_ate).getTime() > Date.now()) {
      const a = JSON.parse(await decifrar(await this.segredo(), this.state.a1.cifrado)) as { pkcs8: string; cadeia: string[] };
      // A cadeia completa (titular e ACs intermediárias) vai dentro da assinatura, para qualquer validador fechar a cadeia.
      const cadeia = await completarCadeia(a.cadeia, this.env.OAUTH_KV).catch(() => a.cadeia);
      return { cms: await assinarComA1({ pkcs8: a.pkcs8, cadeia }, hashBase64, new Date(), { politica: modo ? POLITICA_PADES_AD_RB : null }) };
    }
    const token = await this.token(this.state.psc);
    if (token) {
      try {
        const [s] = await assinarHashes(this.env.PSC_BASE, token, [{ id: documento_id, alias: documento_id, hash: hashBase64 }], "CMS", !!this.env.PSC_NOME);
        if (s?.raw_signature) return { cms: s.raw_signature };
      } catch (e) {
        if (!(e instanceof AutorizacaoExpirada)) throw e;
        this.setState({ ...this.state, psc: undefined });
      }
    }
    if (!this.state.esperando.assinatura.includes(documento_id))
      this.setState({ ...this.state, esperando: { ...this.state.esperando, assinatura: [...this.state.esperando.assinatura, documento_id] } });
    return { precisa: "assinatura", url: await this.abrirSessaoAssinatura() };
  }

  async estado() {
    return {
      medico: this.medicoId,
      sncr: {
        sessao_ativa: !!(this.state.sncr && this.state.sncr.expira_em > Date.now()), saldo: await saldo(this.env.DB, this.medicoId),
        valida_ate: this.state.sncr && this.state.sncr.expira_em > Date.now() ? new Date(this.state.sncr.expira_em).toISOString() : null,
      },
      assinatura: {
        sessao_ativa: !!(this.state.psc && this.state.psc.expira_em > Date.now()) || !!(this.state.a1 && new Date(this.state.a1.titular.valido_ate).getTime() > Date.now()),
        valida_ate: this.state.a1 ? this.state.a1.titular.valido_ate : this.state.psc ? new Date(this.state.psc.expira_em).toISOString() : null,
        certificado_a1: this.state.a1 ? { tipo: this.state.a1.titular.tipo, nome: this.state.a1.titular.nome, emissor: this.state.a1.titular.emissor, valido_ate: this.state.a1.titular.valido_ate } : null,
      },
      esperando: { numeracao: this.state.esperando.sncr.length, assinatura: this.state.esperando.assinatura.length },
    };
  }

  /** Bloqueia o acesso direto por WebSocket/HTTP: o agente só é usado por RPC dentro do Worker. */
  async onRequest() { return new Response("não encontrado", { status: 404 }); }
  shouldSendProtocolMessages() { return false; }
}

export const novoPedidoChave = () => novoId("chv");
