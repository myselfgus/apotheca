// Gera wrangler.verificacao.jsonc a partir do wrangler.jsonc: outro nome, workers.dev, D1/KV próprios.
import fs from "node:fs";
const [d1, kv, psc] = process.argv.slice(2);
const txt = fs.readFileSync("wrangler.jsonc", "utf8");
const c = JSON.parse(txt.replace(/^\s*\/\/.*$/gm, ""));
c.name = "apotheca-verificacao";
delete c.routes; c.workers_dev = true;
c.vars.BASE_URL = "https://apotheca-verificacao.voither.workers.dev";
c.d1_databases[0] = { ...c.d1_databases[0], database_name: "apotheca-verificacao", database_id: d1 };
c.kv_namespaces[0].id = kv;
c.workflows[0].name = "apotheca-emissao-verificacao";
if (psc) { c.vars.PSC_BASE = psc; c.vars.PSC_CLIENT_ID = "verificacao"; }
fs.writeFileSync("wrangler.verificacao.jsonc", JSON.stringify(c, null, 2));
