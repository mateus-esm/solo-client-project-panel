import { describe, expect, it } from "vitest";
import { isHomologacaoProject } from "../../../../solo-energia/src/lib/homologacao-projects";

describe("administrative homologation project scope", () => {
  it("includes technical preparation before homologation sub-stages", () => {
    expect(isHomologacaoProject({
      stage: "projeto_homologacao",
      subStage: "projeto_tecnico_elaboracao",
      homologacaoTechnicianId: null,
    })).toBe(true);
  });

  it("includes assigned projects in pending and later stages for follow-up and payments", () => {
    for (const stage of ["pendencias", "pausado", "ativacao", "comissionamento_treinamento", "concluido"]) {
      expect(isHomologacaoProject({ stage, subStage: null, homologacaoTechnicianId: 7 })).toBe(true);
    }
  });

  it("includes homologation sub-stages even when paused without an assignment", () => {
    expect(isHomologacaoProject({
      stage: "pausado",
      subStage: "homologacao_envio_a_concessionaria",
      homologacaoTechnicianId: null,
    })).toBe(true);
  });

  it("does not include unrelated unassigned projects", () => {
    expect(isHomologacaoProject({ stage: "onboarding", subStage: null, homologacaoTechnicianId: null })).toBe(false);
    expect(isHomologacaoProject({ stage: "concluido" })).toBe(false);
  });
});
