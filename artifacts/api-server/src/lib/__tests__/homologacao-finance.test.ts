import { describe, expect, it } from "vitest";
import {
  expectedHomologacaoPaymentDate,
  getHomologacaoFinanceRange,
  summarizeHomologacaoFinanceRows,
} from "../homologacao-finance";
import { resolveHomologacaoStageTransition } from "@workspace/db/homologacao-workflow";

describe("homologacao technician finance", () => {
  it("estimates payment five calendar days after the recorded activation", () => {
    expect(expectedHomologacaoPaymentDate({
      dataAtivacao: "2026-12-01",
      estimatedActivation: "2026-12-20",
    })).toBe("2026-12-06");
    expect(expectedHomologacaoPaymentDate({
      montagemConcluidaAt: "2026-12-01T15:00:00.000Z",
    })).toBe("2026-12-06");
    expect(expectedHomologacaoPaymentDate({})).toBeNull();
  });

  it("builds week, month, and custom date ranges", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    expect(getHomologacaoFinanceRange("week", null, null, now)).toEqual({
      startDate: "2026-11-30",
      endDate: "2026-12-06",
    });
    expect(getHomologacaoFinanceRange("month", null, null, now)).toEqual({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    expect(getHomologacaoFinanceRange("custom", "2026-11-10", "2026-11-20", now)).toEqual({
      startDate: "2026-11-10",
      endDate: "2026-11-20",
    });
  });

  it("filters cash-flow totals by payment date and includes extras in each project amount", () => {
    const result = summarizeHomologacaoFinanceRows([
      { id: 1, pago: true, valor: 720, dataReferencia: "2026-12-02" },
      { id: 2, pago: false, valor: 500, dataReferencia: "2026-12-05" },
      { id: 3, pago: true, valor: 200, dataReferencia: "2026-11-29" },
    ], { startDate: "2026-12-01", endDate: "2026-12-07" });

    expect(result.projects.map((project) => project.id)).toEqual([1, 2]);
    expect(result.totals).toEqual({ recebido: 720, aReceber: 500, total: 1220 });
  });

  it("supports confirmation to completion and contestation to pending work", () => {
    expect(resolveHomologacaoStageTransition("pagamento", "concluido", null)).toMatchObject({
      stage: "concluido",
      invalidSideReturn: false,
    });
    expect(resolveHomologacaoStageTransition("pagamento", "pendencias", null)).toMatchObject({
      stage: "pendencias",
      previousStage: "pagamento",
      invalidSideReturn: false,
    });
  });
});
