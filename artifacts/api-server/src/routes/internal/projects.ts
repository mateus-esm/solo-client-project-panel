import { Router, type IRouter } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  projectsTable,
  notificationsTable,
  projectChecklistItemsTable,
  servicesTable,
  insertProjectSchema,
  insertChecklistItemSchema,
  PIPELINE_STAGES,
  CHECKLIST_TEMPLATE,
  CHECKLIST_ITEM_TEMPLATE,
  clientStepFor,
  clientStageLabel,
  isValidSubStage,
  defaultSubStage,
  homologacaoTechniciansTable,
  homologacaoProcessosTable,
  homologacaoExtraServicesTable,
  homologacaoProjectContractsTable,
  projectPurchasesTable,
  clientsTable,
  documentsTable,
  clientIntakeSubmissionsTable,
  clientIntakeInvitationAttemptsTable,
  projectAccessEmailsTable,
  paymentsTable,
  whatsappSendsTable,
  whatsappGroupsTable,
  type PipelineStage,
} from "@workspace/db/schema";
import { eq, and, asc, desc, sql, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { getContractTemplate } from "../../lib/contract-template-store";
import { renderContractTemplate } from "../../lib/service-proposal";
import { logger } from "../../lib/logger";
import { stepCompletionPercent } from "../../lib/jestor";
import { summarizeClientPayments } from "../../lib/client-payment-summary";
import { resolveAcoes } from "../../lib/checklist-actions";
import { getOrCreateProcesso, patchProcesso, processoPatchSchema } from "../homologacao";
import {
  autoAdvanceHomologacao,
  getHomologacaoWorkflowView,
  getHomologacaoWorkflowViews,
} from "../../lib/homologacao-workflow";
import { sendWhatsApp } from "../../lib/notifications";
import { ObjectStorageService } from "../../lib/objectStorage";
import { sendText } from "../../lib/whatsmiau";
import { expectedHomologacaoPaymentDate } from "../../lib/homologacao-finance";
import { technicianDefaults, installerDefaults, applyProfileGroup } from "../../lib/team-assignment-defaults";
import {
  buildClientIntakeInviteText,
  buildMessageWhatsAppText,
  getClientIntakeUrl,
  sendWhatsApp as sendMessagingWhatsApp,
  sendMessageEmail,
} from "../../lib/messaging";
import { ensureClientIntakeDocuments } from "../../lib/client-intake";
import {
  getRetryableClientIntakeRecipients,
  sendClientIntakeInvitationEmails,
} from "../../lib/client-intake-invitation";
import {
  getHomologacaoReminderSettings,
  retryFailedHomologacaoDetailsReminder,
  updateHomologacaoReminderSettings,
} from "../../lib/homologacao-reminders";
import {
  isHomologacaoReminderProjectActive,
  isValidHomologacaoReminderTimeZone,
  missingHomologacaoDetails,
} from "../../lib/homologacao-details";
import {
  applyHomologacaoReclassification,
  applyStageSchema,
  previewHomologacaoReclassification,
} from "../../lib/homologacao-reclassification";
import {
  homologacaoAprovada,
  comprasGateError,
  STAGES_REQUIRING_HOMOLOGACAO,
  HOMOLOGACAO_GATE_MESSAGE,
} from "../../lib/homologacao-gate";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const paymentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});
const uploadHomologacaoReceipt: import("express").RequestHandler = (req, res, next) => {
  paymentUpload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: "Comprovante inválido ou maior que 10 MB" });
      return;
    }
    next();
  });
};
const HOMOLOGACAO_RECEIPT_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const HOMOLOGACAO_EXTRA_TYPES = [
  "Vistoria técnica prévia",
  "Acompanhamento de obra",
  "Vistoria pós-montagem",
  "Outro",
] as const;

const homologacaoExtraSchema = z.object({
  tipo: z.enum(HOMOLOGACAO_EXTRA_TYPES),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  valor: z.number().finite().positive().max(1_000_000),
}).strict();

const stageSchema = z.enum(PIPELINE_STAGES);

const createProjectSchema = insertProjectSchema.extend({
  stage: stageSchema.default("onboarding"),
});

// Derived from insertProjectSchema, not from createProjectSchema: `.partial()` does not
// strip an explicit `.default()`, so reusing the create schema would inject
// stage="onboarding" into every PATCH and silently reset the project's stage.
const updateProjectSchema = insertProjectSchema.omit({ homologacaoPago: true }).partial().extend({
  stage: stageSchema.optional(),
  subStage: z.string().nullable().optional(),
});

/**
 * Reflete no cadastro do cliente o que foi editado no projeto.
 *
 * Silencioso de propósito: o projeto já foi salvo, e um telefone que colide com
 * o de outro cliente (índice único em phone_normalized) não pode desfazer isso.
 * Nesse caso o projeto fica com o dado novo e o cadastro com o antigo — visível
 * na tela de clientes, em vez de um erro no meio do fluxo.
 */
async function sincronizarCliente(
  clientId: number | null,
  dados: { clientName?: string; clientPhone?: string | null; clientEmail?: string },
): Promise<void> {
  if (clientId == null) return;

  const patch: Record<string, unknown> = {};
  if (dados.clientName !== undefined) patch.name = dados.clientName;
  if (dados.clientEmail !== undefined) patch.email = dados.clientEmail;
  if (dados.clientPhone !== undefined) {
    patch.phone = dados.clientPhone;
    patch.phoneNormalized = dados.clientPhone ? dados.clientPhone.replace(/\D/g, "") : null;
  }
  if (Object.keys(patch).length === 0) return;

  try {
    await db
      .update(clientsTable)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(clientsTable.id, clientId));
  } catch (err) {
    logger.warn({ err, clientId }, "Projeto salvo, mas o cadastro do cliente não acompanhou");
  }
}

function clientStepPatch(stage: PipelineStage, subStage: string | null): {
  statusStep?: number;
  completionPercent?: number;
} {
  const step = clientStepFor(stage, subStage);
  if (step === null) return {}; // pendências/pausado keep the client stepper where it is
  // Reuses the portal's existing step->percent curve so the client view stays consistent
  // with projects synced from Jestor.
  const completionPercent = stage === "concluido" ? 100 : stepCompletionPercent(step);
  return { statusStep: step, completionPercent };
}

// ─── Trilha de suprimentos ────────────────────────────────────────────────────
// Aggregated purchase counts per project — drives the supply badge shown on the
// kanban cards and the project detail, regardless of the macro stage.

export interface SupplySummary {
  total: number;
  cotacao: number;
  comprada: number;
  logisticaProgramada: number;
  recebida: number;
}

const EMPTY_SUPPLY: SupplySummary = {
  total: 0,
  cotacao: 0,
  comprada: 0,
  logisticaProgramada: 0,
  recebida: 0,
};

async function supplySummaries(projectIds?: number[]): Promise<Map<number, SupplySummary>> {
  const rows = await db
    .select({
      projectId: projectPurchasesTable.projectId,
      status: projectPurchasesTable.status,
      count: sql<number>`count(*)::int`,
    })
    .from(projectPurchasesTable)
    .where(projectIds ? inArray(projectPurchasesTable.projectId, projectIds) : undefined)
    .groupBy(projectPurchasesTable.projectId, projectPurchasesTable.status);
  const map = new Map<number, SupplySummary>();
  for (const r of rows) {
    const s = map.get(r.projectId) ?? { ...EMPTY_SUPPLY };
    s.total += r.count;
    if (r.status === "cotacao") s.cotacao += r.count;
    else if (r.status === "comprada") s.comprada += r.count;
    else if (r.status === "logistica_programada") s.logisticaProgramada += r.count;
    else if (r.status === "recebida") s.recebida += r.count;
    map.set(r.projectId, s);
  }
  return map;
}

router.get("/projects", async (req, res) => {
  try {
    const stageFilter = req.query.stage ? stageSchema.parse(req.query.stage) : undefined;
    const projects = stageFilter
      ? await db.select().from(projectsTable).where(eq(projectsTable.stage, stageFilter)).orderBy(asc(projectsTable.id))
      : await db.select().from(projectsTable).orderBy(asc(projectsTable.id));
    await Promise.all(projects
      .filter((project) =>
        project.stage === "projeto_homologacao"
        || (project.subStage ?? "").startsWith("homologacao_")
        || project.homologacaoTechnicianId != null)
      .map((project) => getOrCreateProcesso(project.id)));
    const supplies = await supplySummaries(projects.map((p) => p.id));
    const intakeRows = projects.length
      ? await db
        .select({
          projectId: clientIntakeSubmissionsTable.projectId,
          status: clientIntakeSubmissionsTable.status,
        })
        .from(clientIntakeSubmissionsTable)
        .where(inArray(clientIntakeSubmissionsTable.projectId, projects.map((p) => p.id)))
      : [];
    const intakeStatus = new Map(intakeRows.map((row) => [row.projectId, row.status]));
    const paymentRows = projects.length
      ? await db
        .select({
          projectId: paymentsTable.projectId,
          amount: paymentsTable.amount,
          status: paymentsTable.status,
        })
        .from(paymentsTable)
        .where(inArray(paymentsTable.projectId, projects.map((p) => p.id)))
      : [];
    const homologacaoStatusRows = projects.length
      ? await db
        .select({
          projectId: homologacaoProcessosTable.projectId,
          enelStatus: homologacaoProcessosTable.enelStatus,
          enelStatusUpdatedAt: homologacaoProcessosTable.enelStatusUpdatedAt,
        })
        .from(homologacaoProcessosTable)
        .where(inArray(homologacaoProcessosTable.projectId, projects.map((p) => p.id)))
      : [];
    const homologacaoStatusByProject = new Map(
      homologacaoStatusRows.map((row) => [row.projectId, row]),
    );
    const homologacaoWorkflowByProject = await getHomologacaoWorkflowViews(
      homologacaoStatusRows.map((row) => row.projectId),
    );
    const paymentsByProject = new Map<number, typeof paymentRows>();
    for (const row of paymentRows) {
      const list = paymentsByProject.get(row.projectId) ?? [];
      list.push(row);
      paymentsByProject.set(row.projectId, list);
    }
    res.json(projects.map((p) => ({
      ...p,
      supply: supplies.get(p.id) ?? EMPTY_SUPPLY,
      enelStatus: homologacaoStatusByProject.get(p.id)?.enelStatus ?? null,
      enelStatusUpdatedAt: homologacaoStatusByProject.get(p.id)?.enelStatusUpdatedAt ?? null,
      homologacaoKanbanStage: homologacaoWorkflowByProject.get(p.id)?.kanbanStage ?? null,
      homologacaoPreviousStage: homologacaoWorkflowByProject.get(p.id)?.previousKanbanStage ?? null,
      homologacaoDatasPrevistas: homologacaoWorkflowByProject.get(p.id)?.datasPrevistas ?? {},
      homologacaoStageChecklist: homologacaoWorkflowByProject.get(p.id)?.stageChecklist ?? [],
      clientIntakeStatus: intakeStatus.get(p.id) ?? null,
      clientPaymentSummary: summarizeClientPayments(
        p.paymentPlanType,
        paymentsByProject.get(p.id) ?? [],
      ),
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to list internal projects");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/projects", async (req, res) => {
  try {
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const stage = parsed.data.stage as PipelineStage;
    const subStage = defaultSubStage(stage);
    const patch = clientStepPatch(stage, subStage);
    const assignment = parsed.data.homologacaoTechnicianId != null
      ? await technicianDefaults(parsed.data.homologacaoTechnicianId, {}, req.body)
      : null;
    const [project] = await db
      .insert(projectsTable)
      .values({ ...parsed.data, ...assignment?.patch, subStage, ...patch })
      .returning();
    await applyProfileGroup(project.id, "homologacao", assignment?.profile);
    if (project.stage === "projeto_homologacao" || (project.subStage ?? "").startsWith("homologacao_")) {
      await getOrCreateProcesso(project.id);
    }
    res.status(201).json(project);
  } catch (err) {
    req.log.error({ err }, "Failed to create project");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/projects/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    const documents = await ensureClientIntakeDocuments(id);
    const [checklist, services, intakeRows, invitationAttempts, additionalAccess] = await Promise.all([
      db
        .select()
        .from(projectChecklistItemsTable)
        .where(eq(projectChecklistItemsTable.projectId, id))
        .orderBy(asc(projectChecklistItemsTable.sortOrder), asc(projectChecklistItemsTable.id)),
      db
        .select()
        .from(servicesTable)
        .where(eq(servicesTable.projectId, id))
        .orderBy(asc(servicesTable.id)),
      db
        .select()
        .from(clientIntakeSubmissionsTable)
        .where(eq(clientIntakeSubmissionsTable.projectId, id))
        .limit(1),
      db
        .select()
        .from(clientIntakeInvitationAttemptsTable)
        .where(eq(clientIntakeInvitationAttemptsTable.projectId, id))
        .orderBy(desc(clientIntakeInvitationAttemptsTable.createdAt), desc(clientIntakeInvitationAttemptsTable.id)),
      db
        .select({ email: projectAccessEmailsTable.email })
        .from(projectAccessEmailsTable)
        .where(eq(projectAccessEmailsTable.projectId, id)),
    ]);
    const supplies = await supplySummaries([id]);
    const acoesCumpridas = await resolveAcoes(id);
    res.json({
      project,
      checklist,
      services,
      documents,
      clientIntake: intakeRows[0] ?? null,
      clientIntakeInvitationAttempts: invitationAttempts,
      clientIntakeRetryableRecipients: getRetryableClientIntakeRecipients(
        [...new Set([project.clientEmail, ...additionalAccess.map((row) => row.email)]
          .map((email) => email.trim())
          .filter(Boolean))],
        invitationAttempts,
      ),
      supply: supplies.get(id) ?? EMPTY_SUPPLY,
      acoesCumpridas,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get project detail");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/projects/:id/client-intake/link", async (req, res) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [project] = await db
      .select({ id: projectsTable.id })
      .from(projectsTable)
      .where(eq(projectsTable.id, projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    res.json({ url: getClientIntakeUrl(projectId) });
  } catch (err) {
    req.log.error({ err }, "Failed to create client intake link");
    res.status(500).json({ message: "Não foi possível gerar o link do formulário" });
  }
});

router.post("/projects/:id/client-intake/invite", async (req, res) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    const channel = req.body?.channel as string | undefined;
    const retryFailed = req.body?.retryFailed === true;
    if (!["whatsapp", "email", "both"].includes(channel ?? "")) {
      res.status(400).json({ message: "channel deve ser whatsapp, email ou both" });
      return;
    }
    if (retryFailed && channel !== "email") {
      res.status(400).json({ message: "A repetição de falhas aceita somente o canal email" });
      return;
    }

    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    await ensureClientIntakeDocuments(projectId);
    const title = "Preencha os dados do seu projeto elétrico";
    const intakeUrl = getClientIntakeUrl(projectId);
    const body = `Olá, ${project.clientName.split(" ")[0]}!\n\nPara prepararmos o projeto elétrico da sua instalação, precisamos receber algumas informações e documentos.\n\nAcesse o portal e preencha a ficha: ${intakeUrl}\n\nO acesso é feito com seu e-mail cadastrado e um código de verificação. Você pode salvar o rascunho e continuar depois.`;
    const customMessage = typeof req.body?.customMessage === "string" ? req.body.customMessage.trim() : "";
    const sent: string[] = [];
    const failed: string[] = [];
    let retriedCount = 0;

    if (!retryFailed) {
      await db.insert(notificationsTable).values({
        projectId,
        title,
        message: customMessage || body,
        read: false,
      });
    }

    if (channel === "whatsapp" || channel === "both") {
      if (!project.clientPhone) {
        failed.push("whatsapp: telefone não cadastrado");
      } else {
        const result = await sendMessagingWhatsApp(
          project.clientPhone,
          customMessage || buildClientIntakeInviteText(project.clientName, projectId),
        );
        if (result.ok) sent.push("whatsapp");
        else failed.push(`whatsapp: ${result.error}`);
      }
    }

    if (channel === "email" || channel === "both") {
      const additionalAccess = await db
        .select({ email: projectAccessEmailsTable.email })
        .from(projectAccessEmailsTable)
        .where(eq(projectAccessEmailsTable.projectId, projectId));
      const authorizedRecipients = [
        ...new Set([project.clientEmail, ...additionalAccess.map((row) => row.email)]
          .map((email) => email.trim())
          .filter(Boolean)),
      ];
      const attempts = retryFailed
        ? await db
          .select({
            id: clientIntakeInvitationAttemptsTable.id,
            recipient: clientIntakeInvitationAttemptsTable.recipient,
            status: clientIntakeInvitationAttemptsTable.status,
          })
          .from(clientIntakeInvitationAttemptsTable)
          .where(eq(clientIntakeInvitationAttemptsTable.projectId, projectId))
          .orderBy(desc(clientIntakeInvitationAttemptsTable.createdAt), desc(clientIntakeInvitationAttemptsTable.id))
        : [];
      const recipients = retryFailed
        ? getRetryableClientIntakeRecipients(authorizedRecipients, attempts)
        : authorizedRecipients;
      if (retryFailed) retriedCount = recipients.length;

      if (recipients.length === 0 && retryFailed) {
        res.json({ ok: true, sent, failed, url: intakeUrl, retried: 0 });
        return;
      }

      const pendingAttempts = recipients.length
        ? await db
          .insert(clientIntakeInvitationAttemptsTable)
          .values(recipients.map((recipient) => ({
            projectId,
            recipient,
            status: "pending",
          })))
          .returning()
        : [];
      const attemptByRecipient = new Map(
        pendingAttempts.map((attempt) => [attempt.recipient, attempt]),
      );
      const emailBody = retryFailed ? body : customMessage || body;
      const emailResult = await sendClientIntakeInvitationEmails(recipients, (email) =>
        sendMessageEmail(email, project.clientName, title, emailBody),
      );
      await Promise.all(emailResult.deliveries.map((delivery) => {
        const attempt = attemptByRecipient.get(delivery.recipient);
        if (!attempt) throw new Error(`Missing intake invitation attempt for ${delivery.recipient}`);
        return db
          .update(clientIntakeInvitationAttemptsTable)
          .set({
            status: delivery.ok ? "sent" : "failed",
            error: delivery.error ?? null,
            completedAt: new Date(),
          })
          .where(eq(clientIntakeInvitationAttemptsTable.id, attempt.id));
      }));
      if (emailResult.sent) sent.push(emailResult.sent);
      failed.push(...emailResult.failed);
    }

    res.json({
      ok: true,
      sent,
      failed: failed.length ? failed : undefined,
      url: intakeUrl,
      ...(retryFailed ? { retried: retriedCount } : {}),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to send client intake invite");
    res.status(500).json({ message: "Não foi possível enviar o convite" });
  }
});

/**
 * Só a linha do projeto. A edição rápida abre por cima do pipeline e não usa
 * checklist, serviços nem suprimentos — puxar a ficha inteira seria meia dúzia
 * de consultas para preencher um formulário de dez campos.
 */
router.get("/projects/:id/resumo", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    res.json(project);
  } catch (err) {
    req.log.error({ err }, "Failed to get project summary");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/projects/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const parsed = updateProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }

    const [current] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!current) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    // Assigned homologation technician must exist — otherwise the project
    // becomes unreachable in the technician portal.
    if (parsed.data.homologacaoTechnicianId != null) {
      const [tech] = await db
        .select({ id: homologacaoTechniciansTable.id })
        .from(homologacaoTechniciansTable)
        .where(eq(homologacaoTechniciansTable.id, parsed.data.homologacaoTechnicianId))
        .limit(1);
      if (!tech) {
        res.status(400).json({ message: "Técnico de homologação não encontrado" });
        return;
      }
    }

    const stageChanged =
      parsed.data.stage !== undefined && parsed.data.stage !== current.stage;
    const targetStage = (parsed.data.stage ?? current.stage) as PipelineStage;

    // Resolve the target sub-etapa: an explicit one must belong to the target macro;
    // on a macro change without an explicit sub-etapa, keep the current one when it
    // still belongs, otherwise fall back to the macro's first group. Pendências/pausado
    // keep the current sub-etapa as a memory of where the project was.
    let targetSubStage: string | null = current.subStage;
    if (parsed.data.subStage !== undefined) {
      if (parsed.data.subStage !== null && !isValidSubStage(targetStage, parsed.data.subStage)) {
        res.status(400).json({ message: "Sub-etapa não pertence à macro-etapa do projeto" });
        return;
      }
      targetSubStage = parsed.data.subStage;
    } else if (stageChanged && targetStage !== "pendencias" && targetStage !== "pausado") {
      targetSubStage =
        current.subStage && isValidSubStage(targetStage, current.subStage)
          ? current.subStage
          : defaultSubStage(targetStage);
    }
    const subStageChanged = targetSubStage !== current.subStage;

    // Pré-execução só é liberada após a homologação aprovada — política
    // centralizada em homologacao-gate (compras agora corre em trilha paralela).
    if (
      stageChanged &&
      (STAGES_REQUIRING_HOMOLOGACAO as readonly string[]).includes(targetStage) &&
      !(await homologacaoAprovada(id))
    ) {
      res.status(409).json({ message: HOMOLOGACAO_GATE_MESSAGE });
      return;
    }

    // Pré-execução também exige compras e logística registradas: pelo menos uma
    // compra efetivada e nenhuma compra efetivada sem logística programada/recebida.
    if (stageChanged && targetStage === "planejamento_execucao") {
      const gateError = await comprasGateError(id);
      if (gateError) {
        res.status(409).json({ message: gateError });
        return;
      }
    }

    // The client stepper follows macro + sub-etapa (projeto_homologacao spans steps
    // 2-3, switching to a homologação sub-etapa advances it to 3 — same as before).
    const patch =
      stageChanged || subStageChanged ? clientStepPatch(targetStage, targetSubStage) : {};
    const assignment = parsed.data.homologacaoTechnicianId != null
      && parsed.data.homologacaoTechnicianId !== current.homologacaoTechnicianId
      ? await technicianDefaults(parsed.data.homologacaoTechnicianId, current, req.body)
      : null;

    const [updated] = await db
      .update(projectsTable)
      .set({ ...parsed.data, ...assignment?.patch, subStage: targetSubStage, ...patch })
      .where(eq(projectsTable.id, id))
      .returning();
    await applyProfileGroup(id, "homologacao", assignment?.profile);

    // A identidade do cliente é usada também como nome do signatário no
    // formulário de homologação. Manter os dois cadastros sincronizados evita
    // que a Clicksign receba um nome antigo depois da edição no ERP.
    if (parsed.data.clientName !== undefined && parsed.data.clientName !== current.clientName) {
      const [intake] = await db.select({ data: clientIntakeSubmissionsTable.data })
        .from(clientIntakeSubmissionsTable)
        .where(eq(clientIntakeSubmissionsTable.projectId, id))
        .limit(1);
      if (intake) {
        await db.update(clientIntakeSubmissionsTable)
          .set({
            data: { ...intake.data, nomeCompleto: parsed.data.clientName },
            updatedAt: new Date(),
          })
          .where(eq(clientIntakeSubmissionsTable.projectId, id));
      }
    }

    // Nome, telefone e e-mail moram nos dois lugares: no projeto (o portal do
    // cliente e o Jestor leem de lá) e no cliente, que é a identidade durável.
    // Corrigir o telefone editando o projeto tem de valer no cadastro também —
    // senão o grupo de WhatsApp continua saindo com o número velho.
    await sincronizarCliente(current.clientId, parsed.data);

    // Notify the client exactly when their visible step advances (macro change, or a
    // sub-etapa change crossing the Projeto Técnico → Homologação boundary).
    const prevStep = clientStepFor(current.stage as PipelineStage, current.subStage);
    const newStep = clientStepFor(targetStage, targetSubStage);
    if (stageChanged || (subStageChanged && newStep !== null && newStep !== prevStep)) {
      const label = clientStageLabel(targetStage, targetSubStage);
      await db.insert(notificationsTable).values({
        projectId: id,
        title: "Atualização do projeto",
        message: `Seu projeto avançou para a etapa: ${label}`,
      });
    }

    if (
      updated.homologacaoTechnicianId != null
      || updated.stage === "projeto_homologacao"
      || (updated.subStage ?? "").startsWith("homologacao_")
    ) {
      await getOrCreateProcesso(id);
      await autoAdvanceHomologacao(id);
    }

    res.json(updated);
  } catch (err) {
    req.log.error({ err }, "Failed to update project");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/projects/:id/homologacao-payment", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  try {
    const [project] = await db.select({
      id: projectsTable.id,
      clientName: projectsTable.clientName,
      technicianId: projectsTable.homologacaoTechnicianId,
      valorBase: projectsTable.homologacaoValor,
      pago: projectsTable.homologacaoPago,
      estimatedActivation: projectsTable.estimatedActivation,
      dataConclusaoPrevista: projectsTable.dataConclusaoPrevista,
    }).from(projectsTable).where(eq(projectsTable.id, id)).limit(1);
    if (!project || project.technicianId == null) {
      res.status(404).json({ message: "Projeto com técnico de homologação não encontrado" });
      return;
    }
    const processo = await getOrCreateProcesso(id);
    const extras = await db.select().from(homologacaoExtraServicesTable)
      .where(eq(homologacaoExtraServicesTable.projectId, id))
      .orderBy(desc(homologacaoExtraServicesTable.serviceDate), desc(homologacaoExtraServicesTable.id));
    const payableExtras = extras.filter((extra) => extra.status !== "cancelado");
    const extraTotal = payableExtras.reduce((sum, extra) => sum + extra.amount, 0);
    const total = (project.valorBase ?? 0) + extraTotal;
    res.json({
      projectId: project.id,
      clientName: project.clientName,
      valorBase: project.valorBase,
      extras: extras.map((extra) => ({
        id: extra.id,
        tipo: extra.type,
        data: extra.serviceDate,
        valor: extra.amount,
        status: extra.status,
      })),
      extraTotal,
      total,
      pago: project.pago,
      pagamentoStatus: processo.pagamentoStatus,
      pagamentoEfetivadoAt: processo.pagamentoEfetivadoAt,
      pagamentoConfirmadoAt: processo.pagamentoConfirmadoAt,
      pagamentoContestacao: processo.pagamentoContestacao,
      comprovanteUrl: processo.comprovanteObjectPath
        ? `/api/storage${processo.comprovanteObjectPath}`
        : null,
      comprovanteFilename: processo.comprovanteFilename,
      previsaoPagamento: expectedHomologacaoPaymentDate({
        dataAtivacao: processo.dataAtivacao,
        montagemConcluidaAt: processo.montagemConcluidaAt,
        estimatedActivation: project.estimatedActivation,
        dataConclusaoPrevista: project.dataConclusaoPrevista,
      }),
      etapa: processo.kanbanStage,
    });
  } catch (err) {
    req.log.error({ err, projectId: id }, "Failed to load homologacao payment details");
    res.status(500).json({ message: "Não foi possível carregar o pagamento do técnico" });
  }
});

router.post("/projects/:id/homologacao-extra-services", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = homologacaoExtraSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id < 1 || !parsed.success) {
    res.status(400).json({ message: "Informe tipo, data e valor válidos para o serviço extra." });
    return;
  }
  try {
    const [project] = await db.select({
      technicianId: projectsTable.homologacaoTechnicianId,
    }).from(projectsTable).where(eq(projectsTable.id, id)).limit(1);
    if (!project || project.technicianId == null) {
      res.status(404).json({ message: "Projeto com técnico de homologação não encontrado" });
      return;
    }
    const processo = await getOrCreateProcesso(id);
    if (processo.pagamentoStatus !== "pendente") {
      res.status(409).json({ message: "Não é possível alterar serviços extras após registrar o pagamento." });
      return;
    }
    const [created] = await db.insert(homologacaoExtraServicesTable).values({
      projectId: id,
      type: parsed.data.tipo,
      serviceDate: parsed.data.data,
      amount: parsed.data.valor,
      status: "pendente",
    }).returning();
    res.status(201).json({
      id: created.id,
      tipo: created.type,
      data: created.serviceDate,
      valor: created.amount,
      status: created.status,
    });
  } catch (err) {
    req.log.error({ err, projectId: id }, "Failed to add homologacao extra service");
    res.status(500).json({ message: "Não foi possível adicionar o serviço extra" });
  }
});

router.post(
  "/projects/:id/homologacao-payment",
  uploadHomologacaoReceipt,
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    try {
      const [project] = await db.select({
        id: projectsTable.id,
        clientName: projectsTable.clientName,
        technicianId: projectsTable.homologacaoTechnicianId,
        valorBase: projectsTable.homologacaoValor,
      }).from(projectsTable).where(eq(projectsTable.id, id)).limit(1);
      if (!project || project.technicianId == null) {
        res.status(404).json({ message: "Projeto com técnico de homologação não encontrado" });
        return;
      }
      if (!req.file || !HOMOLOGACAO_RECEIPT_TYPES.includes(req.file.mimetype)) {
        res.status(400).json({ message: "Anexe o comprovante em PDF, JPG ou PNG." });
        return;
      }
      const processo = await getOrCreateProcesso(id);
      if (processo.kanbanStage !== "pagamento") {
        res.status(409).json({ message: "O pagamento só pode ser registrado após a ativação, na etapa Pagamento." });
        return;
      }
      if (!["pendente", "contestado"].includes(processo.pagamentoStatus)) {
        res.status(409).json({ message: "Já existe um pagamento registrado para revisão." });
        return;
      }
      const extras = await db.select({
        amount: homologacaoExtraServicesTable.amount,
        status: homologacaoExtraServicesTable.status,
      }).from(homologacaoExtraServicesTable)
        .where(eq(homologacaoExtraServicesTable.projectId, id));
      const total = (project.valorBase ?? 0) + extras
        .filter((extra) => extra.status !== "cancelado")
        .reduce((sum, extra) => sum + extra.amount, 0);
      if (total <= 0) {
        res.status(409).json({ message: "Informe um valor de serviço ou adicione um serviço extra antes de registrar o pagamento." });
        return;
      }

      const uploadURL = await objectStorage.getObjectEntityUploadURL();
      const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
      const uploadResponse = await fetch(uploadURL, {
        method: "PUT",
        body: req.file.buffer,
        headers: { "Content-Type": req.file.mimetype },
      });
      if (!uploadResponse.ok) {
        req.log.error({ status: uploadResponse.status, projectId: id }, "Homologacao payment receipt upload failed");
        res.status(502).json({ message: "Falha ao salvar o comprovante" });
        return;
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.update(homologacaoProcessosTable).set({
          pagamentoStatus: "aguardando_confirmacao",
          comprovanteObjectPath: objectPath,
          comprovanteFilename: req.file!.originalname.split(/[\\/]/).pop()?.slice(0, 200) ?? "comprovante",
          pagamentoEfetivadoAt: now,
          pagamentoConfirmadoAt: null,
          pagamentoContestacao: null,
          updatedAt: now,
        }).where(eq(homologacaoProcessosTable.projectId, id));
        await tx.update(projectsTable).set({
          homologacaoPago: true,
        }).where(eq(projectsTable.id, id));
        await tx.update(homologacaoExtraServicesTable).set({ status: "pago" })
          .where(and(
            eq(homologacaoExtraServicesTable.projectId, id),
            eq(homologacaoExtraServicesTable.status, "pendente"),
          ));
      });

      const [group] = await db.select({ jid: whatsappGroupsTable.jid })
        .from(whatsappGroupsTable)
        .where(and(
          eq(whatsappGroupsTable.projectId, id),
          eq(whatsappGroupsTable.kind, "homologacao"),
        )).limit(1);
      const body = [
        "Pagamento do técnico registrado",
        `Projeto: ${project.clientName} (#${id})`,
        `Valor total: ${total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`,
        "O comprovante está no portal. Acesse, revise e confirme o recebimento ou informe uma contestação.",
      ].join("\n");
      if (group?.jid) {
        const result = await sendText(group.jid, body);
        await db.insert(whatsappSendsTable).values({
          projectId: id,
          templateCode: "HML-PAYMENT-REVIEW",
          targetType: "grupo",
          targetKind: "homologacao",
          targetJid: group.jid,
          targetLabel: "Grupo da homologação",
          body,
          status: result.ok ? "enviado" : "falhou",
          error: result.ok ? null : result.error,
          sentBy: "system",
        });
        if (!result.ok) req.log.warn({ projectId: id, error: result.error }, "Could not notify technician group about payment");
      } else {
        req.log.warn({ projectId: id }, "No homologacao WhatsApp group to notify about payment");
      }
      res.status(201).json({
        ok: true,
        total,
        pagamentoStatus: "aguardando_confirmacao",
        comprovanteUrl: `/api/storage${objectPath}`,
        comprovanteFilename: req.file.originalname,
      });
    } catch (err) {
      req.log.error({ err, projectId: id }, "Failed to register homologacao payment");
      res.status(500).json({ message: "Não foi possível registrar o pagamento" });
    }
  },
);

router.get("/projects/:id/homologacao-contract", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [project] = await db.select({ technicianId: projectsTable.homologacaoTechnicianId })
      .from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    const [contract] = project.technicianId == null ? [] : await db.select()
      .from(homologacaoProjectContractsTable)
      .where(and(
        eq(homologacaoProjectContractsTable.projectId, id),
        eq(homologacaoProjectContractsTable.technicianId, project.technicianId),
      )).limit(1);
    res.json({ contract: contract ?? null });
  } catch (err) {
    req.log.error({ err }, "Failed to get homologacao contract");
    res.status(500).json({ message: "Não foi possível carregar o contrato" });
  }
});

router.post("/projects/:id/homologacao-contract", async (req, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (!Number.isInteger(id)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    if (project.homologacaoTechnicianId == null) {
      res.status(409).json({ message: "Atribua um técnico de homologação antes de preparar o contrato" });
      return;
    }
    if (project.homologacaoValor == null || project.homologacaoValor <= 0 || !Number.isFinite(project.homologacaoValor) || !project.homologacaoFormaPagamento?.trim()) {
      res.status(409).json({ message: "Preencha o valor e a forma de pagamento da homologação antes de enviar" });
      return;
    }
    const agreedValue = project.homologacaoValor;
    const paymentMethod = project.homologacaoFormaPagamento.trim();
    const [technician] = await db.select({ name: homologacaoTechniciansTable.name })
      .from(homologacaoTechniciansTable)
      .where(eq(homologacaoTechniciansTable.id, project.homologacaoTechnicianId));
    if (!technician) {
      res.status(409).json({ message: "Técnico atribuído não encontrado" });
      return;
    }

    const template = await getContractTemplate("homologation");
    const [latest] = await db.select()
      .from(homologacaoProjectContractsTable)
      .where(and(
        eq(homologacaoProjectContractsTable.projectId, id),
        eq(homologacaoProjectContractsTable.technicianId, project.homologacaoTechnicianId),
      ))
      .orderBy(desc(homologacaoProjectContractsTable.id))
      .limit(1);
    const projectSummary = `${project.clientName} · Projeto #${project.id}`;
    const location = [project.city, project.state].filter(Boolean).join("/") || "Não informado";
    const contractVersion = (latest?.contractVersion ?? 0) + 1;
    const renderAtVersion = (version: number) => renderContractTemplate(template.code, template.body, {
      contract_version: `${version} (modelo ${template.version})`,
      project_summary: projectSummary,
      technician_name: technician.name,
      location,
      agreed_value: agreedValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      payment_method: paymentMethod,
      pix_details: project.homologacaoPix?.trim() || "Não informado",
      service_description: "O técnico aceita prestar os serviços de homologação deste projeto, acompanhar as etapas necessárias junto à concessionária e registrar as informações e atualizações do processo.",
      portal_terms: "O técnico deve acessar o portal com sua própria conta, manter os dados do processo atualizados e utilizar os arquivos do projeto exclusivamente para executar este serviço.",
      acceptance: "Ao assinar, o técnico declara que leu e aceita as condições deste termo para o projeto identificado acima.",
    });
    let content: string;
    try {
      content = renderAtVersion(latest?.contractVersion ?? contractVersion);
      if (latest?.content === content && latest.templateVersion === template.version) {
        res.json(latest);
        return;
      }
      if (latest) content = renderAtVersion(contractVersion);
    } catch (error) {
      res.status(409).json({
        message: error instanceof Error ? error.message : "Revise as variáveis e os termos obrigatórios do modelo de homologação.",
      });
      return;
    }
    const [created] = await db.insert(homologacaoProjectContractsTable).values({
      projectId: id,
      technicianId: project.homologacaoTechnicianId,
      status: "pending",
      content,
      contractVersion,
      templateCode: template.code,
      templateVersion: template.version,
    }).returning();
    res.status(201).json(created);
  } catch (err) {
    req.log.error({ err }, "Failed to prepare homologacao contract");
    res.status(500).json({ message: "Não foi possível preparar o contrato" });
  }
});

// --- Ficha do processo Enel (homologação) ---

const homologacaoReminderSettingsSchema = z.object({
  intervalHours: z.number().int().min(1).max(168),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().refine(isValidHomologacaoReminderTimeZone, "Fuso horário inválido"),
  allowedDays: z.array(z.number().int().min(0).max(6)).min(1)
    .refine((days) => new Set(days).size === days.length, "Dias da semana duplicados"),
}).refine(
  (settings) => settings.startTime < settings.endTime,
  { message: "O horário inicial deve ser anterior ao horário final", path: ["endTime"] },
);

router.get("/homologacao/reminder-settings", async (_req, res) => {
  try {
    res.json(await getHomologacaoReminderSettings());
  } catch (err) {
    logger.error({ err }, "Failed to load homologacao reminder settings");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/homologacao/reminder-settings", async (req, res) => {
  const parsed = homologacaoReminderSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Configuração de lembretes inválida", errors: parsed.error.issues });
    return;
  }
  try {
    res.json(await updateHomologacaoReminderSettings(parsed.data));
  } catch (err) {
    logger.error({ err }, "Failed to update homologacao reminder settings");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.get("/homologacao/reclassification/preview", async (req, res): Promise<void> => {
  try {
    res.json({ rows: await previewHomologacaoReclassification() });
  } catch (err) {
    req.log.error({ err }, "Failed to preview homologacao project reclassification");
    res.status(500).json({ message: "Não foi possível gerar a prévia de reclassificação." });
  }
});

const homologacaoReclassificationSchema = z.object({
  projects: z.array(z.object({
    projectId: z.number().int().positive(),
    stage: applyStageSchema,
  }).strict()).min(1).max(500),
}).strict().refine(
  ({ projects }) => new Set(projects.map(({ projectId }) => projectId)).size === projects.length,
  { message: "Há projetos repetidos na seleção.", path: ["projects"] },
);

router.post("/homologacao/reclassification/apply", async (req, res): Promise<void> => {
  const parsed = homologacaoReclassificationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Seleção de reclassificação inválida.", errors: parsed.error.issues });
    return;
  }
  try {
    res.json(await applyHomologacaoReclassification(parsed.data.projects));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("HOMOLOGACAO_PROJECTS_OUT_OF_SCOPE:")) {
      res.status(409).json({ message: "Um ou mais projetos não pertencem à homologação. Atualize a prévia e tente novamente." });
      return;
    }
    req.log.error({ err }, "Failed to apply homologacao project reclassification");
    res.status(500).json({ message: "Não foi possível aplicar a reclassificação." });
  }
});

router.get("/projects/:id/processo", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const [project] = await db
      .select({
        id: projectsTable.id,
        technicianId: projectsTable.homologacaoTechnicianId,
        stage: projectsTable.stage,
        homologacaoPago: projectsTable.homologacaoPago,
        dataDePagamento: projectsTable.dataDePagamento,
      })
      .from(projectsTable)
      .where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    const processo = await getOrCreateProcesso(id);
    const workflow = await getHomologacaoWorkflowView(id);
    const [lastReminderSend] = processo?.missingDetailsReminderLastStatus === "falhou"
      ? await db
          .select({ error: whatsappSendsTable.error })
          .from(whatsappSendsTable)
          .where(and(
            eq(whatsappSendsTable.projectId, id),
            eq(whatsappSendsTable.templateCode, "HML-MISSING"),
            eq(whatsappSendsTable.targetKind, "homologacao"),
          ))
          .orderBy(desc(whatsappSendsTable.createdAt), desc(whatsappSendsTable.id))
          .limit(1)
      : [];
    res.json({
      ...(workflow ?? processo),
      missingDetails: missingHomologacaoDetails(workflow ?? processo ?? {
        ucNumero: null,
        numeroSolicitacao: null,
      }),
      reminder: processo
        ? {
            technicianId: processo.missingDetailsReminderTechnicianId,
            lastAttemptAt: processo.missingDetailsReminderLastAttemptAt,
            lastSentAt: processo.missingDetailsReminderLastSentAt,
            nextAt: processo.missingDetailsReminderNextAt,
            lastStatus: processo.missingDetailsReminderLastStatus,
            lastError: lastReminderSend?.error ?? null,
            canRetry: Boolean(
              processo.missingDetailsReminderLastStatus === "falhou"
              && project.technicianId != null
              && isHomologacaoReminderProjectActive({
                projectStage: project.stage,
                homologacaoPaid: project.homologacaoPago,
                dataDePagamento: project.dataDePagamento,
                kanbanStage: workflow?.kanbanStage ?? processo.kanbanStage,
              })
              && missingHomologacaoDetails(workflow ?? processo).length > 0,
            ),
            waitingForWindow: Boolean(
              processo.missingDetailsReminderWaitingForWindow
              && processo.missingDetailsReminderNextAt
              && processo.missingDetailsReminderNextAt.getTime() > Date.now()
              && processo.missingDetailsReminderTechnicianId === project.technicianId
              && missingHomologacaoDetails(workflow ?? processo).length > 0
              && isHomologacaoReminderProjectActive({
                projectStage: project.stage,
                homologacaoPaid: project.homologacaoPago,
                dataDePagamento: project.dataDePagamento,
                kanbanStage: workflow?.kanbanStage ?? processo.kanbanStage,
              }),
            ),
          }
        : null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get processo (internal)");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/projects/:id/processo/reminder/retry", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ message: "ID de projeto inválido." });
    return;
  }
  try {
    const result = await retryFailedHomologacaoDetailsReminder(id);
    if (!result.ok) {
      const statusCode = result.reason === "not_found"
        ? 404
        : result.reason === "cooldown"
          ? 429
          : result.reason === "not_configured"
            ? 503
            : 409;
      res.status(statusCode).json({
        message: result.message,
        retryAt: result.retryAt?.toISOString() ?? null,
      });
      return;
    }
    res.json({ status: result.status, error: result.error });
  } catch (err) {
    req.log.error({ err, projectId: id }, "Failed to retry homologacao reminder");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch("/projects/:id/processo", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const parsed = processoPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [project] = await db.select({ id: projectsTable.id }).from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    await patchProcesso(id, parsed.data, { type: "admin", label: "Gestor ERP" });
    res.json(await getHomologacaoWorkflowView(id));
  } catch (err) {
    if (err instanceof Error && err.message === "HOMOLOGACAO_SIDE_RETURN_ONLY") {
      res.status(409).json({ message: "Ao sair de Pendências ou Pausado, retome a fase anterior do projeto." });
      return;
    }
    req.log.error({ err }, "Failed to patch processo (internal)");
    res.status(500).json({ message: "Internal server error" });
  }
});

// --- Checklist ---

const createItemSchema = insertChecklistItemSchema.omit({ projectId: true });

router.get("/projects/:id/checklist", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const items = await db
      .select()
      .from(projectChecklistItemsTable)
      .where(eq(projectChecklistItemsTable.projectId, id))
      .orderBy(asc(projectChecklistItemsTable.sortOrder), asc(projectChecklistItemsTable.id));
    res.json(items);
  } catch (err) {
    req.log.error({ err }, "Failed to list checklist");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/projects/:id/checklist", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const parsed = createItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [item] = await db
      .insert(projectChecklistItemsTable)
      .values({ ...parsed.data, projectId: id, origem: "manual" })
      .returning();
    res.status(201).json(item);
  } catch (err) {
    req.log.error({ err }, "Failed to add checklist item");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Seeds the default typed items for a stage (idempotent: skips groups that already
// have items). Called by the UI when opening a stage tab with an empty checklist.
router.post("/projects/:id/checklist/seed", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const stage = stageSchema.parse(req.body?.stage);
    const [project] = await db.select().from(projectsTable).where(eq(projectsTable.id, id));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }
    // Transaction + per-project advisory lock so concurrent seed calls (e.g. two
    // open tabs) cannot both pass the existence check and insert duplicates.
    const inserted = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(874312, ${id})`);
      const existing = await tx
        .select()
        .from(projectChecklistItemsTable)
        .where(
          and(
            eq(projectChecklistItemsTable.projectId, id),
            eq(projectChecklistItemsTable.stage, stage),
          ),
        );
      // Só conta item do padrão: se o grupo tem 200 itens do Jestor (histórico),
      // ele ainda precisa receber o checklist padrão.
      const existingSlugs = new Set(
        existing.filter((i) => i.origem !== "jestor").map((i) => i.checklistSlug),
      );

      const toInsert: (typeof projectChecklistItemsTable.$inferInsert)[] = [];
      for (const group of CHECKLIST_TEMPLATE[stage] ?? []) {
        if (existingSlugs.has(group.slug)) continue; // group already has items — don't duplicate
        const templates = CHECKLIST_ITEM_TEMPLATE[group.slug] ?? [];
        templates.forEach((tpl, idx) => {
          toInsert.push({
            projectId: id,
            stage,
            checklistSlug: group.slug,
            label: tpl.label,
            kind: tpl.kind,
            origem: "template",
            sortOrder: idx,
          });
        });
      }
      return toInsert.length
        ? await tx.insert(projectChecklistItemsTable).values(toInsert).returning()
        : [];
    });
    res.status(201).json(inserted);
  } catch (err) {
    req.log.error({ err }, "Failed to seed checklist");
    res.status(500).json({ message: "Internal server error" });
  }
});

const updateItemSchema = z.object({
  done: z.boolean().optional(),
  label: z.string().min(1).optional(),
  doneBy: z.string().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

router.patch("/checklist/:itemId", async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    const parsed = updateItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (parsed.data.label !== undefined) patch.label = parsed.data.label;
    if (parsed.data.metadata !== undefined) patch.metadata = parsed.data.metadata;
    if (parsed.data.done !== undefined) {
      patch.done = parsed.data.done;
      // Admin auth is a shared password with no per-user identity, so the operator name
      // must come from the client. Falls back to "admin" rather than inventing one.
      patch.doneBy = parsed.data.done ? (parsed.data.doneBy ?? "admin") : null;
      patch.doneAt = parsed.data.done ? new Date() : null;
    }
    const [item] = await db
      .update(projectChecklistItemsTable)
      .set(patch)
      .where(eq(projectChecklistItemsTable.id, itemId))
      .returning();
    if (!item) {
      res.status(404).json({ message: "Item não encontrado" });
      return;
    }

    // Relational sync: logistics form fields flow into the project so the client's
    // tracking view updates without re-typing anywhere else. Restricted to the
    // logistics checklist item so arbitrary metadata can't overwrite project tracking.
    const meta = parsed.data.metadata;
    if (item.checklistSlug === "compras_logistica" && meta && (meta.trackingCode || meta.trackingCarrier)) {
      await db
        .update(projectsTable)
        .set({
          ...(meta.trackingCode ? { trackingCode: String(meta.trackingCode) } : {}),
          ...(meta.trackingCarrier ? { trackingCarrier: String(meta.trackingCarrier) } : {}),
        })
        .where(eq(projectsTable.id, item.projectId));
    }

    res.json(item);
  } catch (err) {
    req.log.error({ err }, "Failed to update checklist item");
    res.status(500).json({ message: "Internal server error" });
  }
});

// "service" items: creates a service linked to the project, marks the item done,
// and notifies the assigned team via WhatsApp when a phone is provided.
const assignServiceSchema = z.object({
  equipeExecucao: z.string().min(1),
  telefoneEquipe: z.string().optional(),
  tipoServico: z.string().default("Instalação"),
  valorServico: z.number().nullable().optional(),
  dataInicio: z.coerce.date().nullish(),
  dataTermino: z.coerce.date().nullish(),
  endereco: z.string().optional(),
  observacoes: z.string().optional(),
  notify: z.boolean().default(true),
  doneBy: z.string().optional(),
});

router.post("/checklist/:itemId/assign-service", async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    const parsed = assignServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [item] = await db
      .select()
      .from(projectChecklistItemsTable)
      .where(eq(projectChecklistItemsTable.id, itemId));
    if (!item) {
      res.status(404).json({ message: "Item não encontrado" });
      return;
    }
    if (item.kind !== "service") {
      res.status(400).json({ message: "Este item não é de designação de equipe" });
      return;
    }
    if (item.done && (item.metadata as Record<string, unknown> | null)?.serviceId) {
      res.status(409).json({ message: "Este item já possui um serviço designado" });
      return;
    }
    const [project] = await db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.id, item.projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    const d = parsed.data;
    const assignment = await installerDefaults(d.equipeExecucao, {}, {});
    // Atomic: service creation and item completion succeed or fail together.
    const { service, updatedItem } = await db.transaction(async (tx) => {
      const [svc] = await tx
        .insert(servicesTable)
        .values({
          ...assignment.patch,
          projectId: project.id,
          name: `${d.tipoServico} | ${project.clientName}`,
          tipoServico: d.tipoServico,
          valorServico: d.valorServico ?? null,
          status: "Agendado",
          dataInicio: d.dataInicio ?? null,
          dataTermino: d.dataTermino ?? null,
          equipeExecucao: d.equipeExecucao,
          endereco: d.endereco || `${project.city}/${project.state}`,
          observacoes: d.observacoes || null,
        })
        .returning();

      const [it] = await tx
        .update(projectChecklistItemsTable)
        .set({
          done: true,
          doneBy: d.doneBy ?? "admin",
          doneAt: new Date(),
          metadata: {
            serviceId: svc.id,
            equipeExecucao: d.equipeExecucao,
            telefoneEquipe: d.telefoneEquipe ?? null,
          },
        })
        .where(eq(projectChecklistItemsTable.id, itemId))
        .returning();
      return { service: svc, updatedItem: it };
    });
    await applyProfileGroup(project.id, "instalacao", assignment.profile);

    if (d.notify && d.telefoneEquipe) {
      const dataStr = d.dataInicio
        ? new Date(d.dataInicio).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })
        : "a definir";
      const msg =
        `🔧 *Solo Energia* | Novo serviço designado\n\n` +
        `Equipe: *${d.equipeExecucao}*\n` +
        `Serviço: ${d.tipoServico}\n` +
        `Cliente: ${project.clientName}\n` +
        `Local: ${d.endereco || `${project.city}/${project.state}`}\n` +
        `Data: ${dataStr}\n` +
        (d.valorServico ? `Valor: R$ ${d.valorServico.toLocaleString("pt-BR")}\n` : "") +
        (d.observacoes ? `\nObs: ${d.observacoes}\n` : "") +
        `\n— Equipe Solo Energia`;
      // Fire and forget — notification failure must not fail the assignment
      sendWhatsApp(d.telefoneEquipe, msg).catch(() => {});
    }

    res.status(201).json({ item: updatedItem, service });
  } catch (err) {
    req.log.error({ err }, "Failed to assign service from checklist");
    res.status(500).json({ message: "Internal server error" });
  }
});

// "client_notify" items: records the scheduled date and notifies the client in the
// portal (notification row) and via WhatsApp when the project has a phone.
const scheduleClientSchema = z.object({
  data: z.string().min(1),
  hora: z.string().optional(),
  observacao: z.string().optional(),
  notify: z.boolean().default(true),
  doneBy: z.string().optional(),
});

router.post("/checklist/:itemId/schedule-client", async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    const parsed = scheduleClientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [item] = await db
      .select()
      .from(projectChecklistItemsTable)
      .where(eq(projectChecklistItemsTable.id, itemId));
    if (!item) {
      res.status(404).json({ message: "Item não encontrado" });
      return;
    }
    if (item.kind !== "client_notify") {
      res.status(400).json({ message: "Este item não é de agendamento com cliente" });
      return;
    }
    const [project] = await db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.id, item.projectId));
    if (!project) {
      res.status(404).json({ message: "Projeto não encontrado" });
      return;
    }

    const d = parsed.data;
    const dataBR = new Date(`${d.data}T00:00:00`).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const quando = d.hora ? `${dataBR} às ${d.hora}` : dataBR;

    const [updatedItem] = await db
      .update(projectChecklistItemsTable)
      .set({
        done: true,
        doneBy: d.doneBy ?? "admin",
        doneAt: new Date(),
        metadata: { data: d.data, hora: d.hora ?? null, observacao: d.observacao ?? null },
      })
      .where(eq(projectChecklistItemsTable.id, itemId))
      .returning();

    if (d.notify) {
      await db.insert(notificationsTable).values({
        projectId: project.id,
        title: "Agendamento confirmado 📅",
        message: `${item.label}: ${quando}.${d.observacao ? ` ${d.observacao}` : ""}`,
      });
      if (project.clientPhone) {
        const firstName = project.clientName.split(" ")[0];
        const msg =
          `📅 *Solo Energia* | Agendamento confirmado\n\n` +
          `Olá, ${firstName}!\n\n` +
          `${item.label}\n*${quando}*\n` +
          (d.observacao ? `\n${d.observacao}\n` : "") +
          `\n👉 Acompanhe no seu portal do cliente.\n\n— Equipe Solo Energia`;
        sendWhatsApp(project.clientPhone, msg).catch(() => {});
      }
    }

    res.status(201).json({ item: updatedItem });
  } catch (err) {
    req.log.error({ err }, "Failed to schedule client from checklist");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.delete("/checklist/:itemId", async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    await db.delete(projectChecklistItemsTable).where(eq(projectChecklistItemsTable.id, itemId));
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "Failed to delete checklist item");
    res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
