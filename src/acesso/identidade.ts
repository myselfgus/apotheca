/**
 * Quem é o médico: só o Cloudflare Access (aplicação self-hosted no Zero Trust na frente de /authorize e /certificado).
 * Substitui a "chave de acesso" fixa: a prova de identidade é o login do médico no provedor do Access (com o segundo
 * fator que a política exigir). Aqui se confere o JWT que o Access põe no pedido (Cf-Access-Jwt-Assertion): assinatura
 * pelas chaves do time, emissor, validade e o aud da aplicação (ACCESS_AUD, obrigatório). O e-mail do JWT vira o
 * medico_id pela lista MEDICOS_ACCESS ({"email": "CRM-UF-NUMERO"}). Sem JWT válido ou e-mail fora da lista: sem acesso.
 */
import type { Env } from "../env";

const EQUIPE_PADRAO = "https://exemplo.cloudflareaccess.com";
const CHAVES_MS = 10 * 60 * 1000;

type Chave = JsonWebKey & { kid?: string };
let cache: { equipe: string; em: number; chaves: Chave[] } | null = null;

const equipe = (env: Env) => (env.ACCESS_EQUIPE || EQUIPE_PADRAO).replace(/\/+$/, "");

async function chaves(env: Env, forcar = false): Promise<Chave[]> {
  const eq = equipe(env);
  if (!forcar && cache && cache.equipe === eq && Date.now() - cache.em < CHAVES_MS) return cache.chaves;
  const r = await fetch(`${eq}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`certs do Access: ${r.status}`);
  const j = (await r.json()) as { keys?: Chave[] };
  cache = { equipe: eq, em: Date.now(), chaves: j.keys ?? [] };
  return cache.chaves;
}

function b64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** E-mail de quem o Access deixou passar; null sem JWT válido do Access para esta aplicação. */
export async function emailAccess(env: Env, request: Request): Promise<string | null> {
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!jwt || !env.ACCESS_AUD) return null;
  const partes = jwt.split(".");
  if (partes.length !== 3) return null;
  try {
    const cab = JSON.parse(new TextDecoder().decode(b64url(partes[0]!))) as { kid?: string; alg?: string };
    if (cab.alg !== "RS256") return null;
    let jwk = (await chaves(env)).find((k) => k.kid === cab.kid);
    if (!jwk) jwk = (await chaves(env, true)).find((k) => k.kid === cab.kid);
    if (!jwk) return null;
    const chave = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", chave, b64url(partes[2]!), new TextEncoder().encode(`${partes[0]}.${partes[1]}`));
    if (!ok) return null;
    const c = JSON.parse(new TextDecoder().decode(b64url(partes[1]!))) as { iss?: string; exp?: number; nbf?: number; aud?: string | string[]; email?: string };
    const agora = Math.floor(Date.now() / 1000);
    if (c.iss !== equipe(env)) return null;
    if (!c.exp || c.exp < agora - 30) return null;
    if (c.nbf && c.nbf > agora + 30) return null;
    if (!(Array.isArray(c.aud) ? c.aud : [c.aud]).includes(env.ACCESS_AUD)) return null;
    const email = String(c.email ?? "").trim().toLowerCase();
    return email || null;
  } catch (e) {
    console.error("access_jwt", String(e).slice(0, 200));
    return null;
  }
}

/** medico_id de um e-mail pela lista MEDICOS_ACCESS, ou null. */
export function medicoPorEmail(env: Env, email: string | null | undefined): string | null {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e) return null;
  let mapa: Record<string, string> = {};
  try { mapa = JSON.parse(env.MEDICOS_ACCESS || "{}"); } catch { return null; }
  const id = Object.entries(mapa).find(([m]) => m.trim().toLowerCase() === e)?.[1];
  return id || null;
}

/** medico_id de quem entrou pelo Access, ou null. */
export async function medicoDoAccess(env: Env, request: Request): Promise<string | null> {
  return medicoPorEmail(env, await emailAccess(env, request));
}
