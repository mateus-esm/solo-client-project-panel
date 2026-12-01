import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";
import {
  buildClientIntakeInviteText,
  buildHomologacaoDocumentUploadedAlert,
  buildHomologacaoSignatureInviteText,
  getClientDocumentsUrl,
  getClientIntakeUrl,
} from "../messaging";
import {
  getRetryableClientIntakeRecipients,
  isAllowedClientIntakeDestination,
  sendClientIntakeInvitationEmails,
} from "../client-intake-invitation";
import { NOTIFICATION_TEMPLATES } from "../whatsapp-templates";

const { dbMock, sendWhatsApp, sendMessageEmail, projectStore, resetDb } =
  vi.hoisted(() => {
    const projectStore = {
      project: {
        id: 42,
        clientName: "Maria Silva",
        clientPhone: "+5511999999999",
        clientEmail: "cliente@example.com",
      },
      additionalAccessEmails: [] as Array<{ email: string }>,
      selectCalls: 0,
      insertCalls: 0,
    };
    const dbMock = {
      select: vi.fn(() => {
        projectStore.selectCalls += 1;
        const result =
          projectStore.selectCalls === 1
            ? [projectStore.project]
            : projectStore.additionalAccessEmails;
        return {
          from: () => ({
            where: async () => result,
          }),
        };
      }),
      insert: vi.fn(() => ({
        values: (values: unknown) => {
          projectStore.insertCalls += 1;
          if (projectStore.insertCalls === 1) return Promise.resolve();
          const recipients = values as Array<{
            projectId: number;
            recipient: string;
          }>;
          return {
            returning: async () =>
              recipients.map((row, index) => ({ ...row, id: index + 1 })),
          };
        },
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: async () => undefined,
        }),
      })),
    };
    const sendWhatsApp = vi.fn();
    const sendMessageEmail = vi.fn();
    const resetDb = () => {
      projectStore.selectCalls = 0;
      projectStore.insertCalls = 0;
      vi.mocked(dbMock.select).mockClear();
      vi.mocked(dbMock.insert).mockClear();
      vi.mocked(dbMock.update).mockClear();
    };
    return { dbMock, sendWhatsApp, sendMessageEmail, projectStore, resetDb };
  });

vi.mock("@workspace/db", () => ({ db: dbMock }));
vi.mock("../../lib/client-intake", () => ({
  ensureClientIntakeDocuments: vi.fn(async () => []),
}));
vi.mock("../../lib/messaging", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/messaging")>()),
  sendWhatsApp,
  sendMessageEmail,
}));

import projectsRouter from "../../routes/internal/projects";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("client intake invitation endpoint channel reporting", () => {
  const app = express();
  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;

  beforeAll(async () => {
    app.use(express.json(), projectsRouter);
    server = app.listen(0);
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Test server did not bind to a port");
    }
    baseUrl = `http://127.0.0.1:${address.port}/projects/42/client-intake/invite`;
  });

  beforeEach(() => {
    resetDb();
    vi.mocked(sendWhatsApp).mockReset();
    vi.mocked(sendMessageEmail).mockReset();
    vi.mocked(sendWhatsApp).mockResolvedValue({ ok: true });
    vi.mocked(sendMessageEmail).mockResolvedValue({ ok: true });
    projectStore.project = {
      id: 42,
      clientName: "Maria Silva",
      clientPhone: "+5511999999999",
      clientEmail: "cliente@example.com",
    };
    projectStore.additionalAccessEmails = [];
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  async function inviteBothChannels() {
    const response = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "both" }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function inviteEmail() {
    const response = await fetch(baseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "email" }),
    });
    return { status: response.status, body: await response.json() };
  }

  it("reports WhatsApp success and email failure", async () => {
    vi.mocked(sendWhatsApp).mockResolvedValue({ ok: true });
    vi.mocked(sendMessageEmail).mockResolvedValue({
      ok: false,
      error: "mailbox unavailable",
    });

    const response = await inviteBothChannels();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      ok: true,
      sent: ["whatsapp"],
      failed: ["email cliente@example.com: mailbox unavailable"],
    });
    expect(vi.mocked(sendWhatsApp)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendMessageEmail)).toHaveBeenCalledTimes(1);
  });

  it("reports email success and WhatsApp failure", async () => {
    vi.mocked(sendWhatsApp).mockResolvedValue({
      ok: false,
      error: "provider unavailable",
    });
    vi.mocked(sendMessageEmail).mockResolvedValue({ ok: true });

    const response = await inviteBothChannels();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      ok: true,
      sent: ["email (1/1)"],
      failed: ["whatsapp: provider unavailable"],
    });
    expect(vi.mocked(sendWhatsApp)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendMessageEmail)).toHaveBeenCalledTimes(1);
  });

  it("trims and sends only once to each distinct email address", async () => {
    projectStore.project.clientEmail = " cliente@example.com ";
    projectStore.additionalAccessEmails = [
      { email: "cliente@example.com" },
      { email: " acesso@example.com " },
      { email: "acesso@example.com" },
      { email: "   " },
    ];

    const response = await inviteEmail();

    expect(response.status).toBe(200);
    expect(vi.mocked(sendMessageEmail)).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(sendMessageEmail).mock.calls.map(([recipient]) => recipient),
    ).toEqual(["cliente@example.com", "acesso@example.com"]);
  });
});

describe("client intake invitations", () => {
  it("builds a project-specific link to the form after login", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br/");

    expect(getClientIntakeUrl(42)).toBe(
      "https://solopro.soloenergia.com.br/login?next=%2Fclient-intake&projectId=42",
    );
  });

  it("builds a project-specific link to documents after login", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br/");

    expect(getClientDocumentsUrl(42)).toBe(
      "https://solopro.soloenergia.com.br/login?next=%2Fdocuments&projectId=42",
    );
  });

  it("includes the portal signing link in the manager-triggered client message", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br");

    const message = buildHomologacaoSignatureInviteText(
      "Mateus Maia",
      "FSA — TESTE",
      39,
    );

    expect(message).toContain("FSA — TESTE");
    expect(message).toContain(
      "https://solopro.soloenergia.com.br/login?next=%2Fdocuments&projectId=39",
    );
  });

  it("sends the ERP manager to the project review page from the group alert", () => {
    vi.stubEnv("PORTAL_URL", "https://solopro.soloenergia.com.br");

    const alert = buildHomologacaoDocumentUploadedAlert(
      "Mateus Maia",
      "FSA — TESTE",
      39,
    );

    expect(alert).toContain("aguardando revisão");
    expect(alert).toContain("FSA — TESTE");
    expect(alert).toContain("https://solopro.soloenergia.com.br/interno/projetos/39");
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
    const template = NOTIFICATION_TEMPLATES.find(
      ({ code }) => code === "PRJ-01",
    );

    expect(
      template?.vars.find(({ key }) => key === "linkFormulario")?.auto,
    ).toBe("linkFormulario");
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
        recipient === "cliente@example.com"
          ? { ok: true as const }
          : { ok: false as const, error: "mailbox unavailable" },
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
          {
            recipient: "acesso@example.com",
            ok: false,
            error: "mailbox unavailable",
          },
        ],
      });
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("reports when no recipients are configured without trying to send", async () => {
      const send = vi.fn();

      await expect(sendClientIntakeInvitationEmails([], send)).resolves.toEqual(
        {
          failed: ["email: nenhum destinatário cadastrado"],
          deliveries: [],
        },
      );
      expect(send).not.toHaveBeenCalled();
    });

    it("retries only authorized recipients whose latest attempt failed", () => {
      expect(
        getRetryableClientIntakeRecipients(
          ["cliente@example.com", "acesso@example.com"],
          [
            { id: 5, recipient: "cliente@example.com", status: "sent" },
            { id: 4, recipient: "acesso@example.com", status: "failed" },
            { id: 3, recipient: "removido@example.com", status: "failed" },
            { id: 2, recipient: "cliente@example.com", status: "failed" },
          ],
        ),
      ).toEqual(["acesso@example.com"]);
    });
  });
});
