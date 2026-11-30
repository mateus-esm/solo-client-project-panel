import { describe, expect, it } from "vitest";
import {
  buildHomologacaoDetailsReminder,
  getProjectTimeZone,
  getProjectWeekWindow,
  isDeadlineCurrentWeekOrOverdue,
  isInsideHomologacaoReminderWindow,
  isHomologacaoReminderDue,
  isHomologacaoReminderProjectActive,
  missingHomologacaoDetails,
  nextHomologacaoReminderWindowStart,
} from "../homologacao-details";

describe("homologação required details", () => {
  it("only treats the UC and concessionaire request numbers as required", () => {
    expect(missingHomologacaoDetails({
      ucNumero: "  ",
      numeroSolicitacao: "  ",
      kanbanStage: "envio_concessionaria",
    }).map(({ field }) => field)).toEqual(["ucNumero", "numeroSolicitacao"]);

    expect(missingHomologacaoDetails({
      ucNumero: "123456",
      numeroSolicitacao: "PROTO-8",
      kanbanStage: "envio_concessionaria",
    })).toEqual([]);
  });

  it("shows only missing information for the current and previous phases", () => {
    const empty = { ucNumero: null, numeroSolicitacao: null };
    expect(missingHomologacaoDetails({ ...empty, kanbanStage: "projeto_eletrico" })
      .map(({ field }) => field)).toEqual(["ucNumero"]);
    expect(missingHomologacaoDetails({ ...empty, kanbanStage: "envio_concessionaria" })
      .map(({ field }) => field)).toEqual(["ucNumero", "numeroSolicitacao"]);
    expect(missingHomologacaoDetails({
      ...empty,
      kanbanStage: "pausado",
      previousKanbanStage: "assinatura_documentos",
    }).map(({ field }) => field)).toEqual(["ucNumero"]);
    expect(missingHomologacaoDetails({ ...empty, kanbanStage: "concluido" })).toEqual([]);
  });

  it("excludes completed, paused, side-stage, and paid projects from reminders", () => {
    expect(isHomologacaoReminderProjectActive({
      projectStage: "projeto_homologacao",
      kanbanStage: "projeto_eletrico",
    })).toBe(true);
    for (const inactive of [
      { projectStage: "concluido", kanbanStage: "projeto_eletrico" },
      { projectStage: "pausado", kanbanStage: "projeto_eletrico" },
      { projectStage: "projeto_homologacao", kanbanStage: "pendencias" },
      { projectStage: "projeto_homologacao", kanbanStage: "pausado" },
      { projectStage: "projeto_homologacao", kanbanStage: "concluido" },
      { projectStage: "projeto_homologacao", kanbanStage: "projeto_eletrico", homologacaoPaid: true },
      { projectStage: "projeto_homologacao", kanbanStage: "projeto_eletrico", dataDePagamento: "2026-11-30" },
    ]) {
      expect(isHomologacaoReminderProjectActive(inactive)).toBe(false);
    }
  });

  it("uses each project's local week and includes all past deadlines", () => {
    const now = new Date("2026-11-30T03:30:00Z");
    const saoPaulo = getProjectTimeZone("SP");
    const acre = getProjectTimeZone("AC");
    expect(saoPaulo).toBe("America/Sao_Paulo");
    expect(getProjectWeekWindow(now, saoPaulo)).toEqual({
      startDate: "2026-11-30",
      endDate: "2026-12-06",
    });
    expect(getProjectWeekWindow(now, acre)).toEqual({
      startDate: "2026-11-23",
      endDate: "2026-11-29",
    });
    expect(isDeadlineCurrentWeekOrOverdue("2026-11-30", now, saoPaulo)).toBe(true);
    expect(isDeadlineCurrentWeekOrOverdue("2026-11-30", now, acre)).toBe(false);
    expect(isDeadlineCurrentWeekOrOverdue("2026-11-20", now, acre)).toBe(true);
    expect(isDeadlineCurrentWeekOrOverdue("not-a-date", now, acre)).toBe(false);
  });

  it("builds a technician-only reminder with actionable fields and a portal link", () => {
    const missing = missingHomologacaoDetails({
      ucNumero: null,
      numeroSolicitacao: " ",
      kanbanStage: "envio_concessionaria",
    });
    const message = buildHomologacaoDetailsReminder(
      "Maria Silva",
      42,
      "Cliente Solar",
      missing,
      "https://portal.example///",
    );
    expect(message).toContain("Olá, Maria!");
    expect(message).toContain("Número da unidade consumidora (UC)");
    expect(message).toContain("https://portal.example/homologacao/projetos/42#processo-ucNumero");
    expect(message).not.toMatch(/valor|custo|capex|financeiro/i);
  });

  it("does not send again before the configured interval has elapsed", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    const lastAttempt = new Date("2026-11-23T06:00:00Z");
    expect(isHomologacaoReminderDue(lastAttempt, null, 24, now)).toBe(false);
    expect(isHomologacaoReminderDue(lastAttempt, null, 1, now)).toBe(true);
    expect(isHomologacaoReminderDue(null, new Date(now + 1), 24, now)).toBe(false);
  });

  it("allows reminders only on selected weekdays and within the configured timezone window", () => {
    const window = {
      startTime: "09:00",
      endTime: "17:00",
      timeZone: "America/Sao_Paulo",
      allowedDays: [1, 2, 3, 4, 5],
    };
    expect(isInsideHomologacaoReminderWindow(
      new Date("2026-11-23T15:00:00Z"), // Monday, noon in São Paulo
      window,
    )).toBe(true);
    expect(isInsideHomologacaoReminderWindow(
      new Date("2026-11-23T10:00:00Z"), // Monday, 07:00 in São Paulo
      window,
    )).toBe(false);
    expect(isInsideHomologacaoReminderWindow(
      new Date("2026-11-22T15:00:00Z"), // Sunday, noon in São Paulo
      window,
    )).toBe(false);
  });

  it("defers a due reminder to the next allowed local start time", () => {
    const window = {
      startTime: "09:00",
      endTime: "17:00",
      timeZone: "America/Sao_Paulo",
      allowedDays: [1, 2, 3, 4, 5],
    };
    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-11-23T10:00:00Z"),
      window,
    ).toISOString()).toBe("2026-11-23T12:00:00.000Z");
    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-11-22T15:00:00Z"),
      window,
    ).toISOString()).toBe("2026-11-23T12:00:00.000Z");
    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-11-23T23:00:00Z"),
      window,
    ).toISOString()).toBe("2026-11-24T12:00:00.000Z");
  });

  it("moves a start inside a spring daylight-saving gap to the first valid minute", () => {
    const window = {
      startTime: "02:30",
      endTime: "04:00",
      timeZone: "America/New_York",
      allowedDays: [0],
    };

    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-03-08T06:00:00Z"), // 01:00 before the spring clock jump
      window,
    ).toISOString()).toBe("2026-03-08T07:00:00.000Z"); // 03:00, the first valid minute
  });

  it("chooses the first occurrence of a repeated fall daylight-saving time", () => {
    const window = {
      startTime: "01:30",
      endTime: "02:30",
      timeZone: "America/New_York",
      allowedDays: [0],
    };

    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-11-01T04:30:00Z"), // 00:30 before the repeated hour
      window,
    ).toISOString()).toBe("2026-11-01T05:30:00.000Z"); // first 01:30, still daylight time
  });

  it("uses the post-change timezone offset for the next allowed day", () => {
    const window = {
      startTime: "09:00",
      endTime: "17:00",
      timeZone: "America/New_York",
      allowedDays: [1],
    };

    expect(nextHomologacaoReminderWindowStart(
      new Date("2026-11-01T07:30:00Z"), // Sunday after the clock has moved back
      window,
    ).toISOString()).toBe("2026-11-02T14:00:00.000Z"); // Monday 09:00 EST
  });
});
