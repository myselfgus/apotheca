import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { RAIZES_ICP } from "./raizes";

/**
 * Completa a cadeia de um certificado ICP-Brasil buscando as ACs intermediárias no endereço "CA Issuers" (AIA) de cada
 * certificado. O arquivo A1 costuma trazer só o certificado do titular; sem as intermediárias a cadeia não fecha.
 * As respostas ficam guardadas no KV por 30 dias.
 */

const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const der = (c: pkijs.Certificate) => new Uint8Array(c.toSchema().toBER(false));
const raizes = () => Object.values(RAIZES_ICP).map((x) => pkijs.Certificate.fromBER(deb64(x)));

function urlsAia(c: pkijs.Certificate): string[] {
  const ext = c.extensions?.find((e) => e.extnID === "1.3.6.1.5.5.7.1.1");
  const aia = ext?.parsedValue as pkijs.InfoAccess | undefined;
  return (aia?.accessDescriptions ?? [])
    .filter((d) => d.accessMethod === "1.3.6.1.5.5.7.48.2" && d.accessLocation.type === 6)
    .map((d) => String(d.accessLocation.value));
}

/** Lê .cer/.crt (DER ou PEM) ou .p7b (PKCS#7 só com certificados). */
function lerCertificados(bytes: Uint8Array): pkijs.Certificate[] {
  let dados = bytes;
  const txt = new TextDecoder("latin1").decode(bytes.subarray(0, 64));
  if (txt.includes("-----BEGIN")) {
    const pem = new TextDecoder("latin1").decode(bytes);
    return [...pem.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => pkijs.Certificate.fromBER(deb64(m[1].replace(/\s+/g, ""))))
      .concat(pem.includes("BEGIN PKCS7") ? lerCertificados(deb64(pem.split(/-----BEGIN PKCS7-----|-----END PKCS7-----/)[1].replace(/\s+/g, ""))) : []);
  }
  try { return [pkijs.Certificate.fromBER(dados)]; } catch { /* não é um certificado só */ }
  const lido = asn1js.fromBER(dados);
  const sd = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: lido.result }).content });
  return (sd.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate);
}

async function baixar(url: string, kv?: KVNamespace): Promise<Uint8Array | null> {
  const chave = `aia:${url}`;
  const guardado = kv ? await kv.get(chave) : null;
  if (guardado) return deb64(guardado);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (kv && bytes.length < 200_000) await kv.put(chave, b64(bytes), { expirationTtl: 30 * 86400 });
    return bytes;
  } catch { return null; }
}

/** Devolve [titular, intermediárias...] em DER (base64), sem as raízes. */
export async function completarCadeia(cadeiaB64: string[], kv?: KVNamespace): Promise<string[]> {
  const certs = cadeiaB64.map((c) => pkijs.Certificate.fromBER(deb64(c)));
  const conhecidos = [...certs];
  const ehRaiz = (c: pkijs.Certificate) => raizes().some((r) => r.subject.isEqual(c.issuer) && r.subject.isEqual(c.subject));
  let atual = certs[0];
  for (let i = 0; i < 5; i++) {
    if (raizes().some((r) => r.subject.isEqual(atual.issuer))) break; // o emissor já é uma raiz
    let emissor = conhecidos.find((c) => c.subject.isEqual(atual.issuer) && c !== atual);
    if (!emissor) {
      for (const url of urlsAia(atual)) {
        const bytes = await baixar(url, kv);
        if (!bytes) continue;
        try { for (const c of lerCertificados(bytes)) if (!conhecidos.some((k) => k.subject.isEqual(c.subject) && k.serialNumber.isEqual(c.serialNumber))) conhecidos.push(c); } catch { /* arquivo ilegível */ }
        emissor = conhecidos.find((c) => c.subject.isEqual(atual.issuer) && c !== atual);
        if (emissor) break;
      }
    }
    if (!emissor || ehRaiz(emissor)) break;
    atual = emissor;
  }
  // Mantém a ordem titular → raiz, sem duplicar e sem as raízes.
  const ordem: pkijs.Certificate[] = [certs[0]];
  let c = certs[0];
  for (let i = 0; i < 6; i++) {
    const e = conhecidos.find((k) => k.subject.isEqual(c.issuer) && !ordem.includes(k) && !k.subject.isEqual(k.issuer));
    if (!e) break;
    ordem.push(e); c = e;
  }
  return ordem.map((x) => b64(der(x)));
}
