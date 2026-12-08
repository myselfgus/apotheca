import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpHandler } from "agents/mcp";
import { z } from "zod";
import type { Env } from "../env";
import { operacoes } from "./operacoes";

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

function servidor(env: Env, medico_id: string) {
  const op = operacoes(env, medico_id);
  const s = new McpServer({ name: "apotheca", version: "0.1.0" });
  s.registerTool("prescrever", {
    description: "Faz a prescrição: recebe o pedido do médico em texto livre (receitas comuns e de controle especial, atestados, declarações, pedidos de exame, encaminhamentos, relatórios, laudos) e devolve os documentos emitidos e assinados, com link e código de acesso. O que faltar (apresentação, posologia, dados do paciente) o Apotheca resolve; se algo só o médico pode dar, a resposta diz o quê. Repetir com a mesma chave não emite de novo.",
    inputSchema: {
      texto: z.string().describe("O pedido, como o médico falaria."),
      paciente: z.object({ slug: z.string().optional(), cpf: z.string().optional(), nome: z.string().optional() }).optional(),
      chave: z.string().optional().describe("Identificador do pedido, para repetir sem duplicar."),
    },
  }, async (a) => json(await op.prescrever({ ...a, origem: "mcp" })));
  s.registerTool("sncr", { description: "Numeração do SNCR (Anvisa): se a sessão do médico está ativa, números disponíveis, documentos esperando e o link da página onde o médico entra com o gov.br.", inputSchema: {} }, async () => json(await op.numeracao()));
  s.registerTool("cancelar", { description: "Cancela um documento emitido (id ou código).", inputSchema: { id: z.string(), motivo: z.string() } }, async (a) => json(await op.cancelar(a)));
  return s;
}

/** /mcp: um servidor por requisição, no escopo do médico do token OAuth. */
export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: { medico_id?: string } }) {
    const medico_id = ctx.props?.medico_id;
    if (!medico_id) return new Response("não autorizado", { status: 401 });
    return createMcpHandler(servidor(env, medico_id), { route: "/mcp", sessionIdGenerator: undefined, enableJsonResponse: true })(request, env, ctx);
  },
};
