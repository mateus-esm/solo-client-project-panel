import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClientIntakeInviteText, getClientIntakeUrl } from "../messaging";
import {
  getRetryableClientIntakeRecipients,
  isAllowedClientIntakeDestination,
  sendClientIntakeInvitationEmails,
} from "../client-intake-invitation";
import { NOTIFICATION_TEMPLATES } from "../whatsapp-templates";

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

  it("automatically fills the project-specific link in the intake WhatsApp template", () => {
    const template = NOTIFICATION_TEMPLATES.find(({ code }) => code === "PRJ-01");

    expect(template?.vars.find(({ key }) => key === "linkFormulario")?.auto).toBe("linkFormulario");
    expect(template?.body).toContain("{{linkFormulario}}");
  });

  describe("PRJ-01 destinations", () => {
    it.each([
      ["privado", "cliente"],
      ["grupo", "cliente"],
    ])("allows %s:%s", (tipo, kind) => {
      expect(isAllowedClientIntakeDestination(tipo, kind)).toBe(true);
    });

    it.each([
      ["privado", "instalacao"],
      ["grupo", "instalacao"],
      ["privado", "homologacao"],
      ["grupo", "homologacao"],
      ["outro", "cliente"],
    ])("rejects %s:%s", (tipo, kind) => {
      expect(isAllowedClientIntakeDestination(tipo, kind)).toBe(false);
    });
  });

  describe("email delivery results", () => {
    it("reports successful and failed recipients in a mixed result", async () => {
      const send = vi.fn(async (recipient: string) =>
        recipient === "cliente@example.com" ? { ok: true as const } : { ok: false as const, error: "mailbox unavailable" },
      );

      await expect(
        sendClientIntakeInvitationEmails(
          ["cliente@example.com", "acesso@example.com"],
          send,
        ),
      ).resolves.toEqual({
        sent: "email (1/2)",
        failed: ["email acesso@example.com: mailbox unavailable"],
        deliveries: [
          { recipient: "cliente@example.com", ok: true },
          { recipient: "acesso@example.com", ok: false, error: "mailbox unavailable" },
        ],
      });
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("reports when no recipients are configured without trying to send", async () => {
      const send = vi.fn();

      await expect(sendClientIntakeInvitationEmails([], send)).resolves.toEqual({
        failed: ["email: nenhum destinatário cadastrado"],
        deliveries: [],
      });
      expect(send).not.toHaveBeenCalled();
    });

    it("retries only authorized recipients whose latest attempt failed", () => {
      expect(getRetryableClientIntakeRecipients(
        ["cliente@example.com", "acesso@example.com"],
        [
          { id: 5, recipient: "cliente@example.com", status: "sent" },
          { id: 4, recipient: "acesso@example.com", status: "failed" },
          { id: 3, recipient: "removido@example.com", status: "failed" },
          { id: 2, recipient: "cliente@example.com", status: "failed" },
        ],
      )).toEqual(["acesso@example.com"]);
    });
  });
});
