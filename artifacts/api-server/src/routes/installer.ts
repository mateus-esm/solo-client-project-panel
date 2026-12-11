import { Router, type IRouter, type RequestHandler } from "express";
import { db } from "@workspace/db";
import {
  installerAccountsTable,
  installerTeamMembersTable,
  serviceTeamMembersTable,
  servicesTable,
  serviceFilesTable,
  serviceWorkSessionsTable,
  serviceDailyReportsTable,
  serviceReturnsTable,
  whatsappSendsTable,
  contractTemplatesTable,
  projectsTable,
  type ServiceFile,
} from "@workspace/db/schema";
import { eq, and, desc, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod/v4";
import multer from "multer";
import { ObjectStorageService } from "../lib/objectStorage";
import { spDateString } from "../lib/execution";
import { SERVICE_CHECKLISTS, serviceChecklistKey } from "../lib/service-checklists";
import {
  buildServiceContract,
  contractTemplateCodeForService,
  isValidCpf,
  signServiceContractSchema,
} from "../lib/service-proposal";
import { seedContractTemplates } from "../lib/contract-template-store";
import {
  endExecutionSchema,
  endMessageCode,
  endMessageValues,
  loadExecution,
  notifyServiceGroup,
  pendingChecklistItems,
  startMessageValues,
} from "../lib/execution";
import {
  RETURN_PHOTO_TYPES,
  closeReturnSchema,
  isFinalReturnStatus,
  loadReturns,
  openReturnSchema,
  storeReturnPhoto,
  toInstallerReturn,
} from "../lib/returns";
import {
  executionReleaseGate,
  loadMaterialItems,
  materialListLockReason,
  materialItemsSchema,
  replaceMaterialItems,
  toTeamChain,
} from "../lib/service-materials";
import { EXECUTION_TEMPLATE_CODES } from "../lib/execution-templates";
import { installerDefaults, applyProfileGroup } from "../lib/team-assignment-defaults";
import { getPortalUrl } from "../lib/messaging";
import { sendText } from "../lib/whatsmiau";
import {
  buildServiceProposalDecisionMessage,
  parseCrmManagerRecipients,
} from "../lib/service-proposal-notifications";
import {
  hashPassword,
  verifyPassword,
  createInstallerSession,
  deleteInstallerSession,
  requireInstaller,
  INSTALLER_COOKIE,
  type InstallerRequest,
} from "../lib/installerAuth";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();

const ALLOWED_UPLOAD_TYPES = [
  "image/jpeg",
  "image/png",
  "image/jpg",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
];
const _upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const uploadSingle: RequestHandler = (req, res, next) => {
  _upload.single("file")(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ message: "Arquivo muito grande. Máximo de 10 MB." });
      return;
    }
    next(err as Error);
  });
};

// Installers must never see internal financials (proposed value, logistics and
// other internal costs, or the value charged to the client). They only see the
// agreed value (valorFechado) and payment/contract status.
type ServiceRow = typeof servicesTable.$inferSelect;
function toInstallerService(row: ServiceRow) {
  const {
    valorServico: _vs,
    valorProposto: _vp,
    custoLogistica: _cl,
    outrosCustos: _oc,
    propostaEquipeContaId: _proposalAccountId,
    contratoAssinadoContaId: _signedAccountId,
    bankDetails: _bankDetails,
    contactEmail: _contactEmail,
    contactPhone: _contactPhone,
    pixConta: _pixConta,
    ...safe
  } = row;
  const proposalUnassigned = ["enviada", "aceita", "ajuste_data_solicitado", "recusada"].includes(row.propostaStatus);
  return {
    ...safe,
    valorFechado: proposalUnassigned ? null : row.valorFechado,
    formaPagamento: proposalUnassigned ? null : row.formaPagamento,
    pixConta: null,
    comprovanteUrl: proposalUnassigned ? null : row.comprovanteUrl,
    contratoUrl: proposalUnassigned ? null : row.contratoUrl,
  };
}

function installerServiceViewCondition(teamName: string, accountId: number) {
  return or(
    and(
      eq(servicesTable.equipeExecucao, teamName),
      eq(servicesTable.propostaStatus, "rascunho"),
    ),
    and(
      eq(servicesTable.propostaEquipeContaId, accountId),
      inArray(servicesTable.propostaStatus, ["enviada", "aceita", "ajuste_data_solicitado", "recusada", "assinada"]),
    ),
  );
}

function installerServiceManageCondition(teamName: string, accountId: number) {
  return or(
    and(
      eq(servicesTable.equipeExecucao, teamName),
      eq(servicesTable.propostaStatus, "rascunho"),
    ),
    and(
      eq(servicesTable.propostaEquipeContaId, accountId),
      eq(servicesTable.propostaStatus, "assinada"),
    ),
  );
}

// Installer team members assigned to a service (joined with member details).
async function loadServiceMembers(serviceId: number, accountId?: number) {
  const conditions = [eq(serviceTeamMembersTable.serviceId, serviceId)];
  if (accountId !== undefined) conditions.push(eq(installerTeamMembersTable.accountId, accountId));
  const rows = await db
    .select({ member: installerTeamMembersTable })
    .from(serviceTeamMembersTable)
    .innerJoin(
      installerTeamMembersTable,
      eq(serviceTeamMembersTable.memberId, installerTeamMembersTable.id)
    )
    .where(and(...conditions));
  return rows.map((r) => r.member);
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

router.post("/installer/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ message: "Email e senha são obrigatórios" });
      return;
    }
    const [account] = await db
      .select()
      .from(installerAccountsTable)
      .where(eq(installerAccountsTable.email, email.toLowerCase().trim()))
      .limit(1);

    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ message: "Credenciais inválidas" });
      return;
    }

    const token = await createInstallerSession(account.id);
    res.cookie(INSTALLER_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.json({ ok: true, name: account.name, email: account.email, teamName: account.teamName });
  } catch (err) {
    req.log.error({ err }, "Installer login failed");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/installer/auth/dev-login", async (req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ message: "Not found" });
    return;
  }

  try {
    const [account] = await db
      .select()
      .from(installerAccountsTable)
      .limit(1);

    if (!account) {
      res.status(404).json({ message: "Nenhuma conta de instalador cadastrada" });
      return;
    }

    const token = await createInstallerSession(account.id);
    res.cookie(INSTALLER_COOKIE, token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });
    res.json({ ok: true, dev: true, name: account.name, email: account.email, teamName: account.teamName });
  } catch (err) {
    req.log.error({ err }, "Installer dev login failed");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/installer/auth/logout", async (req, res) => {
  const token = req.cookies?.[INSTALLER_COOKIE];
  if (token) await deleteInstallerSession(token);
  res.clearCookie(INSTALLER_COOKIE, { path: "/" });
  res.json({ ok: true });
});

router.get("/installer/auth/check", requireInstaller, (req: InstallerRequest, res) => {
  res.json({
    ok: true,
    name: req.installer!.name,
    email: req.installer!.email,
    teamName: req.installer!.teamName,
  });
});

// ─── Services ─────────────────────────────────────────────────────────────────

/**
 * List services assigned to the authenticated installer's team.
 * Filters by equipe_execucao = installer.teamName.
 */
router.get("/installer/services", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const teamName = req.installer!.teamName;
    const services = await db
      .select()
      .from(servicesTable)
      .where(
        or(
          and(
            eq(servicesTable.equipeExecucao, teamName),
            eq(servicesTable.propostaStatus, "rascunho"),
          ),
          and(
            eq(servicesTable.propostaEquipeContaId, req.installer!.id),
            inArray(servicesTable.propostaStatus, ["enviada", "aceita", "ajuste_data_solicitado", "recusada", "assinada"]),
          ),
        ),
      )
      .orderBy(desc(servicesTable.dataExecucao), desc(servicesTable.id));

    const ids = services.map((s) => s.id);
    const files = ids.length
      ? await db
          .select()
          .from(serviceFilesTable)
          .where(inArray(serviceFilesTable.serviceId, ids))
      : [];

    const filesByService = new Map<number, ServiceFile[]>();
    for (const f of files) {
      const list = filesByService.get(f.serviceId) ?? [];
      list.push(f);
      filesByService.set(f.serviceId, list);
    }

    res.json(
      services.map((s) => ({
        ...toInstallerService(s),
        files: ["rascunho", "assinada"].includes(s.propostaStatus)
          ? filesByService.get(s.id) ?? []
          : [],
      }))
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list installer services");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/installer/services/:id", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [service] = await db
      .select()
      .from(servicesTable)
      .where(
        and(
          eq(servicesTable.id, id),
          installerServiceViewCondition(req.installer!.teamName, req.installer!.id),
        )
      );
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    const files = ["rascunho", "assinada"].includes(service.propostaStatus)
      ? await db.select().from(serviceFilesTable).where(eq(serviceFilesTable.serviceId, id))
      : [];
    const [projectSummary] = service.projectId == null ? [] : await db
      .select({ clientName: projectsTable.clientName })
      .from(projectsTable)
      .where(eq(projectsTable.id, service.projectId))
      .limit(1);
    const members =
      (service.propostaStatus === "assinada" &&
        service.propostaEquipeContaId === req.installer!.id) ||
      (service.propostaStatus === "rascunho" &&
        service.equipeExecucao === req.installer!.teamName)
        ? await loadServiceMembers(id, req.installer!.id)
        : [];
    const execution = ["rascunho", "assinada"].includes(service.propostaStatus)
      ? await loadExecution(id)
      : [];
    // Cadeia de materiais: apenas etapas e itens — sem compras nem fornecedores.
    const materiais = ["rascunho", "assinada"].includes(service.propostaStatus)
      ? await toTeamChain(id)
      : null;
    res.json({ ...toInstallerService(service), projectClientName: projectSummary?.clientName ?? null, files, members, execution, materiais });
  } catch (err) {
    req.log.error({ err }, "Failed to get installer service");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Allowed statuses for installer-initiated transitions.
// These must match the canonical SERVICE_STATUS values in lib/db/src/schema/pipeline.ts.
const ALLOWED_INSTALLER_STATUSES = ["Agendado", "Em Execução", "Concluído"] as const;
type AllowedInstallerStatus = (typeof ALLOWED_INSTALLER_STATUSES)[number];

const updateServiceSchema = z.object({
  status: z.enum(ALLOWED_INSTALLER_STATUSES).optional(),
  observacoes: z.string().optional(),
});

router.patch("/installer/services/:id", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }

    const parsed = updateServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }

    // Verify service belongs to this team before updating
    const [existing] = await db
      .select()
      .from(servicesTable)
      .where(
        and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        )
      );
    if (!existing) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    // Iniciar e concluir passam pela execução ao vivo (avisos ao grupo + RDO).
    if (
      (parsed.data.status === "Em Execução" || parsed.data.status === "Concluído") &&
      parsed.data.status !== existing.status
    ) {
      res.status(409).json({
        message: "Use “Iniciar serviço” e “Finalizar serviço” (com o RDO) para mudar o andamento.",
      });
      return;
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.status !== undefined) patch.status = parsed.data.status;
    if (parsed.data.observacoes !== undefined) patch.observacoes = parsed.data.observacoes;

    const [updated] = await db
      .update(servicesTable)
      .set(patch)
      .where(eq(servicesTable.id, id))
      .returning();

    const files = await db
      .select()
      .from(serviceFilesTable)
      .where(eq(serviceFilesTable.serviceId, id));

    res.json({ ...toInstallerService(updated), files });
  } catch (err) {
    req.log.error({ err }, "Failed to update installer service");
    res.status(500).json({ message: "Internal server error" });
  }
});

const checklistItemUpdateSchema = z.object({
  itemKey: z.string().min(1).max(100),
  done: z.boolean().optional(),
  notes: z.string().max(4000).optional(),
});

router.patch(
  "/installer/services/:id/checklist",
  requireInstaller,
  async (req: InstallerRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (!Number.isInteger(id)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      const parsed = checklistItemUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
        return;
      }
      const [service] = await db
        .select()
        .from(servicesTable)
        .where(and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        ))
        .limit(1);
      if (!service) {
        res.status(404).json({ message: "Serviço não encontrado" });
        return;
      }
      if (service.status === "Concluído") {
        res.status(409).json({ message: "Serviços concluídos não podem ser editados" });
        return;
      }
      const templateKey = serviceChecklistKey(service.tipoServico);
      const template = templateKey ? SERVICE_CHECKLISTS[templateKey] : null;
      const item = template?.items.find((candidate) => candidate.key === parsed.data.itemKey);
      if (!item) {
        res.status(400).json({ message: "Item não pertence ao checklist deste serviço" });
        return;
      }
      const current = service.checklistData ?? {};
      const old = current[item.key] ?? { done: false };
      const [updated] = await db
        .update(servicesTable)
        .set({
          checklistData: sql<Record<string, { done: boolean; notes?: string }>>`
            COALESCE(${servicesTable.checklistData}, '{}'::jsonb) ||
            jsonb_build_object(
              ${item.key},
              jsonb_build_object(
                'done', ${parsed.data.done ?? old.done},
                'notes', ${parsed.data.notes ?? old.notes ?? ""}
              )
            )
          `,
          updatedAt: new Date(),
        })
        .where(eq(servicesTable.id, id))
        .returning();
      res.json({ checklistData: updated.checklistData });
    } catch (err) {
      req.log.error({ err }, "Failed to update installer service checklist");
      res.status(500).json({ message: "Internal server error" });
    }
  },
);

router.put("/installer/services/:id/materials", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = materialItemsSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ message: "Informe descrição e quantidade válidas para cada material." });
      return;
    }
    const service = await findManagedService(req, id);
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (service.execucaoServicoId == null) {
      res.status(409).json({ message: "Este serviço não é uma visita técnica vinculada a uma execução." });
      return;
    }
    if (service.status === "Concluído") {
      res.status(409).json({ message: "Serviços concluídos não podem ser editados" });
      return;
    }
    const lock = await materialListLockReason(id);
    if (lock) {
      res.status(409).json({ message: lock });
      return;
    }
    const items = await replaceMaterialItems(id, parsed.data.items);
    res.json({
      items: items.map((i) => ({ id: i.id, descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to save visit material list");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post(
  "/installer/services/:id/checklist/:itemKey/evidence",
  requireInstaller,
  uploadSingle,
  async (req: InstallerRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      const itemKey = String(req.params.itemKey);
      if (!Number.isInteger(id) || !req.file) {
        res.status(400).json({ message: "Requisição inválida" });
        return;
      }
      if (!ALLOWED_UPLOAD_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Tipo de arquivo não permitido." });
        return;
      }
      const [service] = await db
        .select()
        .from(servicesTable)
        .where(and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        ))
        .limit(1);
      if (!service) {
        res.status(404).json({ message: "Serviço não encontrado" });
        return;
      }
      if (service.status === "Concluído") {
        res.status(409).json({ message: "Serviços concluídos não podem ser editados" });
        return;
      }
      const templateKey = serviceChecklistKey(service.tipoServico);
      const template = templateKey ? SERVICE_CHECKLISTS[templateKey] : null;
      if (!template?.items.some((item) => item.key === itemKey)) {
        res.status(400).json({ message: "Item não pertence ao checklist deste serviço" });
        return;
      }
      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const gcsRes = await fetch(uploadURL, {
        method: "PUT",
        body: req.file.buffer,
        headers: { "Content-Type": req.file.mimetype },
      });
      if (!gcsRes.ok) throw new Error("storage upload failed");
      const [file] = await db
        .insert(serviceFilesTable)
        .values({
          serviceId: id,
          kind: `evidence:${itemKey}`,
          name: req.file.originalname,
          url: `/api/storage${objectPath}`,
        })
        .returning();
      res.status(201).json(file);
    } catch (err) {
      req.log.error({ err }, "Failed to upload checklist evidence");
      res.status(500).json({ message: "Falha ao enviar evidência" });
    }
  },
);

// ─── Proposal, contract generation, and in-app signature ──────────────────────

const proposalDecisionSchema = z.object({
  decision: z.enum(["aceitar", "recusar", "solicitar_mudanca_data"]),
  requestedDate: z.string().optional(),
}).superRefine((value, context) => {
  if (value.decision !== "solicitar_mudanca_data") return;
  if (!value.requestedDate || !/^\d{4}-\d{2}-\d{2}$/.test(value.requestedDate)) {
    context.addIssue({
      code: "custom",
      path: ["requestedDate"],
      message: "Informe a nova data sugerida.",
    });
    return;
  }
  const parsed = new Date(`${value.requestedDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value.requestedDate) {
    context.addIssue({
      code: "custom",
      path: ["requestedDate"],
      message: "A data sugerida é inválida.",
    });
  }
});

router.post("/installer/services/:id/proposal/respond", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = proposalDecisionSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ message: "Requisição inválida" });
      return;
    }
    await seedContractTemplates();
    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM services WHERE id = ${id} FOR UPDATE`);
      const [service] = await tx
        .select()
        .from(servicesTable)
        .where(
          and(
            eq(servicesTable.id, id),
            eq(servicesTable.propostaEquipeContaId, req.installer!.id),
          ),
        )
        .limit(1);
      if (!service) throw new Error("PROPOSAL_NOT_FOUND");
      if (service.propostaStatus !== "enviada") throw new Error("PROPOSAL_NOT_PENDING");
      if (parsed.data.decision === "solicitar_mudanca_data") {
        const requestedDate = parsed.data.requestedDate!;
        if (requestedDate < spDateString(new Date())) throw new Error("REQUESTED_DATE_IN_PAST");
        const scheduledDate = service.dataExecucao ? spDateString(service.dataExecucao) : null;
        if (requestedDate === scheduledDate) throw new Error("REQUESTED_DATE_UNCHANGED");
      }
      const version = (service.contratoVersao ?? 0) + 1;
      const templateCode = contractTemplateCodeForService(service.tipoServico);
      let template: typeof contractTemplatesTable.$inferSelect | undefined;
      if (parsed.data.decision === "aceitar") {
        const [foundTemplate] = await tx
          .select()
          .from(contractTemplatesTable)
          .where(eq(contractTemplatesTable.code, templateCode))
          .limit(1);
        if (!foundTemplate) throw new Error("CONTRACT_TEMPLATE_NOT_FOUND");
        template = foundTemplate;
      }
      const [project] = service.projectId == null ? [] : await tx
        .select({ id: projectsTable.id, clientName: projectsTable.clientName })
        .from(projectsTable)
        .where(eq(projectsTable.id, service.projectId))
        .limit(1);
      const projectSummary = project
        ? `${project.clientName} · Projeto #${project.id}`
        : "Sem projeto vinculado";
      let contractContent: string | null = null;
      if (parsed.data.decision === "aceitar") {
        try {
          contractContent = buildServiceContract(
            service,
            version,
            template!,
            template!.version,
            projectSummary,
          );
        } catch (error) {
          throw new Error(`CONTRACT_TEMPLATE_INVALID:${error instanceof Error ? error.message : "Revise o modelo de contrato."}`);
        }
      }
      const [result] = await tx
        .update(servicesTable)
        .set(
          parsed.data.decision === "aceitar"
            ? {
                propostaStatus: "aceita",
                propostaDataSolicitada: null,
                propostaRespondidaEm: now,
                propostaRespondidaPor: req.installer!.name,
                contratoStatus: "enviado",
                contratoVersao: version,
                contratoConteudo: contractContent,
                contratoTemplateCode: template!.code,
                contratoTemplateVersao: template!.version,
                updatedAt: now,
              }
            : parsed.data.decision === "recusar"
              ? {
                propostaStatus: "recusada",
                propostaDataSolicitada: null,
                propostaRespondidaEm: now,
                propostaRespondidaPor: req.installer!.name,
                updatedAt: now,
              }
              : {
                propostaStatus: "ajuste_data_solicitado",
                propostaDataSolicitada: parsed.data.requestedDate!,
                propostaRespondidaEm: now,
                propostaRespondidaPor: req.installer!.name,
                updatedAt: now,
              },
        )
        .where(eq(servicesTable.id, id))
        .returning();
      return result;
    });
    const recipients = parseCrmManagerRecipients(process.env.WHATSAPP_ADMIN_PHONES);
    const notificationText = buildServiceProposalDecisionMessage({
      serviceId: updated.id,
      serviceName: updated.name,
      teamName: updated.propostaEquipe ?? req.installer!.teamName,
      decision: updated.propostaStatus as "aceita" | "recusada" | "ajuste_data_solicitado",
      scheduledAt: updated.dataExecucao,
      requestedDate: updated.propostaDataSolicitada,
      portalUrl: getPortalUrl(),
    });
    const managerNoticeResults = await Promise.all(recipients.map(async (recipient) => {
      const delivery = await sendText(recipient.phone, notificationText);
      try {
        await db.insert(whatsappSendsTable).values({
          projectId: updated.projectId,
          templateCode: "SERVICE-PROPOSAL-RESPONSE",
          targetType: "privado",
          targetKind: "instalacao",
          targetJid: recipient.phone,
          targetLabel: recipient.name,
          body: notificationText,
          status: delivery.ok ? "enviado" : "falhou",
          error: delivery.ok ? null : delivery.error,
          sentBy: "system",
        });
      } catch (logError) {
        req.log.error({ err: logError, serviceId: updated.id }, "Failed to save service proposal response WhatsApp log");
      }
      if (!delivery.ok) {
        req.log.error({
          serviceId: updated.id,
          manager: recipient.name,
          error: delivery.error,
        }, "Could not notify CRM manager about service proposal response");
      }
      return delivery.ok;
    }));
    const managerNotificationSent = managerNoticeResults.some(Boolean);
    if (!recipients.length) {
      req.log.warn({ serviceId: updated.id }, "WHATSAPP_ADMIN_PHONES has no valid CRM manager recipients");
    }
    res.json({ ...toInstallerService(updated), managerNotificationSent });
  } catch (err) {
    if (err instanceof Error && err.message === "PROPOSAL_NOT_FOUND") {
      res.status(404).json({ message: "Proposta não encontrada" });
      return;
    }
    if (err instanceof Error && err.message === "PROPOSAL_NOT_PENDING") {
      res.status(409).json({ message: "Esta proposta não está aguardando resposta" });
      return;
    }
    if (err instanceof Error && err.message === "REQUESTED_DATE_IN_PAST") {
      res.status(400).json({ message: "A nova data sugerida precisa ser hoje ou uma data futura." });
      return;
    }
    if (err instanceof Error && err.message === "REQUESTED_DATE_UNCHANGED") {
      res.status(400).json({ message: "Escolha uma data diferente da data prevista atual." });
      return;
    }
    if (err instanceof Error && err.message === "CONTRACT_TEMPLATE_NOT_FOUND") {
      res.status(409).json({ message: "O modelo deste contrato não está disponível. Revise a Biblioteca de Contratos." });
      return;
    }
    if (err instanceof Error && err.message.startsWith("CONTRACT_TEMPLATE_INVALID:")) {
      res.status(409).json({ message: err.message.slice("CONTRACT_TEMPLATE_INVALID:".length) });
      return;
    }
    req.log.error({ err }, "Failed to respond to service proposal");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/installer/services/:id/contract/sign", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = signServiceContractSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success || !isValidCpf(parsed.data?.cpf ?? "")) {
      res.status(400).json({ message: "Informe nome completo, CPF válido e confirme a assinatura." });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM services WHERE id = ${id} FOR UPDATE`);
      const [service] = await tx
        .select()
        .from(servicesTable)
        .where(
          and(
            eq(servicesTable.id, id),
            eq(servicesTable.propostaEquipeContaId, req.installer!.id),
          ),
        )
        .limit(1);
      if (!service) throw new Error("SERVICE_NOT_FOUND");
      if (service.propostaStatus !== "aceita" || !service.contratoConteudo || !service.contratoVersao) {
        throw new Error("CONTRACT_NOT_READY");
      }
      if (service.contratoAssinadoEm) throw new Error("CONTRACT_ALREADY_SIGNED");
      const now = new Date();
      const assignment = service.propostaEquipe
        ? await installerDefaults(service.propostaEquipe, service, {}) : null;
      const [signed] = await tx
        .update(servicesTable)
        .set({
          ...assignment?.patch,
          propostaStatus: "assinada",
          contratoStatus: "aceito",
          contratoAssinadoEm: now,
          contratoAssinadoPor: parsed.data.fullName,
          contratoAssinadoCpf: parsed.data.cpf,
          contratoAssinadoContaId: req.installer!.id,
          contratoAceitoEm: now,
          contratoAceitoPor: parsed.data.fullName,
          equipeExecucao: service.propostaEquipe,
          valorFechado: service.propostaValor,
          // The signed proposal is authoritative. Defaults are only a fallback
          // for genuinely unspecified terms, not a replacement for the agreement.
          formaPagamento: service.propostaFormaPagamento?.trim()
            || service.formaPagamento
            || (assignment?.patch.formaPagamento as string | null | undefined)
            || null,
          updatedAt: now,
        })
        .where(eq(servicesTable.id, id))
        .returning();
      return signed;
    });
    if (updated.equipeExecucao) {
      const assignment = await installerDefaults(updated.equipeExecucao, updated, {});
      await applyProfileGroup(updated.projectId, "instalacao", assignment.profile);
    }
    res.json(toInstallerService(updated));
  } catch (err) {
    if (err instanceof Error && err.message === "SERVICE_NOT_FOUND") {
      res.status(404).json({ message: "Proposta não encontrada" });
      return;
    }
    if (err instanceof Error && err.message === "CONTRACT_NOT_READY") {
      res.status(409).json({ message: "O contrato ainda não está disponível para assinatura" });
      return;
    }
    if (err instanceof Error && err.message === "CONTRACT_ALREADY_SIGNED") {
      res.status(409).json({ message: "Este contrato já foi assinado" });
      return;
    }
    req.log.error({ err }, "Failed to sign service contract");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Legacy uploaded contract acceptance ──────────────────────────────────────

router.post("/installer/services/:id/contract/accept", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [existing] = await db
      .select()
      .from(servicesTable)
      .where(
        and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        )
      );
    if (!existing) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    if (!existing.contratoUrl) {
      res.status(400).json({ message: "Nenhum contrato disponível para aceite" });
      return;
    }
    if (existing.contratoStatus === "aceito") {
      res.status(409).json({ message: "Contrato já foi aceito" });
      return;
    }
    const [updated] = await db
      .update(servicesTable)
      .set({
        contratoStatus: "aceito",
        contratoAceitoEm: new Date(),
        contratoAceitoPor: req.installer!.name,
        updatedAt: new Date(),
      })
      .where(eq(servicesTable.id, id))
      .returning();
    res.json(toInstallerService(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to accept contract");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Company data (own account) ───────────────────────────────────────────────

router.get("/installer/me", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const [account] = await db
      .select({
        id: installerAccountsTable.id,
        name: installerAccountsTable.name,
        email: installerAccountsTable.email,
        teamName: installerAccountsTable.teamName,
        razaoSocial: installerAccountsTable.razaoSocial,
        cnpj: installerAccountsTable.cnpj,
        responsavelNome: installerAccountsTable.responsavelNome,
        responsavelTelefone: installerAccountsTable.responsavelTelefone,
        pixKey: installerAccountsTable.pixKey,
        formaPagamento: installerAccountsTable.formaPagamento,
        createdAt: installerAccountsTable.createdAt,
      })
      .from(installerAccountsTable)
      .where(eq(installerAccountsTable.id, req.installer!.id));
    if (!account) {
      res.status(404).json({ message: "Conta não encontrada" });
      return;
    }
    res.json(account);
  } catch (err) {
    req.log.error({ err }, "Failed to get installer account");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Financeiro (only valorFechado + payment status — never internal costs) ────

router.get("/installer/financeiro", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const services = await db
      .select({
        id: servicesTable.id,
        name: servicesTable.name,
        tipoServico: servicesTable.tipoServico,
        status: servicesTable.status,
        statusPagamento: servicesTable.statusPagamento,
        pagamentoRealizado: servicesTable.pagamentoRealizado,
        dataExecucao: servicesTable.dataExecucao,
        valorFechado: servicesTable.valorFechado,
        formaPagamento: servicesTable.formaPagamento,
        comprovanteUrl: servicesTable.comprovanteUrl,
      })
      .from(servicesTable)
      .where(and(
        installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        inArray(servicesTable.propostaStatus, ["rascunho", "assinada"]),
      ))
      .orderBy(desc(servicesTable.dataExecucao), desc(servicesTable.id));

    let recebido = 0;
    let aReceber = 0;
    for (const s of services) {
      const valor = s.valorFechado ?? 0;
      if (s.status === "Cancelado") continue;
      if (s.pagamentoRealizado || s.statusPagamento === "Pago") recebido += valor;
      else aReceber += valor;
    }
    res.json({ services, totals: { recebido, aReceber } });
  } catch (err) {
    req.log.error({ err }, "Failed to get installer financeiro");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Own team members CRUD ────────────────────────────────────────────────────

router.get("/installer/team/members", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const members = await db
      .select()
      .from(installerTeamMembersTable)
      .where(eq(installerTeamMembersTable.accountId, req.installer!.id))
      .orderBy(installerTeamMembersTable.name);
    res.json(members);
  } catch (err) {
    req.log.error({ err }, "Failed to list team members");
    res.status(500).json({ message: "Internal server error" });
  }
});

const memberSchema = z.object({
  name: z.string().min(1),
  documento: z.string().nullish(),
});

router.post("/installer/team/members", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [member] = await db
      .insert(installerTeamMembersTable)
      .values({
        accountId: req.installer!.id,
        name: parsed.data.name,
        documento: parsed.data.documento ?? null,
      })
      .returning();
    res.status(201).json(member);
  } catch (err) {
    req.log.error({ err }, "Failed to create team member");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Loads a member only if it belongs to the authenticated installer's account.
async function findOwnMember(accountId: number, memberId: number) {
  const [member] = await db
    .select()
    .from(installerTeamMembersTable)
    .where(
      and(
        eq(installerTeamMembersTable.id, memberId),
        eq(installerTeamMembersTable.accountId, accountId)
      )
    )
    .limit(1);
  return member;
}

router.patch("/installer/team/members/:memberId", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const memberId = parseInt(String(req.params.memberId), 10);
    if (isNaN(memberId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = memberSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const member = await findOwnMember(req.installer!.id, memberId);
    if (!member) {
      res.status(404).json({ message: "Membro não encontrado" });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.documento !== undefined) patch.documento = parsed.data.documento ?? null;
    const [updated] = await db
      .update(installerTeamMembersTable)
      .set(patch)
      .where(eq(installerTeamMembersTable.id, memberId))
      .returning();
    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to update team member");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/installer/team/members/:memberId", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const memberId = parseInt(String(req.params.memberId), 10);
    if (isNaN(memberId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const member = await findOwnMember(req.installer!.id, memberId);
    if (!member) {
      res.status(404).json({ message: "Membro não encontrado" });
      return;
    }
    await db.transaction(async (tx) => {
      await tx
        .delete(serviceTeamMembersTable)
        .where(eq(serviceTeamMembersTable.memberId, memberId));
      await tx
        .delete(installerTeamMembersTable)
        .where(eq(installerTeamMembersTable.id, memberId));
    });
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete team member");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Upload member photo or ID document. ?kind=photo|doc
router.post(
  "/installer/team/members/:memberId/upload",
  requireInstaller,
  uploadSingle,
  async (req: InstallerRequest, res) => {
    const memberId = parseInt(String(req.params.memberId), 10);
    const kind = String(req.query.kind ?? "photo");
    if (isNaN(memberId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    if (kind !== "photo" && kind !== "doc") {
      res.status(400).json({ message: "kind inválido (use photo ou doc)" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "Arquivo não enviado" });
      return;
    }
    if (!ALLOWED_UPLOAD_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ message: "Tipo não permitido. Use JPG, PNG ou PDF." });
      return;
    }
    try {
      const member = await findOwnMember(req.installer!.id, memberId);
      if (!member) {
        res.status(404).json({ message: "Membro não encontrado" });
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
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      const fileUrl = `/api/storage${objectPath}`;
      const [updated] = await db
        .update(installerTeamMembersTable)
        .set(kind === "photo" ? { photoUrl: fileUrl } : { docUrl: fileUrl })
        .where(eq(installerTeamMembersTable.id, memberId))
        .returning();
      res.json(updated);
    } catch (err) {
      req.log.error({ err }, "Failed to upload member file");
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// ─── Propose service team (escalação) ─────────────────────────────────────────

const proposeMembersSchema = z.object({ memberIds: z.array(z.number().int()).min(1) });

router.put("/installer/services/:id/members", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = proposeMembersSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Selecione ao menos um membro", errors: parsed.error.issues });
      return;
    }
    const [service] = await db
      .select()
      .from(servicesTable)
      .where(
        and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        )
      );
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    // Every proposed member must belong to the installer's own account.
    const uniqueIds = [...new Set(parsed.data.memberIds)];
    const validMembers = await db
      .select({ id: installerTeamMembersTable.id })
      .from(installerTeamMembersTable)
      .where(
        and(
          eq(installerTeamMembersTable.accountId, req.installer!.id),
          inArray(installerTeamMembersTable.id, uniqueIds)
        )
      );
    if (validMembers.length !== uniqueIds.length) {
      res.status(400).json({ message: "Um ou mais membros não pertencem à sua equipe" });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.delete(serviceTeamMembersTable).where(eq(serviceTeamMembersTable.serviceId, id));
      await tx
        .insert(serviceTeamMembersTable)
        .values(uniqueIds.map((memberId) => ({ serviceId: id, memberId })));
      await tx
        .update(servicesTable)
        .set({
          escalacaoStatus: "pendente",
          escalacaoEnviadaPor: req.installer!.name,
          escalacaoEnviadaEm: new Date(),
          escalacaoDecididaPor: null,
          escalacaoDecididaEm: null,
          updatedAt: new Date(),
        })
        .where(eq(servicesTable.id, id));
    });
    const members = await loadServiceMembers(id, req.installer!.id);
    const [updated] = await db.select().from(servicesTable).where(eq(servicesTable.id, id));
    res.json({ ...toInstallerService(updated), members });
  } catch (err) {
    req.log.error({ err }, "Failed to propose service team");
    res.status(500).json({ message: "Internal server error" });
  }
});

// ─── Add completion photo URL ─────────────────────────────────────────────────

const addPhotoSchema = z.object({
  url: z.string().min(1),
  name: z.string().optional(),
});

router.post("/installer/services/:id/photos", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }

    const parsed = addPhotoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }

    // Verify the service belongs to this team
    const [service] = await db
      .select()
      .from(servicesTable)
      .where(
        and(
          eq(servicesTable.id, id),
          installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
        )
      );
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }

    const [file] = await db
      .insert(serviceFilesTable)
      .values({
        serviceId: id,
        kind: "imagens_documentacao",
        url: parsed.data.url,
        name: parsed.data.name ?? null,
      })
      .returning();

    res.status(201).json(file);
  } catch (err) {
    req.log.error({ err }, "Failed to add installer photo");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post(
  "/installer/services/:id/files",
  requireInstaller,
  uploadSingle,
  async (req: InstallerRequest, res) => {
    try {
      const id = parseInt(String(req.params.id), 10);
      if (isNaN(id)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      if (!req.file) {
        res.status(400).json({ message: "Selecione uma foto ou arquivo" });
        return;
      }
      if (!ALLOWED_UPLOAD_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Tipo não permitido. Use imagens, PDF, Word, Excel ou TXT." });
        return;
      }

      const [service] = await db
        .select()
        .from(servicesTable)
        .where(
          and(
            eq(servicesTable.id, id),
            installerServiceManageCondition(req.installer!.teamName, req.installer!.id),
          ),
        );
      if (!service) {
        res.status(404).json({ message: "Serviço não encontrado" });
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
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }

      const [file] = await db
        .insert(serviceFilesTable)
        .values({
          serviceId: id,
          kind: "imagens_documentacao",
          url: `/api/storage${objectPath}`,
          name: req.file.originalname || "Arquivo do serviço",
        })
        .returning();

      res.status(201).json(file);
    } catch (err) {
      req.log.error({ err }, "Failed to upload installer service file");
      res.status(500).json({ message: "Não foi possível salvar o arquivo" });
    }
  },
);

// ─── Execução ao vivo e RDO ───────────────────────────────────────────────────

const RDO_PHOTO_TYPES = ["image/jpeg", "image/png", "image/jpg", "image/webp", "image/heic", "image/heif"];

async function findManagedService(req: InstallerRequest, id: number) {
  const [service] = await db
    .select()
    .from(servicesTable)
    .where(and(eq(servicesTable.id, id), installerServiceManageCondition(req.installer!.teamName, req.installer!.id)))
    .limit(1);
  return service ?? null;
}

class ExecutionError extends Error {
  constructor(public httpStatus: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

function handleExecutionError(err: unknown, req: InstallerRequest, res: import("express").Response, what: string) {
  if (err instanceof ExecutionError) {
    res.status(err.httpStatus).json({ message: err.message, ...err.extra });
    return;
  }
  req.log.error({ err }, what);
  res.status(500).json({ message: "Internal server error" });
}

router.post("/installer/services/:id/execution/start", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (!Number.isInteger(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    if (!(await findManagedService(req, id))) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    const gate = await executionReleaseGate(id);
    if (!gate.liberado) {
      res.status(409).json({
        message: `Serviço ainda não liberado para execução. ${gate.motivo}`,
        bloqueio: gate.motivo,
      });
      return;
    }
    const members = await loadServiceMembers(id, req.installer!.id);

    const { service, session } = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM services WHERE id = ${id} FOR UPDATE`);
      const [current] = await tx.select().from(servicesTable).where(eq(servicesTable.id, id));
      if (!current) throw new ExecutionError(404, "Serviço não encontrado");
      if (current.status === "Concluído" || current.status === "Cancelado") {
        throw new ExecutionError(409, "Este serviço já foi encerrado.");
      }
      const [open] = await tx
        .select({ id: serviceWorkSessionsTable.id })
        .from(serviceWorkSessionsTable)
        .where(and(eq(serviceWorkSessionsTable.serviceId, id), isNull(serviceWorkSessionsTable.endedAt)))
        .limit(1);
      if (open) throw new ExecutionError(409, "O serviço já está em andamento hoje.");
      const now = new Date();
      const [created] = await tx
        .insert(serviceWorkSessionsTable)
        .values({
          serviceId: id,
          startedAt: now,
          startedBy: req.installer!.name,
          startedByAccountId: req.installer!.id,
          teamOnSite: members.map((m) => m.name),
        })
        .returning();
      const [updated] = await tx
        .update(servicesTable)
        .set({
          status: "Em Execução",
          dataInicio: current.dataInicio ?? now,
          updatedAt: now,
        })
        .where(eq(servicesTable.id, id))
        .returning();
      return { service: updated, session: created };
    });

    const startNotify = await notifyServiceGroup(
      service,
      EXECUTION_TEMPLATE_CODES.inicio,
      startMessageValues(service, session),
    );
    await db
      .update(serviceWorkSessionsTable)
      .set({ startNotify })
      .where(eq(serviceWorkSessionsTable.id, session.id));

    res.status(201).json({ ok: true, startNotify });
  } catch (err) {
    handleExecutionError(err, req, res, "Failed to start service execution");
  }
});

router.post(
  "/installer/services/:id/execution/photos",
  requireInstaller,
  uploadSingle,
  async (req: InstallerRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (!Number.isInteger(id) || !req.file) {
        res.status(400).json({ message: "Selecione uma foto" });
        return;
      }
      if (!RDO_PHOTO_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Envie uma imagem (JPG, PNG, WEBP ou HEIC)." });
        return;
      }
      if (!(await findManagedService(req, id))) {
        res.status(404).json({ message: "Serviço não encontrado" });
        return;
      }
      const [session] = await db
        .select()
        .from(serviceWorkSessionsTable)
        .where(and(eq(serviceWorkSessionsTable.serviceId, id), isNull(serviceWorkSessionsTable.endedAt)))
        .limit(1);
      if (!session) {
        res.status(409).json({ message: "Inicie o serviço antes de anexar fotos do RDO." });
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
        res.status(502).json({ message: "Falha ao enviar para o armazenamento" });
        return;
      }
      const [file] = await db
        .insert(serviceFilesTable)
        .values({
          serviceId: id,
          kind: `rdo:${session.id}`,
          name: req.file.originalname || "Foto do RDO",
          url: `/api/storage${objectPath}`,
        })
        .returning();
      res.status(201).json(file);
    } catch (err) {
      req.log.error({ err }, "Failed to upload RDO photo");
      res.status(500).json({ message: "Não foi possível salvar a foto" });
    }
  },
);

// ─── Retornos de serviço ──────────────────────────────────────────────────────
// A equipe vê apenas retornos atribuídos a ela (accountId = sua conta), com
// campos operacionais — nunca dados financeiros do serviço.

router.get("/installer/returns", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const conditions = [eq(serviceReturnsTable.accountId, req.installer!.id)];
    if (req.query.serviceId !== undefined) {
      const serviceId = Number.parseInt(String(req.query.serviceId), 10);
      if (!Number.isInteger(serviceId)) {
        res.status(400).json({ message: "ID inválido" });
        return;
      }
      conditions.push(eq(serviceReturnsTable.serviceId, serviceId));
    }
    res.json((await loadReturns(and(...conditions))).map(toInstallerReturn));
  } catch (err) {
    req.log.error({ err }, "Failed to list installer returns");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/installer/services/:id/returns", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = openReturnSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ message: parsed.success ? "ID inválido" : (parsed.error.issues[0]?.message ?? "Dados inválidos") });
      return;
    }
    const service = await findManagedService(req, id);
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    const [created] = await db
      .insert(serviceReturnsTable)
      .values({
        serviceId: id,
        projectId: service.projectId,
        accountId: req.installer!.id,
        reason: parsed.data.reason,
        description: parsed.data.description || null,
        openedBy: req.installer!.teamName,
        openedByAccountId: req.installer!.id,
      })
      .returning();
    const [full] = await loadReturns(eq(serviceReturnsTable.id, created.id));
    res.status(201).json(toInstallerReturn(full));
  } catch (err) {
    req.log.error({ err }, "Failed to open installer return");
    res.status(500).json({ message: "Internal server error" });
  }
});

async function findOwnReturn(req: InstallerRequest, id: number) {
  const [row] = await db
    .select()
    .from(serviceReturnsTable)
    .where(and(eq(serviceReturnsTable.id, id), eq(serviceReturnsTable.accountId, req.installer!.id)))
    .limit(1);
  return row ?? null;
}

router.post(
  "/installer/returns/:id/photos",
  requireInstaller,
  uploadSingle,
  async (req: InstallerRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (!Number.isInteger(id) || !req.file) {
        res.status(400).json({ message: "Selecione uma foto" });
        return;
      }
      if (!RETURN_PHOTO_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Envie uma imagem (JPG, PNG, WEBP ou HEIC)." });
        return;
      }
      const existing = await findOwnReturn(req, id);
      if (!existing) {
        res.status(404).json({ message: "Retorno não encontrado" });
        return;
      }
      if (isFinalReturnStatus(existing.status)) {
        res.status(409).json({ message: "Este retorno já foi encerrado." });
        return;
      }
      const photo = await storeReturnPhoto(objectStorage, id, req.file);
      res.status(201).json({ id: photo.id, name: photo.name, url: photo.url });
    } catch (err) {
      req.log.error({ err }, "Failed to upload return photo");
      res.status(500).json({ message: "Não foi possível salvar a foto" });
    }
  },
);

router.post("/installer/returns/:id/close", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = closeReturnSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({ message: parsed.success ? "ID inválido" : (parsed.error.issues[0]?.message ?? "Dados inválidos") });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(serviceReturnsTable)
      .set({
        status: "concluido",
        resolutionNote: parsed.data.resolutionNote,
        closedAt: now,
        closedBy: req.installer!.teamName,
        updatedAt: now,
      })
      .where(
        and(
          eq(serviceReturnsTable.id, id),
          eq(serviceReturnsTable.accountId, req.installer!.id),
          inArray(serviceReturnsTable.status, ["aberto", "agendado"]),
        ),
      )
      .returning({ id: serviceReturnsTable.id });
    if (!updated) {
      const existing = await findOwnReturn(req, id);
      res.status(existing ? 409 : 404).json({ message: existing ? "Este retorno já foi encerrado." : "Retorno não encontrado" });
      return;
    }
    const [full] = await loadReturns(eq(serviceReturnsTable.id, id));
    res.json(toInstallerReturn(full));
  } catch (err) {
    req.log.error({ err }, "Failed to close installer return");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/installer/services/:id/execution/end", requireInstaller, async (req: InstallerRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    const parsed = endExecutionSchema.safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({
        message: "Preencha os pontos obrigatórios do RDO.",
        errors: parsed.success ? undefined : parsed.error.issues,
      });
      return;
    }
    if (!(await findManagedService(req, id))) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    const { kind, rdo } = parsed.data;

    const { service, session, report, endedAt } = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM services WHERE id = ${id} FOR UPDATE`);
      const [current] = await tx.select().from(servicesTable).where(eq(servicesTable.id, id));
      if (!current) throw new ExecutionError(404, "Serviço não encontrado");
      const [open] = await tx
        .select()
        .from(serviceWorkSessionsTable)
        .where(and(eq(serviceWorkSessionsTable.serviceId, id), isNull(serviceWorkSessionsTable.endedAt)))
        .limit(1);
      if (!open) throw new ExecutionError(409, "Não há dia de trabalho em andamento. Inicie o serviço primeiro.");

      const [photo] = await tx
        .select({ id: serviceFilesTable.id })
        .from(serviceFilesTable)
        .where(and(eq(serviceFilesTable.serviceId, id), eq(serviceFilesTable.kind, `rdo:${open.id}`)))
        .limit(1);
      if (!photo) throw new ExecutionError(409, "Anexe ao menos uma foto do dia ao RDO.");

      if (kind === "final" && current.execucaoServicoId != null) {
        const visitItems = await loadMaterialItems(id);
        if (visitItems.length === 0) {
          throw new ExecutionError(
            409,
            "Registre a lista de materiais da visita antes de finalizar.",
          );
        }
      }

      if (kind === "final") {
        const pending = await pendingChecklistItems(current);
        if (pending.length) {
          throw new ExecutionError(
            409,
            "Conclua todos os itens e anexe as evidências obrigatórias antes de finalizar.",
            { pendingItems: pending },
          );
        }
      }

      const endedAt = new Date();
      const [createdReport] = await tx
        .insert(serviceDailyReportsTable)
        .values({
          serviceId: id,
          sessionId: open.id,
          reportDate: spDateString(open.startedAt),
          modulesInstalled: rdo.modulesInstalled ?? null,
          stringsDone: rdo.stringsDone ?? null,
          hoursWorked: rdo.hoursWorked,
          headcount: rdo.headcount,
          progressPercent: rdo.progressPercent,
          occurrences: rdo.occurrences || null,
          difficulties: rdo.difficulties || null,
          weather: rdo.weather,
          safety: rdo.safety,
          nextSteps: rdo.nextSteps || null,
          submittedBy: req.installer!.name,
        })
        .returning();
      const [closed] = await tx
        .update(serviceWorkSessionsTable)
        .set({ endedAt, endedBy: req.installer!.name, endKind: kind })
        .where(eq(serviceWorkSessionsTable.id, open.id))
        .returning();
      const [updated] = await tx
        .update(servicesTable)
        .set(
          kind === "final"
            ? { status: "Concluído", dataTermino: endedAt, updatedAt: endedAt }
            : { updatedAt: endedAt },
        )
        .where(eq(servicesTable.id, id))
        .returning();
      return { service: updated, session: closed, report: createdReport, endedAt };
    });

    const endNotify = await notifyServiceGroup(
      service,
      endMessageCode(kind),
      endMessageValues(service, session, endedAt, report),
    );
    await db
      .update(serviceWorkSessionsTable)
      .set({ endNotify })
      .where(eq(serviceWorkSessionsTable.id, session.id));

    res.status(201).json({ ok: true, kind, endNotify });
  } catch (err) {
    handleExecutionError(err, req, res, "Failed to end service execution");
  }
});

export default router;
