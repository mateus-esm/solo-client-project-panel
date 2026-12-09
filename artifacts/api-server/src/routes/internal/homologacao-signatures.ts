import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  clientIntakeSubmissionsTable,
  documentsTable,
  isHomologacaoSignatureDocumentName,
  isHomologacaoProject,
  projectsTable,
  whatsappGroupsTable,
} from "@workspace/db/schema";
import { and, eq } from "drizzle-orm";
import {
  cancelHomologacaoEnvelopeDocument,
  createHomologacaoEnvelope,
  getHomologacaoEnvelopeState,
  notifyHomologacaoSignerViaWhatsapp,
} from "../../lib/clicksign";
import { autoAdvanceHomologacao } from "../../lib/homologacao-workflow";
import { buildHomologacaoSignatureInviteText } from "../../lib/messaging";
import { sendText } from "../../lib/whatsmiau";

const router: IRouter = Router();

function parseId(value: string | string[]): number {
  return Number.parseInt(Array.isArray(value) ? value[0] ?? "" : value, 10);
}

function digits(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function hasFirstAndLastName(value: string): boolean {
  return value.trim().split(/\s+/).filter(Boolean).length >= 2;
}

router.post("/projects/:projectId/documents/:documentId/release", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }

  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  const [project] = await db.select().from(projectsTable)
    .where(eq(projectsTable.id, projectId)).limit(1);
  if (!document || !project || !isHomologacaoSignatureDocumentName(document.name)) {
    res.status(404).json({ message: "Documento de homologação não encontrado." });
    return;
  }
  if (!document.objectPath || !document.fileUrl) {
    res.status(409).json({ message: "O documento ainda não foi anexado." });
    return;
  }
  if (document.signatureApplicable === false) {
    res.status(409).json({ message: "Este documento foi marcado como não aplicável." });
    return;
  }
  if (document.signatureStatus === "client_signed_pending_review") {
    res.status(409).json({ message: "O cliente já enviou uma cópia assinada; confirme a revisão." });
    return;
  }
  if (document.signatureStatus === "signed") {
    res.status(409).json({ message: "Este documento já está assinado." });
    return;
  }
  if (!["awaiting_release", "refused", "expired"].includes(document.signatureStatus ?? "")) {
    res.status(409).json({ message: "O documento não está aguardando liberação." });
    return;
  }

  const [intake] = await db.select({ data: clientIntakeSubmissionsTable.data })
    .from(clientIntakeSubmissionsTable)
    .where(eq(clientIntakeSubmissionsTable.projectId, projectId)).limit(1);
  const clientData = intake?.data ?? {};
  const submittedName = String(clientData.nomeCompleto ?? "").trim();
  const clientName = hasFirstAndLastName(submittedName)
    ? submittedName
    : String(project.clientName ?? "").trim();
  if (!hasFirstAndLastName(clientName)) {
    res.status(400).json({
      message: "Informe nome e sobrenome no cadastro do projeto ou no formulário do cliente antes de liberar a assinatura.",
    });
    return;
  }

  const [locked] = await db.update(documentsTable).set({ signatureStatus: "preparing" })
    .where(and(
      eq(documentsTable.id, documentId),
      eq(documentsTable.signatureStatus, document.signatureStatus!),
    )).returning({ id: documentsTable.id });
  if (!locked) {
    res.status(409).json({ message: "Outro gestor já está preparando este documento." });
    return;
  }

  try {
    const clientEmail = String(clientData.email ?? project.clientEmail ?? "").trim();
    const phone = String(clientData.telefone ?? project.clientPhone ?? "");
    const clientDocument = digits(clientData.cpf ?? clientData.cnpj ?? "");
    const party = { name: clientName, email: clientEmail, phone, document: clientDocument };
    const result = await createHomologacaoEnvelope({
      projectId,
      documentName: document.name,
      objectPath: document.objectPath,
      client: party,
    });
    const now = new Date();
    await db.update(documentsTable).set({
      signatureStatus: "sent",
      signatureDeliveryMode: "whatsapp",
      signatureReleasedAt: now,
      signatureOriginalObjectPath: document.signatureOriginalObjectPath ?? document.objectPath,
      signatureResubmissionObjectPath: null,
      clicksignEnvelopeId: result.envelopeId,
      clicksignDocumentId: result.documentId,
      clicksignSignerId: result.clientSignerId,
      clicksignEnvironment: result.environment,
    }).where(eq(documentsTable.id, documentId));

    let clientNoticeSent = true;
    let clientNoticeError: string | undefined;
    try {
      await notifyHomologacaoSignerViaWhatsapp(
        result.envelopeId,
        result.clientSignerId,
        result.environment,
      );
    } catch (notificationError) {
      clientNoticeSent = false;
      clientNoticeError = notificationError instanceof Error
        ? notificationError.message
        : "A Clicksign não confirmou o envio pelo WhatsApp.";
      req.log.warn(
        { projectId, documentId, err: notificationError },
        "Clicksign envelope is active but its direct WhatsApp notice failed",
      );
    }

    const [clientGroup] = await db.select({ jid: whatsappGroupsTable.jid })
      .from(whatsappGroupsTable)
      .where(and(
        eq(whatsappGroupsTable.projectId, projectId),
        eq(whatsappGroupsTable.kind, "cliente"),
      )).limit(1);
    const message = buildHomologacaoSignatureInviteText(clientName, document.name, projectId);
    const groupNotice = clientGroup?.jid
      ? await sendText(clientGroup.jid, message)
      : { ok: false as const, error: "Grupo do cliente não cadastrado." };
    if (!groupNotice.ok) {
      req.log.warn(
        { projectId, documentId, error: groupNotice.error },
        "Clicksign envelope is active, but the client-group notice could not be sent",
      );
    }
    res.json({
      ok: true,
      signatureStatus: "sent",
      envelopeId: result.envelopeId,
      groupNoticeSent: Boolean(clientGroup?.jid && groupNotice.ok),
      clientNoticeSent,
      ...(clientNoticeError ? { clientNoticeError } : {}),
      ...(!groupNotice.ok ? { groupNoticeError: groupNotice.error } : {}),
    });
  } catch (error) {
    await db.update(documentsTable).set({ signatureStatus: document.signatureStatus })
      .where(eq(documentsTable.id, documentId));
    req.log.error({ err: error, projectId, documentId }, "Could not release homologation document to Clicksign");
    res.status(502).json({
      message: error instanceof Error ? error.message : "Não foi possível liberar o documento para assinatura.",
    });
  }
});

router.post("/projects/:projectId/documents/:documentId/fallback-whatsapp", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }

  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  const [project] = await db.select().from(projectsTable)
    .where(eq(projectsTable.id, projectId)).limit(1);
  if (!document || !project || !isHomologacaoSignatureDocumentName(document.name)) {
    res.status(404).json({ message: "Documento de homologação não encontrado." });
    return;
  }
  if (
    document.signatureStatus !== "sent"
    || document.signatureDeliveryMode === "whatsapp"
    || !document.clicksignEnvelopeId
    || !document.clicksignDocumentId
    || !document.clicksignSignerId
  ) {
    res.status(409).json({ message: "Este documento não está em assinatura pelo portal." });
    return;
  }
  if (!document.objectPath || !document.fileUrl) {
    res.status(409).json({ message: "O documento original não está disponível." });
    return;
  }

  const [locked] = await db.update(documentsTable).set({ signatureStatus: "preparing" })
    .where(and(
      eq(documentsTable.id, documentId),
      eq(documentsTable.signatureStatus, "sent"),
    )).returning({ id: documentsTable.id });
  if (!locked) {
    res.status(409).json({ message: "Outro gestor já está atualizando este envio." });
    return;
  }

  let oldEnvelopeCanceled = false;
  try {
    const oldState = await getHomologacaoEnvelopeState(
      document.clicksignEnvelopeId,
      document.clicksignDocumentId,
      document.clicksignEnvironment ?? "sandbox",
    );
    if (oldState.envelopeStatus === "running" && oldState.documentStatus === "running") {
      await cancelHomologacaoEnvelopeDocument(
        document.clicksignEnvelopeId,
        document.clicksignDocumentId,
        document.clicksignEnvironment ?? "sandbox",
      );
      oldEnvelopeCanceled = true;
    } else if (
      oldState.envelopeStatus !== "canceled"
      && oldState.documentStatus !== "canceled"
    ) {
      await db.update(documentsTable).set({ signatureStatus: "sent" })
        .where(eq(documentsTable.id, documentId));
      res.status(409).json({
        message: "O envelope não está cancelado nem em andamento; confira o status na Clicksign antes de trocar o canal.",
      });
      return;
    } else {
      oldEnvelopeCanceled = true;
    }

    const [intake] = await db.select({ data: clientIntakeSubmissionsTable.data })
      .from(clientIntakeSubmissionsTable)
      .where(eq(clientIntakeSubmissionsTable.projectId, projectId)).limit(1);
    const clientData = intake?.data ?? {};
    const clientName = String(clientData.nomeCompleto ?? project.clientName).trim();
    const clientEmail = String(clientData.email ?? project.clientEmail ?? "").trim();
    const phone = String(clientData.telefone ?? project.clientPhone ?? "");
    const clientDocument = digits(clientData.cpf ?? clientData.cnpj ?? "");
    const result = await createHomologacaoEnvelope({
      projectId,
      documentName: document.name,
      objectPath: document.signatureOriginalObjectPath ?? document.objectPath,
      client: { name: clientName, email: clientEmail, phone, document: clientDocument },
    });
    await db.update(documentsTable).set({
      signatureStatus: "sent",
      signatureDeliveryMode: "whatsapp",
      signatureReleasedAt: new Date(),
      signatureOriginalObjectPath: document.signatureOriginalObjectPath ?? document.objectPath,
      signatureResubmissionObjectPath: null,
      clicksignEnvelopeId: result.envelopeId,
      clicksignDocumentId: result.documentId,
      clicksignSignerId: result.clientSignerId,
      clicksignEnvironment: result.environment,
    }).where(eq(documentsTable.id, documentId));
    let whatsappNoticeSent = true;
    let whatsappNoticeError: string | undefined;
    try {
      await notifyHomologacaoSignerViaWhatsapp(result.envelopeId, result.clientSignerId, result.environment);
    } catch (notificationError) {
      whatsappNoticeSent = false;
      whatsappNoticeError = notificationError instanceof Error
        ? notificationError.message
        : "A Clicksign não confirmou o envio pelo WhatsApp.";
      req.log.warn(
        { projectId, documentId, err: notificationError },
        "WhatsApp Clicksign envelope created but client notification failed",
      );
    }
    try {
      await autoAdvanceHomologacao(projectId);
    } catch (advanceError) {
      req.log.warn({ projectId, documentId, err: advanceError }, "Could not update homologation phase after WhatsApp release");
    }
    req.log.info(
      { projectId, documentId, previousEnvelopeId: document.clicksignEnvelopeId, envelopeId: result.envelopeId },
      "Recreated homologation signature envelope with WhatsApp delivery",
    );
    res.json({
      ok: true,
      signatureStatus: "sent",
      signatureDeliveryMode: "whatsapp",
      whatsappNoticeSent,
      ...(whatsappNoticeError ? { whatsappNoticeError } : {}),
      envelopeId: result.envelopeId,
    });
  } catch (error) {
    await db.update(documentsTable).set({
      signatureStatus: oldEnvelopeCanceled ? "expired" : "sent",
      signatureDeliveryMode: oldEnvelopeCanceled ? "portal" : document.signatureDeliveryMode,
    }).where(eq(documentsTable.id, documentId));
    req.log.error({ err: error, projectId, documentId }, "Could not switch homologation signature to WhatsApp");
    res.status(502).json({
      message: error instanceof Error ? error.message : "Não foi possível trocar para assinatura via WhatsApp.",
    });
  }
});

router.post("/projects/:projectId/documents/:documentId/resend-whatsapp", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }
  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  if (
    !document
    || document.signatureStatus !== "sent"
    || document.signatureDeliveryMode !== "whatsapp"
    || !document.clicksignEnvelopeId
    || !document.clicksignDocumentId
    || !document.clicksignSignerId
  ) {
    res.status(409).json({ message: "Não há solicitação Clicksign via WhatsApp ativa para reenviar." });
    return;
  }

  try {
    const state = await getHomologacaoEnvelopeState(
      document.clicksignEnvelopeId,
      document.clicksignDocumentId,
      document.clicksignEnvironment ?? "sandbox",
    );
    if (state.envelopeStatus !== "running" || state.documentStatus !== "running") {
      res.status(409).json({ message: "A solicitação não está mais ativa na Clicksign." });
      return;
    }
    await notifyHomologacaoSignerViaWhatsapp(
      document.clicksignEnvelopeId,
      document.clicksignSignerId,
      document.clicksignEnvironment ?? "sandbox",
    );
    res.json({ ok: true, resent: true });
  } catch (error) {
    req.log.error({ err: error, projectId, documentId }, "Could not resend Clicksign signature request via WhatsApp");
    res.status(502).json({
      message: error instanceof Error ? error.message : "Não foi possível reenviar a solicitação pelo WhatsApp.",
    });
  }
});

router.post("/projects/:projectId/documents/:documentId/confirm-manual", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }
  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  if (!document || !isHomologacaoSignatureDocumentName(document.name)) {
    res.status(404).json({ message: "Documento de homologação não encontrado." });
    return;
  }
  if (document.signatureStatus !== "client_signed_pending_review" || !document.signatureResubmissionObjectPath) {
    res.status(409).json({ message: "Não há um documento assinado aguardando conferência." });
    return;
  }
  const objectPath = document.signatureResubmissionObjectPath;
  const [updated] = await db.update(documentsTable).set({
    fileUrl: `/api/storage${objectPath}`,
    objectPath,
    signatureOriginalObjectPath: document.signatureOriginalObjectPath ?? document.objectPath,
    signatureResubmissionObjectPath: null,
    signatureStatus: "signed",
    signatureSignedAt: new Date(),
    uploadedAt: new Date(),
    type: "available_download",
  }).where(eq(documentsTable.id, documentId)).returning();
  await autoAdvanceHomologacao(projectId);
  res.json({ id: updated.id, signatureStatus: updated.signatureStatus, fileUrl: updated.fileUrl });
});

router.post("/projects/:projectId/documents/:documentId/mark-not-applicable", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }
  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  if (!document || !isHomologacaoSignatureDocumentName(document.name) || !/rateio/i.test(document.name)) {
    res.status(404).json({ message: "Documento de Rateio não encontrado." });
    return;
  }
  if (["sent", "signed", "client_signed_pending_review"].includes(document.signatureStatus ?? "")) {
    res.status(409).json({ message: "O Rateio já está em um fluxo de assinatura." });
    return;
  }
  const [updated] = await db.update(documentsTable).set({
    signatureApplicable: false,
    signatureStatus: "not_applicable",
  }).where(eq(documentsTable.id, documentId)).returning();
  await autoAdvanceHomologacao(projectId);
  res.json({ id: updated.id, signatureApplicable: false, signatureStatus: updated.signatureStatus });
});

router.post("/projects/:projectId/documents/:documentId/mark-applicable", async (req, res) => {
  const projectId = parseId(req.params.projectId);
  const documentId = parseId(req.params.documentId);
  if (!Number.isInteger(projectId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "Projeto ou documento inválido." });
    return;
  }
  const [document] = await db.select().from(documentsTable).where(and(
    eq(documentsTable.id, documentId),
    eq(documentsTable.projectId, projectId),
  )).limit(1);
  if (!document || !/rateio/i.test(document.name) || !isHomologacaoSignatureDocumentName(document.name)) {
    res.status(404).json({ message: "Documento de Rateio não encontrado." });
    return;
  }
  const [project] = await db.select({
    stage: projectsTable.stage,
    subStage: projectsTable.subStage,
    homologacaoTechnicianId: projectsTable.homologacaoTechnicianId,
  }).from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1);
  if (!project || !isHomologacaoProject(project)) {
    res.status(404).json({ message: "Projeto de homologação não encontrado." });
    return;
  }
  if (["preparing", "sent", "signed", "client_signed_pending_review"].includes(document.signatureStatus ?? "")) {
    res.status(409).json({ message: "O Rateio já está em um fluxo de assinatura." });
    return;
  }
  const [updated] = await db.update(documentsTable).set({
    signatureApplicable: true,
    signatureStatus: document.fileUrl ? "awaiting_release" : "pending",
  }).where(eq(documentsTable.id, documentId)).returning();
  await autoAdvanceHomologacao(projectId);
  res.json({ id: updated.id, signatureApplicable: true, signatureStatus: updated.signatureStatus });
});

export default router;
