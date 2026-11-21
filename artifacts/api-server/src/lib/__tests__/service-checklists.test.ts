import { describe, expect, it } from "vitest";
import { SERVICE_CHECKLISTS, serviceChecklistKey } from "../service-checklists";

describe("service-specific checklists", () => {
  it("recognizes canonical service types and legacy names", () => {
    expect(serviceChecklistKey("Visita Técnica")).toBe("visita_tecnica");
    expect(serviceChecklistKey("Instalação Usina")).toBe("instalacao_usina");
    expect(serviceChecklistKey("Instalação")).toBe("instalacao_usina");
    expect(serviceChecklistKey("O&M")).toBe("om");
    expect(serviceChecklistKey("Manutenção")).toBe("om");
    expect(serviceChecklistKey("Projeto Elétrico")).toBeNull();
  });

  it("includes the requested technical visit and installation evidence", () => {
    const visitKeys = SERVICE_CHECKLISTS.visita_tecnica.items.map((item) => item.key);
    expect(visitKeys).toEqual(expect.arrayContaining([
      "foto_local_inversor",
      "estrutura_telhado",
      "distancia_enel",
      "disjuntor",
      "local_quadro",
      "materiais_ca",
    ]));
    const installKeys = SERVICE_CHECKLISTS.instalacao_usina.items.map((item) => item.key);
    expect(installKeys).toEqual(expect.arrayContaining([
      "mapa_strings",
      "datalogger",
      "modulos_instalados",
      "aterramento",
      "disjuntores_padrao",
      "projeto_luminotecnico",
    ]));
    expect(SERVICE_CHECKLISTS.om.popTitle).toMatch(/revisão técnica/i);
  });
});
