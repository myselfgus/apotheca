import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { servidor } from "../src/acesso/mcp";

describe("MCP do Apotheca", () => {
  it("prescrever aponta para a interface e a interface é servida como MCP App", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await servidor(env as any, "CRM-SP-1").connect(a);
    const c = new Client({ name: "t", version: "1" });
    await c.connect(b);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["cancelar", "prescrever"]);
    const uri = (tools.find((t) => t.name === "prescrever")!._meta as any).ui.resourceUri;
    expect(uri).toBe("ui://apotheca/documento.html");
    const { resources } = await c.listResources();
    expect(resources.map((r) => r.uri)).toContain(uri);
    const r = await c.readResource({ uri });
    expect(r.contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect(String((r.contents[0] as any).text)).toContain("Apotheca");
  });
});
