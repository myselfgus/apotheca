// Monta os arquivos de biblioteca da página do pedido (publico/home/): o A2UI 1.0 (Google, a2ui.org) num arquivo só
// e o leitor de PDF (pdf.js, Mozilla, versão "legacy", que roda também em navegadores de um ou dois anos atrás).
// O código da página (index.html e app.js) é escrito à mão em publico/home/. Rodar: node scripts/pagina.mjs
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const destino = "publico/home";
mkdirSync(destino, { recursive: true });

// O A2UI usa o zod 3 dele; o Worker usa o zod 4. O pacote da página leva o mesmo zod do A2UI.
const raizWebCore = join(process.cwd(), "node_modules/@a2ui/web_core");
const zodDoA2ui = createRequire(join(raizWebCore, "package.json")).resolve("zod");

const entrada = join(destino, ".entrada-a2ui.js");
writeFileSync(entrada, `export { MessageProcessor, Catalog } from "@a2ui/web_core";
export { CommonSchemas } from "@a2ui/web_core/v1_0";
export { A2uiLitElement, A2uiSurface } from "@a2ui/lit";
export { html, nothing, render } from "lit";
export { repeat } from "lit/directives/repeat.js";
export { z } from "zod";
`);
try {
  await build({
    entryPoints: [entrada], bundle: true, format: "esm", minify: true, target: "es2022", legalComments: "eof",
    outfile: join(destino, "a2ui.js"), absWorkingDir: process.cwd(), logLevel: "warning",
    plugins: [{ name: "zod-do-a2ui", setup(b) { b.onResolve({ filter: /^zod$/ }, () => ({ path: zodDoA2ui })); } }],
  });
} finally {
  rmSync(entrada, { force: true });
}

const pdfjs = join(process.cwd(), "node_modules/pdfjs-dist");
const alvo = join(destino, "pdfjs");
rmSync(alvo, { recursive: true, force: true });
mkdirSync(alvo, { recursive: true });
cpSync(join(pdfjs, "legacy/build/pdf.min.mjs"), join(alvo, "pdf.min.mjs"));
cpSync(join(pdfjs, "legacy/build/pdf.worker.min.mjs"), join(alvo, "pdf.worker.min.mjs"));
cpSync(join(pdfjs, "standard_fonts"), join(alvo, "standard_fonts"), { recursive: true });
cpSync(join(pdfjs, "wasm"), join(alvo, "wasm"), { recursive: true });
cpSync(join(pdfjs, "LICENSE"), join(alvo, "LICENSE"));
console.log("publico/home: a2ui.js e pdfjs/ prontos");
