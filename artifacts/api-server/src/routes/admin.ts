import { Router, type IRouter } from "express";
import multer from "multer";
import type { RequestHandler } from "express";
import { db } from "@workspace/db";
import {
  projectsTable,
  projectAccessEmailsTable,
  documentsTable,
  notificationsTable,
  paymentsTable,
  schedulingRequestsTable,
  DEFAULT_SECTION_VISIBILITY,
  isHomologacaoProject,
  isHomologacaoSignatureDocumentName,
  type SectionVisibility,
} from "@workspace/db/schema";
import { eq, desc, and } from "drizzle-orm";
import { requireAdmin, verifyAdminPassword, createAdminSession, deleteAdminSession, resolveAdminSessionId } from "../lib/adminAuth";
import { createClientViewSession } from "../lib/auth";
import { comprovanteStore } from "../lib/comprovanteStore";
import { ObjectStorageService } from "../lib/objectStorage";
import { stepCompletionPercent } from "../lib/jestor";
import {
  sendWhatsApp,
  sendInviteEmail,
  sendMessageEmail,
  buildInviteWhatsAppText,
  buildMessageWhatsAppText,
} from "../lib/messaging";
import { autoAdvanceHomologacao } from "../lib/homologacao-workflow";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();

const ALLOWED_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/jpg"];
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const _upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE } });
const uploadSingle: RequestHandler = (req, res, next) => {
  _upload.single("file")(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ message: "Arquivo muito grande. Máximo de 10 MB." });
      return;
    }
    next(err as Error);
  });
};


// ─── Admin Auth ───────────────────────────────────────────────────────────────

router.post("/admin/auth/login", async (req, res) => {
  const { password } = req.body as { password?: string };
  if (!password) {
    res.status(400).json({ message: "Senha obrigatória" });
    return;
  }
  const valid = await verifyAdminPassword(password);
  if (!valid) {
    res.status(401).json({ message: "Senha incorreta" });
    return;
  }
  const token = await createAdminSession();
  res.cookie("solo_admin_session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });
  res.json({ ok: true });
});

router.post("/admin/auth/dev-login", async (req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ message: "Not found" });
    return;
  }

  try {
    const token = await createAdminSession();
    res.cookie("solo_admin_session", token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.json({ ok: true, dev: true });
  } catch (err) {
    req.log.error({ err }, "Admin dev login failed");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/auth/logout", async (req, res) => {
  const token = req.cookies?.solo_admin_session;
  if (token) await deleteAdminSession(token);
  res.clearCookie("solo_admin_session", { path: "/" });
  res.json({ ok: true });
});

router.get("/admin/auth/check", requireAdmin, (_req, res) => {
  res.json({ ok: true });
});

// ─── Projects ─────────────────────────────────────────────────────────────────

function formatProject(p: typeof projectsTable.$inferSelect) {
  return {
    id: p.id,
    jestorId: p.jestorId,
    clientName: p.clientName,
    clientEmail: p.clientEmail,
    clientPhone: p.clientPhone,
    systemPower: p.systemPower,
    statusStep: p.statusStep,
    statusProjeto: p.statusProjeto,
    trackingCode: p.trackingCode,
    trackingCarrier: p.trackingCarrier,
    city: p.city,
    state: p.state,
    completionPercent: p.completionPercent,
    estimatedActivation: p.estimatedActivation,
    notes: p.notes,
    estimatedDate: p.estimatedDate,
    valorProjeto: p.valorProjeto,
    formaDePagamento: p.formaDePagamento,
    observacoesGerais: p.observacoesGerais,
    dataInicioPrevista: p.dataInicioPrevista,
    dataConclusaoPrevista: p.dataConclusaoPrevista,
    dataDeFechamento: p.dataDeFechamento,
    dataDePagamento: p.dataDePagamento,
    dataDeCompras: p.dataDeCompras,
    dataDeEntregaDoEquipamento: p.dataDeEntregaDoEquipamento,
    schedulingLink: p.schedulingLink ?? null,
    sectionVisibility: (p.sectionVisibility as SectionVisibility) ?? { ...DEFAULT_SECTION_VISIBILITY },
    createdAt: p.createdAt.toISOString(),
  };
}

router.get("/admin/projects", requireAdmin, async (req, res) => {
  try {
    const projects = await db.select().from(projectsTable).orderBy(desc(projectsTable.createdAt));
    res.json(projects.map(formatProject));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list projects");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects", requireAdmin, async (req, res) => {
  try {
    const {
      clientName, clientEmail, clientPhone, systemPower, statusStep,
      city, state, valorProjeto, formaDePagamento, observacoesGerais,
      notes, estimatedActivation, trackingCode, trackingCarrier,
      dataInicioPrevista, dataConclusaoPrevista, dataDeFechamento,
      dataDePagamento, dataDeCompras, dataDeEntregaDoEquipamento,
      schedulingLink, sectionVisibility,
    } = req.body;

    if (!clientName || !clientEmail) {
      res.status(400).json({ message: "Nome e email do cliente são obrigatórios" });
      return;
    }

    const step = Number(statusStep ?? 1);
    const [project] = await db
      .insert(projectsTable)
      .values({
        clientName,
        clientEmail: String(clientEmail).toLowerCase(),
        clientPhone: clientPhone || null,
        systemPower: Number(systemPower ?? 0),
        statusStep: step,
        completionPercent: stepCompletionPercent(step),
        city: city ?? "",
        state: state ?? "",
        valorProjeto: valorProjeto ? Number(valorProjeto) : null,
        formaDePagamento: formaDePagamento || null,
        observacoesGerais: observacoesGerais || null,
        notes: notes || null,
        estimatedActivation: estimatedActivation || null,
        trackingCode: trackingCode || null,
        trackingCarrier: trackingCarrier || null,
        dataInicioPrevista: dataInicioPrevista || null,
        dataConclusaoPrevista: dataConclusaoPrevista || null,
        dataDeFechamento: dataDeFechamento || null,
        dataDePagamento: dataDePagamento || null,
        dataDeCompras: dataDeCompras || null,
        dataDeEntregaDoEquipamento: dataDeEntregaDoEquipamento || null,
        schedulingLink: schedulingLink || null,
        sectionVisibility: sectionVisibility ?? DEFAULT_SECTION_VISIBILITY,
      })
      .returning();

    req.log.info({ project_id: project.id }, "Admin: project created");
    res.status(201).json(formatProject(project));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to create project");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.get("/admin/projects/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) { res.status(404).json({ message: "Projeto não encontrado" }); return; }
    res.json(formatProject(project));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to get project");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects/:id/view-as-client", requireAdmin, async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ message: "Projeto inválido" });
    return;
  }
  const adminToken = req.cookies?.solo_admin_session;
  const adminSessionId = adminToken ? await resolveAdminSessionId(adminToken) : null;
  if (!adminSessionId) {
    res.status(401).json({ message: "Sessão admin expirada" });
    return;
  }
  const [project] = await db
    .select({ id: projectsTable.id })
    .from(projectsTable)
    .where(eq(projectsTable.id, id))
    .limit(1);
  if (!project) {
    res.status(404).json({ message: "Projeto não encontrado" });
    return;
  }
  const token = await createClientViewSession(id, adminSessionId);
  res.cookie("solo_view_session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 15 * 60 * 1000,
    path: "/",
  });
  req.log.info({ project_id: id, admin_session_id: adminSessionId }, "Admin started client portal view");
  res.json({ ok: true, expiresInSeconds: 15 * 60 });
});

router.patch("/admin/projects/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const {
      clientName, clientEmail, clientPhone, systemPower, statusStep,
      city, state, valorProjeto, formaDePagamento, observacoesGerais,
      notes, estimatedActivation, trackingCode, trackingCarrier,
      dataInicioPrevista, dataConclusaoPrevista, dataDeFechamento,
      dataDePagamento, dataDeCompras, dataDeEntregaDoEquipamento,
      schedulingLink, sectionVisibility,
    } = req.body;

    const updateData: Partial<typeof projectsTable.$inferInsert> = {};
    if (clientName !== undefined) updateData.clientName = clientName;
    if (clientEmail !== undefined) updateData.clientEmail = String(clientEmail).toLowerCase();
    if (clientPhone !== undefined) updateData.clientPhone = clientPhone || null;
    if (systemPower !== undefined) updateData.systemPower = Number(systemPower);
    if (statusStep !== undefined) {
      const step = Number(statusStep);
      updateData.statusStep = step;
      updateData.completionPercent = stepCompletionPercent(step);
    }
    if (city !== undefined) updateData.city = city;
    if (state !== undefined) updateData.state = state;
    if (valorProjeto !== undefined) updateData.valorProjeto = valorProjeto ? Number(valorProjeto) : null;
    if (formaDePagamento !== undefined) updateData.formaDePagamento = formaDePagamento || null;
    if (observacoesGerais !== undefined) updateData.observacoesGerais = observacoesGerais || null;
    if (notes !== undefined) updateData.notes = notes || null;
    if (estimatedActivation !== undefined) updateData.estimatedActivation = estimatedActivation || null;
    if (trackingCode !== undefined) updateData.trackingCode = trackingCode || null;
    if (trackingCarrier !== undefined) updateData.trackingCarrier = trackingCarrier || null;
    if (dataInicioPrevista !== undefined) updateData.dataInicioPrevista = dataInicioPrevista || null;
    if (dataConclusaoPrevista !== undefined) updateData.dataConclusaoPrevista = dataConclusaoPrevista || null;
    if (dataDeFechamento !== undefined) updateData.dataDeFechamento = dataDeFechamento || null;
    if (dataDePagamento !== undefined) updateData.dataDePagamento = dataDePagamento || null;
    if (dataDeCompras !== undefined) updateData.dataDeCompras = dataDeCompras || null;
    if (dataDeEntregaDoEquipamento !== undefined) updateData.dataDeEntregaDoEquipamento = dataDeEntregaDoEquipamento || null;
    if (schedulingLink !== undefined) updateData.schedulingLink = schedulingLink || null;
    if (sectionVisibility !== undefined) updateData.sectionVisibility = sectionVisibility;

    const [updated] = Object.keys(updateData).length > 0
      ? await db.update(projectsTable).set(updateData).where(eq(projectsTable.id, id)).returning()
      : await db.select().from(projectsTable).where(eq(projectsTable.id, id));

    if (!updated) { res.status(404).json({ message: "Projeto não encontrado" }); return; }
    res.json(formatProject(updated));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to update project");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.get("/admin/projects/:id/access-emails", requireAdmin, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId)) {
      res.status(400).json({ message: "ID de projeto inválido" });
      return;
    }
    const emails = await db
      .select()
      .from(projectAccessEmailsTable)
      .where(eq(projectAccessEmailsTable.projectId, projectId))
      .orderBy(projectAccessEmailsTable.id);
    res.json(emails);
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list project access emails");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects/:id/access-emails", requireAdmin, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    if (!Number.isInteger(projectId) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ message: "Informe um e-mail válido" });
      return;
    }

    const [project] = await db
      .select({ id: projectsTable.id, clientEmail: projectsTable.clientEmail })
      .from(projectsTable)
      .where(eq(projectsTable.id, projectId))
      .limit(1);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    if (project.clientEmail.toLowerCase() === email) {
      res.status(400).json({ message: "Este e-mail já é o acesso principal do projeto" });
      return;
    }

    const [access] = await db
      .insert(projectAccessEmailsTable)
      .values({ projectId, email })
      .onConflictDoNothing()
      .returning();
    if (!access) {
      res.status(409).json({ message: "Este e-mail já tem acesso a este projeto" });
      return;
    }
    res.status(201).json(access);
  } catch (err) {
    req.log.error({ err }, "Admin: failed to add project access email");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.delete("/admin/projects/:id/access-emails/:emailId", requireAdmin, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const emailId = Number(req.params.emailId);
    if (!Number.isInteger(projectId) || !Number.isInteger(emailId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    await db
      .delete(projectAccessEmailsTable)
      .where(and(eq(projectAccessEmailsTable.id, emailId), eq(projectAccessEmailsTable.projectId, projectId)));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to remove project access email");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.delete("/admin/projects/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    await db.delete(projectsTable).where(eq(projectsTable.id, id));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to delete project");
    res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Documents ────────────────────────────────────────────────────────────────

function formatDocument(d: typeof documentsTable.$inferSelect) {
  return {
    id: d.id,
    projectId: d.projectId,
    name: d.name,
    type: d.type,
    category: d.category,
    displayCategory: d.displayCategory ?? (d.category === "entrada" ? "cliente" : "engenharia"),
    required: d.required,
    description: d.description ?? null,
    fileUrl: d.fileUrl ?? null,
    objectPath: d.objectPath ?? null,
    uploadedAt: d.uploadedAt ? d.uploadedAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
  };
}

router.get("/admin/projects/:id/documents", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const docs = await db.select().from(documentsTable).where(eq(documentsTable.projectId, projectId)).orderBy(documentsTable.createdAt);
    res.json(docs.map(formatDocument));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list documents");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects/:id/documents", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const { name, category, displayCategory, required, description } = req.body;
    if (!name || !category) { res.status(400).json({ message: "name e category são obrigatórios" }); return; }

    const [doc] = await db.insert(documentsTable).values({
      projectId, name, type: "pending_upload",
      category, displayCategory: displayCategory || null, required: Boolean(required), description: description || null,
    }).returning();
    res.status(201).json(formatDocument(doc));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to create document");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.patch("/admin/documents/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const { name, category, displayCategory, required, description } = req.body;

    const update: Partial<typeof documentsTable.$inferInsert> = {};
    if (name !== undefined) update.name = name;
    if (category !== undefined) update.category = category;
    if (required !== undefined) update.required = Boolean(required);
    if (description !== undefined) update.description = description || null;
    if (displayCategory !== undefined) update.displayCategory = displayCategory || null;

    const [updated] = Object.keys(update).length > 0
      ? await db.update(documentsTable).set(update).where(eq(documentsTable.id, id)).returning()
      : await db.select().from(documentsTable).where(eq(documentsTable.id, id));

    if (!updated) { res.status(404).json({ message: "Documento não encontrado" }); return; }
    res.json(formatDocument(updated));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to update document");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/documents/:id/upload", requireAdmin, uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (!req.file) { res.status(400).json({ message: "Arquivo não enviado" }); return; }
  const { mimetype, buffer } = req.file;
  if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
    res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." }); return;
  }
  try {
    const [doc] = await db.select().from(documentsTable).where(eq(documentsTable.id, id));
    if (!doc) { res.status(404).json({ message: "Documento não encontrado" }); return; }

    let isHomologacaoSignature = false;
    if (isHomologacaoSignatureDocumentName(doc.name)) {
      const [project] = await db.select({
        stage: projectsTable.stage,
        subStage: projectsTable.subStage,
        homologacaoTechnicianId: projectsTable.homologacaoTechnicianId,
      }).from(projectsTable).where(eq(projectsTable.id, doc.projectId)).limit(1);
      isHomologacaoSignature = Boolean(project && isHomologacaoProject(project));
      if (project && !isHomologacaoSignature) {
        res.status(404).json({ message: "Documento de assinatura de homologação não encontrado." });
        return;
      }
    }
    if (isHomologacaoSignature) {
      if (mimetype !== "application/pdf") {
        res.status(400).json({ message: "Os documentos para assinatura devem estar em PDF." });
        return;
      }
      if (doc.signatureApplicable === false) {
        res.status(409).json({ message: "Este documento foi marcado como não aplicável." });
        return;
      }
      if (doc.name.toLocaleLowerCase("pt-BR").includes("rateio") && doc.signatureApplicable !== true) {
        res.status(409).json({ message: "Confirme que o Rateio se aplica antes de anexar o documento." });
        return;
      }
      if (
        ["preparing", "sent", "signed", "client_signed_pending_review", "refused", "expired"].includes(doc.signatureStatus ?? "")
        || (doc.fileUrl && doc.signatureStatus !== "awaiting_release")
      ) {
        res.status(409).json({ message: "Só é possível anexar ou substituir antes da liberação para assinatura." });
        return;
      }
    }

    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const gcsRes = await fetch(uploadURL, { method: "PUT", body: buffer, headers: { "Content-Type": mimetype } });
    if (!gcsRes.ok) { res.status(502).json({ message: "Falha ao enviar para o armazenamento" }); return; }

    const fileUrl = `/api/storage${objectPath}`;
    const [updated] = await db.update(documentsTable)
      .set({
        fileUrl,
        objectPath,
        uploadedAt: new Date(),
        type: "available_download",
        ...(isHomologacaoSignature ? {
          signatureStatus: "awaiting_release",
          signatureDeliveryMode: null,
          signatureApplicable: doc.signatureApplicable,
          signatureReleasedAt: null,
          signatureSignedAt: null,
          signatureOriginalObjectPath: null,
          signatureResubmissionObjectPath: null,
          clicksignEnvelopeId: null,
          clicksignDocumentId: null,
          clicksignSignerId: null,
        } : {}),
      })
      .where(eq(documentsTable.id, id)).returning();

    await autoAdvanceHomologacao(doc.projectId);
    res.json(formatDocument(updated));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to upload document");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.delete("/admin/documents/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    await db.delete(documentsTable).where(eq(documentsTable.id, id));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to delete document");
    res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Payments ─────────────────────────────────────────────────────────────────

function formatPayment(p: typeof paymentsTable.$inferSelect) {
  return {
    id: p.id, projectId: p.projectId,
    installmentNumber: p.installmentNumber, amount: p.amount,
    dueDate: p.dueDate, paidDate: p.paidDate ?? null,
    status: p.status, description: p.description ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

router.get("/admin/projects/:id/payments", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const payments = await db.select().from(paymentsTable).where(eq(paymentsTable.projectId, projectId)).orderBy(paymentsTable.installmentNumber);
    res.json(payments.map(formatPayment));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list payments"); res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects/:id/payments", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const { installmentNumber, amount, dueDate, paidDate, status, description } = req.body;
    if (!installmentNumber || amount === undefined || !dueDate) {
      res.status(400).json({ message: "installmentNumber, amount e dueDate são obrigatórios" }); return;
    }
    const [payment] = await db.insert(paymentsTable).values({
      projectId, installmentNumber: Number(installmentNumber), amount: Number(amount),
      dueDate, paidDate: paidDate || null, status: status ?? "pending", description: description || null,
    }).returning();
    if (payment.status === "paid" || payment.status === "pago") {
      await autoAdvanceHomologacao(projectId);
    }
    res.status(201).json(formatPayment(payment));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to create payment"); res.status(500).json({ message: "Erro interno" });
  }
});

router.patch("/admin/payments/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const { installmentNumber, amount, dueDate, paidDate, status, description } = req.body;
    const update: Partial<typeof paymentsTable.$inferInsert> = {};
    if (installmentNumber !== undefined) update.installmentNumber = Number(installmentNumber);
    if (amount !== undefined) update.amount = Number(amount);
    if (dueDate !== undefined) update.dueDate = dueDate;
    if (paidDate !== undefined) update.paidDate = paidDate || null;
    if (status !== undefined) update.status = status;
    if (description !== undefined) update.description = description || null;
    const [updated] = await db.update(paymentsTable).set(update).where(eq(paymentsTable.id, id)).returning();
    if (!updated) { res.status(404).json({ message: "Pagamento não encontrado" }); return; }
    await autoAdvanceHomologacao(updated.projectId);
    res.json(formatPayment(updated));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to update payment"); res.status(500).json({ message: "Erro interno" });
  }
});

router.delete("/admin/payments/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    await db.delete(paymentsTable).where(eq(paymentsTable.id, id));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to delete payment"); res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Notifications ────────────────────────────────────────────────────────────

router.get("/admin/projects/:id/notifications", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const notifs = await db.select().from(notificationsTable).where(eq(notificationsTable.projectId, projectId)).orderBy(desc(notificationsTable.createdAt));
    res.json(notifs.map((n) => ({ id: n.id, projectId: n.projectId, title: n.title, message: n.message, read: n.read, createdAt: n.createdAt.toISOString() })));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list notifications"); res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/admin/projects/:id/notifications", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const { title, message } = req.body;
    if (!title || !message) { res.status(400).json({ message: "title e message são obrigatórios" }); return; }
    const [notif] = await db.insert(notificationsTable).values({ projectId, title, message, read: false }).returning();
    res.status(201).json({ id: notif.id, projectId: notif.projectId, title: notif.title, message: notif.message, read: notif.read, createdAt: notif.createdAt.toISOString() });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to create notification"); res.status(500).json({ message: "Erro interno" });
  }
});

router.delete("/admin/notifications/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    await db.delete(notificationsTable).where(eq(notificationsTable.id, id));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to delete notification"); res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Invite ───────────────────────────────────────────────────────────────────

router.post("/admin/projects/:id/invite", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const { channel, customMessage } = req.body as { channel?: string; customMessage?: string };
    if (!channel || !["whatsapp", "email", "both"].includes(channel)) {
      res.status(400).json({ message: "channel deve ser whatsapp, email ou both" }); return;
    }
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, projectId));
    if (!project) { res.status(404).json({ message: "Projeto não encontrado" }); return; }

    const sent: string[] = [];
    const failed: string[] = [];

    if (channel === "whatsapp" || channel === "both") {
      if (!project.clientPhone) {
        failed.push("whatsapp: telefone não cadastrado");
      } else {
        const text = customMessage?.trim() || buildInviteWhatsAppText(project.clientName);
        const result = await sendWhatsApp(project.clientPhone, text);
        if (result.ok) sent.push("whatsapp");
        else failed.push(`whatsapp: ${result.error}`);
      }
    }

    if (channel === "email" || channel === "both") {
      const additionalAccess = await db
        .select({ email: projectAccessEmailsTable.email })
        .from(projectAccessEmailsTable)
        .where(eq(projectAccessEmailsTable.projectId, projectId));
      const recipients = [project.clientEmail, ...additionalAccess.map((row) => row.email)];
      const emailResults = await Promise.all(
        recipients.map((email) => sendInviteEmail(email, project.clientName)),
      );
      const successful = emailResults.filter((result) => result.ok).length;
      if (successful > 0) sent.push(`email (${successful}/${recipients.length})`);
      emailResults.forEach((result, index) => {
        if (!result.ok) failed.push(`email ${recipients[index]}: ${result.error}`);
      });
    }

    req.log.info({ project_id: projectId, channel, sent }, "Admin: client invite sent");
    res.json({ ok: true, sent, failed: failed.length ? failed : undefined });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to send invite");
    res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Broadcast Message ────────────────────────────────────────────────────────

router.post("/admin/projects/:id/message", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const { channel, text, title: rawTitle } = req.body as { channel?: string; text?: string; title?: string };
    if (!channel || !["whatsapp", "email", "both"].includes(channel)) {
      res.status(400).json({ message: "channel deve ser whatsapp, email ou both" }); return;
    }
    if (!text) {
      res.status(400).json({ message: "text é obrigatório" }); return;
    }
    const title = rawTitle?.trim() || "Atualização do seu projeto";
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, projectId));
    if (!project) { res.status(404).json({ message: "Projeto não encontrado" }); return; }

    const sent: string[] = [];
    const failed: string[] = [];

    const [notif] = await db.insert(notificationsTable)
      .values({ projectId, title, message: text, read: false })
      .returning();

    if (channel === "whatsapp" || channel === "both") {
      if (!project.clientPhone) {
        failed.push("whatsapp: telefone não cadastrado");
      } else {
        const waText = buildMessageWhatsAppText(project.clientName, title, text);
        const result = await sendWhatsApp(project.clientPhone, waText);
        if (result.ok) sent.push("whatsapp");
        else failed.push(`whatsapp: ${result.error}`);
      }
    }

    if (channel === "email" || channel === "both") {
      const result = await sendMessageEmail(project.clientEmail, project.clientName, title, text);
      if (result.ok) sent.push("email");
      else failed.push(`email: ${result.error}`);
    }

    req.log.info({ project_id: projectId, channel, sent, notif_id: notif.id }, "Admin: message broadcast sent");
    res.json({ ok: true, sent, notificationId: notif.id, failed: failed.length ? failed : undefined });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to broadcast message");
    res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Scheduling ───────────────────────────────────────────────────────────────

router.get("/admin/projects/:id/scheduling", requireAdmin, async (req, res) => {
  try {
    const projectId = parseInt(String(req.params.id), 10);
    const requests = await db.select().from(schedulingRequestsTable).where(eq(schedulingRequestsTable.projectId, projectId)).orderBy(desc(schedulingRequestsTable.createdAt));
    res.json(requests.map((r) => ({ id: r.id, projectId: r.projectId, requestedDate: r.requestedDate, notes: r.notes, status: r.status, createdAt: r.createdAt.toISOString() })));
  } catch (err) {
    req.log.error({ err }, "Admin: failed to list scheduling"); res.status(500).json({ message: "Erro interno" });
  }
});

router.patch("/admin/scheduling/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const { status, requestedDate, notes } = req.body;
    const update: Partial<typeof schedulingRequestsTable.$inferInsert> = {};
    if (status !== undefined) update.status = status;
    if (requestedDate !== undefined) update.requestedDate = requestedDate;
    if (notes !== undefined) update.notes = notes || null;
    const [updated] = await db.update(schedulingRequestsTable).set(update).where(eq(schedulingRequestsTable.id, id)).returning();
    if (!updated) { res.status(404).json({ message: "Agendamento não encontrado" }); return; }
    res.json({ id: updated.id, projectId: updated.projectId, requestedDate: updated.requestedDate, notes: updated.notes, status: updated.status, createdAt: updated.createdAt.toISOString() });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to update scheduling"); res.status(500).json({ message: "Erro interno" });
  }
});

// ─── Admin Comprovante Upload/Download ────────────────────────────────────────

router.post("/admin/payments/:id/comprovante", requireAdmin, uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ message: "ID inválido" }); return; }
  if (!req.file) { res.status(400).json({ message: "Arquivo não enviado" }); return; }

  const { mimetype, buffer, originalname } = req.file;
  if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
    res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." }); return;
  }

  try {
    const [payment] = await db.select().from(paymentsTable).where(eq(paymentsTable.id, id));
    if (!payment) { res.status(404).json({ message: "Pagamento não encontrado" }); return; }

    comprovanteStore.set(id, { buffer, filename: originalname, mimeType: mimetype });
    req.log.info({ payment_id: id }, "Admin: comprovante uploaded");
    res.json({ ok: true, filename: originalname, url: `/api/payments/${id}/comprovante` });
  } catch (err) {
    req.log.error({ err }, "Admin: failed to upload comprovante");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.get("/admin/payments/:id/comprovante", requireAdmin, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ message: "ID inválido" }); return; }

  const comp = comprovanteStore.get(id);
  if (!comp) { res.status(404).json({ message: "Comprovante não encontrado" }); return; }

  res.setHeader("Content-Type", comp.mimeType);
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(comp.filename)}"`);
  res.send(comp.buffer);
});

export default router;
