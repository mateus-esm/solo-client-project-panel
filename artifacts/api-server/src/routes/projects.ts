import { Router, type IRouter, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  projectsTable, documentsTable, notificationsTable, paymentsTable,
  DEFAULT_SECTION_VISIBILITY, type SectionVisibility,
  clientIntakeSubmissionsTable,
  clientsTable,
  isHomologacaoSignatureDocumentName,
} from "@workspace/db/schema";
import { eq, and } from "drizzle-orm";
import { z } from "zod/v4";
import { getJestorProject, mapJestorStatusToStep, stepCompletionPercent } from "../lib/jestor";
import { resolvePortalSession } from "../lib/auth";
import { portalSessionCanWrite } from "../lib/client-view-access";
import { ObjectStorageService } from "../lib/objectStorage";
import { comprovanteStore } from "../lib/comprovanteStore";
import { ensureClientIntakeDocuments } from "../lib/client-intake";
import { autoAdvanceHomologacao } from "../lib/homologacao-workflow";
import { sendWhatsApp } from "../lib/notifications";
import { getClicksignWidgetEndpoint } from "../lib/clicksign";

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

const router: IRouter = Router();

declare global {
  namespace Express {
    interface Request {
      sessionProjectId?: number;
      sessionReadOnly?: boolean;
    }
  }
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.solo_session;
  const viewToken = req.cookies?.solo_view_session;
  if (!token && !viewToken) {
    res.status(401).json({ message: "Não autenticado" });
    return;
  }
  const session = await resolvePortalSession(token, viewToken);
  if (!session) {
    res.clearCookie(viewToken ? "solo_view_session" : "solo_session", { path: "/" });
    res.status(401).json({ message: "Sessão expirada — faça login novamente" });
    return;
  }
  req.sessionProjectId = session.projectId;
  req.sessionReadOnly = session.isReadOnlyView;
  next();
}

function requireWritableSession(req: Request, res: Response, next: NextFunction) {
  if (!portalSessionCanWrite(req.sessionReadOnly === true)) {
    res.status(403).json({ message: "Esta visualização é somente leitura." });
    return;
  }
  next();
}

function formatProject(p: typeof projectsTable.$inferSelect) {
  return {
    id: p.id,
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
    paymentPlanType: p.paymentPlanType,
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

router.get("/projects", requireAuth, async (req, res) => {
  try {
    const project = await db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.id, req.sessionProjectId!))
      .limit(1);
    res.json(project.map(formatProject));
  } catch (err) {
    req.log.error({ err }, "Failed to list projects");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/projects/:id", requireAuth, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (id !== req.sessionProjectId) {
      res.status(403).json({ message: "Acesso negado" });
      return;
    }
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Project not found" });
      return;
    }
    res.json(formatProject(project));
  } catch (err) {
    req.log.error({ err }, "Failed to get project");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/jestor/sync/:jestorId", async (req, res) => {
  const { jestorId } = req.params;

  try {
    const jestorData = await getJestorProject(jestorId);
    if (!jestorData) {
      res.status(404).json({ message: "Project not found in Jestor or Jestor API not configured" });
      return;
    }

    const newStep = mapJestorStatusToStep(jestorData.status_projeto as string | undefined);
    const newPercent = stepCompletionPercent(newStep);

    const [existing] = await db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.jestorId, jestorId));

    let project;

    if (existing) {
      [project] = await db
        .update(projectsTable)
        .set({
          statusStep: newStep,
          statusProjeto: (jestorData.status_projeto as string | undefined) ?? existing.statusProjeto,
          completionPercent: newPercent,
          dataInicioPrevista: (jestorData.data_inicio_prevista as string | undefined) ?? existing.dataInicioPrevista,
          dataConclusaoPrevista: (jestorData.data_conclusao_prevista as string | undefined) ?? existing.dataConclusaoPrevista,
          dataDeFechamento: (jestorData.data_de_fechamento as string | undefined) ?? existing.dataDeFechamento,
          dataDePagamento: (jestorData.data_de_pagamento as string | undefined) ?? existing.dataDePagamento,
          dataDeCompras: (jestorData.data_de_compras as string | undefined) ?? existing.dataDeCompras,
          dataDeEntregaDoEquipamento: (jestorData.data_de_entrega_do_equipamento as string | undefined) ?? existing.dataDeEntregaDoEquipamento,
          valorProjeto: (jestorData.valor_projeto as number | undefined) ?? existing.valorProjeto,
          formaDePagamento: (jestorData.forma_de_pagamento as string | undefined) ?? existing.formaDePagamento,
          observacoesGerais: ((jestorData.observacoes_gerais ?? jestorData.observacoes) as string | undefined) ?? existing.observacoesGerais,
        })
        .where(eq(projectsTable.id, existing.id))
        .returning();
    } else {
      [project] = await db
        .insert(projectsTable)
        .values({
          jestorId,
          clientName: (jestorData.name as string) ?? "Cliente Jestor",
          clientEmail: (jestorData.client_email as string) ?? "",
          clientPhone: (jestorData.client_phone as string | undefined) ?? null,
          systemPower: (jestorData.system_power as number | undefined) ?? 0,
          statusStep: newStep,
          statusProjeto: (jestorData.status_projeto as string | undefined) ?? null,
          completionPercent: newPercent,
          city: (jestorData.city as string | undefined) ?? "",
          state: (jestorData.state as string | undefined) ?? "",
          dataInicioPrevista: (jestorData.data_inicio_prevista as string | undefined) ?? null,
          dataConclusaoPrevista: (jestorData.data_conclusao_prevista as string | undefined) ?? null,
          dataDeFechamento: (jestorData.data_de_fechamento as string | undefined) ?? null,
          dataDePagamento: (jestorData.data_de_pagamento as string | undefined) ?? null,
          dataDeCompras: (jestorData.data_de_compras as string | undefined) ?? null,
          dataDeEntregaDoEquipamento: (jestorData.data_de_entrega_do_equipamento as string | undefined) ?? null,
          valorProjeto: (jestorData.valor_projeto as number | undefined) ?? null,
          formaDePagamento: (jestorData.forma_de_pagamento as string | undefined) ?? null,
          observacoesGerais: ((jestorData.observacoes_gerais ?? jestorData.observacoes) as string | undefined) ?? null,
        })
        .returning();
    }

    req.log.info({ jestorId, project_id: project.id }, "Project synced from Jestor API");
    res.json(formatProject(project));
  } catch (err) {
    req.log.error({ err }, "Failed to sync project from Jestor");
    res.status(500).json({ message: "Internal server error" });
  }
});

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
    signatureStatus: d.signatureStatus ?? null,
    signatureDeliveryMode: d.signatureDeliveryMode ?? null,
    signatureApplicable: d.signatureApplicable ?? null,
    uploadedAt: d.uploadedAt ? d.uploadedAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
  };
}

router.get("/documents", requireAuth, async (req, res) => {
  try {
    const [proj] = await db
      .select({ sectionVisibility: projectsTable.sectionVisibility })
      .from(projectsTable)
      .where(eq(projectsTable.id, req.sessionProjectId!));
    const sv: SectionVisibility = (proj?.sectionVisibility as SectionVisibility) ?? { ...DEFAULT_SECTION_VISIBILITY };

    const docs = await db
      .select()
      .from(documentsTable)
      .where(eq(documentsTable.projectId, req.sessionProjectId!));

    const visibleDocs = docs.filter((document) => {
      if (
        isHomologacaoSignatureDocumentName(document.name)
        && !document.signatureReleasedAt
      ) {
        return false;
      }
      return true;
    });
    const formatted = visibleDocs.map(formatDocument);
    const filtered = formatted.filter((d) => {
      const key = `documents_${d.displayCategory}` as keyof SectionVisibility;
      return sv[key] !== false;
    });
    res.json(filtered);
  } catch (err) {
    req.log.error({ err }, "Failed to list documents");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/documents/:id/signature-widget", requireAuth, async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id)) {
    res.status(400).json({ message: "Documento inválido." });
    return;
  }
  const [document] = await db.select({
    name: documentsTable.name,
    signatureStatus: documentsTable.signatureStatus,
    signatureDeliveryMode: documentsTable.signatureDeliveryMode,
    signatureReleasedAt: documentsTable.signatureReleasedAt,
    clicksignSignerId: documentsTable.clicksignSignerId,
    clicksignEnvironment: documentsTable.clicksignEnvironment,
  }).from(documentsTable).where(and(
    eq(documentsTable.id, id),
    eq(documentsTable.projectId, req.sessionProjectId!),
  )).limit(1);
  if (!document || !isHomologacaoSignatureDocumentName(document.name)) {
    res.status(404).json({ message: "Documento de assinatura não encontrado." });
    return;
  }
  if (
    document.signatureStatus !== "sent"
    || document.signatureDeliveryMode === "whatsapp"
    || !document.signatureReleasedAt
    || !document.clicksignSignerId
  ) {
    res.status(409).json({ message: "Este documento ainda não está disponível para assinatura incorporada." });
    return;
  }
  res.json({
    signerKey: document.clicksignSignerId,
    endpoint: getClicksignWidgetEndpoint(document.clicksignEnvironment ?? "sandbox"),
  });
});

const intakeDataSchema = z.object({
  nomeCompleto: z.string().trim().max(160).optional(),
  tipoDocumento: z.enum(["cpf", "cnpj"]).optional(),
  cpf: z.string().trim().max(32).optional(),
  cnpj: z.string().trim().max(32).optional(),
  rgCnh: z.string().trim().max(64).optional(),
  titularidadeUnidadeConsumidora: z.string().trim().max(160).optional(),
  enderecoInstalacao: z.string().trim().max(500).optional(),
  telefone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(254).optional(),
  numeroUnidadeConsumidora: z.string().trim().max(80).optional(),
  senhaUnidadeConsumidora: z.string().max(200).optional(),
  numeroUnidadeConsumidoraRateio: z.string().trim().max(80).optional(),
  senhaUnidadeConsumidoraRateio: z.string().max(200).optional(),
  unidadesRateio: z.array(z.object({
    id: z.string().min(1).max(80),
    numero: z.string().trim().max(80),
    senha: z.string().max(200),
    trocaTitularidade: z.enum(["", "sim", "nao"]),
    dataTrocaTitularidade: z.string().regex(/^(?:|[0-9]{4}-[0-9]{2}-[0-9]{2})$/),
  })).max(20).optional(),
});
type IntakeData = z.infer<typeof intakeDataSchema>;

const requiredIntakeFields = [
  ["nomeCompleto", "Nome completo"],
  ["rgCnh", "RG ou CNH"],
  ["titularidadeUnidadeConsumidora", "Titularidade da unidade consumidora"],
  ["enderecoInstalacao", "Endereço completo da instalação"],
  ["telefone", "Telefone"],
  ["email", "E-mail"],
  ["numeroUnidadeConsumidora", "Número da unidade consumidora"],
  ["senhaUnidadeConsumidora", "Senha de acesso da unidade consumidora"],
] as const;

function intakeValidationErrors(data: IntakeData) {
  const errors: Record<string, string> = {};
  for (const [field, label] of requiredIntakeFields) {
    const value = data[field];
    if (typeof value !== "string" || !value.trim()) errors[field] = `${label} é obrigatório.`;
  }
  const nomeCompleto = typeof data.nomeCompleto === "string" ? data.nomeCompleto : "";
  if (nomeCompleto.trim() && nomeCompleto.trim().split(/\s+/).length < 2) {
    errors.nomeCompleto = "Informe nome e sobrenome para a assinatura.";
  }
  if (data.tipoDocumento === "cnpj" && !data.cnpj?.trim()) errors.cnpj = "Informe o CNPJ do titular.";
  if (data.tipoDocumento !== "cnpj" && !data.cpf?.trim()) errors.cpf = "Informe o CPF do titular.";
  if (data.email && !/^\S+@\S+\.\S+$/.test(data.email)) errors.email = "Informe um e-mail válido.";
  const rateioUnits = data.unidadesRateio ?? [];
  if (rateioUnits.some((unit) =>
    !unit.numero.trim() ||
    !unit.trocaTitularidade ||
    !unit.dataTrocaTitularidade.trim()
  )) {
    errors.unidadesRateio = "Informe o número da unidade, o status da titularidade e a data de conclusão ou previsão para cada unidade de rateio.";
  }
  return errors;
}

async function getClientIntake(projectId: number, allowDocumentCreation = true) {
  const [submission] = await db
    .select()
    .from(clientIntakeSubmissionsTable)
    .where(eq(clientIntakeSubmissionsTable.projectId, projectId))
    .limit(1);
  const documents = allowDocumentCreation
    ? await ensureClientIntakeDocuments(projectId)
    : await db.select().from(documentsTable).where(eq(documentsTable.projectId, projectId));
  return { submission: submission ?? null, documents: documents.map(formatDocument) };
}

router.get("/client-intake", requireAuth, async (req, res) => {
  try {
    const projectId = req.sessionProjectId!;
    const [project] = await db
      .select({
        id: projectsTable.id,
        clientName: projectsTable.clientName,
        clientEmail: projectsTable.clientEmail,
        clientPhone: projectsTable.clientPhone,
        city: projectsTable.city,
        state: projectsTable.state,
      })
      .from(projectsTable)
      .where(eq(projectsTable.id, projectId))
      .limit(1);
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    res.json({ project, ...(await getClientIntake(projectId, !req.sessionReadOnly)) });
  } catch (err) {
    req.log.error({ err }, "Failed to load client intake");
    res.status(500).json({ message: "Não foi possível carregar a ficha" });
  }
});

async function saveClientIntake(projectId: number, data: IntakeData, submit: boolean) {
  const now = new Date();
  const [existing] = await db
    .select({
      status: clientIntakeSubmissionsTable.status,
      submittedAt: clientIntakeSubmissionsTable.submittedAt,
    })
    .from(clientIntakeSubmissionsTable)
    .where(eq(clientIntakeSubmissionsTable.projectId, projectId))
    .limit(1);
  const remainsSubmitted = !submit && existing?.status === "submitted";
  const status = submit || remainsSubmitted ? "submitted" : "draft";
  const submittedAt = submit ? now : remainsSubmitted ? existing.submittedAt : null;
  const [saved] = await db
    .insert(clientIntakeSubmissionsTable)
    .values({
      projectId,
      status,
      data,
      submittedAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: clientIntakeSubmissionsTable.projectId,
      set: {
        status,
        data,
        submittedAt,
        updatedAt: now,
      },
    })
    .returning();

  const fullName = data.nomeCompleto?.trim();
  if (fullName && fullName.split(/\s+/).length >= 2) {
    const [project] = await db
      .select({ clientId: projectsTable.clientId })
      .from(projectsTable)
      .where(eq(projectsTable.id, projectId))
      .limit(1);
    await db.update(projectsTable)
      .set({ clientName: fullName })
      .where(eq(projectsTable.id, projectId));
    if (project?.clientId != null) {
      await db.update(clientsTable)
        .set({ name: fullName, updatedAt: now })
        .where(eq(clientsTable.id, project.clientId));
    }
  }
  await ensureClientIntakeDocuments(projectId);
  return saved;
}

router.patch("/client-intake", requireAuth, requireWritableSession, async (req, res) => {
  try {
    const parsed = intakeDataSchema.safeParse(req.body?.data);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const projectId = req.sessionProjectId!;
    const [existing] = await db.select({ status: clientIntakeSubmissionsTable.status })
      .from(clientIntakeSubmissionsTable)
      .where(eq(clientIntakeSubmissionsTable.projectId, projectId))
      .limit(1);
    const data = parsed.data;
    if (existing?.status === "submitted") {
      const errors = intakeValidationErrors(data);
      if (Object.keys(errors).length) {
        res.status(400).json({ message: "Revise os campos antes de salvar as correções.", errors });
        return;
      }
    }
    const saved = await saveClientIntake(projectId, data, false);
    res.json(saved);
  } catch (err) {
    req.log.error({ err }, "Failed to save client intake draft");
    res.status(500).json({ message: "Não foi possível salvar a ficha" });
  }
});

router.post("/client-intake/submit", requireAuth, requireWritableSession, async (req, res) => {
  try {
    const parsed = intakeDataSchema.safeParse(req.body?.data);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const data = parsed.data;
    const errors = intakeValidationErrors(data);
    if (Object.keys(errors).length) {
      res.status(400).json({ message: "Revise os campos obrigatórios antes de enviar.", errors });
      return;
    }
    const saved = await saveClientIntake(req.sessionProjectId!, data, true);
    res.json(saved);
  } catch (err) {
    req.log.error({ err }, "Failed to submit client intake");
    res.status(500).json({ message: "Não foi possível enviar a ficha" });
  }
});

router.post("/documents/:id/upload", requireAuth, requireWritableSession, uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }

  if (!req.file) {
    res.status(400).json({ message: "Arquivo não enviado" });
    return;
  }

  const { mimetype, buffer } = req.file;

  if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
    res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." });
    return;
  }

  try {
    const [doc] = await db
      .select()
      .from(documentsTable)
      .where(and(eq(documentsTable.id, id), eq(documentsTable.projectId, req.sessionProjectId!)));

    if (!doc) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }

    if (doc.category !== "entrada") {
      res.status(403).json({ message: "Upload não permitido para este tipo de documento" });
      return;
    }

    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);

    const gcsRes = await fetch(uploadURL, {
      method: "PUT",
      body: buffer,
      headers: { "Content-Type": mimetype },
    });

    if (!gcsRes.ok) {
      req.log.error({ status: gcsRes.status }, "GCS upload failed");
      res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
      return;
    }

    const fileUrl = `/api/storage${objectPath}`;
    const uploadedAt = new Date();

    const [updated] = await db
      .update(documentsTable)
      .set({ fileUrl, objectPath, uploadedAt, type: "available_download" })
      .where(eq(documentsTable.id, id))
      .returning();

    await autoAdvanceHomologacao(doc.projectId);
    res.json(formatDocument(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to upload document");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.post("/documents/:id/signature-upload", requireAuth, requireWritableSession, uploadSingle, async (req, res) => {
  const id = Number.parseInt(String(req.params.id), 10);
  if (!Number.isInteger(id)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!req.file) {
    res.status(400).json({ message: "Arquivo não enviado" });
    return;
  }
  if (req.file.mimetype !== "application/pdf") {
    res.status(400).json({ message: "Envie o documento assinado em PDF." });
    return;
  }
  try {
    const [document] = await db.select().from(documentsTable).where(and(
      eq(documentsTable.id, id),
      eq(documentsTable.projectId, req.sessionProjectId!),
    )).limit(1);
    if (!document || !document.signatureStatus || !document.signatureReleasedAt) {
      res.status(404).json({ message: "Documento liberado para assinatura não encontrado." });
      return;
    }
    if (["signed", "not_applicable"].includes(document.signatureStatus)) {
      res.status(409).json({ message: "Este documento não está aguardando uma nova assinatura." });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const gcsRes = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype },
    });
    if (!gcsRes.ok) {
      req.log.error({ status: gcsRes.status }, "GCS upload failed (client signed homologation document)");
      res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
      return;
    }
    const [updated] = await db.update(documentsTable).set({
      signatureResubmissionObjectPath: objectPath,
      signatureStatus: "client_signed_pending_review",
    }).where(eq(documentsTable.id, id)).returning();
    const [project] = await db.select({
      clientName: projectsTable.clientName,
    }).from(projectsTable).where(eq(projectsTable.id, req.sessionProjectId!)).limit(1);
    const admins = (process.env.WHATSAPP_ADMIN_PHONES ?? "")
      .split(",")
      .map((entry) => entry.trim().split(":")[0] ?? "")
      .filter(Boolean);
    await Promise.all(admins.map((phone) => sendWhatsApp(
      phone,
      `O cliente reenviou um documento assinado para conferência.\nProjeto: ${project?.clientName ?? "Projeto"} (#${req.sessionProjectId})\nDocumento: ${document.name}\nConfirme a assinatura no ERP.`,
    )));
    res.json({ id: updated.id, signatureStatus: updated.signatureStatus });
  } catch (err) {
    req.log.error({ err }, "Failed to receive client-signed homologation document");
    res.status(500).json({ message: "Não foi possível receber o documento assinado." });
  }
});

router.get("/notifications", requireAuth, async (req, res) => {
  try {
    const notifs = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.projectId, req.sessionProjectId!))
      .orderBy(notificationsTable.createdAt);
    res.json(
      notifs.map((n) => ({
        id: n.id,
        projectId: n.projectId,
        title: n.title,
        message: n.message,
        read: n.read,
        createdAt: n.createdAt.toISOString(),
      }))
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list notifications");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/notifications/:id/read", requireAuth, requireWritableSession, async (req, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const [notification] = await db
      .select()
      .from(notificationsTable)
      .where(eq(notificationsTable.id, id));
    if (!notification || notification.projectId !== req.sessionProjectId) {
      res.status(404).json({ message: "Notification not found" });
      return;
    }
    const [updated] = await db
      .update(notificationsTable)
      .set({ read: true })
      .where(eq(notificationsTable.id, id))
      .returning();
    res.json({
      id: updated.id,
      projectId: updated.projectId,
      title: updated.title,
      message: updated.message,
      read: updated.read,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to mark notification as read");
    res.status(500).json({ message: "Internal server error" });
  }
});

function formatPayment(p: typeof paymentsTable.$inferSelect) {
  const comp = comprovanteStore.get(p.id);
  return {
    id: p.id,
    projectId: p.projectId,
    installmentNumber: p.installmentNumber,
    amount: p.amount,
    dueDate: p.dueDate,
    paidDate: p.paidDate ?? null,
    status: p.status,
    description: p.description ?? null,
    comprovanteFilename: comp?.filename ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

router.get("/payments", requireAuth, async (req, res) => {
  try {
    const [proj] = await db
      .select({ sectionVisibility: projectsTable.sectionVisibility })
      .from(projectsTable)
      .where(eq(projectsTable.id, req.sessionProjectId!));
    const sv: SectionVisibility = (proj?.sectionVisibility as SectionVisibility) ?? { ...DEFAULT_SECTION_VISIBILITY };
    if (sv.payments === false) { res.json([]); return; }

    const payments = await db
      .select()
      .from(paymentsTable)
      .where(eq(paymentsTable.projectId, req.sessionProjectId!))
      .orderBy(paymentsTable.installmentNumber);
    res.json(payments.map(formatPayment));
  } catch (err) {
    req.log.error({ err }, "Failed to list payments");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/payments/:id/comprovante", requireAuth, requireWritableSession, uploadSingle, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ message: "ID inválido" }); return; }
  if (!req.file) { res.status(400).json({ message: "Arquivo não enviado" }); return; }

  const { mimetype, buffer, originalname } = req.file;
  if (!ALLOWED_CONTENT_TYPES.includes(mimetype)) {
    res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." }); return;
  }

  try {
    const [payment] = await db
      .select()
      .from(paymentsTable)
      .where(and(eq(paymentsTable.id, id), eq(paymentsTable.projectId, req.sessionProjectId!)));

    if (!payment) { res.status(404).json({ message: "Pagamento não encontrado" }); return; }

    comprovanteStore.set(id, { buffer, filename: originalname, mimeType: mimetype });
    req.log.info({ payment_id: id }, "Comprovante uploaded");
    res.json({ ok: true, filename: originalname, url: `/api/payments/${id}/comprovante` });
  } catch (err) {
    req.log.error({ err }, "Failed to upload comprovante");
    res.status(500).json({ message: "Erro interno" });
  }
});

router.get("/payments/:id/comprovante", requireAuth, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ message: "ID inválido" }); return; }

  try {
    const [payment] = await db
      .select()
      .from(paymentsTable)
      .where(and(eq(paymentsTable.id, id), eq(paymentsTable.projectId, req.sessionProjectId!)));

    if (!payment) { res.status(404).json({ message: "Pagamento não encontrado" }); return; }

    const comp = comprovanteStore.get(id);
    if (!comp) { res.status(404).json({ message: "Comprovante não encontrado" }); return; }

    res.setHeader("Content-Type", comp.mimeType);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(comp.filename)}"`);
    res.send(comp.buffer);
  } catch (err) {
    req.log.error({ err }, "Failed to serve comprovante");
    res.status(500).json({ message: "Erro interno" });
  }
});

export default router;
