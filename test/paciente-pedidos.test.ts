import { describe, expect, it } from "vitest";
import { ESTADO_INICIAL } from "../src/paciente/conversa";
import {
  buscarCampo,
  enviarCampo,
  enviarPergunta,
  novoRascunho,
  type ClientesPedidosRpc,
  type WskPerguntaRpc,
} from "../src/paciente/pedidos";
import { tela } from "../src/paciente/tela";

// Dados fictícios. Nenhum paciente real.
const pedido = (campos: string[], rotulos: string[]) => ({
  pedido: { id: "ped-1", referencia: "doc-interno", campos, rotulos, motivo: "receita", desde: "2026-12-22T00:00:00Z" },
  pendentes: 0,
});


describe("campo faltando", () => {
  it("aparece do pedido com rótulo, sem id nem referência interna", async () => {
    const clientes: ClientesPedidosRpc = {
      pedidoDados: async (userId) => {
        expect(userId).toBe("user-ficticio");
        return pedido(["cpf", "nascimento"], ["Seu CPF", "Sua data de nascimento"]);
      },
      completarCadastro: async () => ({ ok: true, pedido: null }),
    };
    const campo = await buscarCampo(clientes, "user-ficticio");
    expect(campo).toEqual({ campo: "cpf", rotulo: "Seu CPF" });
    expect(JSON.stringify(campo)).not.toContain("ped-1");
    expect(JSON.stringify(campo)).not.toContain("doc-interno");
  });

  it("enviar grava só aquele campo no userId do estado e mostra o próximo", async () => {
    const chamadas: unknown[] = [];
    const clientes: ClientesPedidosRpc = {
      pedidoDados: async () => null,
      completarCadastro: async (userId, campos) => {
        chamadas.push([userId, campos]);
        return { ok: true, pedido: pedido(["nascimento"], ["Sua data de nascimento"]) };
      },
    };
    const r = await enviarCampo(clientes, "user-ficticio", "cpf", " 000.000.000-00 ");
    expect(chamadas).toEqual([["user-ficticio", { cpf: "000.000.000-00" }]]);
    expect(r.ok).toBe(true);
    expect(r.proximo).toEqual({ campo: "nascimento", rotulo: "Sua data de nascimento" });
  });

  it("erro do cadastro vira frase simples; falha do dr-clientes não quebra as receitas", async () => {
    const clientes: ClientesPedidosRpc = {
      pedidoDados: async () => {
        throw new Error("fora do ar");
      },
      completarCadastro: async () => ({ ok: false, erro: "Confira o CPF e tente de novo." }),
    };
    expect(await buscarCampo(clientes, "user-ficticio")).toBeNull();
    const r = await enviarCampo(clientes, "user-ficticio", "cpf", "123");
    expect(r).toMatchObject({ ok: false, texto: "Confira o CPF e tente de novo." });
    // Sem campo, a tela continua com as receitas.
    const msgs = tela({ receitas: [], estado: ESTADO_INICIAL }, true) as any[];
    expect(msgs[1].updateComponents.components.map((c: any) => c.component)).toContain("Lista");
  });
});

describe("pergunta clínica", () => {
  it("manda como pergunta, sem orientar, avisando que não é urgência; repetir não duplica", async () => {
    const chamadas: unknown[] = [];
    const wsk: WskPerguntaRpc = {
      perguntarAoMedico: async (slug, p) => {
        chamadas.push([slug, p]);
        return { ok: true };
      },
    };
    const pergunta = novoRascunho("posso aumentar a dose? estou com tontura", "pg-fixo");
    const r1 = await enviarPergunta(wsk, "paciente-ficticio", pergunta);
    expect(chamadas).toEqual([
      ["paciente-ficticio", { id: "pg-fixo", texto: "posso aumentar a dose? estou com tontura" }],
    ]);
    expect(r1.texto).toContain("não é um canal de urgência");
    expect(r1.texto).not.toMatch(/aumente|diminua|pare de tomar|continue tomando/);
    const r2 = await enviarPergunta(wsk, "paciente-ficticio", r1.pergunta);
    expect(chamadas).toHaveLength(1);
    expect(r2.chamou).toBe(false);
  });
});
