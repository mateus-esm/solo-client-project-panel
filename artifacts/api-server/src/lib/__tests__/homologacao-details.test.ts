import { describe, expect, it } from "vitest";
import {
  buildHomologacaoDetailsReminder,
  isHomologacaoReminderDue,
  missingHomologacaoDetails,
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
});
