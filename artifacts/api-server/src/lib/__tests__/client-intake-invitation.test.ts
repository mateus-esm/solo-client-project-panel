import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClientIntakeInviteText, getClientIntakeUrl } from "../messaging";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("client intake invitations", () => {
  it("builds a project-specific link to the form after login", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br/");

    expect(getClientIntakeUrl(42)).toBe(
      "https://solopro.soloenergia.com.br/login?next=%2Fclient-intake&projectId=42",
    );
  });

  it("sends the client directly to the form instead of the client panel", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br");

    const message = buildClientIntakeInviteText("Maria Silva", 42);

    expect(message).toContain("Olá, Maria!");
    expect(message).toContain(
      "Acesse o formulário diretamente por este link: https://solopro.soloenergia.com.br/login?next=%2Fclient-intake&projectId=42",
    );
    expect(message.toLowerCase()).not.toContain("painel do cliente");
  });
});