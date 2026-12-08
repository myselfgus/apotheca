/** AES-GCM com chave do Secrets Store, para tokens guardados no estado dos agentes. */
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function chave(segredo: string) {
  const bruto = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(segredo));
  return crypto.subtle.importKey("raw", bruto, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function cifrar(segredo: string, texto: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chave(segredo), new TextEncoder().encode(texto)));
  return `${b64(iv)}.${b64(c)}`;
}
export async function decifrar(segredo: string, cifrado: string): Promise<string> {
  const [iv, c] = cifrado.split(".");
  const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deb64(iv) }, await chave(segredo), deb64(c));
  return new TextDecoder().decode(p);
}
