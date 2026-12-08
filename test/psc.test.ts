import { describe, expect, it } from "vitest";
import { corpoAssinatura, lerAssinaturas, urlAutorizacao } from "../src/assinatura/psc";

describe("assinatura em nuvem", () => {
  const h = [{ id: "doc_1", alias: "doc_1", hash: "abc=" }];
  it("pedido ITI usa signature_format CMS", () => {
    expect(corpoAssinatura(h, false)).toEqual({ hashes: h, hash_algorithm: "2.16.840.1.101.3.4.2.1", signature_format: "CMS" });
  });
  it("pedido ao intermediário é CAdES destacada AD-RB em ICP-Brasil", () => {
    const c = corpoAssinatura(h, true) as any;
    expect(c).toMatchObject({ signature_standard: "CADES", signature_policy: "AD-RB", pki_name: "ICP_BR", detached: true });
    expect(c.hashes[0]).toMatchObject({ id: "doc_1", hash: "abc=", hash_algorithm: "2.16.840.1.101.3.4.2.1" });
  });
  it("lê assinaturas nos dois formatos de resposta", () => {
    expect(lerAssinaturas({ signatures: [{ id: "a", raw_signature: "MII" }] })).toEqual([{ id: "a", raw_signature: "MII" }]);
    expect(lerAssinaturas({ signatures: [{ id: "b", signature: "MIJ" }] })).toEqual([{ id: "b", raw_signature: "MIJ" }]);
  });
  it("autorização pelo intermediário leva psc e PKCE", () => {
    const u = new URL(urlAutorizacao("https://cloud.certillion.com/css/restful/application", { client_id: "c", redirect_uri: "https://apotheca.drgustavo.med.br/autorizar", state: "s", challenge: "x", escopo: "signature_session", cpf: "529.982.247-25", lifetime: 43200, psc: "REMOTEID" }));
    expect(u.pathname).toBe("/css/restful/application/oauth/authorize");
    expect(u.searchParams.get("psc")).toBe("REMOTEID");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("login_hint")).toBe("52998224725");
  });
});
