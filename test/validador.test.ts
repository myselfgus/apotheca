import { describe, expect, it } from "vitest";
import { validar } from "../src/validador";
import { registro, paciente } from "./apoio";

const item = (x = {}) => ({ descricao: "sertralina 50 mg — comprimido", dose: "1 comprimido", frequencia: "pela manhã", quantidade: "60 comprimidos", lista_344: "C1", ...x });
const campos = (r: ReturnType<typeof validar>) => r.map((x) => x.campo);

describe("validador", () => {
  it("receita completa não tem recusas", () => {
    expect(validar(registro({ tipo: "RECEITA_SIMPLES", itens: [item({ lista_344: null })] }))).toEqual([]);
  });
  it("RCE de C1 completa passa", () => {
    expect(validar(registro({ tipo: "RCE", itens: [item({ duracao_dias: 60 })] }))).toEqual([]);
  });
  it("NR sem endereço do paciente é recusada com onde_buscar paciente", () => {
    const r = validar(registro({ tipo: "NRA", itens: [item({ lista_344: "A3" })], paciente: { ...paciente, endereco: undefined } }));
    expect(r).toContainEqual(expect.objectContaining({ campo: "paciente.endereco", onde_buscar: "paciente" }));
  });
  it("notificação com dois medicamentos é recusada", () => {
    expect(campos(validar(registro({ tipo: "NRB", itens: [item({ lista_344: "B1" }), item({ lista_344: "B1" })] })))).toContain("itens");
  });
  it("substância de lista errada para o tipo é recusada", () => {
    expect(campos(validar(registro({ tipo: "RCE", itens: [item({ lista_344: "A3" })] })))).toContain("itens[0].lista_344");
  });
  it("RCE acima de 60 dias é recusada, salvo antiepiléptico ou antiparkinsoniano (até 180)", () => {
    expect(campos(validar(registro({ tipo: "RCE", itens: [item({ duracao_dias: 90 })] })))).toContain("itens[0].duracao_dias");
    expect(validar(registro({ tipo: "RCE", itens: [item({ duracao_dias: 180, atc: "N03AE01" })] }))).toEqual([]);
    expect(campos(validar(registro({ tipo: "RCE", itens: [item({ duracao_dias: 181, atc: "N03AE01" })] })))).toContain("itens[0].duracao_dias");
  });
  it("o mesmo medicamento duas vezes no documento é recusado", () => {
    expect(campos(validar(registro({ tipo: "RCE", itens: [item({ ingrediente_id: "x", duracao_dias: 60 }), item({ ingrediente_id: "x", duracao_dias: 30 })] })))).toContain("itens[1]");
  });
  it("anabolizante (C5) sem CID é recusado", () => {
    expect(campos(validar(registro({ tipo: "RCE", itens: [item({ lista_344: "C5", duracao_dias: 60 })] })))).toContain("motivo");
    expect(validar(registro({ tipo: "RCE", itens: [item({ lista_344: "C5", duracao_dias: 60 })], motivo: { sistema: "CID-10", codigo: "E29.1" } }))).toEqual([]);
  });
  it("NRA acima de 30 dias é recusada", () => {
    expect(campos(validar(registro({ tipo: "NRA", itens: [item({ lista_344: "A3", duracao_dias: 45 })] })))).toContain("itens[0].duracao_dias");
  });
  it("paciente sem documento e CPF inválido", () => {
    expect(campos(validar(registro({ paciente: { ...paciente, cpf: undefined }, itens: [item()] })))).toContain("paciente.documento");
    expect(campos(validar(registro({ paciente: { ...paciente, cpf: "12345678900" }, itens: [item()] })))).toContain("paciente.cpf");
  });
  it("RET exige idade e sexo", () => {
    const r = campos(validar(registro({ tipo: "RET", itens: [item({ lista_344: null })], paciente: { ...paciente, nascimento: undefined, sexo: undefined } })));
    expect(r).toEqual(expect.arrayContaining(["paciente.nascimento", "paciente.sexo"]));
  });
  it("documentos sem conteúdo", () => {
    expect(campos(validar(registro({ tipo: "ATESTADO_AFASTAMENTO" })))).toEqual(expect.arrayContaining(["afastamento.dias", "afastamento.inicio"]));
    expect(campos(validar(registro({ tipo: "SOLICITACAO_EXAMES" })))).toContain("exames");
    expect(campos(validar(registro({ tipo: "ENCAMINHAMENTO" })))).toEqual(expect.arrayContaining(["destino", "texto"]));
    expect(campos(validar(registro({ tipo: "DECLARACAO_COMPARECIMENTO" })))).toContain("comparecimento");
    expect(validar(registro({ tipo: "LAUDO", texto: "Laudo." }))).toEqual([]);
  });
  it("posologia e quantidade ausentes apontam receita anterior", () => {
    const r = validar(registro({ itens: [{ descricao: "x" }] }));
    expect(r.filter((x) => x.onde_buscar === "receita_anterior").map((x) => x.campo)).toEqual(["itens[0].posologia", "itens[0].quantidade"]);
  });
});
