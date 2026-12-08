import { describe, expect, it } from "vitest";
import { transicao, TransicaoInvalida } from "../src/dominio/estados";
import { tipoPorLista } from "../src/catalogo";
import { expandirFaixa, extrairNumeros, urlLogin } from "../src/sncr/cliente";
import { cifrar, decifrar } from "../src/cripto/cifra";
import { quantidadePorExtenso } from "../src/render";

describe("estados", () => {
  it("segue o caminho de emissão", () => {
    let e = transicao("rascunho", "validado");
    e = transicao(e, "aguardando_numeracao"); e = transicao(e, "numerado"); e = transicao(e, "aguardando_assinatura");
    e = transicao(e, "assinado"); e = transicao(e, "entregue");
    expect(transicao(e, "dispensado")).toBe("dispensado");
  });
  it("recusa saltos", () => {
    expect(() => transicao("rascunho", "assinado")).toThrow(TransicaoInvalida);
    expect(() => transicao("cancelado", "entregue")).toThrow(TransicaoInvalida);
    expect(() => transicao("aguardando_numeracao", "assinado")).toThrow(TransicaoInvalida);
  });
});

describe("catálogo: lista 344 → tipo", () => {
  it.each([["A1", "NRA"], ["A3", "NRA"], ["B1", "NRB"], ["B2", "NRB2"], ["C2", "NRR"], ["C3", "NRT"], ["C1", "RCE"], ["C5", "RCE"]])("%s → %s", (l, t) => expect(tipoPorLista(l)).toBe(t));
  it("sem lista: receita simples ou RET", () => {
    expect(tipoPorLista(null)).toBe("RECEITA_SIMPLES");
    expect(tipoPorLista(null, { ret: true })).toBe("RET");
  });
});

describe("SNCR", () => {
  it("monta o login com client_url codificado", () => {
    expect(urlLogin("https://h/api/v1", "https://apotheca.drgustavo.med.br/entrar/sncr/CRM-SP-1/n")).toBe("https://h/api/v1/auth/login?client_url=https%3A%2F%2Fapotheca.drgustavo.med.br%2Fentrar%2Fsncr%2FCRM-SP-1%2Fn");
  });
  it("extrai números de respostas aninhadas sem duplicar", () => {
    expect(extrairNumeros({ numeracoes: [{ numero: "SP123" }, { numero: "SP124" }], numero: "SP123" })).toEqual(["SP123", "SP124"]);
    expect(extrairNumeros({ data: { numeros: ["1", "2"] } })).toEqual(["1", "2"]);
    expect(expandirFaixa("2411.1-00.0000998", "2411.1-00.0001001")).toEqual(["2411.1-00.0000998", "2411.1-00.0000999", "2411.1-00.0001000", "2411.1-00.0001001"]);
    expect(expandirFaixa("A1", "A1")).toEqual(["A1"]);
  });
});

describe("cifra", () => {
  it("ida e volta, e chave errada falha", async () => {
    const c = await cifrar("segredo", "token-abc");
    expect(c).not.toContain("token-abc");
    expect(await decifrar("segredo", c)).toBe("token-abc");
    await expect(decifrar("outro", c)).rejects.toThrow();
  });
});

describe("render", () => {
  it("quantidade por extenso", () => {
    expect(quantidadePorExtenso("60 comprimidos")).toBe("60 (sessenta) comprimidos");
    expect(quantidadePorExtenso("1 frasco")).toBe("1 (um) frasco");
    expect(quantidadePorExtenso("120 cápsulas")).toBe("120 (cento e vinte) cápsulas");
    expect(quantidadePorExtenso("30 (trinta) comprimidos")).toBe("30 (trinta) comprimidos");
  });
});
