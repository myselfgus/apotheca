import type { Env } from "../env";
import { cifrar, decifrar } from "../cripto/cifra";
import { criarDocumento, criarPedido, documentosDoPedido, gravarRecusas, novoId, pedidoPorChave } from "../dados/documentos";
import { obterMedico, prescritor } from "../dados/medicos";
import { buscarNoConsultorio, gravar, paraRegistro, porCpf, porNome } from "../dados/pacientes";
import { CONTROLADOS, type Recusa, type TipoDocumento } from "../dominio/tipos";
import { interpretarPedido, type PedidoEstruturado } from "../ia/interpretar";
import { SessaoExpirada, pedirLote, renovar, trocarSessao, urlLogin } from "../sncr/cliente";
import { LIMIAR, LOTE_NOTIFICACAO, precisaRepor, receberLote, reservar, saldo } from "../sncr/estoque";
import { AutorizacaoExpirada, assinarHashes, pkce, trocarCodigo, urlAutorizacao } from "../assinatura/psc";
import type { ModoAssinatura, TitularA1 } from "../assinatura/a1";
import { validar } from "../validador";
import { avisarMedico } from "../entrega";
import { linkEntrarSncr } from "../acesso/sncr";
import { montar } from "../agentes/montagem";

/**
 * Diretório do médico no Apotheca. O agente do médico é o DoctorAgent (dr-doctor); aqui fica a sala de operação dele:
 * certificado A1, autorização de assinatura em nuvem, acesso ao SNCR, entradas em andamento e documentos esperando.
 * Tudo em D1 (tabelas diretorio*), com os segredos cifrados (AES-GCM, chave no Secrets Store).
 */

export type Pendencia = { precisa: "sncr" | "assinatura"; url: string };
const SNCR_TIPOS = new Set<TipoDocumento>(CONTROLADOS);
const FLUXO_VALIDO_MS = 30 * 60_000;

export interface EntradaPedido {
  texto: string; origem: "voz" | "chat" | "mcp" | "a2a" | "rpc"; chave: string;
  paciente?: { cpf?: string; nome?: string; cns?: string; nascimento?: string; sexo?: string; email?: string; telefone?: string; endereco?: any; externo_id?: string };
  estruturado?: PedidoEstruturado;
}

interface LinhaDiretorio {
  medico_id: string;
  a1_cifrado: string | null; a1_titular_json: string | null;
  psc_cifrado: string | null; psc_expira_em: number | null;
  sncr_cifrado: string | null; sncr_expira_em: number | null; sncr_renovacao: string | null;
}
type Campos = Partial<Omit<LinhaDiretorio, "medico_id">>;

/**
 * Confere a substituição pedida: o documento antigo tem de ser deste médico, deste paciente e já assinado ou entregue.
 * Devolve o id do antigo ou a recusa.
 */
export async function conferirSubstituicao(env: Env, medico_id: string, paciente_id: string | null, codigo: string): Promise<{ id: string } | Recusa> {
  const recusa = (regra: string): Recusa => ({ campo: "substitui", regra, onde_buscar: "pedido" });
  const d = await env.DB.prepare("SELECT id, paciente_id, estado FROM documentos WHERE codigo = ? AND medico_id = ?").bind(codigo.trim().toUpperCase(), medico_id)
    .first<{ id: string; paciente_id: string; estado: string }>();
  if (!d) return recusa(`Documento ${codigo} não encontrado entre os documentos deste médico`);
  if (!paciente_id || d.paciente_id !== paciente_id) return recusa(`O documento ${codigo} é de outro paciente`);
  if (!["assinado", "entregue"].includes(d.estado)) return recusa(`O documento ${codigo} está ${d.estado} e não pode ser substituído`);
  return { id: d.id };
}

export const diretorio = (env: Env, medico_id: string, waitUntil?: (p: Promise<unknown>) => void) => new Diretorio(env, medico_id, waitUntil);

export class Diretorio {
  constructor(private env: Env, readonly medicoId: string, private waitUntil?: (p: Promise<unknown>) => void) {}

  // ---------- armazenamento ----------

  private async linha(): Promise<LinhaDiretorio> {
    const l = await this.env.DB.prepare("SELECT * FROM diretorio WHERE medico_id = ?").bind(this.medicoId).first<LinhaDiretorio>();
    return l ?? { medico_id: this.medicoId, a1_cifrado: null, a1_titular_json: null, psc_cifrado: null, psc_expira_em: null, sncr_cifrado: null, sncr_expira_em: null, sncr_renovacao: null };
  }
  private async gravar(c: Campos) {
    const chaves = Object.keys(c) as (keyof Campos)[];
    if (!chaves.length) return;
    await this.env.DB.prepare(
      `INSERT INTO diretorio (medico_id, ${chaves.join(", ")}) VALUES (?, ${chaves.map(() => "?").join(", ")})
       ON CONFLICT(medico_id) DO UPDATE SET ${chaves.map((k) => `${k} = excluded.${k}`).join(", ")}, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    ).bind(this.medicoId, ...chaves.map((k) => c[k] ?? null)).run();
  }
  private async segredo() { return this.env.CHAVE_CIFRA.get(); }
  private async abrir(cifrado: string | null, expira_em: number | null) {
    return cifrado && (expira_em ?? 0) > Date.now() + 15_000 ? decifrar(await this.segredo(), cifrado) : null;
  }

  private async novoFluxo(tipo: "sncr" | "psc", verifier?: string) {
    const nonce = crypto.randomUUID();
    await this.env.DB.batch([
      this.env.DB.prepare("DELETE FROM diretorio_fluxos WHERE criado < ?").bind(Date.now() - FLUXO_VALIDO_MS),
      this.env.DB.prepare("INSERT INTO diretorio_fluxos (nonce, medico_id, tipo, verifier, criado) VALUES (?,?,?,?,?)").bind(nonce, this.medicoId, tipo, verifier ?? null, Date.now()),
    ]);
    return nonce;
  }
  /** Usa e apaga a entrada em andamento (uso único). */
  private async consumirFluxo(nonce: string, tipo: "sncr" | "psc") {
    const f = await this.env.DB.prepare("DELETE FROM diretorio_fluxos WHERE nonce = ? AND medico_id = ? AND tipo = ? AND criado >= ? RETURNING verifier")
      .bind(nonce, this.medicoId, tipo, Date.now() - FLUXO_VALIDO_MS).first<{ verifier: string | null }>();
    return f;
  }

  private async esperar(documento_id: string, motivo: "sncr" | "assinatura") {
    await this.env.DB.prepare("INSERT OR IGNORE INTO diretorio_esperando (medico_id, documento_id, motivo) VALUES (?,?,?)").bind(this.medicoId, documento_id, motivo).run();
  }
  private async esperando(motivo: "sncr" | "assinatura") {
    return (await this.env.DB.prepare("SELECT documento_id FROM diretorio_esperando WHERE medico_id = ? AND motivo = ?").bind(this.medicoId, motivo).all<{ documento_id: string }>()).results.map((r) => r.documento_id);
  }
  /** Solta os documentos que esperavam: cada fluxo de emissão recebe o evento e continua. */
  private async liberar(motivo: "sncr" | "assinatura") {
    const ids = (await this.env.DB.prepare("DELETE FROM diretorio_esperando WHERE medico_id = ? AND motivo = ? RETURNING documento_id").bind(this.medicoId, motivo).all<{ documento_id: string }>()).results.map((r) => r.documento_id);
    for (const id of ids) await (await this.env.EMISSAO.get(id)).sendEvent({ type: motivo, payload: {} }).catch(() => undefined);
    return ids;
  }

  // ---------- pedido ----------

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
        ...(doConsultorio ?? {}), nome: doConsultorio?.nome ?? linha?.nome ?? pedPac.nome!,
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
      if (r.registro.substitui) {
        const s = await conferirSubstituicao(this.env, this.medicoId, linha.id, r.registro.substitui);
        if ("id" in s) await this.env.DB.prepare("UPDATE documentos SET substitui_id = ? WHERE id = ?").bind(s.id, doc.id).run();
        else recusas.push(s);
      }
      if (recusas.length) { await gravarRecusas(this.env.DB, doc.id, recusas); continue; }
      await this.env.EMISSAO.create({ id: doc.id, params: { documento_id: doc.id, medico_id: this.medicoId } });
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
    const nonce = await this.novoFluxo("sncr");
    return urlLogin(this.env.SNCR_BASE, `${this.env.SNCR_RETORNO_BASE || this.env.BASE_URL}/entrar/sncr/${encodeURIComponent(this.medicoId)}/${nonce}`);
  }

  async concluirSncr(nonce: string, session_id: string) {
    if (!(await this.consumirFluxo(nonce, "sncr"))) throw new Error("pedido de entrada desconhecido ou expirado");
    const t = await trocarSessao(this.env.SNCR_BASE, session_id);
    const chave = await this.segredo();
    await this.gravar({ sncr_cifrado: await cifrar(chave, t.access_token), sncr_expira_em: t.expira_em, sncr_renovacao: t.refresh_token ? await cifrar(chave, t.refresh_token) : null });
    await this.env.OAUTH_KV.put(`sncr-token-campos:${this.medicoId}`, JSON.stringify({ em: new Date().toISOString(), campos: t.campos }), { expirationTtl: 90 * 86400 });
    // O acesso do SNCR vence em minutos e não se renova: cada entrada já enche o estoque para muito tempo.
    // RCE e RET vêm em blocos de 1.000 por pedido; notificações em lotes de 10 por tipo,
    // primeiro os tipos que têm documento esperando.
    const tiposEsperando = new Set<string>();
    for (const id of await this.esperando("sncr")) {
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
      await tentar(tipo); // o limite de 50 por dia é por tipo (RDC 1.000/2025): um tipo não impede o outro
    }
    const depois = await saldo(this.env.DB, this.medicoId);
    await this.env.OAUTH_KV.put(`sncr-ultimo:${this.medicoId}`, JSON.stringify({ em: new Date().toISOString(), erros, saldo: depois }), { expirationTtl: 90 * 86400 });
    await this.liberar("sncr");
    return { ok: true, saldo: depois, valida_ate: new Date(t.expira_em).toISOString(), erros };
  }

  /** Acesso do SNCR em vigor; renova pelo refresh_token quando o SNCR deu um. */
  private async tokenSncr(): Promise<string | null> {
    const l = await this.linha();
    const atual = await this.abrir(l.sncr_cifrado, l.sncr_expira_em);
    if (atual || !l.sncr_renovacao) return atual;
    try {
      const chave = await this.segredo();
      const n = await renovar(this.env.SNCR_TOKEN_URL, await decifrar(chave, l.sncr_renovacao));
      await this.gravar({ sncr_cifrado: await cifrar(chave, n.access_token), sncr_expira_em: n.expira_em, sncr_renovacao: n.refresh_token ? await cifrar(chave, n.refresh_token) : l.sncr_renovacao });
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
        quantidade: tipo === "RCE" || tipo === "RET" ? undefined : LOTE_NOTIFICACAO,
      });
      await receberLote(this.env.DB, this.medicoId, tipo, numeros);
      return numeros.length > 0;
    } catch (e) {
      if (e instanceof SessaoExpirada) { await this.gravar({ sncr_cifrado: null, sncr_expira_em: null }); return false; }
      throw e;
    }
  }

  /** Diagnóstico: GET nos caminhos dados com a autorização do SNCR em vigor (não pede número). */
  async sondarSncr(caminhos: string[]) {
    const l = await this.linha();
    const token = await this.abrir(l.sncr_cifrado, l.sncr_expira_em);
    if (!token) return { erro: "sem autorização do SNCR em vigor" };
    const out: Record<string, string> = {};
    for (const c of caminhos.slice(0, 30)) {
      const r = await fetch(`${this.env.SNCR_BASE.replace(/\/api\/v1$/, "")}${c}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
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

  /** Reserva o número SNCR do documento; se não houver estoque nem acesso, devolve o link para o médico entrar. */
  async reservarNumero(documento_id: string, tipo: TipoDocumento): Promise<{ numero: string } | Pendencia> {
    if (!SNCR_TIPOS.has(tipo)) throw new Error(`${tipo} não usa numeração SNCR`);
    let numero = await reservar(this.env.DB, this.medicoId, tipo, documento_id);
    if (!numero && (await this.repor(tipo))) numero = await reservar(this.env.DB, this.medicoId, tipo, documento_id);
    if (numero) {
      if (await precisaRepor(this.env.DB, this.medicoId, tipo)) {
        const aviso = this.avisarEstoqueBaixo(tipo).catch(() => undefined);
        if (this.waitUntil) this.waitUntil(aviso); else await aviso;
      }
      return { numero };
    }
    await this.esperar(documento_id, "sncr");
    return { precisa: "sncr", url: await this.entrarSncr() };
  }

  // ---------- Assinatura (PSC) ----------

  async abrirSessaoAssinatura(escopo: "signature_session" | "single_signature" = "signature_session"): Promise<string> {
    if (!this.env.PSC_BASE || !this.env.PSC_CLIENT_ID) return "";
    const medico = (await obterMedico(this.env.DB, this.medicoId))!;
    const { verifier, challenge } = await pkce();
    const state = await this.novoFluxo("psc", verifier);
    return urlAutorizacao(this.env.PSC_BASE, {
      client_id: this.env.PSC_CLIENT_ID, redirect_uri: `${this.env.BASE_URL}/autorizar`, state: `${this.medicoId}.${state}`,
      challenge, escopo, cpf: medico.cpf, lifetime: escopo === "signature_session" ? 43200 : undefined, psc: this.env.PSC_NOME || undefined,
    });
  }

  async concluirAssinatura(state: string, code: string) {
    const f = await this.consumirFluxo(state, "psc");
    if (!f?.verifier) throw new Error("autorização desconhecida ou expirada");
    const t = await trocarCodigo(this.env.PSC_BASE, {
      client_id: this.env.PSC_CLIENT_ID, client_secret: this.env.PSC_CLIENT_SECRET, code, redirect_uri: `${this.env.BASE_URL}/autorizar`, verifier: f.verifier, psc: this.env.PSC_NOME || undefined,
    });
    await this.gravar({ psc_cifrado: await cifrar(await this.segredo(), t.access_token), psc_expira_em: t.expira_em });
    await this.liberar("assinatura");
    return { ok: true, valida_ate: new Date(t.expira_em).toISOString() };
  }

  // ---------- Certificado A1 ----------

  /** Instala o A1 enviado pelo médico. A senha só serve para abrir o arquivo aqui e não é guardada. */
  async instalarA1(p12Base64: string, senha: string) {
    const medico = (await obterMedico(this.env.DB, this.medicoId))!;
    const { lerP12 } = await import("../assinatura/a1");
    const a = lerP12(Uint8Array.from(atob(p12Base64), (c) => c.charCodeAt(0)), senha);
    if (!a.titular.cpf || a.titular.cpf !== medico.cpf.replace(/\D/g, ""))
      throw new Error(`O certificado não está no CPF deste médico${a.titular.tipo === "e-CNPJ" ? " (como responsável pela empresa)" : ""}.`);
    if (new Date(a.titular.valido_ate).getTime() < Date.now()) throw new Error("O certificado está vencido.");
    await this.gravar({ a1_cifrado: await cifrar(await this.segredo(), JSON.stringify({ pkcs8: a.pkcs8, cadeia: a.cadeia })), a1_titular_json: JSON.stringify(a.titular) });
    // Documentos que esperavam assinatura seguem agora.
    await this.liberar("assinatura");
    return a.titular;
  }

  async removerA1() {
    await this.gravar({ a1_cifrado: null, a1_titular_json: null });
    return { ok: true };
  }

  /** Assina o hash do PDF: com o A1 instalado, na hora; senão, com o certificado em nuvem. */
  async assinar(documento_id: string, hashBase64: string, modo: ModoAssinatura = ""): Promise<{ cms: string } | Pendencia> {
    const l = await this.linha();
    const titular = l.a1_titular_json ? (JSON.parse(l.a1_titular_json) as TitularA1) : null;
    if (l.a1_cifrado && titular && new Date(titular.valido_ate).getTime() > Date.now()) {
      const a = JSON.parse(await decifrar(await this.segredo(), l.a1_cifrado)) as { pkcs8: string; cadeia: string[] };
      // A cadeia completa (titular e ACs intermediárias) vai dentro da assinatura, para qualquer validador fechar a cadeia.
      const [{ completarCadeia }, { assinarHash: assinarComA1, POLITICA_PADES_AD_RB }] = await Promise.all([import("../validacao/cadeia"), import("../assinatura/a1")]);
      const cadeia = await completarCadeia(a.cadeia, this.env.OAUTH_KV).catch(() => a.cadeia);
      return { cms: await assinarComA1({ pkcs8: a.pkcs8, cadeia }, hashBase64, new Date(), { politica: modo ? POLITICA_PADES_AD_RB : null }) };
    }
    const token = await this.abrir(l.psc_cifrado, l.psc_expira_em);
    if (token) {
      try {
        const [s] = await assinarHashes(this.env.PSC_BASE, token, [{ id: documento_id, alias: documento_id, hash: hashBase64 }], "CMS", !!this.env.PSC_NOME);
        if (s?.raw_signature) return { cms: s.raw_signature };
      } catch (e) {
        if (!(e instanceof AutorizacaoExpirada)) throw e;
        await this.gravar({ psc_cifrado: null, psc_expira_em: null });
      }
    }
    await this.esperar(documento_id, "assinatura");
    return { precisa: "assinatura", url: await this.abrirSessaoAssinatura() };
  }

  async estado() {
    const l = await this.linha();
    const agora = Date.now();
    const titular = l.a1_titular_json ? (JSON.parse(l.a1_titular_json) as TitularA1) : null;
    const pscAtivo = !!(l.psc_cifrado && (l.psc_expira_em ?? 0) > agora);
    const sncrAtivo = !!(l.sncr_cifrado && (l.sncr_expira_em ?? 0) > agora);
    const contar = async (m: string) => (await this.env.DB.prepare("SELECT count(*) n FROM diretorio_esperando WHERE medico_id = ? AND motivo = ?").bind(this.medicoId, m).first<{ n: number }>())?.n ?? 0;
    return {
      medico: this.medicoId,
      sncr: { sessao_ativa: sncrAtivo, saldo: await saldo(this.env.DB, this.medicoId), valida_ate: sncrAtivo ? new Date(l.sncr_expira_em!).toISOString() : null },
      assinatura: {
        sessao_ativa: pscAtivo || !!(titular && new Date(titular.valido_ate).getTime() > agora),
        valida_ate: titular ? titular.valido_ate : l.psc_expira_em ? new Date(l.psc_expira_em).toISOString() : null,
        certificado_a1: titular ? { tipo: titular.tipo, nome: titular.nome, emissor: titular.emissor, valido_ate: titular.valido_ate } : null,
      },
      esperando: { numeracao: await contar("sncr"), assinatura: await contar("assinatura") },
    };
  }

}

export const novoPedidoChave = () => novoId("chv");
