import { describe, expect, it } from "vitest";
import {
  automaticHomologacaoTarget,
  buildDefaultHomologacaoDates,
  evaluateHomologacaoStageChecklist,
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA,
  isHomologacaoSignatureDocumentName,
  isHomologacaoWorkflowDocumentName,
  normalizeHomologacaoStage,
  homologacaoWorkflowDocumentKind,
  resolveHomologacaoStageTransition,
} from "@workspace/db/homologacao-workflow";

describe("homologação workflow phases", () => {
  it("maps legacy phases without breaking their projects", () => {
    expect(normalizeHomologacaoStage("art")).toBe("assinatura_documentos");
    expect(normalizeHomologacaoStage("vistoria_concluido")).toBe("vistoria_ativacao");
    expect(normalizeHomologacaoStage("vistoria_concluido", {
      projectCompleted: true,
      projectPaid: true,
    })).toBe("concluido");
    expect(normalizeHomologacaoStage("unknown_legacy_value")).toBe("projeto_eletrico");
  });

  it("marks document criteria from uploaded, signed-named project documents", () => {
    const documents = [
      { name: "Projeto Elétrico.pdf", type: "available_download", description: null, fileUrl: "/files/project" },
      { name: "FSA assinada.pdf", type: "available_download", description: null, fileUrl: "/files/fsa" },
      { name: "ART assinada.pdf", type: "available_download", description: null, fileUrl: "/files/art" },
    ];
    expect(evaluateHomologacaoStageChecklist("projeto_eletrico", { documents })[0].done).toBe(true);
    expect(evaluateHomologacaoStageChecklist("assinatura_documentos", {
      documents,
      rateioApplicable: false,
    }).map(({ id, done }) => [id, done])).toEqual([
      ["fsa_assinada", true],
      ["art_assinada", true],
      ["rateio_decidido", true],
      ["rateio_assinado", true],
    ]);
    expect(evaluateHomologacaoStageChecklist("assinatura_documentos", {
      documents,
      rateioApplicable: null,
    }).find(({ id }) => id === "rateio_decidido")?.done).toBe(false);
    expect(evaluateHomologacaoStageChecklist("assinatura_documentos", {
      documents: [{ ...documents[1], name: "FSA.pdf" }],
      rateioApplicable: true,
    })[0].done).toBe(false);
  });

  it("only enables technician uploads for homologation workflow documents", () => {
    expect(isHomologacaoWorkflowDocumentName("Projeto elétrico aprovado.pdf")).toBe(true);
    expect(isHomologacaoWorkflowDocumentName("FSA assinada.pdf")).toBe(true);
    expect(isHomologacaoWorkflowDocumentName("Rateio.pdf")).toBe(true);
    expect(isHomologacaoWorkflowDocumentName("ART - Nota Fiscal.pdf")).toBe(false);
    expect(isHomologacaoWorkflowDocumentName("Documento pessoal.pdf")).toBe(false);
    expect(isHomologacaoSignatureDocumentName("FSA assinada.pdf")).toBe(true);
    expect(isHomologacaoSignatureDocumentName("ART - Nota Fiscal.pdf")).toBe(false);
    expect(homologacaoWorkflowDocumentKind("ART do projeto elétrico.pdf")).toBe("art");
  });

  it("requires recorded submission, approval, assembly, inspection, activation, release and payment evidence", () => {
    expect(evaluateHomologacaoStageChecklist("envio_concessionaria", {
      documents: [],
      numeroSolicitacao: "123456",
      dataEnvio: "2026-11-30",
    }).every((item) => item.done)).toBe(true);

    expect(evaluateHomologacaoStageChecklist("acompanhamento", {
      documents: [],
      enelStatus: "Aprovada pela Enel",
    })[0].done).toBe(true);
    expect(evaluateHomologacaoStageChecklist("acompanhamento", {
      documents: [],
      enelStatus: "Não aprovado",
    })[0].done).toBe(false);

    expect(evaluateHomologacaoStageChecklist("aprovacao", {
      documents: [],
      dataAprovacao: "2026-11-30",
      montagemConcluidaAt: null,
    }).every((item) => item.done)).toBe(false);
    expect(evaluateHomologacaoStageChecklist("aprovacao", {
      documents: [],
      dataAprovacao: "2026-11-30",
      montagemConcluidaAt: "2026-11-30T12:00:00.000Z",
    }).every((item) => item.done)).toBe(true);

    expect(evaluateHomologacaoStageChecklist("vistoria_ativacao", {
      documents: [],
      vistoriaSolicitadaAt: "2026-11-30T12:00:00.000Z",
      dataVistoria: "2026-12-05",
      dataAtivacao: "2026-12-06",
    }).every((item) => item.done)).toBe(true);
    expect(evaluateHomologacaoStageChecklist("pagamento", {
      documents: [],
      projectActive: true,
      pagamentoLiberadoAt: "2026-11-30T12:00:00.000Z",
    }).every((item) => item.done)).toBe(true);
    expect(evaluateHomologacaoStageChecklist("concluido", {
      documents: [],
      projectCompleted: true,
      projectPaid: true,
    }).every((item) => item.done)).toBe(true);
  });

  it("advances only when every current-phase criterion is satisfied", () => {
    const incomplete = [{ id: "a", label: "Requisito", done: false }];
    const complete = [{ id: "a", label: "Requisito", done: true }];
    expect(automaticHomologacaoTarget("projeto_eletrico", incomplete)).toBeNull();
    expect(automaticHomologacaoTarget("projeto_eletrico", complete)).toBe("assinatura_documentos");
    expect(automaticHomologacaoTarget("concluido", complete)).toBeNull();
    expect(automaticHomologacaoTarget("pendencias", complete)).toBeNull();
  });

  it("returns a project from a side phase to the phase it left", () => {
    expect(resolveHomologacaoStageTransition("acompanhamento", "pendencias", null)).toEqual({
      stage: "pendencias",
      previousStage: "acompanhamento",
      invalidSideReturn: false,
    });
    expect(resolveHomologacaoStageTransition("pendencias", "acompanhamento", "acompanhamento")).toEqual({
      stage: "acompanhamento",
      previousStage: null,
      invalidSideReturn: false,
    });
    expect(resolveHomologacaoStageTransition("pausado", "pagamento", "aprovacao").invalidSideReturn).toBe(true);
    expect(resolveHomologacaoStageTransition("pendencias", "projeto_eletrico", null)).toMatchObject({
      stage: "projeto_eletrico",
      previousStage: null,
      invalidSideReturn: false,
    });
  });

  it("creates cumulative, editable default deadlines for every main phase", () => {
    const deadlines = buildDefaultHomologacaoDates("2026-11-30T10:00:00.000Z");
    expect(Object.keys(deadlines)).toEqual([...HOMOLOGACAO_KANBAN_MAIN_STAGES]);
    expect(deadlines.projeto_eletrico).toBe("2026-12-07");
    expect(deadlines.assinatura_documentos).toBe("2026-12-10");
  });

  it("rejects technician requests that try to change the ERP pipeline", () => {
    expect(HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA.safeParse({ notes: "OK" }).success).toBe(true);
    expect(HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA.safeParse({ stage: "concluido" }).success).toBe(false);
    expect(HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA.safeParse({ subStage: "anything" }).success).toBe(false);
  });
});
