import { describe, expect, it } from "vitest";
import {
  HOMOLOGACAO_PLANT_SAFE_KEYS,
  HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS,
  isAssignedHomologacaoPlantFile,
  toSafeHomologacaoPlant,
} from "../homologacao-plant";

describe("homologação plant technician projection", () => {
  it("returns only plant technical data and private file paths", () => {
    const safe = toSafeHomologacaoPlant({
      id: 9,
      projectId: 21,
      potenciaInstaladaKwp: 8.4,
      moduloFabricante: "Solar",
      fotoPadraoObjectPath: "/objects/uploads/photo",
      receitaEstimada: 1200,
      geracaoEstimadaKwh: 750,
      monitoramentoSenhaSolo: "must-not-leak",
      monitoramentoSenhaCliente: "must-not-leak",
      monitoramentoLoginSolo: "must-not-leak",
      monitoramentoUrl: "https://monitoring.invalid",
    });

    expect(safe).toEqual({
      id: 9,
      projectId: 21,
      potenciaInstaladaKwp: 8.4,
      moduloFabricante: "Solar",
      fotoPadraoObjectPath: "/objects/uploads/photo",
    });
    expect(Object.keys(safe ?? {}).some((key) => /receita|geracao|monitoramento/i.test(key))).toBe(false);
  });

  it("limits technician uploads to the two field photos", () => {
    expect(HOMOLOGACAO_TECHNICIAN_PLANT_UPLOAD_FIELDS).toEqual({
      fotoPadrao: "fotoPadraoObjectPath",
      fotoQuadroCasa: "fotoQuadroCasaObjectPath",
    });
    expect(HOMOLOGACAO_PLANT_SAFE_KEYS).not.toContain("receitaEstimada");
    expect(HOMOLOGACAO_PLANT_SAFE_KEYS).not.toContain("monitoramentoSenhaSolo");
    expect(HOMOLOGACAO_PLANT_SAFE_KEYS).not.toContain("monitoramentoSenhaCliente");
  });

  it("allows a private plant file only for the assigned technician", () => {
    const ownership = {
      assignedTechnicianId: 12,
      sessionTechnicianId: 12,
      requestedObjectPath: "/objects/uploads/plant-photo",
      storedObjectPaths: ["/objects/uploads/plant-photo", null],
    };
    expect(isAssignedHomologacaoPlantFile(ownership)).toBe(true);
    expect(isAssignedHomologacaoPlantFile({ ...ownership, sessionTechnicianId: 13 })).toBe(false);
    expect(isAssignedHomologacaoPlantFile({
      ...ownership,
      requestedObjectPath: "/objects/uploads/other-project",
    })).toBe(false);
  });
});
