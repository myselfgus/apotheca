import { describe, expect, it, beforeAll } from "vitest";
import forge from "node-forge";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { assinarHash, lerP12, POLITICA_PADES_AD_RB } from "../src/assinatura/a1";
import { embutirAssinatura, prepararPdf } from "../src/assinatura/pades";
import { renderizar } from "../src/render";
import { conferirPdf } from "../src/validacao";
import { registro } from "./apoio";

const binStr = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return s; };
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** SubjectAltName com os otherName ICP-Brasil. */
function sanIcp(campos: Record<string, string>) {
  const nomes = Object.entries(campos).map(([oid, valor]) =>
    new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: [
      new asn1js.ObjectIdentifier({ value: oid }),
      new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 0 }, value: [new asn1js.OctetString({ valueHex: new TextEncoder().encode(valor) })] }),
    ] }));
  return binStr(new Uint8Array(new asn1js.Sequence({ value: nomes }).toBER(false)));
}

function p12Teste(campos: Record<string, string>, senha: string, cn: string) {
  const chaves = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = "0a1b2c";
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  cert.setSubject([{ name: "commonName", value: cn }]);
  cert.setIssuer([{ name: "commonName", value: "AC Teste" }]);
  cert.setExtensions([{ id: "2.5.29.17", value: sanIcp(campos) }]);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const asn = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], senha, { algorithm: "3des" });
  return Uint8Array.from(forge.asn1.toDer(asn).getBytes(), (c) => c.charCodeAt(0));
}

describe("certificado A1", () => {
  let ecpf: Uint8Array, ecnpj: Uint8Array;
  beforeAll(() => {
    ecpf = p12Teste({ "2.16.76.1.3.1": "25111989" + "52998224725" + "00000000000" + "000000000000000" }, "senha-teste", "MEDICO TESTE:52998224725");
    ecnpj = p12Teste({ "2.16.76.1.3.3": "54252646000195", "2.16.76.1.3.2": "MEDICO TESTE", "2.16.76.1.3.4": "25111989" + "52998224725" + "00000000000" }, "senha-teste", "EMPRESA TESTE LTDA:54252646000195");
  });

  it("senha errada é recusada com mensagem clara", () => {
    expect(() => lerP12(ecpf, "errada")).toThrow(/confira a senha/);
  });
  it("lê e-CPF com o CPF do titular", () => {
    const a = lerP12(ecpf, "senha-teste");
    expect(a.titular).toMatchObject({ tipo: "e-CPF", cpf: "52998224725", cnpj: null, nome: "MEDICO TESTE" });
    expect(a.cadeia.length).toBe(1);
  });
  it("lê e-CNPJ com o CPF do responsável e o CNPJ", () => {
    const a = lerP12(ecnpj, "senha-teste");
    expect(a.titular).toMatchObject({ tipo: "e-CNPJ", cpf: "52998224725", cnpj: "54252646000195" });
  });
  it("assina e a assinatura CMS confere com o conteúdo", async () => {
    const a = lerP12(ecpf, "senha-teste");
    const dados = new TextEncoder().encode("conteúdo assinado");
    const hash = btoa(binStr(new Uint8Array(await crypto.subtle.digest("SHA-256", dados))));
    const cms = await assinarHash(a, hash);
    const ci = pkijs.ContentInfo.fromBER(deb64(cms));
    const sd = new pkijs.SignedData({ schema: ci.content });
    expect(await sd.verify({ signer: 0, data: dados.buffer as ArrayBuffer, checkChain: false })).toBe(true);
    const outro = new TextEncoder().encode("conteúdo alterado");
    expect(await sd.verify({ signer: 0, data: outro.buffer as ArrayBuffer, checkChain: false }).catch(() => false)).toBe(false);
    const oids = sd.signerInfos[0].signedAttrs!.attributes.map((x) => x.type);
    expect(oids).toEqual(expect.arrayContaining(["1.2.840.113549.1.9.3", "1.2.840.113549.1.9.4", "1.2.840.113549.1.9.5", "1.2.840.113549.1.9.16.2.47"]));
  });
  it("com a política AD-RB, leva o atributo sigPolicyId com OID, hash e URL da política", async () => {
    const a = lerP12(ecpf, "senha-teste");
    const dados = new TextEncoder().encode("x");
    const hash = btoa(binStr(new Uint8Array(await crypto.subtle.digest("SHA-256", dados))));
    const sd = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(deb64(await assinarHash(a, hash, new Date(), { politica: POLITICA_PADES_AD_RB }))).content });
    expect(await sd.verify({ signer: 0, data: dados.buffer as ArrayBuffer, checkChain: false })).toBe(true);
    const pol = sd.signerInfos[0].signedAttrs!.attributes.find((x) => x.type === "1.2.840.113549.1.9.16.2.15")!;
    const seq = pol.values[0] as asn1js.Sequence;
    expect((seq.valueBlock.value[0] as asn1js.ObjectIdentifier).valueBlock.toString()).toBe("2.16.76.1.7.1.11.1.1");
    const hashPol = ((seq.valueBlock.value[1] as asn1js.Sequence).valueBlock.value[1] as asn1js.OctetString).valueBlock.valueHexView;
    expect([...hashPol].map((b) => b.toString(16).padStart(2, "0")).join("")).toBe(POLITICA_PADES_AD_RB.hashSha256);
  });
  it("a conferência do Apotheca reconhece integridade e assinatura, recusa cadeia fora da ICP-Brasil e detecta alteração", async () => {
    const a = lerP12(ecpf, "senha-teste");
    const pdf = await renderizar(registro({ tipo: "LAUDO", texto: "Laudo de teste." }), "https://x.med.br");
    const p = await prepararPdf(pdf, { nome: "Médico Teste", motivo: "teste" });
    const final = embutirAssinatura(p, await assinarHash(a, p.hashBase64));
    const c = await conferirPdf(final);
    expect(c.etapas.map((x) => [x.nome, x.ok])).toEqual([
      ["Arquivo sem alteração depois da assinatura", true], ["Assinatura digital confere", true], ["Certificado ICP-Brasil", false],
    ]);
    expect(c.signatario).toMatchObject({ tipo: "e-CPF", cpf_mascarado: "***.982.247-**" });
    const alterado = final.slice(); alterado[200] ^= 1;
    expect((await conferirPdf(alterado)).etapas[0].ok).toBe(false);
  });
  it("assina um PDF de ponta a ponta (PAdES) e a assinatura confere com os intervalos", async () => {
    const a = lerP12(ecpf, "senha-teste");
    const pdf = await renderizar(registro({ tipo: "LAUDO", texto: "Laudo de teste." }), "https://x.med.br");
    const p = await prepararPdf(pdf, { nome: "Médico Teste", motivo: "teste" });
    const final = embutirAssinatura(p, await assinarHash(a, p.hashBase64));
    const [, b, c, d] = p.byteRange;
    const cobertos = new Uint8Array(b + d); cobertos.set(final.subarray(0, b)); cobertos.set(final.subarray(c), b);
    const hex = new TextDecoder("latin1").decode(final.subarray(b + 1, c - 1));
    const der = Uint8Array.from(hex.match(/../g)!.map((x) => parseInt(x, 16)));
    const lido = asn1js.fromBER(der);
    const sd = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: lido.result }).content });
    expect(await sd.verify({ signer: 0, data: cobertos.buffer as ArrayBuffer, checkChain: false })).toBe(true);
  });
});
