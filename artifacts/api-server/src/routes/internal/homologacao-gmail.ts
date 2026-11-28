import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  homologacaoGmailEventsTable,
  projectsTable,
} from "@workspace/db";
import { ENEL_STATUSES } from "../../lib/homologacao-enel-email-parser";
import {
  createGmailAuthorizationUrl,
  disconnectGmail,
  getGmailConnectionStatus,
  getOrCreateGmailSettings,
  updateGmailMonitorSettings,
} from "../../lib/homologacao-gmail-oauth";
import {
  resolveEnelEmailEvent,
  retryEnelEmailNotification,
  syncEnelGmail,
} from "../../lib/homologacao-email-monitor";

const router: IRouter = Router();

router.get("/homologacao/gmail/status", async (_req, res) => {
  try {
    const settings = await getOrCreateGmailSettings();
    res.json(getGmailConnectionStatus(settings));
  } catch (err) {
    res.status(500).json({ message: err instanceof Error ? err.message : "Falha ao consultar Gmail." });
  }
});

router.get("/homologacao/gmail/connect", async (_req, res) => {
  try {
    res.redirect(302, await createGmailAuthorizationUrl());
  } catch (err) {
    res.status(503).json({ message: err instanceof Error ? err.message : "Não foi possível iniciar a conexão Gmail." });
  }
});

router.post("/homologacao/gmail/disconnect", async (_req, res) => {
  try {
    await disconnectGmail();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: err instanceof Error ? err.message : "Falha ao desconectar Gmail." });
  }
});

const settingsSchema = z.object({
  senderAddress: z.string().email().max(254)
    .refine((value) => value.toLowerCase().endsWith("@enel.com"), "Use um remetente oficial @enel.com"),
  syncEnabled: z.boolean(),
});

router.patch("/homologacao/gmail/settings", async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Configuração inválida." });
    return;
  }
  try {
    const updated = await updateGmailMonitorSettings(parsed.data);
    res.json(getGmailConnectionStatus(updated));
  } catch (err) {
    res.status(500).json({ message: err instanceof Error ? err.message : "Falha ao salvar configuração." });
  }
});

router.post("/homologacao/gmail/sync", async (_req, res) => {
  const result = await syncEnelGmail({ force: true });
  res.status(result.ok ? 200 : result.busy ? 409 : 400).json(result);
});

router.get("/homologacao/gmail/events", async (_req, res) => {
  try {
    const events = await db.select({
      id: homologacaoGmailEventsTable.id,
      gmailMessageId: homologacaoGmailEventsTable.gmailMessageId,
      sender: homologacaoGmailEventsTable.sender,
      subject: homologacaoGmailEventsTable.subject,
      receivedAt: homologacaoGmailEventsTable.receivedAt,
      requestNumber: homologacaoGmailEventsTable.requestNumber,
      projectId: homologacaoGmailEventsTable.projectId,
      projectName: projectsTable.clientName,
      detectedStatus: homologacaoGmailEventsTable.detectedStatus,
      previousStatus: homologacaoGmailEventsTable.previousStatus,
      outcome: homologacaoGmailEventsTable.outcome,
      reviewReason: homologacaoGmailEventsTable.reviewReason,
      notificationStatus: homologacaoGmailEventsTable.notificationStatus,
      notifiedAt: homologacaoGmailEventsTable.notifiedAt,
      createdAt: homologacaoGmailEventsTable.createdAt,
    })
      .from(homologacaoGmailEventsTable)
      .leftJoin(projectsTable, eq(homologacaoGmailEventsTable.projectId, projectsTable.id))
      .orderBy(desc(homologacaoGmailEventsTable.createdAt))
      .limit(50);
    res.json(events);
  } catch (err) {
    res.status(500).json({ message: err instanceof Error ? err.message : "Falha ao listar atualizações." });
  }
});

const resolveSchema = z.object({
  projectId: z.number().int().positive(),
  requestNumber: z.string().min(6).max(20).regex(/^\d+$/),
  status: z.enum(ENEL_STATUSES),
});

router.post("/homologacao/gmail/events/:id/resolve", async (req, res) => {
  const eventId = Number(req.params.id);
  const parsed = resolveSchema.safeParse(req.body);
  if (!Number.isSafeInteger(eventId) || eventId <= 0 || !parsed.success) {
    res.status(400).json({ message: parsed.success ? "ID de atualização inválido." : parsed.error.issues[0]?.message });
    return;
  }
  try {
    res.json(await resolveEnelEmailEvent({ eventId, ...parsed.data }));
  } catch (err) {
    res.status(400).json({ message: err instanceof Error ? err.message : "Falha ao revisar atualização." });
  }
});

router.post("/homologacao/gmail/events/:id/retry-notification", async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isSafeInteger(eventId) || eventId <= 0) {
    res.status(400).json({ message: "ID de atualização inválido." });
    return;
  }
  try {
    res.json({ notification: await retryEnelEmailNotification(eventId) });
  } catch (err) {
    res.status(400).json({ message: err instanceof Error ? err.message : "Falha ao reenviar aviso." });
  }
});

export default router;

