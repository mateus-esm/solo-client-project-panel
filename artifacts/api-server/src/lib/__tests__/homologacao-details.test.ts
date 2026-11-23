import { describe, expect, it } from "vitest";
import {
  buildHomologacaoDetailsReminder,
  isInsideHomologacaoReminderWindow,
  isHomologacaoReminderDue,
  missingHomologacaoDetails,
  nextHomologacaoReminderWindowStart,
} from "../homologacao-details";

describe("homologação required details", () => {
  it("only treats the UC and concessionaire request numbers as required", () => {
    expect(missingHomologacaoDetails({
      ucNumero: "  ",
      numeroSolicitacao: "  ",
    }).map(({ field }) => field)).toEqual(["ucNumero", "numeroSolicitacao"]);

    expect(missingHomologacaoDetails({
      ucNumero: "123456",
      numeroSolicitacao: "PROTO-8",
    })).toEqual([]);
  });

  it("builds a technician-only reminder with actionable fields and a portal link", () => {
    const missing = missingHomologacaoDetails({
      ucNumero: null,
      numeroSolicitacao: " ",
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
});
