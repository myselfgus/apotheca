export interface Env {}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return Response.json({ ok: true, system: "WorkerDeveloper", service: "replace-worker-name" });
  },
} satisfies ExportedHandler<Env>;
