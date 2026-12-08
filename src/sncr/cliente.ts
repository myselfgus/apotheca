// Swagger do treinamento inacessível (403 anti-bot em apigateway.hmg.apps.anvisa.gov.br); documentação consultada: https://www.gov.br/anvisa/pt-br/assuntos/fiscalizacao-e-monitoramento/sistema-nacional-de-receitas-e-prescricoes-sncr (SNCR/Anvisa, RDC 795/2022).
import type { TipoDocumento } from "../dominio/tipos";

/** Erro devolvido pelo gateway do SNCR (resposta fora de 2xx). */
export class SncrErro extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly corpo?: unknown,
  ) {
    super(message);
    this.name = "SncrErro";
  }
}

/** Sessão gov.br vencida: o gateway respondeu 401; é preciso novo login. */
export class SessaoExpirada extends SncrErro {
  constructor(corpo?: unknown) {
    super("Sessão gov.br expirada no SNCR (401); novo login necessário.", 401, corpo);
    this.name = "SessaoExpirada";
  }
}

/** client_url recusado pelo Apotheca: o SNCR só aceita endereço terminado em .br. */
export class ClientUrlInvalida extends Error {
  constructor(clientUrl: string) {
    super(`client_url precisa terminar em .br: ${clientUrl}`);
    this.name = "ClientUrlInvalida";
  }
}

// Caminho de emissão de cada tipo no SNCR. Único exemplo documentado publicamente:
// POST /api/v1/receita-branca/ com corpo {conselho, tipo, documento, uf, cnpj} (spec, linhas 30–34);
// os demais seguem o padrão de nome do modelo de receita e estão centralizados aqui.
const CAMINHO_POR_TIPO: Partial<Record<TipoDocumento, string>> = {
  NRA: "receita-amarela",
  NRB: "receita-azul",
  NRB2: "receita-azul2",
  NRR: "receita-retinoide",
  NRT: "receita-talidomida",
  RCE: "receita-branca",
  RET: "receita-antimicrobiano",
};

// RCE e RET sempre levam o CNPJ da mantenedora (restrição global).
const TIPOS_COM_CNPJ: readonly TipoDocumento[] = ["RCE", "RET"];

export interface PedidoLote {
  tipo: TipoDocumento;
  conselho: string;
  uf: string;
  documento: string;
  cnpj?: string;
  quantidade?: number;
}

function juntar(base: string, caminho: string): string {
  return `${base.replace(/\/+$/, "")}/${caminho.replace(/^\/+/, "")}`;
}

/** URL que o médico abre para entrar no gov.br: o SNCR responde com o redirect de login e, no retorno, o client_url recebe a session_id. */
export function urlLogin(base: string, clientUrl: string): string {
  if (!/\.br$/i.test(clientUrl)) throw new ClientUrlInvalida(clientUrl);
  return `${juntar(base, "auth/login")}?client_url=${encodeURIComponent(clientUrl)}`;
}

/** Lê qualquer corpo de erro do gateway de forma consistente e lança o erro correspondente. */
async function lancar(resposta: Response): Promise<never> {
  const texto = await resposta.text().catch(() => "");
  let corpo: unknown = texto;
  try {
    corpo = JSON.parse(texto);
  } catch {
    // corpo não é JSON; mantém o texto como detalhe
  }
  if (resposta.status === 401) throw new SessaoExpirada(corpo);
  throw new SncrErro(mensagem(corpo, resposta.status), resposta.status, corpo);
}

function mensagem(corpo: unknown, status: number): string {
  if (corpo && typeof corpo === "object") {
    const c = corpo as Record<string, unknown>;
    for (const chave of ["message", "mensagem", "detail", "erro", "error_description"]) {
      const v = c[chave];
      if (typeof v === "string" && v.trim() !== "") return v;
    }
  }
  return `SNCR respondeu ${status}.`;
}

async function corpoJson(resposta: Response): Promise<Record<string, unknown>> {
  const corpo = await resposta.json().catch(() => null);
  if (!corpo || typeof corpo !== "object") {
    throw new SncrErro("Resposta do SNCR sem corpo JSON válido.", resposta.status, corpo);
  }
  return corpo as Record<string, unknown>;
}

/** Troca a session_id (uso único) de um login gov.br pelo access_token (JWT com exp). */
export async function trocarSessao(base: string, sessionId: string): Promise<{ token: string; exp: number }> {
  const resposta = await fetch(`${juntar(base, "auth/token")}?session_id=${encodeURIComponent(sessionId)}`);
  if (!resposta.ok) await lancar(resposta);
  const corpo = await corpoJson(resposta);
  const token =
    typeof corpo.access_token === "string" && corpo.access_token !== ""
      ? corpo.access_token
      : typeof corpo.token === "string" && corpo.token !== ""
        ? corpo.token
        : undefined;
  if (!token) throw new SncrErro("Resposta do SNCR sem access_token.", resposta.status, corpo);
  const exp =
    expDoJwt(token) ??
    (typeof corpo.expires_in === "number" ? Math.floor(Date.now() / 1000) + corpo.expires_in : undefined);
  if (exp === undefined) throw new SncrErro("Resposta do SNCR sem expiração de sessão.", resposta.status, corpo);
  return { token, exp };
}

function expDoJwt(token: string): number | undefined {
  try {
    const parte = token.split(".")[1];
    if (!parte) return undefined;
    const b64 = parte.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))) as { exp?: unknown };
    return typeof claims.exp === "number" ? claims.exp : undefined;
  } catch {
    return undefined;
  }
}

function numerosDe(corpo: Record<string, unknown>): string[] | undefined {
  for (const chave of ["numeros", "numeros_receita", "receitas"]) {
    const v = corpo[chave];
    if (Array.isArray(v)) return v.map(String);
  }
  return undefined;
}

function saldoDe(corpo: Record<string, unknown>): number | undefined {
  for (const chave of ["saldo", "saldo_restante", "quantidade_restante"]) {
    const v = corpo[chave];
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  }
  return undefined;
}

/** Pede um lote de números do tipo pedido; RCE e RET exigem o CNPJ da mantenedora. */
export async function pedirLote(
  base: string,
  token: string,
  req: PedidoLote,
): Promise<{ numeros: string[]; saldo: number }> {
  const caminho = CAMINHO_POR_TIPO[req.tipo];
  if (!caminho) throw new Error(`Tipo ${req.tipo} não tem numeração no SNCR.`);
  if (TIPOS_COM_CNPJ.includes(req.tipo) && !req.cnpj) {
    throw new Error(`CNPJ da mantenedora é obrigatório para ${req.tipo}.`);
  }
  const corpo: Record<string, unknown> = {
    conselho: req.conselho,
    tipo: req.tipo,
    documento: req.documento,
    uf: req.uf,
  };
  if (req.cnpj) corpo.cnpj = req.cnpj;
  if (req.quantidade !== undefined) corpo.quantidade = req.quantidade;
  const resposta = await fetch(`${juntar(base, caminho)}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) await lancar(resposta);
  const json = await corpoJson(resposta);
  const numeros = numerosDe(json);
  const saldo = saldoDe(json);
  if (numeros === undefined && saldo === undefined) {
    throw new SncrErro("Resposta do SNCR sem números nem saldo.", resposta.status, json);
  }
  return { numeros: numeros ?? [], saldo: saldo ?? 0 };
}
