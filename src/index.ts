import type { Env } from "./env";

type Rota = (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>;

const rotas: Record<string, Rota> = {
  "GET /saude": () => Response.json({ ok: true }),
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const rota = rotas[`${request.method} ${url.pathname}`];
    if (rota) return rota(request, env, ctx);
    return Response.json({ erro: "rota não encontrada" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
