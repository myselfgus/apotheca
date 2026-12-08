import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { otherNames } from "../assinatura/a1";
import { RAIZES_ICP } from "./raizes";
import { completarCadeia } from "./cadeia";

/** Conferência da assinatura de um PDF assinado (PAdES/CAdES destacada), feita pelo próprio Apotheca. */

export interface Etapa { nome: string; ok: boolean; detalhe: string }
export interface Conferencia {
  etapas: Etapa[];
  valida: boolean;
  signatario?: { nome: string; tipo: "e-CPF" | "e-CNPJ" | "outro"; cpf_mascarado?: string; cnpj?: string; emissor: string; valido_ate: string };
  assinado_em?: string;
  politica?: string | null;
}

const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (u: Uint8Array) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");
const latin1 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return s; };
const raizes = () => Object.values(RAIZES_ICP).map((b) => pkijs.Certificate.fromBER(deb64(b)));
const cn = (n: pkijs.RelativeDistinguishedNames) => String(n.typesAndValues.find((t) => t.type === "2.5.4.3")?.value.valueBlock.value ?? "");
const mascaraCpf = (c: string) => `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**`;
const fmtCnpj = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

export async function conferirPdf(pdf: Uint8Array, kv?: KVNamespace): Promise<Conferencia> {
  const etapas: Etapa[] = [];
  const falha = (nome: string, detalhe: string): Conferencia => ({ etapas: [...etapas, { nome, ok: false, detalhe }], valida: false });

  // 1. Assinatura presente e cobrindo o arquivo inteiro
  const txt = latin1(pdf);
  const brs = [...txt.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)];
  if (!brs.length) return falha("Assinatura digital no arquivo", "O arquivo não tem assinatura digital.");
  const [a, b, c, d] = brs[brs.length - 1].slice(1).map(Number);
  if (a !== 0 || c + d !== pdf.length || b >= c) return falha("Arquivo sem alteração depois da assinatura", "Há conteúdo acrescentado ao arquivo depois da assinatura.");
  const coberto = new Uint8Array(b + d);
  coberto.set(pdf.subarray(0, b), 0);
  coberto.set(pdf.subarray(c, c + d), b);
  const resumo = new Uint8Array(await crypto.subtle.digest("SHA-256", coberto));

  const conteudoHex = txt.slice(b + 1, c - 1).replace(/[^0-9a-fA-F]/g, "");
  const der = Uint8Array.from((conteudoHex.length % 2 ? conteudoHex + "0" : conteudoHex).match(/../g)!.map((x) => parseInt(x, 16)));
  let sd: pkijs.SignedData;
  try {
    const lido = asn1js.fromBER(der);
    sd = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: lido.result }).content });
  } catch {
    return falha("Assinatura digital no arquivo", "A assinatura do arquivo não pôde ser lida.");
  }
  const si = sd.signerInfos[0];
  const attrs = si.signedAttrs?.attributes ?? [];
  const md = attrs.find((x) => x.type === "1.2.840.113549.1.9.4")?.values[0] as asn1js.OctetString | undefined;
  const mdOk = !!md && hex(new Uint8Array(md.valueBlock.valueHexView)) === hex(resumo);
  etapas.push({ nome: "Arquivo sem alteração depois da assinatura", ok: mdOk, detalhe: mdOk ? "O conteúdo do PDF é exatamente o que foi assinado." : "O conteúdo do PDF não confere com o que foi assinado." });
  if (!mdOk) return { etapas, valida: false };

  // 2. Assinatura criptográfica
  let assinaturaOk = false;
  try { assinaturaOk = !!(await sd.verify({ signer: 0, data: coberto.buffer as ArrayBuffer, checkChain: false })); } catch { assinaturaOk = false; }
  etapas.push({ nome: "Assinatura digital confere", ok: assinaturaOk, detalhe: assinaturaOk ? "A assinatura foi feita com a chave do certificado do signatário." : "A assinatura não confere com o certificado." });
  if (!assinaturaOk) return { etapas, valida: false };

  // 3. Certificado do signatário e cadeia até a raiz da ICP-Brasil
  const certs = (sd.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate);
  const sid = si.sid as pkijs.IssuerAndSerialNumber;
  const titular = certs.find((x) => x.serialNumber.isEqual(sid.serialNumber) && x.issuer.isEqual(sid.issuer)) ?? certs[0];
  const st = attrs.find((x) => x.type === "1.2.840.113549.1.9.5")?.values[0] as asn1js.UTCTime | undefined;
  const quando = st?.toDate() ?? new Date();
  let cadeiaOk = false;
  const b64 = (c: pkijs.Certificate) => { const u = new Uint8Array(c.toSchema().toBER(false)); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
  try {
    // O PDF pode trazer só o certificado do titular: as intermediárias vêm do endereço AIA de cada certificado.
    const completa = (await completarCadeia([b64(titular), ...certs.filter((x) => x !== titular).map(b64)], kv)).map((x) => pkijs.Certificate.fromBER(deb64(x)));
    const motor = new pkijs.CertificateChainValidationEngine({ trustedCerts: raizes(), certs: [...completa.slice(1), completa[0]], checkDate: quando });
    cadeiaOk = (await motor.verify()).result;
  } catch { cadeiaOk = false; }
  const on = otherNames(new Uint8Array(titular.toSchema().toBER(false)));
  const pf = on["2.16.76.1.3.1"] ?? on["2.16.76.1.3.4"];
  const cpf = pf ? pf.replace(/\D/g, "").slice(8, 19) : "";
  const cnpj = on["2.16.76.1.3.3"]?.replace(/\D/g, "").slice(0, 14);
  const signatario = {
    nome: cn(titular.subject).split(":")[0].trim(),
    tipo: (cnpj ? "e-CNPJ" : on["2.16.76.1.3.1"] ? "e-CPF" : "outro") as "e-CPF" | "e-CNPJ" | "outro",
    cpf_mascarado: cpf.length === 11 ? mascaraCpf(cpf) : undefined,
    cnpj: cnpj ? fmtCnpj(cnpj) : undefined,
    emissor: cn(titular.issuer),
    valido_ate: titular.notAfter.value.toISOString(),
  };
  etapas.push({
    nome: "Certificado ICP-Brasil",
    ok: cadeiaOk,
    detalhe: cadeiaOk
      ? `Certificado emitido por ${signatario.emissor}, dentro da cadeia da ICP-Brasil e válido na data da assinatura.`
      : "O certificado não chega a uma raiz da ICP-Brasil ou não era válido na data da assinatura.",
  });
  const pol = attrs.find((x) => x.type === "1.2.840.113549.1.9.16.2.15")?.values[0] as asn1js.Sequence | undefined;
  const politica = pol ? (pol.valueBlock.value[0] as asn1js.ObjectIdentifier).valueBlock.toString() : null;
  return { etapas, valida: etapas.every((x) => x.ok), signatario, assinado_em: quando.toISOString(), politica };
}
