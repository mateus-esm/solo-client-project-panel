import { describe, expect, it } from "vitest";
import { suggestHomologacaoStage } from "../homologacao-reclassification";

const project = {
  id: 48,
  clientName: "Alcides Guerra",
  stage: "projeto_homologacao",
  subStage: "projeto_tecnico_elaboracao",
  homologacaoTechnicianId: 4,
  dataDePagamento: null,
  dataDeFechamento: null,
};

describe("homologação project reclassification suggestions", () => {
  it("suggests Concluído only when activation and payment are both confirmed", () => {
    expect(suggestHomologacaoStage({
      project: { ...project, dataDePagamento: "2026-11-25" },
      documents: [],
      plant: { dataAtivacao: "2026-11-19", status: "ativa" },
      payments: [],
    })).toEqual({
      stage: "concluido",
      reason: "Ativação e pagamento do projeto estão confirmados.",
    });
  });

  it("sends projects without phase evidence to Pendências", () => {
    expect(suggestHomologacaoStage({
      project,
      documents: [],
      payments: [],
    }).stage).toBe("pendencias");
  });

  it("suggests the next phase after the previous phase has clear evidence", () => {
    expect(suggestHomologacaoStage({
      project,
      documents: [
        { name: "Projeto Elétrico", type: "pdf", description: null, fileUrl: "/project.pdf" },
      ],
      payments: [],
    }).stage).toBe("assinatura_documentos");
  });

  it("sends conflicting later-stage evidence to Pendências", () => {
    expect(suggestHomologacaoStage({
      project,
      process: {
        id: 1,
        projectId: 48,
        kanbanStage: "projeto_eletrico",
        numeroSolicitacao: "PROTO-1",
        dataEnvio: "2026-10-01",
      } as never,
      documents: [],
      payments: [],
    })).toMatchObject({
      stage: "pendencias",
      reason: expect.stringContaining("conflitantes"),
    });
  });

  it("does not mark an ERP-completed project as done without activation and payment", () => {
    expect(suggestHomologacaoStage({
      project: { ...project, stage: "concluido", dataDeFechamento: "2026-10-01" },
      documents: [],
      payments: [],
    })).toMatchObject({
      stage: "pendencias",
      reason: expect.stringContaining("falta confirmar ativação e pagamento"),
    });
  });

  it("flags a payment date that conflicts with outstanding installments", () => {
    expect(suggestHomologacaoStage({
      project: { ...project, dataDePagamento: "25/11/2026", dataDeFechamento: "2026-11-19" },
      documents: [],
      payments: [{ status: "paid" }, { status: "pending" }],
    })).toMatchObject({
      stage: "pendencias",
      reason: expect.stringContaining("divergência entre a data de pagamento e parcelas em aberto"),
    });
  });
});
