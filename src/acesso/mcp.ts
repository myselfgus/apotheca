import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpHandler } from "agents/mcp";
import { z } from "zod";
import type { Env } from "../env";
import { operacoes } from "./operacoes";
import { MCP_APP_HTML } from "./mcp-app-html";

/** MCP App: a conversa mostra o documento gerado (cartão com o conteúdo, o código de acesso e o botão de abrir). */
const UI = "ui://apotheca/documento.html";
const UI_MIME = "text/html;profile=mcp-app";

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

export function servidor(env: Env, medico_id: string) {
  const op = operacoes(env, medico_id);
  const s = new McpServer({ name: "apotheca", version: "0.1.0" });
  s.registerResource("Documento do Apotheca", UI, { mimeType: UI_MIME, description: "Mostra os documentos emitidos pelo prescrever." }, async () => ({
    contents: [{
      uri: UI, mimeType: UI_MIME, text: MCP_APP_HTML,
      _meta: { ui: { prefersBorder: true, csp: { resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"], connectDomains: [] } } },
    }],
  }));
  s.registerTool("prescrever", {
    description: "Faz a prescrição: recebe o pedido do médico em texto livre (receitas comuns e de controle especial, atestados, declarações, pedidos de exame, encaminhamentos, relatórios, laudos; receita comum, receita de controle especial ou documento em texto livre, com o texto do médico palavra por palavra, para manipulados e o que não está no catálogo) e devolve os documentos emitidos e assinados, com link e código de acesso. O que faltar (apresentação, posologia, dados do paciente) o Apotheca resolve; se algo só o médico pode dar, a resposta diz o quê. Repetir com a mesma chave não emite de novo.",
    inputSchema: {
      texto: z.string().describe("O pedido, como o médico falaria."),
      paciente: z.object({ slug: z.string().optional(), cpf: z.string().optional(), nome: z.string().optional() }).optional(),
      chave: z.string().optional().describe("Identificador do pedido, para repetir sem duplicar."),
    },
    _meta: { ui: { resourceUri: UI }, "ui/resourceUri": UI },
  }, async (a) => {
    const r = await op.prescrever({ ...a, origem: "mcp" });
    return { ...json(r), structuredContent: r as unknown as Record<string, unknown> };
  });
  s.registerTool("cancelar", { description: "Cancela um documento emitido (id ou código). Se já estava assinado, o paciente recebe um e-mail avisando; o campo email diz se saiu (enviado, sem_email ou falhou): conte isso ao médico.", inputSchema: { id: z.string(), motivo: z.string() } }, async (a) => json(await op.cancelar(a)));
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
