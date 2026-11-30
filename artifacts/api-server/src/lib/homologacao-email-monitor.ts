import { and, eq, isNull, lt, or } from "drizzle-orm";
import {
  db,
  homologacaoGmailEventsTable,
  homologacaoGmailSettingsTable,
  homologacaoProcessosTable,
  projectsTable,
  whatsappGroupsTable,
  whatsappSendsTable,
} from "@workspace/db";
import {
  fetchGmailJson,
  getGmailProfile,
  getOrCreateGmailSettings,
} from "./homologacao-gmail-connector";
import {
  DEFAULT_ENEL_SENDER,
  extractPlainTextFromGmailPayload,
  hasEnelAuthenticationPass,
  parseEnelEmail,
  type EnelStatus,
} from "./homologacao-enel-email-parser";
import { isWhatsAppConfigured, sendText } from "./whatsmiau";
import { autoAdvanceHomologacao } from "./homologacao-workflow";

const PAGE_SIZE = 100;
const LEASE_MS = 4 * 60 * 1000;
const ENEL_PORTAL_URL = "https://www.eneldistribuicao.com.br/PortalGD/ENELCE/Acessante/pages/consulta.jsf";

interface GmailMessageRef {
  id: string;
  threadId?: string;
}

interface GmailMessage {
  id: string;
  threadId?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: Array<{ name?: string; value?: string }>;
    body?: { data?: string };
    parts?: unknown[];
  };
}

interface GmailMessageList {
  messages?: GmailMessageRef[];
  nextPageToken?: string;
}

function headersToMap(headers: Array<{ name?: string; value?: string }> | undefined) {
  const result: Record<string, string> = {};
  for (const header of headers ?? []) {
    if (header.name) result[header.name.toLowerCase()] = header.value ?? "";
  }
  return result;
}

function emailAddress(raw: string | undefined): string {
  const value = raw?.trim() ?? "";
  const inBrackets = value.match(/<\s*([^<>]+)\s*>/);
  return (inBrackets?.[1] ?? value).trim().toLowerCase();
}

function safeSubject(raw: string | undefined): string | null {
  if (!raw) return null;
  return raw.replace(/[\r\n]+/g, " ").slice(0, 240);
}

function gmailAfterQuery(cursor: Date): string {
  // Gmail accepts Unix seconds in the after: search operator. Look back slightly
  // and deduplicate by message ID to avoid losing mail on a timestamp boundary.
  return `after:${Math.max(0, Math.floor((cursor.getTime() - 2_000) / 1_000))}`;
}

async function listNewMessages(sender: string, cursor: Date): Promise<GmailMessageRef[]> {
  const q = `from:${sender} ${gmailAfterQuery(cursor)}`;
  const messages: GmailMessageRef[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q, maxResults: String(PAGE_SIZE) });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await fetchGmailJson<GmailMessageList>(`messages?${params.toString()}`);
    messages.push(...(page.messages ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return messages;
}

async function getMessage(messageId: string): Promise<GmailMessage> {
  return fetchGmailJson<GmailMessage>(`messages/${encodeURIComponent(messageId)}?format=full`);
}

function buildGroupMessage(input: { clientName: string; requestNumber: string; status: string }): string {
  return [
    "📩 *Atualização da Enel*",
    `Projeto: ${input.clientName}`,
    `Nº da solicitação: ${input.requestNumber}`,
    `Status informado: ${input.status}`,
    "",
    `Consulte a solicitação no portal oficial da Enel: ${ENEL_PORTAL_URL}`,
    "Use as credenciais da empresa pelo gerenciador seguro. Não envie senhas neste grupo.",
  ].join("\n");
}

async function sendEventNotification(input: {
  eventId: number;
  projectId: number;
  requestNumber: string;
  status: string;
}): Promise<"sent" | "failed" | "no_group"> {
  const [[project], [group]] = await Promise.all([
    db.select({ clientName: projectsTable.clientName })
      .from(projectsTable)
      .where(eq(projectsTable.id, input.projectId))
      .limit(1),
    db.select({ jid: whatsappGroupsTable.jid, subject: whatsappGroupsTable.subject })
      .from(whatsappGroupsTable)
      .where(and(
        eq(whatsappGroupsTable.projectId, input.projectId),
        eq(whatsappGroupsTable.kind, "homologacao"),
      ))
      .limit(1),
  ]);
  if (!project || !group?.jid) {
    await db.update(homologacaoGmailEventsTable)
      .set({ notificationStatus: "no_group" })
      .where(eq(homologacaoGmailEventsTable.id, input.eventId));
    return "no_group";
  }
  if (!isWhatsAppConfigured()) {
    await db.update(homologacaoGmailEventsTable)
      .set({ notificationStatus: "failed", reviewReason: "WhatsApp não configurado no servidor." })
      .where(eq(homologacaoGmailEventsTable.id, input.eventId));
    return "failed";
  }

  const body = buildGroupMessage({
    clientName: project.clientName,
    requestNumber: input.requestNumber,
    status: input.status,
  });
  const result = await sendText(group.jid, body);
  const sent = result.ok;
  await db.insert(whatsappSendsTable).values({
    projectId: input.projectId,
    templateCode: "HML-ENEL-UPDATE",
    targetType: "grupo",
    targetKind: "homologacao",
    targetJid: group.jid,
    targetLabel: group.subject,
    body,
    status: sent ? "enviado" : "falhou",
    error: sent ? null : result.error,
    sentBy: "system",
  });
  await db.update(homologacaoGmailEventsTable)
    .set({
      notificationStatus: sent ? "sent" : "failed",
      notifiedAt: sent ? new Date() : null,
      ...(sent ? {} : { reviewReason: `Atualização salva; WhatsApp falhou: ${result.error}` }),
    })
    .where(eq(homologacaoGmailEventsTable.id, input.eventId));
  return sent ? "sent" : "failed";
}

async function recordReviewEvent(
  eventId: number,
  parsed: ReturnType<typeof parseEnelEmail>,
  reason: string,
  projectId: number | null = null,
): Promise<void> {
  await db.update(homologacaoGmailEventsTable)
    .set({
      requestNumber: parsed.requestNumber,
      detectedStatus: parsed.status,
      projectId,
      outcome: "needs_review",
      reviewReason: reason,
    })
    .where(eq(homologacaoGmailEventsTable.id, eventId));
}

async function processGmailMessage(
  ref: GmailMessageRef,
  sender: string,
  cursor: Date,
): Promise<"updated" | "review" | "unchanged" | "ignored" | "duplicate"> {
  const message = await getMessage(ref.id);
  const headers = headersToMap(message.payload?.headers);
  const actualSender = emailAddress(headers.from);
  const timestamp = message.internalDate ? Number(message.internalDate) : Number.NaN;
  const receivedAt = Number.isFinite(timestamp) ? new Date(timestamp) : null;
  if (!actualSender || !message.id) return "ignored";
  if (receivedAt && receivedAt.getTime() <= cursor.getTime() - 1_000) return "duplicate";

  const [created] = await db.insert(homologacaoGmailEventsTable)
    .values({
      gmailMessageId: message.id,
      threadId: message.threadId ?? ref.threadId ?? null,
      sender: actualSender,
      subject: safeSubject(headers.subject),
      receivedAt: receivedAt && !Number.isNaN(receivedAt.getTime()) ? receivedAt : null,
      outcome: "processing",
    })
    .onConflictDoNothing({ target: homologacaoGmailEventsTable.gmailMessageId })
    .returning({ id: homologacaoGmailEventsTable.id });
  if (!created) return "duplicate";

  if (actualSender !== sender.toLowerCase()) {
    await db.update(homologacaoGmailEventsTable)
      .set({ outcome: "ignored_sender", reviewReason: "O remetente real não corresponde ao remetente autorizado." })
      .where(eq(homologacaoGmailEventsTable.id, created.id));
    return "ignored";
  }

  const body = extractPlainTextFromGmailPayload(message.payload);
  const parsed = parseEnelEmail(`${headers.subject ?? ""}\n${body}`);
  if (!hasEnelAuthenticationPass(headers)) {
    await recordReviewEvent(created.id, parsed, "O e-mail não trouxe validação SPF, DKIM ou DMARC aprovada para enel.com.");
    return "review";
  }
  if (parsed.reason || !parsed.requestNumber || !parsed.status) {
    await recordReviewEvent(created.id, parsed, parsed.reason ?? "Atualização incompleta.");
    return "review";
  }

  const matches = await db.select({
    id: homologacaoProcessosTable.id,
    projectId: homologacaoProcessosTable.projectId,
    enelStatus: homologacaoProcessosTable.enelStatus,
  })
    .from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.numeroSolicitacao, parsed.requestNumber))
    .limit(2);
  if (matches.length !== 1) {
    await recordReviewEvent(
      created.id,
      parsed,
      matches.length === 0
        ? "Nenhum processo cadastrado tem este número de solicitação."
        : "Mais de um processo tem este número de solicitação.",
    );
    return "review";
  }

  const process = matches[0];
  if (process.enelStatus === parsed.status) {
    await db.update(homologacaoGmailEventsTable)
      .set({
        requestNumber: parsed.requestNumber,
        projectId: process.projectId,
        detectedStatus: parsed.status,
        previousStatus: process.enelStatus,
        outcome: "unchanged",
        reviewReason: "O processo já estava neste status; nenhuma mensagem foi enviada.",
      })
      .where(eq(homologacaoGmailEventsTable.id, created.id));
    await autoAdvanceHomologacao(process.projectId);
    return "unchanged";
  }

  await db.transaction(async (tx) => {
    await tx.update(homologacaoProcessosTable)
      .set({ enelStatus: parsed.status, enelStatusUpdatedAt: receivedAt ?? new Date(), updatedAt: new Date() })
      .where(eq(homologacaoProcessosTable.projectId, process.projectId));
    await tx.update(homologacaoGmailEventsTable)
      .set({
        requestNumber: parsed.requestNumber,
        projectId: process.projectId,
        detectedStatus: parsed.status,
        previousStatus: process.enelStatus,
        outcome: "updated",
        reviewReason: null,
        notificationStatus: "sending",
      })
      .where(eq(homologacaoGmailEventsTable.id, created.id));
  });
  await sendEventNotification({
    eventId: created.id,
    projectId: process.projectId,
    requestNumber: parsed.requestNumber,
    status: parsed.status,
  });
  await autoAdvanceHomologacao(process.projectId);
  return "updated";
}

export interface EnelSyncResult {
  ok: boolean;
  busy?: boolean;
  scanned?: number;
  updated?: number;
  needsReview?: number;
  unchanged?: number;
  message?: string;
}

export async function syncEnelGmail(options: { force?: boolean } = {}): Promise<EnelSyncResult> {
  const settings = await getOrCreateGmailSettings();
  if (!settings.syncEnabled && !options.force) {
    return { ok: false, message: "A sincronização está pausada." };
  }
  let connectedEmail: string;
  try {
    connectedEmail = (await getGmailProfile()).emailAddress!.trim().toLowerCase();
  } catch (err) {
    const message = err instanceof Error ? err.message : "O conector Gmail do Replit não está disponível.";
    await db.update(homologacaoGmailSettingsTable)
      .set({
        lastSyncStatus: "failed",
        lastSyncError: message.slice(0, 300),
        syncLeaseUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(homologacaoGmailSettingsTable.id, settings.id));
    return { ok: false, message };
  }
  const now = new Date();
  const [lease] = await db.update(homologacaoGmailSettingsTable)
    .set({
      syncLeaseUntil: new Date(now.getTime() + LEASE_MS),
      lastSyncStatus: "syncing",
      lastSyncError: null,
      connectedEmail,
      updatedAt: now,
    })
    .where(and(
      eq(homologacaoGmailSettingsTable.id, settings.id),
      or(
        isNull(homologacaoGmailSettingsTable.syncLeaseUntil),
        lt(homologacaoGmailSettingsTable.syncLeaseUntil, now),
      ),
    ))
    .returning({ id: homologacaoGmailSettingsTable.id });
  if (!lease) return { ok: false, busy: true, message: "Outra sincronização ainda está em andamento." };

  try {
    const cursor = settings.lastSyncAt ?? now;
    const refs = await listNewMessages(settings.senderAddress || DEFAULT_ENEL_SENDER, cursor);
    const ordered = [...refs].reverse();
    let updated = 0;
    let needsReview = 0;
    let unchanged = 0;
    for (const ref of ordered) {
      let result: Awaited<ReturnType<typeof processGmailMessage>>;
      try {
        result = await processGmailMessage(
          ref,
          settings.senderAddress || DEFAULT_ENEL_SENDER,
          cursor,
        );
      } catch (err) {
        await db.update(homologacaoGmailEventsTable)
          .set({
            outcome: "needs_review",
            reviewReason: "Não foi possível processar este e-mail. Confira a caixa Gmail e revise o status antes de tentar novamente.",
          })
          .where(and(
            eq(homologacaoGmailEventsTable.gmailMessageId, ref.id),
            eq(homologacaoGmailEventsTable.outcome, "processing"),
          ));
        throw err;
      }
      if (result === "updated") updated += 1;
      else if (result === "review") needsReview += 1;
      else if (result === "unchanged") unchanged += 1;
    }
    await db.update(homologacaoGmailSettingsTable)
      .set({
        lastSyncAt: new Date(),
        lastSyncStatus: "ok",
        lastSyncError: null,
        connectedEmail,
        syncLeaseUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(homologacaoGmailSettingsTable.id, settings.id));
    return { ok: true, scanned: refs.length, updated, needsReview, unchanged };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Falha ao consultar o Gmail.";
    await db.update(homologacaoGmailSettingsTable)
      .set({
        lastSyncStatus: "failed",
        lastSyncError: message.slice(0, 300),
        syncLeaseUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(homologacaoGmailSettingsTable.id, settings.id));
    return { ok: false, message };
  }
}

export async function resolveEnelEmailEvent(input: {
  eventId: number;
  projectId: number;
  requestNumber: string;
  status: EnelStatus;
}): Promise<{ outcome: "updated" | "unchanged"; notification: "sent" | "failed" | "no_group" | "not_needed" }> {
  const [event] = await db.select()
    .from(homologacaoGmailEventsTable)
    .where(eq(homologacaoGmailEventsTable.id, input.eventId))
    .limit(1);
  if (!event || event.outcome !== "needs_review") {
    throw new Error("Este e-mail não está mais aguardando revisão.");
  }
  const [process] = await db.select()
    .from(homologacaoProcessosTable)
    .where(and(
      eq(homologacaoProcessosTable.projectId, input.projectId),
      eq(homologacaoProcessosTable.numeroSolicitacao, input.requestNumber),
    ))
    .limit(1);
  if (!process) throw new Error("O número informado não corresponde à ficha do processo selecionado.");

  if (process.enelStatus === input.status) {
    await db.update(homologacaoGmailEventsTable)
      .set({
        projectId: input.projectId,
        requestNumber: input.requestNumber,
        detectedStatus: input.status,
        previousStatus: process.enelStatus,
        outcome: "unchanged",
        reviewReason: "Revisado pelo administrador; o status já estava atualizado.",
      })
      .where(eq(homologacaoGmailEventsTable.id, input.eventId));
    await autoAdvanceHomologacao(input.projectId);
    return { outcome: "unchanged", notification: "not_needed" };
  }

  await db.transaction(async (tx) => {
    await tx.update(homologacaoProcessosTable)
      .set({ enelStatus: input.status, enelStatusUpdatedAt: event.receivedAt ?? new Date(), updatedAt: new Date() })
      .where(eq(homologacaoProcessosTable.projectId, input.projectId));
    await tx.update(homologacaoGmailEventsTable)
      .set({
        projectId: input.projectId,
        requestNumber: input.requestNumber,
        detectedStatus: input.status,
        previousStatus: process.enelStatus,
        outcome: "updated",
        reviewReason: "Status confirmado por um administrador.",
        notificationStatus: "sending",
      })
      .where(eq(homologacaoGmailEventsTable.id, input.eventId));
  });
  const notification = await sendEventNotification({
    eventId: input.eventId,
    projectId: input.projectId,
    requestNumber: input.requestNumber,
    status: input.status,
  });
  await autoAdvanceHomologacao(input.projectId);
  return { outcome: "updated", notification };
}

export async function retryEnelEmailNotification(eventId: number): Promise<"sent" | "failed" | "no_group"> {
  const [event] = await db.select()
    .from(homologacaoGmailEventsTable)
    .where(eq(homologacaoGmailEventsTable.id, eventId))
    .limit(1);
  if (
    !event
    || event.outcome !== "updated"
    || event.notificationStatus === "sent"
    || !event.projectId
    || !event.requestNumber
    || !event.detectedStatus
  ) {
    throw new Error("Este aviso não pode ser reenviado.");
  }
  return sendEventNotification({
    eventId,
    projectId: event.projectId,
    requestNumber: event.requestNumber,
    status: event.detectedStatus,
  });
}

export async function startEnelGmailMonitor(intervalMs = 2 * 60 * 60_000): Promise<void> {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    syncEnelGmail()
      .catch(() => undefined)
      .finally(() => { running = false; });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
}
