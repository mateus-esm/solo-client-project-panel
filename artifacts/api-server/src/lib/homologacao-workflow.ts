import { asc, eq, inArray } from "drizzle-orm";
import {
  db,
  documentsTable,
  homologacaoProcessosTable,
  homologacaoStageHistoryTable,
  paymentsTable,
  plantsTable,
  projectsTable,
  clientIntakeSubmissionsTable,
  whatsappSendsTable,
} from "@workspace/db";
import {
  evaluateHomologacaoStageChecklist,
  automaticHomologacaoTarget,
  HOMOLOGACAO_KANBAN_SIDE_STAGES,
  normalizeHomologacaoStage,
  resolveHomologacaoStageTransition,
  type HomologacaoChecklistItem,
  type HomologacaoKanbanMainStage,
  type HomologacaoKanbanStage,
} from "@workspace/db/homologacao-workflow";
import { sendText } from "./whatsmiau";

export interface HomologacaoStageActor {
  type: "automatic" | "technician" | "admin" | "system";
  label: string;
}

export type HomologacaoWorkflowView = typeof homologacaoProcessosTable.$inferSelect & {
  kanbanStage: HomologacaoKanbanStage;
  previousKanbanStage: HomologacaoKanbanMainStage | null;
  stageChecklist: HomologacaoChecklistItem[];
  stageHistory: (typeof homologacaoStageHistoryTable.$inferSelect)[];
}

type ProjectChecklistContext = {
  project?: Pick<typeof projectsTable.$inferSelect, "stage" | "dataDePagamento" | "dataDeFechamento">;
  documents: Array<Pick<typeof documentsTable.$inferSelect, "name" | "type" | "description" | "fileUrl" | "signatureStatus" | "signatureApplicable">>;
  intakeData?: Record<string, unknown> | null;
  plant?: Pick<typeof plantsTable.$inferSelect, "dataAtivacao" | "status">;
  payments: Array<Pick<typeof paymentsTable.$inferSelect, "status">>;
};

const isSideStage = (stage: HomologacaoKanbanStage) =>
  (HOMOLOGACAO_KANBAN_SIDE_STAGES as readonly string[]).includes(stage);

function normalizePreviousStage(stage: string | null): HomologacaoKanbanMainStage | null {
  if (!stage) return null;
  const normalized = normalizeHomologacaoStage(stage);
  return isSideStage(normalized) ? null : normalized as HomologacaoKanbanMainStage;
}

function evaluateProcessChecklist(
  stage: HomologacaoKanbanStage,
  process: typeof homologacaoProcessosTable.$inferSelect | undefined,
  context: ProjectChecklistContext,
) {
  const { project, documents, intakeData, plant, payments } = context;
  const projectActive = Boolean(
    process?.dataAtivacao
    || plant?.dataAtivacao
    || ["ativa", "ativo", "active"].includes((plant?.status ?? "").toLocaleLowerCase("pt-BR")),
  );
  const projectPaid = payments.length > 0
    ? payments.every((payment) => ["paid", "pago"].includes(payment.status.toLocaleLowerCase("pt-BR")))
    : Boolean(project?.dataDePagamento);
  const rateioDocument = documents.find((document) => /rateio/i.test(document.name));
  return evaluateHomologacaoStageChecklist(stage, {
    documents,
    numeroSolicitacao: process?.numeroSolicitacao,
    dataEnvio: process?.dataEnvio,
    enelStatus: process?.enelStatus,
    dataAprovacao: process?.dataAprovacao,
    montagemConcluidaAt: process?.montagemConcluidaAt,
    vistoriaSolicitadaAt: process?.vistoriaSolicitadaAt,
    dataVistoria: process?.dataVistoria,
    dataAtivacao: process?.dataAtivacao ?? plant?.dataAtivacao,
    pagamentoLiberadoAt: process?.pagamentoLiberadoAt,
    projectActive,
    projectCompleted: project?.stage === "concluido" || Boolean(project?.dataDeFechamento),
    projectPaid,
    rateioApplicable: rateioDocument?.signatureApplicable ?? null,
  });
}

export async function getHomologacaoStageChecklist(
  projectId: number,
  stage: HomologacaoKanbanStage,
  suppliedProcess?: typeof homologacaoProcessosTable.$inferSelect,
) {
  const [process] = suppliedProcess
    ? [suppliedProcess]
    : await db.select().from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
  const [[project], documents, intakeRows, plants, payments] = await Promise.all([
    db.select({
      stage: projectsTable.stage,
      dataDePagamento: projectsTable.dataDePagamento,
      dataDeFechamento: projectsTable.dataDeFechamento,
    }).from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1),
    db.select({
      name: documentsTable.name,
      type: documentsTable.type,
      description: documentsTable.description,
      fileUrl: documentsTable.fileUrl,
      signatureStatus: documentsTable.signatureStatus,
      signatureApplicable: documentsTable.signatureApplicable,
    }).from(documentsTable).where(eq(documentsTable.projectId, projectId)),
    db.select({ data: clientIntakeSubmissionsTable.data })
      .from(clientIntakeSubmissionsTable)
      .where(eq(clientIntakeSubmissionsTable.projectId, projectId)).limit(1),
    db.select({ dataAtivacao: plantsTable.dataAtivacao, status: plantsTable.status })
      .from(plantsTable).where(eq(plantsTable.projectId, projectId)).limit(1),
    db.select({ status: paymentsTable.status })
      .from(paymentsTable).where(eq(paymentsTable.projectId, projectId)),
  ]);

  return evaluateProcessChecklist(stage, process, {
    project,
    documents,
    intakeData: intakeRows[0]?.data as Record<string, unknown> | null | undefined,
    plant: plants[0],
    payments,
  });
}

async function notifyApprovalManager(projectId: number): Promise<void> {
  const [project] = await db.select({
    clientName: projectsTable.clientName,
  }).from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1);
  const [processRow] = await db.select({
    sentAt: homologacaoProcessosTable.aprovacaoAvisoEnviadoAt,
  }).from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
  if (!project || processRow?.sentAt) return;

  const recipients = (process.env.WHATSAPP_ADMIN_PHONES ?? "")
    .split(",")
    .map((entry) => entry.trim().split(":")[0]?.replace(/\D/g, "") ?? "")
    .filter((phone) => /^55\d{10,11}$/.test(phone));
  if (recipients.length === 0) return;

  const body = [
    "Homologação aprovada",
    `Projeto: ${project.clientName} (#${projectId})`,
    "A concessionária aprovou o projeto. Libere a montagem e confirme quando estiver concluída no painel interno.",
  ].join("\n");
  const results = await Promise.all(recipients.map(async (phone) => {
    const result = await sendText(phone, body);
    await db.insert(whatsappSendsTable).values({
      projectId,
      templateCode: "HML-APPROVAL-ASSEMBLY",
      targetType: "privado",
      targetKind: "homologacao",
      targetJid: phone,
      targetLabel: "Gestor ERP",
      body,
      status: result.ok ? "enviado" : "falhou",
      error: result.ok ? null : result.error,
      sentBy: "system",
    });
    return result.ok;
  }));
  if (results.some(Boolean)) {
    await db.update(homologacaoProcessosTable)
      .set({ aprovacaoAvisoEnviadoAt: new Date() })
      .where(eq(homologacaoProcessosTable.projectId, projectId));
  }
}

async function notifyPaymentManager(projectId: number): Promise<void> {
  const [[project], [paymentProcess]] = await Promise.all([
    db.select({ clientName: projectsTable.clientName })
      .from(projectsTable).where(eq(projectsTable.id, projectId)).limit(1),
    db.select({ sentAt: homologacaoProcessosTable.pagamentoAvisoEnviadoAt })
      .from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1),
  ]);
  if (!project || paymentProcess?.sentAt) return;

  const recipients = (process.env.WHATSAPP_ADMIN_PHONES ?? "")
    .split(",")
    .map((entry) => entry.trim().split(":")[0]?.replace(/\D/g, "") ?? "")
    .filter((phone) => /^55\d{10,11}$/.test(phone));
  if (recipients.length === 0) return;

  const body = [
    "Pagamento de homologação liberado",
    `Projeto: ${project.clientName} (#${projectId})`,
    "A ativação foi registrada. Registre o pagamento e anexe o comprovante no painel interno.",
  ].join("\n");
  const results = await Promise.all(recipients.map(async (phone) => {
    const result = await sendText(phone, body);
    await db.insert(whatsappSendsTable).values({
      projectId,
      templateCode: "HML-PAYMENT-RELEASED",
      targetType: "privado",
      targetKind: "homologacao",
      targetJid: phone,
      targetLabel: "Gestor ERP",
      body,
      status: result.ok ? "enviado" : "falhou",
      error: result.ok ? null : result.error,
      sentBy: "system",
    });
    return result.ok;
  }));
  if (results.some(Boolean)) {
    await db.update(homologacaoProcessosTable)
      .set({ pagamentoAvisoEnviadoAt: new Date() })
      .where(eq(homologacaoProcessosTable.projectId, projectId));
  }
}

export async function moveHomologacaoStage(
  projectId: number,
  requestedStage: HomologacaoKanbanStage,
  actor: HomologacaoStageActor,
): Promise<typeof homologacaoProcessosTable.$inferSelect> {
  const [process] = await db.select().from(homologacaoProcessosTable)
    .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
  if (!process) throw new Error("HOMOLOGACAO_PROCESS_NOT_FOUND");
  const currentStage = normalizeHomologacaoStage(process.kanbanStage);
  const previousStage = process.previousKanbanStage
    ? normalizeHomologacaoStage(process.previousKanbanStage)
    : null;
  const transition = resolveHomologacaoStageTransition(
    currentStage,
    requestedStage,
    previousStage && !isSideStage(previousStage) ? previousStage as HomologacaoKanbanMainStage : null,
  );
  if (transition.invalidSideReturn) throw new Error("HOMOLOGACAO_SIDE_RETURN_ONLY");
  const nextStage = transition.stage;
  const nextPreviousStage = transition.previousStage;

  if (currentStage === nextStage) return process;
  const now = new Date();
  const [updated] = await db.update(homologacaoProcessosTable)
    .set({
      kanbanStage: nextStage,
      previousKanbanStage: nextPreviousStage,
      ...(nextStage === "aprovacao" && !process.dataAprovacao
        ? { dataAprovacao: now.toISOString().slice(0, 10) }
        : {}),
      updatedAt: now,
    })
    .where(eq(homologacaoProcessosTable.projectId, projectId))
    .returning();
  await db.insert(homologacaoStageHistoryTable).values({
    projectId,
    fromStage: currentStage,
    toStage: nextStage,
    actorType: actor.type,
    actorLabel: actor.label,
    createdAt: now,
  });
  if (nextStage === "aprovacao") await notifyApprovalManager(projectId);
  if (nextStage === "pagamento") await notifyPaymentManager(projectId);
  return updated;
}

export async function autoAdvanceHomologacao(projectId: number): Promise<void> {
  for (let attempts = 0; attempts < 8; attempts += 1) {
    const [process] = await db.select().from(homologacaoProcessosTable)
      .where(eq(homologacaoProcessosTable.projectId, projectId)).limit(1);
    if (!process) return;
    const stage = normalizeHomologacaoStage(process.kanbanStage);
    if (isSideStage(stage)) return;
    const checklist = await getHomologacaoStageChecklist(projectId, stage, process);
    const nextStage = automaticHomologacaoTarget(stage, checklist);
    if (!nextStage) return;
    await moveHomologacaoStage(projectId, nextStage, { type: "automatic", label: "Automático" });
  }
}

export async function getHomologacaoWorkflowView(
  projectId: number,
): Promise<HomologacaoWorkflowView | null> {
  return (await getHomologacaoWorkflowViews([projectId])).get(projectId) ?? null;
}

export async function getHomologacaoWorkflowViews(
  projectIds: number[],
): Promise<Map<number, HomologacaoWorkflowView>> {
  if (projectIds.length === 0) return new Map();
  const [processes, projects, documents, intakes, plants, payments, history] = await Promise.all([
    db.select().from(homologacaoProcessosTable)
      .where(inArray(homologacaoProcessosTable.projectId, projectIds)),
    db.select({
      id: projectsTable.id,
      stage: projectsTable.stage,
      dataDePagamento: projectsTable.dataDePagamento,
      dataDeFechamento: projectsTable.dataDeFechamento,
    }).from(projectsTable).where(inArray(projectsTable.id, projectIds)),
    db.select({
      projectId: documentsTable.projectId,
      name: documentsTable.name,
      type: documentsTable.type,
      description: documentsTable.description,
      fileUrl: documentsTable.fileUrl,
      signatureStatus: documentsTable.signatureStatus,
      signatureApplicable: documentsTable.signatureApplicable,
    }).from(documentsTable).where(inArray(documentsTable.projectId, projectIds)),
    db.select({
      projectId: clientIntakeSubmissionsTable.projectId,
      data: clientIntakeSubmissionsTable.data,
    }).from(clientIntakeSubmissionsTable)
      .where(inArray(clientIntakeSubmissionsTable.projectId, projectIds)),
    db.select({
      projectId: plantsTable.projectId,
      dataAtivacao: plantsTable.dataAtivacao,
      status: plantsTable.status,
    }).from(plantsTable).where(inArray(plantsTable.projectId, projectIds)),
    db.select({
      projectId: paymentsTable.projectId,
      status: paymentsTable.status,
    }).from(paymentsTable).where(inArray(paymentsTable.projectId, projectIds)),
    db.select().from(homologacaoStageHistoryTable)
      .where(inArray(homologacaoStageHistoryTable.projectId, projectIds))
      .orderBy(asc(homologacaoStageHistoryTable.createdAt), asc(homologacaoStageHistoryTable.id)),
  ]);
  const groupByProject = <T extends { projectId: number | null }>(rows: T[]) => {
    const grouped = new Map<number, T[]>();
    for (const row of rows) {
      if (row.projectId === null) continue;
      grouped.set(row.projectId, [...(grouped.get(row.projectId) ?? []), row]);
    }
    return grouped;
  };
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const documentsByProject = groupByProject(documents);
  const intakesByProject = groupByProject(intakes);
  const plantsByProject = groupByProject(plants);
  const paymentsByProject = groupByProject(payments);
  const historyByProject = groupByProject(history);
  const result = new Map<number, HomologacaoWorkflowView>();

  for (const process of processes) {
    const stage = normalizeHomologacaoStage(process.kanbanStage);
    const projectId = process.projectId;
    const stageHistory = historyByProject.get(projectId) ?? [];
    const normalizedPreviousStage = normalizePreviousStage(process.previousKanbanStage);
    result.set(projectId, {
      ...process,
      kanbanStage: stage,
      previousKanbanStage: isSideStage(stage)
        ? normalizedPreviousStage ?? "projeto_eletrico"
        : null,
      stageChecklist: evaluateProcessChecklist(stage, process, {
        project: projectById.get(projectId),
        documents: documentsByProject.get(projectId) ?? [],
        intakeData: intakesByProject.get(projectId)?.[0]?.data as Record<string, unknown> | null | undefined,
        plant: plantsByProject.get(projectId)?.[0],
        payments: paymentsByProject.get(projectId) ?? [],
      }),
      stageHistory,
    });
  }
  return result;
}
