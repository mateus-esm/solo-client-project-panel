import { db } from "@workspace/db";
import {
  homologacaoProcessosTable,
  homologacaoReminderSettingsTable,
  homologacaoTechniciansTable,
  projectsTable,
  whatsappSendsTable,
} from "@workspace/db/schema";
import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { logger } from "./logger";
import {
  buildHomologacaoDetailsReminder,
  isInsideHomologacaoReminderWindow,
  isHomologacaoReminderDue,
  isHomologacaoReminderProjectActive,
  missingHomologacaoDetails,
  nextHomologacaoReminderWindowStart,
  type HomologacaoReminderWindow,
} from "./homologacao-details";
import { getPortalUrl } from "./messaging";
import { isPlausibleBrazilianPhone, isWhatsAppConfigured, sendText } from "./whatsmiau";

export const DEFAULT_HOMOLOGACAO_REMINDER_INTERVAL_HOURS = 24;
const SETTINGS_ROW_ID = 1;

export async function getHomologacaoReminderSettings() {
  let [settings] = await db
    .select()
    .from(homologacaoReminderSettingsTable)
    .where(eq(homologacaoReminderSettingsTable.id, SETTINGS_ROW_ID))
    .limit(1);

  if (!settings) {
    await db
      .insert(homologacaoReminderSettingsTable)
      .values({ id: SETTINGS_ROW_ID })
      .onConflictDoNothing();
    [settings] = await db
      .select()
      .from(homologacaoReminderSettingsTable)
      .where(eq(homologacaoReminderSettingsTable.id, SETTINGS_ROW_ID))
      .limit(1);
  }

  return settings ?? {
    id: SETTINGS_ROW_ID,
    intervalHours: DEFAULT_HOMOLOGACAO_REMINDER_INTERVAL_HOURS,
    startTime: "09:00",
    endTime: "17:00",
    timeZone: "America/Sao_Paulo",
    allowedDays: [1, 2, 3, 4, 5],
    updatedAt: new Date(),
  };
}

export type HomologacaoReminderSettingsInput = HomologacaoReminderWindow & {
  intervalHours: number;
};

export async function updateHomologacaoReminderSettings(
  values: HomologacaoReminderSettingsInput,
) {
  const [settings] = await db
    .insert(homologacaoReminderSettingsTable)
    .values({ id: SETTINGS_ROW_ID, ...values, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: homologacaoReminderSettingsTable.id,
      set: { ...values, updatedAt: new Date() },
    })
    .returning();
  const now = new Date();
  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderNextAt: sql`COALESCE(
        ${homologacaoProcessosTable.missingDetailsReminderLastAttemptAt},
        ${now}
      ) + (${values.intervalHours} * interval '1 hour')`,
      missingDetailsReminderWaitingForWindow: false,
      updatedAt: now,
    })
    .where(and(
      isNotNull(homologacaoProcessosTable.missingDetailsReminderTechnicianId),
      isNotNull(homologacaoProcessosTable.missingDetailsReminderNextAt),
    ));
  return settings;
}

async function deferReminderUntilAllowedWindow(
  projectId: number,
  technicianId: number,
  nextAt: Date,
): Promise<void> {
  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderNextAt: nextAt,
      missingDetailsReminderWaitingForWindow: true,
      updatedAt: new Date(),
    })
    .where(and(
      eq(homologacaoProcessosTable.projectId, projectId),
      eq(homologacaoProcessosTable.missingDetailsReminderTechnicianId, technicianId),
      sql`EXISTS (
        SELECT 1 FROM ${projectsTable}
        WHERE ${projectsTable.id} = ${homologacaoProcessosTable.projectId}
          AND ${projectsTable.homologacaoTechnicianId} = ${technicianId}
      )`,
    ));
}

async function cancelReminder(projectId: number): Promise<void> {
  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderTechnicianId: null,
      missingDetailsReminderNextAt: null,
      missingDetailsReminderWaitingForWindow: false,
      missingDetailsReminderLastStatus: "cancelado",
      updatedAt: new Date(),
    })
    .where(eq(homologacaoProcessosTable.projectId, projectId));
}

async function getOrCreateProcess(projectId: number) {
  let [process] = await db
    .select()
    .from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .limit(1);
  if (process) return process;

  await db
    .insert(homologacaoProcessosTable)
    .values({ projectId })
    .onConflictDoNothing({ target: homologacaoProcessosTable.projectId });
  [process] = await db
    .select()
    .from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .limit(1);
  return process;
}

async function recordReminderAttempt(input: {
  projectId: number;
  technicianId: number;
  technicianName: string;
  phone: string;
  clientName: string;
  portalUrl: string;
  intervalHours: number;
  sentBy?: "system" | "admin";
}): Promise<boolean> {
  const now = new Date();
  const nextAt = new Date(now.getTime() + input.intervalHours * 60 * 60 * 1000);
  const cooldownExpired = or(
    isNull(homologacaoProcessosTable.missingDetailsReminderLastAttemptAt),
    lte(
      homologacaoProcessosTable.missingDetailsReminderLastAttemptAt,
      new Date(now.getTime() - input.intervalHours * 60 * 60 * 1000),
    ),
  );

  // Claim the reminder window atomically so multiple API instances cannot send
  // the same reminder at once. The EXISTS clause rechecks the live assignment.
  const [claim] = await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderTechnicianId: input.technicianId,
      missingDetailsReminderLastAttemptAt: now,
      missingDetailsReminderNextAt: nextAt,
      missingDetailsReminderWaitingForWindow: false,
      missingDetailsReminderLastStatus: "enviando",
      updatedAt: now,
    })
    .where(
      and(
        eq(homologacaoProcessosTable.projectId, input.projectId),
        or(
          isNull(homologacaoProcessosTable.missingDetailsReminderNextAt),
          lte(homologacaoProcessosTable.missingDetailsReminderNextAt, now),
        ),
        cooldownExpired,
        sql`EXISTS (
          SELECT 1 FROM ${projectsTable}
          WHERE ${projectsTable.id} = ${homologacaoProcessosTable.projectId}
            AND ${projectsTable.homologacaoTechnicianId} = ${input.technicianId}
        )`,
      ),
    )
    .returning({ projectId: homologacaoProcessosTable.projectId });

  if (!claim) return false;

  // Recheck ownership and required values after claiming. A reassignment or
  // completed form between the first scan and this send must cancel the send.
  const [[project], [process]] = await Promise.all([
    db
      .select({
        technicianId: projectsTable.homologacaoTechnicianId,
        stage: projectsTable.stage,
        homologacaoPago: projectsTable.homologacaoPago,
        dataDePagamento: projectsTable.dataDePagamento,
      })
      .from(projectsTable)
      .where(eq(projectsTable.id, input.projectId))
      .limit(1),
    db
      .select()
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, input.projectId))
      .limit(1),
  ]);
  if (
    project?.technicianId !== input.technicianId ||
    !process ||
    !isHomologacaoReminderProjectActive({
      projectStage: project.stage,
      homologacaoPaid: project.homologacaoPago,
      dataDePagamento: project.dataDePagamento,
      kanbanStage: process.kanbanStage,
    }) ||
    missingHomologacaoDetails(process).length === 0
  ) {
    await cancelReminder(input.projectId);
    return false;
  }

  const missing = missingHomologacaoDetails(process);
  const text = buildHomologacaoDetailsReminder(
    input.technicianName,
    input.projectId,
    input.clientName,
    missing,
    input.portalUrl,
  );

  if (!isPlausibleBrazilianPhone(input.phone)) {
    const error = "Telefone do técnico inválido. Corrija o número antes de tentar novamente.";
    await db.insert(whatsappSendsTable).values({
      projectId: input.projectId,
      templateCode: "HML-MISSING",
      targetType: "privado",
      targetKind: "homologacao",
      targetJid: input.phone,
      targetLabel: `Privado — ${input.technicianName}`,
      body: text,
      status: "falhou",
      error,
      sentBy: input.sentBy ?? "system",
    });
    await db
      .update(homologacaoProcessosTable)
      .set({ missingDetailsReminderLastStatus: "falhou", updatedAt: new Date() })
      .where(eq(homologacaoProcessosTable.projectId, input.projectId));
    logger.warn({ projectId: input.projectId, error }, "Homologação reminder failed");
    return true;
  }

  const sent = await sendText(input.phone, text);
  await db.insert(whatsappSendsTable).values({
    projectId: input.projectId,
    templateCode: "HML-MISSING",
    targetType: "privado",
    targetKind: "homologacao",
    targetJid: input.phone,
    targetLabel: `Privado — ${input.technicianName}`,
    body: text,
    status: sent.ok ? "enviado" : "falhou",
    error: sent.ok ? null : sent.error,
    sentBy: input.sentBy ?? "system",
  });

  const [[currentProject], [currentProcess]] = await Promise.all([
    db
      .select({
        technicianId: projectsTable.homologacaoTechnicianId,
        stage: projectsTable.stage,
        homologacaoPago: projectsTable.homologacaoPago,
        dataDePagamento: projectsTable.dataDePagamento,
      })
      .from(projectsTable)
      .where(eq(projectsTable.id, input.projectId))
      .limit(1),
    db
      .select()
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, input.projectId))
      .limit(1),
  ]);
  const stillMissing = currentProcess
    && isHomologacaoReminderProjectActive({
      projectStage: currentProject?.stage,
      homologacaoPaid: currentProject?.homologacaoPago,
      dataDePagamento: currentProject?.dataDePagamento,
      kanbanStage: currentProcess.kanbanStage,
    })
    && missingHomologacaoDetails(currentProcess).length > 0;

  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderLastStatus: sent.ok ? "enviado" : "falhou",
      ...(sent.ok ? { missingDetailsReminderLastSentAt: new Date() } : {}),
      ...(currentProject?.technicianId !== input.technicianId || !stillMissing
        ? {
            missingDetailsReminderTechnicianId: null,
            missingDetailsReminderNextAt: null,
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(homologacaoProcessosTable.projectId, input.projectId));

  if (!sent.ok) {
    logger.warn({ projectId: input.projectId, error: sent.error }, "Homologação reminder failed");
  }
  return true;
}

export type HomologacaoReminderRetryResult =
  | { ok: true; status: "enviado" | "falhou"; error: string | null }
  | {
      ok: false;
      reason: "not_found" | "not_failed" | "details_complete" | "inactive_project" | "no_technician" | "not_configured" | "cooldown" | "claimed";
      message: string;
      retryAt?: Date;
    };

export async function retryFailedHomologacaoDetailsReminder(
  projectId: number,
): Promise<HomologacaoReminderRetryResult> {
  const [project] = await db
    .select({
      id: projectsTable.id,
      clientName: projectsTable.clientName,
      technicianId: projectsTable.homologacaoTechnicianId,
      stage: projectsTable.stage,
      homologacaoPago: projectsTable.homologacaoPago,
      dataDePagamento: projectsTable.dataDePagamento,
    })
    .from(projectsTable)
    .where(eq(projectsTable.id, projectId))
    .limit(1);
  if (!project) {
    return { ok: false, reason: "not_found", message: "Projeto não encontrado." };
  }

  const process = await getOrCreateProcess(projectId);
  if (!process || process.missingDetailsReminderLastStatus !== "falhou") {
    return {
      ok: false,
      reason: "not_failed",
      message: "Só é possível tentar novamente após uma falha no último lembrete.",
    };
  }
  if (!isHomologacaoReminderProjectActive({
    projectStage: project.stage,
    homologacaoPaid: project.homologacaoPago,
    dataDePagamento: project.dataDePagamento,
    kanbanStage: process.kanbanStage,
  })) {
    return {
      ok: false,
      reason: "inactive_project",
      message: "O projeto está concluído, pausado ou pago; lembretes não são enviados.",
    };
  }
  if (missingHomologacaoDetails(process).length === 0) {
    return {
      ok: false,
      reason: "details_complete",
      message: "Os dados obrigatórios já foram preenchidos; nenhum lembrete é necessário.",
    };
  }
  if (project.technicianId == null) {
    return {
      ok: false,
      reason: "no_technician",
      message: "Não há técnico atribuído a este projeto.",
    };
  }
  if (!isWhatsAppConfigured()) {
    return {
      ok: false,
      reason: "not_configured",
      message: "O WhatsApp não está configurado no servidor.",
    };
  }

  const settings = await getHomologacaoReminderSettings();
  if (
    !isHomologacaoReminderDue(
      process.missingDetailsReminderLastAttemptAt,
      process.missingDetailsReminderNextAt,
      settings.intervalHours,
    )
  ) {
    const retryAtCandidates = [
      process.missingDetailsReminderNextAt,
      process.missingDetailsReminderLastAttemptAt
        ? new Date(process.missingDetailsReminderLastAttemptAt.getTime() + settings.intervalHours * 60 * 60 * 1000)
        : null,
    ].filter((value): value is Date => value !== null);
    const retryAt = retryAtCandidates.length
      ? new Date(Math.max(...retryAtCandidates.map((value) => value.getTime())))
      : undefined;
    return {
      ok: false,
      reason: "cooldown",
      message: "Aguarde o fim do intervalo configurado antes de tentar novamente.",
      ...(retryAt ? { retryAt } : {}),
    };
  }

  const [technician] = await db
    .select({
      id: homologacaoTechniciansTable.id,
      name: homologacaoTechniciansTable.name,
      phone: homologacaoTechniciansTable.phone,
    })
    .from(homologacaoTechniciansTable)
    .where(eq(homologacaoTechniciansTable.id, project.technicianId))
    .limit(1);
  if (!technician?.phone) {
    return {
      ok: false,
      reason: "no_technician",
      message: "O técnico atribuído não tem telefone cadastrado.",
    };
  }

  const attempted = await recordReminderAttempt({
    projectId,
    technicianId: technician.id,
    technicianName: technician.name,
    phone: technician.phone,
    clientName: project.clientName,
    portalUrl: getPortalUrl(),
    intervalHours: settings.intervalHours,
    sentBy: "admin",
  });
  if (!attempted) {
    return {
      ok: false,
      reason: "claimed",
      message: "O lembrete mudou ou já está sendo processado. Atualize a ficha e tente novamente se ainda houver falha.",
    };
  }

  const [[updatedProcess], [latestSend]] = await Promise.all([
    db
      .select({ status: homologacaoProcessosTable.missingDetailsReminderLastStatus })
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId))
      .limit(1),
    db
      .select({ error: whatsappSendsTable.error })
      .from(whatsappSendsTable)
      .where(
        and(
          eq(whatsappSendsTable.projectId, projectId),
          eq(whatsappSendsTable.templateCode, "HML-MISSING"),
          eq(whatsappSendsTable.targetKind, "homologacao"),
        ),
      )
      .orderBy(sql`${whatsappSendsTable.createdAt} DESC, ${whatsappSendsTable.id} DESC`)
      .limit(1),
  ]);
  return {
    ok: true,
    status: updatedProcess?.status === "enviado" ? "enviado" : "falhou",
    error: latestSend?.error ?? null,
  };
}

async function scheduleFirstReminder(
  projectId: number,
  technicianId: number,
  intervalHours: number,
): Promise<void> {
  const now = new Date();
  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderTechnicianId: technicianId,
      missingDetailsReminderNextAt: new Date(now.getTime() + intervalHours * 60 * 60 * 1000),
      missingDetailsReminderLastStatus: "agendado",
      updatedAt: now,
    })
    .where(
      and(
        eq(homologacaoProcessosTable.projectId, projectId),
        isNull(homologacaoProcessosTable.missingDetailsReminderNextAt),
        isNull(homologacaoProcessosTable.missingDetailsReminderLastAttemptAt),
        sql`EXISTS (
          SELECT 1 FROM ${projectsTable}
          WHERE ${projectsTable.id} = ${homologacaoProcessosTable.projectId}
            AND ${projectsTable.homologacaoTechnicianId} = ${technicianId}
        )`,
      ),
    );
}

export async function runHomologacaoDetailsReminders(): Promise<number> {
  if (!isWhatsAppConfigured()) return 0;
  const settings = await getHomologacaoReminderSettings();
  const assignedProjects = await db
    .select({
      id: projectsTable.id,
      clientName: projectsTable.clientName,
      technicianId: projectsTable.homologacaoTechnicianId,
      stage: projectsTable.stage,
      homologacaoPago: projectsTable.homologacaoPago,
      dataDePagamento: projectsTable.dataDePagamento,
    })
    .from(projectsTable)
    .where(isNotNull(projectsTable.homologacaoTechnicianId));

  await db
    .update(homologacaoProcessosTable)
    .set({
      missingDetailsReminderTechnicianId: null,
      missingDetailsReminderNextAt: null,
      missingDetailsReminderWaitingForWindow: false,
      missingDetailsReminderLastStatus: sql`CASE
        WHEN ${homologacaoProcessosTable.missingDetailsReminderLastStatus} = 'agendado'
          OR ${homologacaoProcessosTable.missingDetailsReminderWaitingForWindow}
        THEN 'cancelado'
        ELSE ${homologacaoProcessosTable.missingDetailsReminderLastStatus}
      END`,
      updatedAt: new Date(),
    })
    .where(sql`NOT EXISTS (
      SELECT 1 FROM ${projectsTable}
      WHERE ${projectsTable.id} = ${homologacaoProcessosTable.projectId}
        AND ${projectsTable.homologacaoTechnicianId} = ${homologacaoProcessosTable.missingDetailsReminderTechnicianId}
    )`);

  let attempts = 0;
  for (const project of assignedProjects) {
    if (project.technicianId == null) continue;
    const process = await getOrCreateProcess(project.id);
    if (!process) continue;

    if (!isHomologacaoReminderProjectActive({
      projectStage: project.stage,
      homologacaoPaid: project.homologacaoPago,
      dataDePagamento: project.dataDePagamento,
      kanbanStage: process.kanbanStage,
    })) {
      await cancelReminder(project.id);
      continue;
    }

    const missing = missingHomologacaoDetails(process);
    if (missing.length === 0) {
      await db
        .update(homologacaoProcessosTable)
        .set({
          missingDetailsReminderTechnicianId: null,
          missingDetailsReminderNextAt: null,
          missingDetailsReminderWaitingForWindow: false,
          missingDetailsReminderLastStatus: sql`CASE
            WHEN ${homologacaoProcessosTable.missingDetailsReminderLastStatus} = 'agendado'
              OR ${homologacaoProcessosTable.missingDetailsReminderWaitingForWindow}
            THEN 'concluido'
            ELSE ${homologacaoProcessosTable.missingDetailsReminderLastStatus}
          END`,
          updatedAt: new Date(),
        })
        .where(eq(homologacaoProcessosTable.projectId, project.id));
      continue;
    }

    const [technician] = await db
      .select({
        id: homologacaoTechniciansTable.id,
        name: homologacaoTechniciansTable.name,
        phone: homologacaoTechniciansTable.phone,
      })
      .from(homologacaoTechniciansTable)
      .where(eq(homologacaoTechniciansTable.id, project.technicianId))
      .limit(1);
    if (!technician?.phone) continue;

    // Delay the first outbound reminder until one full configured interval has
    // elapsed, avoiding a bulk message burst when this feature is first enabled.
    if (
      !process.missingDetailsReminderLastAttemptAt &&
      !process.missingDetailsReminderNextAt
    ) {
      await scheduleFirstReminder(project.id, technician.id, settings.intervalHours);
      continue;
    }

    if (
      !isHomologacaoReminderDue(
        process.missingDetailsReminderLastAttemptAt,
        process.missingDetailsReminderNextAt,
        settings.intervalHours,
      )
    ) continue;

    const now = new Date();
    if (!isInsideHomologacaoReminderWindow(now, settings)) {
      await deferReminderUntilAllowedWindow(
        project.id,
        technician.id,
        nextHomologacaoReminderWindowStart(now, settings),
      );
      continue;
    }

    const attempted = await recordReminderAttempt({
      projectId: project.id,
      technicianId: technician.id,
      technicianName: technician.name,
      phone: technician.phone,
      clientName: project.clientName,
      portalUrl: getPortalUrl(),
      intervalHours: settings.intervalHours,
    });
    if (attempted) attempts += 1;
  }
  return attempts;
}

let reminderTimer: NodeJS.Timeout | null = null;
let reminderRunning = false;

export function startHomologacaoDetailsReminderJob(intervalMs = 60_000): void {
  if (reminderTimer) return;
  const run = () => {
    if (reminderRunning) return;
    reminderRunning = true;
    runHomologacaoDetailsReminders()
      .catch((err) => logger.error({ err }, "Homologação missing-details reminder job failed"))
      .finally(() => {
        reminderRunning = false;
      });
  };
  run();
  reminderTimer = setInterval(run, intervalMs);
  reminderTimer.unref();
}
