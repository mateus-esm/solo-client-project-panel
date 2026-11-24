import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../whatsmiau", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../whatsmiau")>();
  return {
    ...actual,
    isWhatsAppConfigured: vi.fn(() => true),
    sendText: vi.fn(async () => ({ ok: true, data: {} })),
  };
});

import { db } from "@workspace/db";
import {
  homologacaoProcessosTable,
  homologacaoTechniciansTable,
  projectsTable,
  whatsappSendsTable,
} from "@workspace/db/schema";
import { and, asc, eq, like, sql } from "drizzle-orm";
import { sendText } from "../whatsmiau";
import {
  getHomologacaoReminderSettings,
  retryFailedHomologacaoDetailsReminder,
} from "../homologacao-reminders";

describe("manual homologação reminder retries", () => {
  let projectId: number;
  let firstTechnicianId: number;
  let secondTechnicianId: number;
  let intervalHours: number;
  const emailPrefix = `reminder-retry-${process.pid}-${Date.now()}`;

  beforeAll(async () => {
    const settings = await getHomologacaoReminderSettings();
    intervalHours = settings.intervalHours;

    const technicians = await db
      .insert(homologacaoTechniciansTable)
      .values([
        {
          name: "Técnico original",
          email: `${emailPrefix}-original@example.test`,
          passwordHash: "test-only",
          phone: "5511999990101",
        },
        {
          name: "Técnico atual",
          email: `${emailPrefix}-atual@example.test`,
          passwordHash: "test-only",
          phone: "5511999990202",
        },
      ])
      .returning({ id: homologacaoTechniciansTable.id });
    firstTechnicianId = technicians[0].id;
    secondTechnicianId = technicians[1].id;

    [{ id: projectId }] = await db
      .insert(projectsTable)
      .values({
        clientName: "Projeto de teste de lembrete",
        clientEmail: `${emailPrefix}@example.test`,
        systemPower: 1,
        homologacaoTechnicianId: firstTechnicianId,
      })
      .returning({ id: projectsTable.id });

    await db.insert(homologacaoProcessosTable).values({
      projectId,
      missingDetailsReminderTechnicianId: firstTechnicianId,
      missingDetailsReminderLastStatus: "falhou",
    });
  });

  beforeEach(async () => {
    vi.mocked(sendText).mockReset().mockResolvedValue({ ok: true, data: {} });
    await db.delete(whatsappSendsTable).where(eq(whatsappSendsTable.projectId, projectId));
  });

  afterAll(async () => {
    await db.delete(whatsappSendsTable).where(eq(whatsappSendsTable.projectId, projectId));
    await db.delete(homologacaoProcessosTable).where(eq(homologacaoProcessosTable.projectId, projectId));
    await db.delete(projectsTable).where(eq(projectsTable.id, projectId));
    await db
      .delete(homologacaoTechniciansTable)
      .where(eq(homologacaoTechniciansTable.id, firstTechnicianId));
    await db
      .delete(homologacaoTechniciansTable)
      .where(like(homologacaoTechniciansTable.email, `${emailPrefix}-%`));
  });

  async function prepareReminder(options: {
    assignedTechnicianId: number;
    rememberedTechnicianId?: number;
    lastAttemptAt: Date;
    nextAt: Date | null;
  }) {
    await db
      .update(projectsTable)
      .set({ homologacaoTechnicianId: options.assignedTechnicianId })
      .where(eq(projectsTable.id, projectId));
    await db
      .update(homologacaoProcessosTable)
      .set({
        missingDetailsReminderTechnicianId:
          options.rememberedTechnicianId ?? options.assignedTechnicianId,
        missingDetailsReminderLastAttemptAt: options.lastAttemptAt,
        missingDetailsReminderNextAt: options.nextAt,
        missingDetailsReminderLastStatus: "falhou",
        ucNumero: null,
        numeroSolicitacao: null,
      })
      .where(eq(homologacaoProcessosTable.projectId, projectId));
  }

  async function prepareDueReminder(
    assignedTechnicianId: number,
    rememberedTechnicianId = assignedTechnicianId,
  ) {
    const old = new Date(Date.now() - (intervalHours + 2) * 60 * 60 * 1000);
    await prepareReminder({
      assignedTechnicianId,
      rememberedTechnicianId,
      lastAttemptAt: old,
      nextAt: old,
    });
  }

  async function getReminderSends() {
    return db
      .select()
      .from(whatsappSendsTable)
      .where(and(
        eq(whatsappSendsTable.projectId, projectId),
        eq(whatsappSendsTable.templateCode, "HML-MISSING"),
        eq(whatsappSendsTable.targetKind, "homologacao"),
      ))
      .orderBy(asc(whatsappSendsTable.id));
  }

  it("rejects a retry before the configured cooldown expires", async () => {
    const now = Date.now();
    await prepareReminder({
      assignedTechnicianId: firstTechnicianId,
      lastAttemptAt: new Date(now - Math.max(1, Math.floor(intervalHours / 2)) * 60 * 60 * 1000),
      nextAt: new Date(now + 60 * 60 * 1000),
    });

    const result = await retryFailedHomologacaoDetailsReminder(projectId);

    expect(result).toMatchObject({ ok: false, reason: "cooldown" });
    expect(vi.mocked(sendText)).not.toHaveBeenCalled();
    expect(await getReminderSends()).toHaveLength(0);
  });

  it("refuses to claim or message a technician if assignment changes before the claim", async () => {
    await prepareDueReminder(firstTechnicianId);
    const suffix = `${process.pid}_${Date.now()}`;
    const functionName = `test_reminder_reassign_${suffix}`;
    const triggerName = `test_reminder_reassign_${suffix}`;
    await db.execute(sql.raw(`
      CREATE FUNCTION ${functionName}() RETURNS trigger
      LANGUAGE plpgsql AS $body$
      BEGIN
        IF NEW.project_id = ${projectId}
          AND NEW.missing_details_reminder_last_status = 'enviando' THEN
          UPDATE projects
          SET homologacao_technician_id = ${secondTechnicianId}
          WHERE id = NEW.project_id;
        END IF;
        RETURN NEW;
      END;
      $body$;
    `));
    await db.execute(sql.raw(`
      CREATE TRIGGER ${triggerName}
      BEFORE UPDATE ON homologacao_processos
      FOR EACH ROW EXECUTE FUNCTION ${functionName}();
    `));

    try {
      const result = await retryFailedHomologacaoDetailsReminder(projectId);

      expect(result).toMatchObject({ ok: false, reason: "claimed" });
      expect(vi.mocked(sendText)).not.toHaveBeenCalled();
      expect(await getReminderSends()).toHaveLength(0);
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${triggerName} ON homologacao_processos`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${functionName}()`));
    }
  });

  it("sends only once when two admin retries race for the same reminder", async () => {
    await prepareDueReminder(firstTechnicianId);
    await db
      .update(homologacaoProcessosTable)
      .set({ missingDetailsReminderWaitingForWindow: true })
      .where(eq(homologacaoProcessosTable.projectId, projectId));

    const results = await Promise.all([
      retryFailedHomologacaoDetailsReminder(projectId),
      retryFailedHomologacaoDetailsReminder(projectId),
    ]);
    const [process] = await db
      .select({ waitingForWindow: homologacaoProcessosTable.missingDetailsReminderWaitingForWindow })
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId));

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(vi.mocked(sendText)).toHaveBeenCalledTimes(1);
    expect(process.waitingForWindow).toBe(false);
    expect(await getReminderSends()).toHaveLength(1);
  });

  it("sends to the currently assigned technician, not the one from an older reminder", async () => {
    await prepareDueReminder(secondTechnicianId, firstTechnicianId);

    const result = await retryFailedHomologacaoDetailsReminder(projectId);
    const [process] = await db
      .select()
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId));
    const sends = await getReminderSends();

    expect(result).toMatchObject({ ok: true, status: "enviado" });
    expect(vi.mocked(sendText)).toHaveBeenCalledWith("5511999990202", expect.any(String));
    expect(process.missingDetailsReminderTechnicianId).toBe(secondTechnicianId);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      targetJid: "5511999990202",
      targetLabel: "Privado — Técnico atual",
      status: "enviado",
      sentBy: "admin",
    });
  });

  it("keeps a WhatsApp history entry for each attempt, including failed sends", async () => {
    await prepareDueReminder(firstTechnicianId);
    vi.mocked(sendText).mockResolvedValueOnce({ ok: false, error: "Gateway indisponível" });

    const failedResult = await retryFailedHomologacaoDetailsReminder(projectId);
    expect(failedResult).toMatchObject({
      ok: true,
      status: "falhou",
      error: "Gateway indisponível",
    });

    await prepareDueReminder(firstTechnicianId);
    const successfulResult = await retryFailedHomologacaoDetailsReminder(projectId);
    const sends = await getReminderSends();

    expect(successfulResult).toMatchObject({ ok: true, status: "enviado", error: null });
    expect(sends).toHaveLength(2);
    expect(sends.map(({ status, error, sentBy }) => ({ status, error, sentBy }))).toEqual([
      { status: "falhou", error: "Gateway indisponível", sentBy: "admin" },
      { status: "enviado", error: null, sentBy: "admin" },
    ]);
  });
});
