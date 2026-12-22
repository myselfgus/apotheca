import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { Env } from "../env";
import { diretorio, type Pendencia } from "../diretorio";
import { rastrear } from "../rastreio";
import { CONTROLADOS, type Registro } from "../dominio/tipos";
import { gravarRecusas, gravarRegistro, mudarEstado, obterDocumento } from "../dados/documentos";
import { registrarEvento, sha256Hex } from "../dados/eventos";
import { validar } from "../validador";
import { marcarUsado } from "../sncr/estoque";
import { linkEntrarSncr } from "../acesso/sncr";
import { avisarMedico, enviarAoPaciente, enviarRepm, guardarNaPasta } from "../entrega";
import { avisarReceitaPronta } from "../caixa";

type Params = { documento_id: string; medico_id: string };
const ESPERA = "7 days" as const;
const pendente = (x: unknown): x is Pendencia => !!x && typeof x === "object" && "precisa" in x;
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Um fluxo por documento: validar → numerar → montar → assinar → registrar → entregar. */
export class EmissaoWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(ev: WorkflowEvent<Params>, step: WorkflowStep) {
    const { documento_id, medico_id } = ev.payload;
    const medico = async () => diretorio(this.env, medico_id, (p) => this.ctx.waitUntil(p));
    // Cada passo vira um span "emissao.<passo>" no tracing, com o documento e o médico.
    const passo: WorkflowStep["do"] = ((nome: string, fn: () => Promise<any>) =>
      step.do(nome, () => rastrear(`emissao.${nome.replace(/-\d+$/, "")}`, { documento_id, medico_id, passo: nome }, fn))) as any;

    const tipo = await passo("validar", async () => {
      const d = await obterDocumento(this.env.DB, documento_id);
      if (!d) throw new NonRetryableError("documento não encontrado");
      if (d.medico_id !== medico_id) throw new NonRetryableError("documento de outro médico");
      if (d.estado !== "rascunho") return d.tipo;
      const recusas = validar(JSON.parse(d.registro_json) as Registro, d.tipo);
      if (recusas.length) { await gravarRecusas(this.env.DB, documento_id, recusas); throw new NonRetryableError(`recusas: ${recusas.map((r) => r.campo).join(", ")}`); }
      await mudarEstado(this.env.DB, documento_id, "validado", "apotheca");
      return d.tipo;
    });

    if (CONTROLADOS.includes(tipo)) {
      for (let tentativa = 0; ; tentativa++) {
        const r = await passo(`numerar-${tentativa}`, async () => {
          const d = (await obterDocumento(this.env.DB, documento_id))!;
          if (d.numero_sncr) return { numero: d.numero_sncr };
          const bruto = await (await medico()).reservarNumero(documento_id, tipo);
          const res: Pendencia | { numero: string } = pendente(bruto) ? { precisa: bruto.precisa, url: bruto.url } : { numero: (bruto as { numero: string }).numero };
          if (pendente(res)) {
            if (d.estado === "validado") await mudarEstado(this.env.DB, documento_id, "aguardando_numeracao", "apotheca");
            if (tentativa === 0) await avisarMedico(this.env, medico_id, "sncr", await linkEntrarSncr(this.env, medico_id)).catch(() => false);
            return res;
          }
          const reg = JSON.parse(d.registro_json) as Registro;
          reg.sncr = { numero: res.numero };
          await this.env.DB.prepare("UPDATE documentos SET numero_sncr = ?, registro_json = ? WHERE id = ?").bind(res.numero, JSON.stringify(reg), documento_id).run();
          await mudarEstado(this.env.DB, documento_id, "numerado", "apotheca", { numero: res.numero });
          return res;
        });
        if (!pendente(r)) break;
        if (tentativa >= 30) throw new NonRetryableError("numeração SNCR não obtida");
        try { await step.waitForEvent(`esperar-sncr-${tentativa}`, { type: "sncr", timeout: ESPERA }); } catch { /* prazo de espera vencido: tenta de novo */ }
      }
    }

    const preparado = await passo("montar", async () => {
      const d = (await obterDocumento(this.env.DB, documento_id))!;
      const reg = JSON.parse(d.registro_json) as Registro;
      const [{ renderizar, renderizarReceitaSimples }, { comporComVias }, { TIPOS_MODELO_ANVISA, chaveModelo, renderizarModeloAnvisa }, { prepararPdf }, { filtroDoModo, modoAssinatura }] = await Promise.all([
        import("../render"), import("../render/compor"), import("../render/modelo-anvisa"), import("../assinatura/pades"), import("../assinatura/a1"),
      ]);
      const modelo = TIPOS_MODELO_ANVISA.includes(reg.tipo) ? await this.env.DOCS.get(chaveModelo(reg.tipo)) : null;
      // Controle especial (RCE e notificações): sempre um PDF só — o receituário simples na primeira página e
      // UMA Receita de Controle Especial eletrônica oficial depois (RDC 1.000/2025, art. 10: as duas vias são
      // do papel, então não há duplicação). Compor ANTES da assinatura PAdES, que vale para o arquivo todo.
      const pdf = modelo
        ? await comporComVias(
            await renderizarReceitaSimples(reg, this.env.BASE_URL),
            await renderizarModeloAnvisa(reg, this.env.BASE_URL, new Uint8Array(await modelo.arrayBuffer())),
            // Notificação de receita (A, B, B2): uma folha só, sem rótulo de via. As duas vias são só da RCE.
            ["NRA", "NRB", "NRB2"].includes(reg.tipo) ? [{ rotulo: "" }] : undefined,
          )
        : await renderizar(reg, this.env.BASE_URL);
      const modo = await modoAssinatura(this.env.OAUTH_KV);
      const p = await prepararPdf(pdf, { nome: reg.prescritor.nome, motivo: `Emissão de ${reg.tipo}`, local: reg.prescritor.local.endereco, filtro: filtroDoModo(modo) });
      const chave = `pre/${documento_id}.pdf`;
      await this.env.DOCS.put(chave, p.pdf);
      if (d.estado === "validado" || d.estado === "numerado") await mudarEstado(this.env.DB, documento_id, "aguardando_assinatura", "apotheca", { hash: p.hashBase64 });
      return { chave, byteRange: p.byteRange, hashBase64: p.hashBase64, modo };
    });

    let cms = "";
    for (let tentativa = 0; ; tentativa++) {
      const r = await passo(`assinar-${tentativa}`, async () => {
        const bruto = await (await medico()).assinar(documento_id, preparado.hashBase64, preparado.modo ?? "");
        const res: Pendencia | { cms: string } = pendente(bruto) ? { precisa: bruto.precisa, url: bruto.url } : { cms: (bruto as { cms: string }).cms };
        if (pendente(res) && res.url && tentativa === 0) await avisarMedico(this.env, medico_id, "assinatura", res.url).catch(() => false);
        return res;
      });
      if (!pendente(r)) { cms = r.cms; break; }
      if (tentativa >= 30) throw new NonRetryableError("assinatura não autorizada");
      try { await step.waitForEvent(`esperar-assinatura-${tentativa}`, { type: "assinatura", timeout: ESPERA }); } catch { /* prazo de espera vencido: tenta de novo */ }
    }

    await passo("registrar", async () => {
      const obj = await this.env.DOCS.get(preparado.chave);
      if (!obj) throw new Error("PDF preparado sumiu");
      const { embutirAssinatura } = await import("../assinatura/pades");
      const final = embutirAssinatura({ pdf: new Uint8Array(await obj.arrayBuffer()), byteRange: preparado.byteRange as [number, number, number, number], hashBase64: preparado.hashBase64 }, cms);
      const d = (await obterDocumento(this.env.DB, documento_id))!;
      const chave = `docs/${d.medico_id}/${documento_id}.pdf`;
      await this.env.DOCS.put(chave, final, { httpMetadata: { contentType: "application/pdf" } });
      const reg = JSON.parse(d.registro_json) as Registro;
      reg.assinatura = { tipo: "qualificada", hash_sha256: await sha256Hex(final) };
      await gravarRegistro(this.env.DB, documento_id, reg);
      await this.env.DB.prepare("UPDATE documentos SET pdf_key = ? WHERE id = ?").bind(chave, documento_id).run();
      if (d.numero_sncr) await marcarUsado(this.env.DB, d.tipo, d.numero_sncr);
      if (d.estado === "aguardando_assinatura") await mudarEstado(this.env.DB, documento_id, "assinado", d.medico_id, { pdf_sha256: reg.assinatura.hash_sha256 });
      await this.env.DOCS.delete(preparado.chave);
      return chave;
    });

    await passo("entregar", async () => {
      const r = await enviarAoPaciente(this.env, documento_id);
      await this.env.DB.prepare("INSERT INTO entregas (id, documento_id, canal, destino, resultado) VALUES (?,?,?,?,?)")
        .bind(`ent_${crypto.randomUUID().replace(/-/g, "")}`, documento_id, r.canal, r.destino ?? null, r.resultado).run();
      const rnds = await enviarRepm(this.env, documento_id);
      const pasta = await guardarNaPasta(this.env, documento_id).catch((e) => `erro: ${String(e).slice(0, 200)}`);
      await registrarEvento(this.env.DB, { documento_id, quem: "apotheca", tipo: "entrega", dados: { ...r, rnds, pasta } });
      const d = (await obterDocumento(this.env.DB, documento_id))!;
      if (d.estado === "assinado") await mudarEstado(this.env.DB, documento_id, "entregue", "apotheca", { canal: r.canal, resultado: r.resultado });
      return r;
    });

    // Correção: o documento novo já foi entregue, então o antigo sai (entregue → substituído; só assinado → cancelado).
    await passo("substituir", async () => {
      const d = (await obterDocumento(this.env.DB, documento_id))!;
      if (!d.substitui_id) return null;
      const antigo = await obterDocumento(this.env.DB, d.substitui_id);
      if (!antigo || antigo.medico_id !== medico_id || antigo.paciente_id !== d.paciente_id) return null;
      const dados = { substituido_por: d.codigo, documento_novo: d.id };
      if (antigo.estado === "entregue") await mudarEstado(this.env.DB, antigo.id, "substituido", medico_id, dados);
      else if (antigo.estado === "assinado") await mudarEstado(this.env.DB, antigo.id, "cancelado", medico_id, { ...dados, motivo: "substituído" });
      return { antigo: antigo.codigo };
    });

    // Parte E: assunto "Receita pronta" na caixa do paciente. Passo próprio, depois da entrega:
    // se a caixa falhar, o workflow tenta de novo aqui sem desfazer nem atrasar a receita já entregue.
    try {
      const aviso = await step.do("caixa", { retries: { limit: 5, delay: "1 minute", backoff: "exponential" }, timeout: "2 minutes" },
        () => rastrear("emissao.caixa", { documento_id, medico_id, passo: "caixa" }, () => avisarReceitaPronta(this.env, documento_id)));
      if (aviso.avisado)
        await registrarEvento(this.env.DB, { documento_id, quem: "apotheca", tipo: "caixa:receita_pronta", dados: { assunto_id: aviso.assunto_id } }).catch(() => {});
    } catch (e) {
      await registrarEvento(this.env.DB, { documento_id, quem: "apotheca", tipo: "caixa:falha", dados: { erro: String(e).slice(0, 200) } }).catch(() => {});
    }
  }
}
export { b64, deb64 };
