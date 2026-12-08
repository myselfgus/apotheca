/** API de PSC (IN ITI 07/2019): OAuth 2.0 com PKCE S256 e assinatura de hashes. A autorização acontece no app do certificado do médico. */
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export type Escopo = "single_signature" | "multi_signature" | "signature_session";

export function urlAutorizacao(base: string, p: { client_id: string; redirect_uri: string; state: string; challenge: string; escopo: Escopo; cpf?: string; lifetime?: number }) {
  const u = new URL(`${base}/oauth/authorize`);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", p.client_id);
  u.searchParams.set("redirect_uri", p.redirect_uri);
  u.searchParams.set("scope", p.escopo);
  u.searchParams.set("state", p.state);
  u.searchParams.set("code_challenge", p.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (p.cpf) u.searchParams.set("login_hint", p.cpf.replace(/\D/g, ""));
  if (p.lifetime) u.searchParams.set("lifetime", String(p.lifetime));
  return u.toString();
}

export interface TokenPsc { access_token: string; expira_em: number; escopo: string; authorized_identification?: string }

export async function trocarCodigo(base: string, p: { client_id: string; client_secret?: string; code: string; redirect_uri: string; verifier: string }): Promise<TokenPsc> {
  const corpo = new URLSearchParams({ grant_type: "authorization_code", client_id: p.client_id, code: p.code, redirect_uri: p.redirect_uri, code_verifier: p.verifier });
  if (p.client_secret) corpo.set("client_secret", p.client_secret);
  const r = await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: corpo });
  if (!r.ok) throw new Error(`PSC token ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as { access_token: string; expires_in: number; scope: string; authorized_identification?: string };
  return { access_token: j.access_token, expira_em: Date.now() + j.expires_in * 1000, escopo: j.scope, authorized_identification: j.authorized_identification };
}

export class AutorizacaoExpirada extends Error { constructor() { super("autorização de assinatura expirada"); } }

/** Assina hashes SHA-256 (base64). Formato CMS devolve a assinatura CAdES destacada pronta para o PAdES. */
export async function assinarHashes(base: string, token: string, hashes: Array<{ id: string; alias: string; hash: string }>, formato: "CMS" | "RAW" = "CMS") {
  const r = await fetch(`${base}/oauth/signature`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ hashes, hash_algorithm: "2.16.840.1.101.3.4.2.1", signature_format: formato }),
  });
  if (r.status === 401) throw new AutorizacaoExpirada();
  if (!r.ok) throw new Error(`PSC assinatura ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = (await r.json()) as { certificate_alias?: string; signatures: Array<{ id: string; raw_signature: string }> };
  return j.signatures;
}
