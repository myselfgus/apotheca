// Gera src/acesso/mcp-app-html.ts: a interface do MCP App do Apotheca num HTML só (script e estilo embutidos).
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
const js = (await build({ entryPoints: ["ui/app.ts"], bundle: true, format: "esm", minify: true, write: false, target: "es2022" })).outputFiles[0].text;
const css = readFileSync("ui/app.css", "utf8");
const fontes = "https://fonts.googleapis.com/css2?family=Commissioner:wght@300&family=Familjen+Grotesk:wght@500&family=Lexend:wght@200;500&family=Nunito+Sans:wght@400;700&family=Schibsted+Grotesk:wght@500&display=swap";
const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Apotheca</title><link rel="stylesheet" href="${fontes}"><style>${css}</style></head><body><div id="raiz"></div><script type="module">${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
writeFileSync("src/acesso/mcp-app-html.ts", `// Gerado por scripts/mcp-app.mjs a partir de ui/. Não editar à mão.\nexport const MCP_APP_HTML = ${JSON.stringify(html)};\n`);
console.log("mcp-app-html.ts", html.length, "bytes");
