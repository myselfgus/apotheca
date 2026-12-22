/**
 * Ícone do Apotheca (Rx). Desde 16/12/2026 as imagens ficam no Cloudflare Images, com os nomes padronizados dos módulos
 * Voither (voither-<módulo>-<tipo>); este worker só aponta para elas. Os endereços antigos (/icone.svg, /favicon.ico,
 * /icone-180.png, /icone-512.png) redirecionam para lá, para e-mails e links já enviados continuarem funcionando.
 */
const BASE = "https://imagedelivery.net/ZSVIzNe6GQZrE_DQQqHAyw";
const MODULO = "voither-apotheca";
const img = (nome: string, variante = "public") => `${BASE}/${MODULO}-${nome}/${variante}`;

export const ICONES = {
  svg: img("favicon-svg"),
  png32: img("favicon-32"),
  png48: img("favicon-48"),
  apple180: img("apple-touch-180"),
  app512: img("app-cor-512"),
};

/** Linhas do <head> que ligam o favicon e o ícone da página. */
export const LINKS_ICONE =
  `<link rel="icon" href="${ICONES.svg}" type="image/svg+xml">` +
  `<link rel="icon" href="${ICONES.png32}" type="image/png" sizes="32x32">` +
  `<link rel="apple-touch-icon" href="${ICONES.apple180}" sizes="180x180">` +
  `<link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="#ffffff">`;

const cache = { "cache-control": "public, max-age=86400" };
const MANIFESTO = JSON.stringify({
  name: "Apotheca",
  short_name: "Apotheca",
  icons: [
    { src: ICONES.apple180, sizes: "180x180", type: "image/png" },
    { src: ICONES.app512, sizes: "512x512", type: "image/png" },
    { src: ICONES.svg, sizes: "any", type: "image/svg+xml" },
  ],
  theme_color: "#ffffff",
  background_color: "#ffffff",
  display: "standalone",
});

const redirecionar = (url: string) => new Response(null, { status: 302, headers: { location: url, ...cache } });

/** Responde aos endereços dos ícones; null se o caminho não é de ícone. */
export function icone(caminho: string): Response | null {
  switch (caminho) {
    case "/icone.svg": return redirecionar(ICONES.svg);
    case "/favicon.ico": return redirecionar(ICONES.png48);
    case "/icone-180.png": case "/apple-touch-icon.png": return redirecionar(ICONES.apple180);
    case "/icone-512.png": return redirecionar(ICONES.app512);
    case "/site.webmanifest": return new Response(MANIFESTO, { headers: { "content-type": "application/manifest+json", ...cache } });
    default: return null;
  }
}
