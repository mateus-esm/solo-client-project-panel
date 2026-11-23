import { describe, expect, it } from "vitest";
import { supplierQuotePlantLines } from "../supplier-quote";

describe("supplier quote plant details", () => {
  it("uses the saved plant sheet and formats its complete technical details", () => {
    const lines = supplierQuotePlantLines({
      name: "Usina Alcides",
      tipoUsina: "Residencial",
      status: "Ativa",
      potenciaInstaladaKwp: 8.4,
      concessionaria: "Enel",
      enderecoInstalacao: "Rua A, 10",
      city: "Fortaleza",
      state: "CE",
      areaConstruidaM2: 120,
      geracaoEstimadaKwh: 980,
      consumoMedioMensal: 720,
      moduloFabricante: "Marca Solar",
      moduloPotenciaW: 560,
      moduloQuantidade: 15,
      inversorFabricante: "Inversor X",
      inversorPotenciaKw: 8,
      inversorQuantidade: 1,
      tipoEstrutura: "Telhado metálico",
      tipoMonitoramento: "Portal do fabricante",
    });

    expect(lines.join("\n")).toContain("Estrutura: Telhado metálico");
    expect(lines.join("\n")).toContain("15× Marca Solar 560 W");
    expect(lines.join("\n")).toContain("1× Inversor X 8 kW");
    expect(lines.join("\n")).toContain("Endereço: Rua A, 10, Fortaleza - CE");
  });

  it("marks missing structure instead of guessing from CRM roof fields", () => {
    const lines = supplierQuotePlantLines({ tipoEstrutura: null });

    expect(lines.join("\n")).toContain("Estrutura: Não informada na ficha da usina");
  });

  it("clearly identifies a missing plant sheet", () => {
    expect(supplierQuotePlantLines(null)).toEqual(["*Ficha da usina:* Não cadastrada"]);
  });
});
