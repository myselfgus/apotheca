import type { PrescriberAgent } from "./agentes/prescriber";
import { diretorio } from "./diretorio";
import type { Registro } from "./dominio/tipos";
import { getAgentByName } from "agents";
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";
import { icone } from "./acesso/icones";
import { mcpHandler } from "./acesso/mcp";
import { a2a, cartaoAgente } from "./acesso/a2a";
import { autorizar, certificado, retornoAssinatura } from "./acesso/paginas";
import { entrarSncr, paginaSncr, retornoSncr } from "./acesso/sncr";
import { operacoes } from "./acesso/operacoes";
import { arquivoValidador, preflight, validacaoComCodigo, verificacao } from "./entrega";
import { paginaPedido } from "./pagina/rotas";
import { rotasEntradaPaciente } from "./paciente/entrada";

export { PrescriberAgent, PrescriberPaciente } from "./agentes/prescriber";
export { EmissaoWorkflow } from "./workflows/emissao";
export { ApothecaDoPaciente } from "./agentes/apotheca-do-paciente";
export { ApothecaRpc, ApothecaPagina, ApothecaPaciente, ApothecaPacientePagina } from "./acesso/rpc";

const api = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: { medico_id?: string } }) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/a2a")) {
      if (request.method !== "POST") return new Response("método não permitido", { status: 405 });
      return a2a(request, env, ctx.props!.medico_id!);
    }
    return mcpHandler.fetch(request, env, ctx);
  },
};

const site = {
  async fetch(request: Request, env: Env & { OAUTH_PROVIDER: any }) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (p === "/saude") return Response.json({ ok: true });
    // Teste interno do PrescriberAgent, só em simulação (chave em segredo do Worker; sem a chave, não existe).
    if (p === "/interno/prescrever" && request.method === "POST") {
      const chave = (env as unknown as { TESTE_CHAVE?: string }).TESTE_CHAVE;
      if (!chave || request.headers.get("x-teste") !== chave) return new Response("não encontrado", { status: 404 });
      const b = (await request.json()) as { medico_id: string; texto: string; chave?: string; paciente?: { slug?: string; cpf?: string; nome?: string }; simular?: boolean; modelo?: string };
      if ((b as { sondar?: string[] }).sondar) return Response.json(await diretorio(env, b.medico_id).sondarSncr((b as unknown as { sondar: string[] }).sondar));
      // Teste da assinatura pelo diretório do médico: assina um hash de teste (nenhum documento é criado).
      if ((b as { teste_assinatura?: boolean }).teste_assinatura) {
        const h = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`teste ${Date.now()}`)))));
        const r = await diretorio(env, b.medico_id).assinar(`teste-${Date.now()}`, h);
        return Response.json("cms" in r ? { assinou: true, cms_bytes: atob(r.cms).length } : { assinou: false, precisa: r.precisa });
      }
      // Consulta a memória de um perfil (diagnóstico): mostra o erro, se houver.
      const perfilTeste = (b as { teste_memoria_perfil?: string }).teste_memoria_perfil;
      if (perfilTeste && env.MEMORIA) {
        try { const r = await (await env.MEMORIA.getProfile(perfilTeste)).recall("medicamentos prescritos", { responseLength: "short" }); return Response.json({ ok: true, resposta: r.answer, encontrados: r.count }); }
        catch (err) { return Response.json({ ok: false, erro: String((err as Error)?.message ?? err).slice(0, 500), nome: (err as Error)?.name }); }
      }
      // Recomeça a conversa do subagente de um paciente (ex.: depois de testes).
      const limpar = (b as { limpar_conversa?: string }).limpar_conversa;
      if (limpar) return Response.json(await (await getAgentByName<Env, PrescriberAgent>(env.PRESCRIBER, b.medico_id)).limparConversa(limpar));
      // Teste da memória: grava, consulta e apaga um perfil de teste.
      if ((b as { teste_memoria?: boolean }).teste_memoria) {
        if (!env.MEMORIA) return Response.json({ memoria: false });
        const etapas: string[] = [];
        try {
          const p = await env.MEMORIA.getProfile("teste-apotheca"); etapas.push("perfil");
          await p.remember({ content: "Teste do Apotheca: o médico de teste prescreve agomelatina 25 mg à noite." }); etapas.push("remember");
          const r = await p.recall("agomelatina", { responseLength: "short" }); etapas.push("recall");
          await env.MEMORIA.deleteProfile("teste-apotheca"); etapas.push("apagado");
          return Response.json({ memoria: true, etapas, resposta: r.answer, encontrados: r.count });
        } catch (err) {
          return Response.json({ memoria: false, etapas, erro: String((err as Error)?.message ?? err).slice(0, 500) });
        }
      }
      // Prévia do PDF no modelo oficial da Anvisa a partir de um registro de teste (não grava, não numera, não assina).
      const previa = (b as unknown as { previa?: Registro }).previa;
      if (previa) {
        const { chaveModelo, renderizarModeloAnvisa } = await import("./render/modelo-anvisa");
        const m = await env.DOCS.get(chaveModelo(previa.tipo));
        if (!m) return new Response("sem modelo", { status: 404 });
        return new Response(await renderizarModeloAnvisa(previa, env.BASE_URL, new Uint8Array(await m.arrayBuffer())), { headers: { "content-type": "application/pdf" } });
      }
      // Só simulação: por aqui nada é emitido nem assinado.
      return Response.json(await operacoes(env, b.medico_id).prescrever({ ...b, simular: true, origem: "rpc" }));
    }
    if (p === "/.well-known/agent-card.json" || p === "/.well-known/agent.json") return Response.json(cartaoAgente(env), { headers: { "access-control-allow-origin": "*" } });
    if (p === "/authorize") return autorizar(request, env);
    if (p === "/autorizar") return retornoAssinatura(env, url);
    if (p === "/certificado") return certificado(request, env);
    if (p === "/sncr") return paginaSncr(env, url);
    if (p === "/sncr/entrar") return entrarSncr(env, url);
    const sncr = /^\/entrar\/sncr\/([^/]+)\/([0-9a-f-]{36})$/.exec(p);
    if (sncr) return retornoSncr(env, decodeURIComponent(sncr[1]), sncr[2], url);
    const arq = /^\/d\/([A-Z0-9]{6,16})\/arquivo\/([0-9a-f]{32})(?:\.pdf)?$/i.exec(p);
    if (arq) return request.method === "OPTIONS" ? preflight() : arquivoValidador(env, arq[1], arq[2]);
    const v = /^\/d\/([A-Z0-9]{6,16})\/(\d{6})(\/pdf)?\/?$/i.exec(p);
    if (v) return request.method === "OPTIONS" ? preflight() : validacaoComCodigo(env, v[1], v[2], url, request, !!v[3]);
    const d = /^\/d\/([A-Z0-9]{6,16})\/?$/i.exec(p);
    if (d) return request.method === "OPTIONS" ? preflight() : verificacao(env, d[1], url, request);
    return new Response("não encontrado", { status: 404 });
  },
};

let provedor: { base: string; p: OAuthProvider<Env> } | null = null;
function oauth(env: Env) {
  if (provedor?.base !== env.BASE_URL) {
    provedor = {
      base: env.BASE_URL,
      p: new OAuthProvider({
        apiRoute: ["/mcp", "/a2a"],
        apiHandler: api as any,
        defaultHandler: site as any,
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        scopesSupported: ["documentos"],
        accessTokenTTL: 3600,
        resourceMetadata: { resource: env.BASE_URL, resource_name: "Apotheca" },
      } as any),
    };
  }
  return provedor.p;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // Endereço principal é o BASE_URL. Pelo endereço .br ficam só o retorno do SNCR e os documentos (QR já impressos);
    // o resto é redirecionado para o endereço principal.
    const url = new URL(request.url);
    const ic = icone(url.pathname);
    if (ic) return ic;
    const principal = new URL(env.BASE_URL);
    if (url.hostname !== principal.hostname && url.hostname !== "localhost" && !/^\/(entrar\/sncr\/|d\/|saude$)/.test(url.pathname))
      return Response.redirect(`${env.BASE_URL}${url.pathname}${url.search}`, 308);
    // Parte C: raiz de entrada, volta do login único e página direta do paciente.
    // Só / exato, /entrar-paciente e /paciente*; todo o resto segue como antes.
    const entrada = await rotasEntradaPaciente(request, env);
    if (entrada) return entrada;
    // Página própria do pedido (/home), só para o médico com o login do Access.
    const pagina = await paginaPedido(request, env);
    if (pagina) return pagina;
    return oauth(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
