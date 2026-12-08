import forge from "node-forge";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";

/** Certificado A1 (PKCS#12) do médico: leitura com a senha digitada por ele e assinatura CAdES destacada para o PAdES. */
pkijs.setEngine("workers", new pkijs.CryptoEngine({ name: "workers", crypto }) as any);

const OID_PF_TITULAR = "2.16.76.1.3.1"; // e-CPF: nascimento(8) + CPF(11) + ...
const OID_PJ_RESPONSAVEL = "2.16.76.1.3.4"; // e-CNPJ: dados do responsável: nascimento(8) + CPF(11) + ...
const OID_PJ_CNPJ = "2.16.76.1.3.3";

export interface TitularA1 {
  tipo: "e-CPF" | "e-CNPJ";
  nome: string;
  cpf: string | null;
  cnpj: string | null;
  emissor: string;
  valido_de: string;
  valido_ate: string;
}
export interface A1Lido { pkcs8: string; cadeia: string[]; titular: TitularA1 }

const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const binParaBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Lê os campos "otherName" ICP-Brasil do SubjectAltName (DER do certificado). */
export function otherNames(certDer: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const cert = pkijs.Certificate.fromBER(certDer);
  const ext = cert.extensions?.find((e) => e.extnID === "2.5.29.17");
  const gn = ext?.parsedValue as pkijs.AltName | undefined;
  for (const n of gn?.altNames ?? []) {
    if (n.type !== 0) continue; // otherName
    const v: any = n.value;
    const oid = v.valueBlock?.value?.[0]?.valueBlock?.toString?.() ?? v.valueBlock?.value?.[0]?.getValue?.();
    const interno = v.valueBlock?.value?.[1]?.valueBlock?.value?.[0];
    let texto = "";
    if (interno?.valueBlock?.valueHexView) texto = new TextDecoder("latin1").decode(interno.valueBlock.valueHexView);
    else if (interno?.valueBlock?.value !== undefined) texto = String(interno.valueBlock.value);
    if (oid) out[oid] = texto;
  }
  return out;
}

/** Abre o PKCS#12 com a senha. A senha não é guardada em lugar nenhum. */
export function lerP12(p12: Uint8Array, senha: string): A1Lido {
  let pfx: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn = forge.asn1.fromDer(forge.util.binary.raw.encode(p12));
    pfx = forge.pkcs12.pkcs12FromAsn1(asn, false, senha);
  } catch {
    throw new Error("Não foi possível abrir o certificado: confira a senha e o arquivo (.pfx ou .p12).");
  }
  const chaves = [
    ...(pfx.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(pfx.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const certs = pfx.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const chave = chaves.find((b) => b.key)?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!chave) throw new Error("O arquivo não tem chave privada.");
  // Certificado do titular: o que tem a mesma chave pública da chave privada.
  const titularBag = certs.find((c) => c.cert && (c.cert.publicKey as forge.pki.rsa.PublicKey).n.equals(chave.n)) ?? certs[0];
  if (!titularBag?.cert) throw new Error("O arquivo não tem o certificado.");
  const der = (c: forge.pki.Certificate) => binParaBytes(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes());
  const certTitular = der(titularBag.cert);
  const cadeia = [certTitular, ...certs.filter((c) => c !== titularBag && c.cert).map((c) => der(c.cert!))];
  const pkcs8 = binParaBytes(forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(chave))).getBytes());

  const on = otherNames(certTitular);
  const cn = titularBag.cert.subject.getField("CN")?.value ?? "";
  const cpfDe = (v?: string) => {
    const d = (v ?? "").replace(/\D/g, "");
    return d.length >= 19 ? d.slice(8, 19) : null;
  };
  const titular: TitularA1 = {
    tipo: on[OID_PJ_CNPJ] ? "e-CNPJ" : "e-CPF",
    nome: String(cn).split(":")[0].trim(),
    cpf: cpfDe(on[OID_PF_TITULAR] ?? on[OID_PJ_RESPONSAVEL]),
    cnpj: on[OID_PJ_CNPJ]?.replace(/\D/g, "").slice(0, 14) || null,
    emissor: String(titularBag.cert.issuer.getField("CN")?.value ?? ""),
    valido_de: titularBag.cert.validity.notBefore.toISOString(),
    valido_ate: titularBag.cert.validity.notAfter.toISOString(),
  };
  return { pkcs8: b64(pkcs8), cadeia: cadeia.map(b64), titular };
}

/**
 * Política de assinatura PAdES AD-RB da ICP-Brasil (DOC-ICP-15.03), vigente até 02/03/2029 na LPA_PAdES.der.
 * O hash é o SHA-256 do arquivo da política publicado pelo ITI.
 */
export const POLITICA_PADES_AD_RB = {
  oid: "2.16.76.1.7.1.11.1.1",
  hashSha256: "95752d26ca974d46675ae7fb787b606a71ea941f26b59f6b6a321f97d63b9cb1",
  uri: "http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RB_v1_1.der",
};
export type Politica = typeof POLITICA_PADES_AD_RB;

/**
 * Formato da assinatura PAdES, escolhido na chave "config:assinatura" do KV (muda sem publicar código):
 * "" (padrão) = CAdES destacada sem política; "ad-rb" = com a política AD-RB; "ad-rb-pbad" = política AD-RB e o
 * Filter/SubFilter PBAD_PAdES/PBAD.PAdES que o arquivo da política pede.
 */
export type ModoAssinatura = "" | "ad-rb" | "ad-rb-pbad";
export async function modoAssinatura(kv: KVNamespace): Promise<ModoAssinatura> {
  const v = (await kv.get("config:assinatura")) ?? "";
  return v === "ad-rb" || v === "ad-rb-pbad" ? v : "";
}
export const filtroDoModo = (m: ModoAssinatura) => (m === "ad-rb-pbad" ? { Filter: "PBAD_PAdES", SubFilter: "PBAD.PAdES" } : undefined);

const hexParaBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

/** Atributo id-aa-ets-sigPolicyId (RFC 5126): OID da política, hash do arquivo da política e a URL dela. */
function atributoPolitica(p: Politica) {
  return new pkijs.Attribute({ type: "1.2.840.113549.1.9.16.2.15", values: [new asn1js.Sequence({ value: [
    new asn1js.ObjectIdentifier({ value: p.oid }),
    new asn1js.Sequence({ value: [
      new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: "2.16.840.1.101.3.4.2.1" })] }),
      new asn1js.OctetString({ valueHex: hexParaBytes(p.hashSha256) }),
    ] }),
    new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [
      new asn1js.ObjectIdentifier({ value: "1.2.840.113549.1.9.16.5.1" }),
      new asn1js.IA5String({ value: p.uri }),
    ] })] }),
  ] })] });
}

/** CAdES-BES destacada sobre um hash SHA-256 já calculado: contentType, signingTime, messageDigest e signingCertificateV2. */
export async function assinarHash(a1: { pkcs8: string; cadeia: string[] }, hashBase64: string, quando = new Date(), o: { politica?: Politica | null; horario?: boolean } = {}): Promise<string> {
  const certs = a1.cadeia.map((c) => pkijs.Certificate.fromBER(deb64(c)));
  const titular = certs[0];
  const chave = await crypto.subtle.importKey("pkcs8", deb64(a1.pkcs8), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const hashCert = new Uint8Array(await crypto.subtle.digest("SHA-256", deb64(a1.cadeia[0])));

  const signingCertV2 = new asn1js.Sequence({ value: [ // SigningCertificateV2
    new asn1js.Sequence({ value: [ // certs
      new asn1js.Sequence({ value: [ // ESSCertIDv2 (SHA-256 é o padrão; algoritmo omitido)
        new asn1js.OctetString({ valueHex: hashCert }),
        new asn1js.Sequence({ value: [ // IssuerSerial
          new asn1js.Sequence({ value: [new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 4 }, value: [titular.issuer.toSchema()] })] }),
          titular.serialNumber,
        ] }),
      ] }),
    ] }),
  ] });

  const atributos = [
    new pkijs.Attribute({ type: "1.2.840.113549.1.9.3", values: [new asn1js.ObjectIdentifier({ value: "1.2.840.113549.1.7.1" })] }),
    ...(o.horario === false ? [] : [new pkijs.Attribute({ type: "1.2.840.113549.1.9.5", values: [new asn1js.UTCTime({ valueDate: quando })] })]),
    new pkijs.Attribute({ type: "1.2.840.113549.1.9.4", values: [new asn1js.OctetString({ valueHex: deb64(hashBase64) })] }),
    new pkijs.Attribute({ type: "1.2.840.113549.1.9.16.2.47", values: [signingCertV2] }),
    ...(o.politica ? [atributoPolitica(o.politica)] : []),
  ];
  const signer = new pkijs.SignerInfo({
    version: 1,
    sid: new pkijs.IssuerAndSerialNumber({ issuer: titular.issuer, serialNumber: titular.serialNumber }),
    digestAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: "2.16.840.1.101.3.4.2.1" }),
    signatureAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: "1.2.840.113549.1.1.11", algorithmParams: new asn1js.Null() }),
    signedAttrs: new pkijs.SignedAndUnsignedAttributes({ type: 0, attributes: atributos }),
  });
  // A assinatura cobre o DER dos atributos com a etiqueta SET, na mesma ordem em que vão no SignerInfo.
  const attrsDer = new asn1js.Set({ value: atributos.map((a) => a.toSchema()) }).toBER(false);
  const assinatura = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chave, attrsDer));
  signer.signature = new asn1js.OctetString({ valueHex: assinatura });

  const sd = new pkijs.SignedData({
    version: 1,
    digestAlgorithms: [new pkijs.AlgorithmIdentifier({ algorithmId: "2.16.840.1.101.3.4.2.1" })],
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: "1.2.840.113549.1.7.1" }),
    certificates: certs,
    signerInfos: [signer],
  });
  const ci = new pkijs.ContentInfo({ contentType: "1.2.840.113549.1.7.2", content: sd.toSchema(true) });
  return b64(new Uint8Array(ci.toSchema().toBER(false)));
}
