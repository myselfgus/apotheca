import type { Env } from "../env";
import { operacoes } from "./operacoes";

export function cartaoAgente(env: Env) {
  return {
    protocolVersion: "1.0",
    name: "Apotheca",
    description: "Emite documentos médicos com validade jurídica no Brasil: receitas comuns e controladas (numeração SNCR/Anvisa), atestados, declarações, solicitações de exames, encaminhamentos, relatórios, laudos e pareceres, com assinatura ICP-Brasil do médico.",
    url: `${env.BASE_URL}/a2a`,
    supportedInterfaces: [{ url: `${env.BASE_URL}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    version: "0.1.0",
    provider: { organization: "Apotheca", url: env.BASE_URL },
    capabilities: { streaming: false, pushNotifications: false },
    securitySchemes: { oauth: { oauth2SecurityScheme: { flows: { authorizationCode: { authorizationUrl: `${env.BASE_URL}/authorize`, tokenUrl: `${env.BASE_URL}/token`, scopes: { documentos: "Emitir e consultar documentos do médico" } } } } } },
    securityRequirements: [{ schemes: { oauth: { list: ["documentos"] } } }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      { id: "pedido", name: "Emitir documentos", description: "Recebe o pedido do médico em texto livre e emite todos os documentos.", tags: ["receita", "atestado", "exames", "laudo"], examples: ["Receita de sertralina 50 mg, 1 cp pela manhã, 60 dias, para Maria Souza CPF 123..."] },
      { id: "documento", name: "Consultar documento", description: "Estado e link de verificação de um documento.", tags: ["consulta"] },
    ],
  };
}

type Parte = { kind?: string; text?: string; data?: unknown; mediaType?: string };
const textoDe = (partes: Parte[]) => partes.map((p) => p.text ?? (p.data ? JSON.stringify(p.data) : "")).filter(Boolean).join("\n");

/** /a2a: JSON-RPC. Aceita SendMessage (1.0) e message/send (0.3). */
export async function a2a(request: Request, env: Env, medico_id: string): Promise<Response> {
  const req = (await request.json()) as { jsonrpc: string; id: unknown; method: string; params?: any };
  const responder = (result: unknown) => Response.json({ jsonrpc: "2.0", id: req.id, result });
  const erro = (code: number, message: string) => Response.json({ jsonrpc: "2.0", id: req.id, error: { code, message } });
  const op = operacoes(env, medico_id);
  try {
    if (req.method === "SendMessage" || req.method === "message/send") {
      const msg = req.params?.message;
      if (!msg?.parts?.length) return erro(-32602, "mensagem sem partes");
      const dados = msg.parts.find((p: Parte) => p.data)?.data as { paciente?: any; chave?: string } | undefined;
      const r = await op.pedido({ texto: textoDe(msg.parts), chave: dados?.chave ?? msg.messageId, paciente: dados?.paciente, origem: "a2a" });
      const pronto = r.documentos.length > 0 && r.documentos.every((d) => d.estado === "entregue" || d.estado === "assinado");
      const recusado = ("recusas" in r && r.recusas?.length) || r.documentos.some((d) => d.recusas.length);
      return responder({
        task: {
          id: r.pedido_id, contextId: msg.contextId ?? r.pedido_id,
          status: { state: pronto ? "TASK_STATE_COMPLETED" : recusado ? "TASK_STATE_INPUT_REQUIRED" : "TASK_STATE_WORKING", timestamp: new Date().toISOString() },
          artifacts: [{ artifactId: r.pedido_id, name: "documentos", parts: [{ data: r, mediaType: "application/json" }] }],
        },
      });
    }
    if (req.method === "GetTask" || req.method === "tasks/get") {
      const pedido_id = req.params?.id ?? req.params?.name?.split("/").pop();
      const ped = await env.DB.prepare("SELECT id FROM pedidos WHERE id = ? AND medico_id = ?").bind(pedido_id, medico_id).first<{ id: string }>();
      if (!ped) return erro(-32001, "tarefa não encontrada");
      const docs = await env.DB.prepare("SELECT id, tipo, estado, codigo, recusas_json FROM documentos WHERE pedido_id = ?").bind(ped.id).all<{ estado: string; recusas_json: string | null }>();
      const pronto = docs.results.length > 0 && docs.results.every((d) => d.estado === "entregue" || d.estado === "assinado");
      return responder({ id: ped.id, contextId: ped.id, status: { state: pronto ? "TASK_STATE_COMPLETED" : docs.results.some((d) => d.recusas_json) ? "TASK_STATE_INPUT_REQUIRED" : "TASK_STATE_WORKING" }, artifacts: [{ artifactId: ped.id, parts: [{ data: docs.results }] }] });
    }
    return erro(-32601, `método não suportado: ${req.method}`);
  } catch (e) {
    return erro(-32603, e instanceof Error ? e.message : String(e));
  }
}
