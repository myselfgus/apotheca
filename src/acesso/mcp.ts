import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { codeMcpServer } from "@cloudflare/codemode/mcp";
import { DynamicWorkerExecutor } from "@cloudflare/codemode";
import { createMcpHandler } from "agents/mcp";
import { z } from "zod";
import type { Env } from "../env";
import { operacoes } from "./operacoes";
import { TIPOS } from "../dominio/tipos";

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

function servidor(env: Env, medico_id: string) {
  const op = operacoes(env, medico_id);
  const s = new McpServer({ name: "apotheca", version: "0.1.0" });
  const endereco = z.object({ logradouro: z.string(), numero: z.string(), complemento: z.string().optional(), bairro: z.string().optional(), cidade: z.string(), uf: z.string(), cep: z.string().optional() });
  const paciente = z.object({ cpf: z.string().optional(), nome: z.string().optional(), cns: z.string().optional(), nascimento: z.string().optional(), sexo: z.enum(["F", "M"]).optional(), email: z.string().optional(), telefone: z.string().optional(), endereco: endereco.optional() });

  s.registerTool("pedido", {
    description: `Emite documentos médicos a partir do pedido do médico em texto livre (receitas comuns e controladas com numeração SNCR, atestados, declarações, solicitações de exames, encaminhamentos, relatórios, laudos, pareceres). Tipos: ${TIPOS.join(", ")}. Devolve os documentos com estado e recusas ({campo, regra, onde_buscar}). Use a mesma chave para repetir sem duplicar.`,
    inputSchema: { texto: z.string(), chave: z.string().optional(), paciente: paciente.optional() },
  }, async (a) => json(await op.pedido(a)));
  s.registerTool("previa", { description: "Mostra como um pedido seria emitido e o que falta, sem gravar.", inputSchema: { texto: z.string(), paciente_cpf: z.string().optional() } }, async (a) => json(await op.previa(a)));
  s.registerTool("documento", { description: "Estado, registro, eventos e link de verificação de um documento (id ou código).", inputSchema: { id: z.string() } }, async (a) => json(await op.documento(a)));
  s.registerTool("cancelar", { description: "Cancela um documento.", inputSchema: { id: z.string(), motivo: z.string() } }, async (a) => json(await op.cancelar(a)));
  s.registerTool("catalogo", { description: "Busca medicamentos (apresentações e lista da Portaria 344) ou CID-10.", inputSchema: { termo: z.string(), tipo: z.enum(["medicamento", "cid"]).optional() } }, async (a) => json(await op.catalogo(a)));
  s.registerTool("paciente", {
    description: "Grava ou completa os dados de um paciente e retoma os documentos que esperavam esses dados. Devolve também o histórico.",
    inputSchema: { nome: z.string(), cpf: z.string().optional(), cns: z.string().optional(), nascimento: z.string().optional(), sexo: z.enum(["F", "M"]).optional(), email: z.string().optional(), telefone: z.string().optional(), endereco: endereco.optional(), retomar: z.boolean().optional() },
  }, async (a) => json(await op.paciente(a)));
  s.registerTool("numeracao", { description: "Saldo de numeração SNCR e o link para o médico entrar com o gov.br.", inputSchema: {} }, async () => json(await op.numeracao()));
  s.registerTool("sessao", { description: "Estado da autorização de assinatura e o link para o médico autorizar no app do certificado.", inputSchema: {} }, async () => json(await op.sessao()));
  return s;
}

/** /mcp: um servidor por requisição, no escopo do médico do token OAuth, com uma ferramenta de código (Code Mode). */
export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: { medico_id?: string } }) {
    const medico_id = ctx.props?.medico_id;
    if (!medico_id) return new Response("não autorizado", { status: 401 });
    const s = await codeMcpServer({ server: servidor(env, medico_id), executor: new DynamicWorkerExecutor({ loader: env.LOADER, timeout: 120_000 }) });
    return createMcpHandler(s, { route: "/mcp", sessionIdGenerator: undefined, enableJsonResponse: true })(request, env, ctx);
  },
};
