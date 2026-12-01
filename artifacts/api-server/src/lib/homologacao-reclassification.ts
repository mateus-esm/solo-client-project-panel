import { db } from "@workspace/db";
import {
  clientIntakeSubmissionsTable,
  documentsTable,
  HOMOLOGACAO_KANBAN_LABELS,
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  homologacaoProcessosTable,
  homologacaoStageHistoryTable,
  isHomologacaoProject,
  notificationsTable,
  paymentsTable,
  plantsTable,
  projectsTable,
  type HomologacaoKanbanStage,
} from "@workspace/db/schema";
import { evaluateHomologacaoStageChecklist, normalizeHomologacaoStage } from "@workspace/db/homologacao-workflow";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod/v4";

type ProjectRow = Pick<
  typeof projectsTable.$inferSelect,
  | "id"
  | "clientName"
  | "stage"
  | "subStage"
  | "homologacaoTechnicianId"
  | "dataDePagamento"
  | "dataDeFechamento"
>;

type ProcessoRow = typeof homologacaoProcessosTable.$inferSelect;

export interface HomologacaoReclassificationPreviewRow {
  projectId: number;
  clientName: string;
  currentStage: HomologacaoKanbanStage;
  suggestedStage: HomologacaoKanbanStage;
  reason: string;
}

export interface HomologacaoReclassificationTarget {
  projectId: number;
  stage: HomologacaoKanbanStage;
}

function currentStageFor(project: ProjectRow, process?: ProcessoRow): HomologacaoKanbanStage {
  if (process) return normalizeHomologacaoStage(process.kanbanStage);
  const legacy = project.subStage ?? "";
  if (legacy.includes("envio_a_concessionaria")) return "envio_concessionaria";
  if (legacy.includes("acompanhamento")) return "acompanhamento";
  if (legacy.includes("aprovacao")) return "aprovacao";
  if (legacy.includes("validacao_de_homologacao")) return "vistoria_ativacao";
  if (legacy.includes("assinatura")) return "assinatura_documentos";
  return "projeto_eletrico";
}

function normalizeStatus(value: string | null | undefined): string {
  return (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

interface SuggestionContext {
  project: ProjectRow;
  process?: ProcessoRow;
  documents: Array<Pick<typeof documentsTable.$inferSelect, "name" | "type" | "description" | "fileUrl">>;
  intakeData?: Record<string, unknown> | null;
  plant?: Pick<typeof plantsTable.$inferSelect, "dataAtivacao" | "status">;
  payments: Array<Pick<typeof paymentsTable.$inferSelect, "status">>;
}

export function suggestHomologacaoStage(context: SuggestionContext): {
  stage: HomologacaoKanbanStage;
  reason: string;
} {
  const { project, process, documents, intakeData, plant, payments } = context;
  const projectActive = Boolean(
    process?.dataAtivacao
    || plant?.dataAtivacao
    || ["ativa", "ativo", "active"].includes(normalizeStatus(plant?.status)),
  );
  const projectPaid = payments.length > 0
    ? payments.every((payment) => ["paid", "pago"].includes(normalizeStatus(payment.status)))
    : Boolean(project.dataDePagamento);
  const projectCompleted = project.stage === "concluido" || Boolean(project.dataDeFechamento);
  const criteriaInput = {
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
    projectCompleted,
    projectPaid,
    rateioApplicable: Boolean(
      typeof intakeData?.numeroUnidadeRateio === "string"
      && intakeData.numeroUnidadeRateio.trim(),
    ),
  };
  const checklists = HOMOLOGACAO_KANBAN_MAIN_STAGES.map((stage) => ({
    stage,
    items: evaluateHomologacaoStageChecklist(stage, criteriaInput),
  }));

  if (projectActive && projectPaid) {
    return { stage: "concluido", reason: "Ativação e pagamento do projeto estão confirmados." };
  }

  if (projectCompleted) {
    const paymentConflict = payments.length > 0 && Boolean(project.dataDePagamento) && !projectPaid;
    const missing = [
      ...(!projectActive ? ["ativação"] : []),
      ...(!projectPaid
        ? [paymentConflict ? "resolver divergência entre a data de pagamento e parcelas em aberto" : "pagamento"]
        : []),
    ];
    return {
      stage: "pendencias",
      reason: `O ERP indica conclusão, mas falta confirmar ${missing.join(" e ")}.`,
    };
  }

  const firstIncompleteIndex = checklists.findIndex(({ items }) => items.some((item) => !item.done));
  if (firstIncompleteIndex === -1) {
    return {
      stage: "pendencias",
      reason: "Os dados apontam para o fim do processo, mas ativação e pagamento não estão ambos confirmados.",
    };
  }

  const priorStagesComplete = checklists
    .slice(0, firstIncompleteIndex)
    .every(({ items }) => items.length > 0 && items.every((item) => item.done));
  const currentChecklist = checklists[firstIncompleteIndex];
  const laterEvidence = checklists.slice(firstIncompleteIndex + 1)
    .flatMap(({ stage, items }) => items.some((item) => item.done) ? [HOMOLOGACAO_KANBAN_LABELS[stage]] : []);
  const hasAnyEvidence = checklists.some(({ items }) => items.some((item) => item.done));

  if (!hasAnyEvidence) {
    return {
      stage: "pendencias",
      reason: "Dados e documentos insuficientes para confirmar uma fase.",
    };
  }
  if (!priorStagesComplete || laterEvidence.length > 0) {
    const details = laterEvidence.length
      ? ` Há sinais de fase posterior (${laterEvidence.join(", ")}) antes de concluir os critérios anteriores.`
      : "";
    return {
      stage: "pendencias",
      reason: `Os sinais do processo são conflitantes.${details}`,
    };
  }

  const missingCriteria = currentChecklist.items.filter((item) => !item.done).map((item) => item.label);
  return {
    stage: currentChecklist.stage,
    reason: `Fases anteriores atendidas; falta: ${missingCriteria.join("; ")}.`,
  };
}

function prioritizeAlcides(rows: HomologacaoReclassificationPreviewRow[]) {
  return rows.sort((a, b) => {
    const alcidesA = normalizeStatus(a.clientName).includes("alcides") ? 0 : 1;
    const alcidesB = normalizeStatus(b.clientName).includes("alcides") ? 0 : 1;
    return alcidesA - alcidesB || a.clientName.localeCompare(b.clientName, "pt-BR") || a.projectId - b.projectId;
  });
}

export async function previewHomologacaoReclassification(): Promise<HomologacaoReclassificationPreviewRow[]> {
  const projects = await db.select({
    id: projectsTable.id,
    clientName: projectsTable.clientName,
    stage: projectsTable.stage,
    subStage: projectsTable.subStage,
    homologacaoTechnicianId: projectsTable.homologacaoTechnicianId,
    dataDePagamento: projectsTable.dataDePagamento,
    dataDeFechamento: projectsTable.dataDeFechamento,
  }).from(projectsTable);
  const scopedProjects = projects.filter(isHomologacaoProject);
  if (scopedProjects.length === 0) return [];

  const projectIds = scopedProjects.map((project) => project.id);
  const [processes, documents, intakes, plants, payments] = await Promise.all([
    db.select().from(homologacaoProcessosTable).where(inArray(homologacaoProcessosTable.projectId, projectIds)),
    db.select({
      projectId: documentsTable.projectId,
      name: documentsTable.name,
      type: documentsTable.type,
      description: documentsTable.description,
      fileUrl: documentsTable.fileUrl,
    }).from(documentsTable).where(inArray(documentsTable.projectId, projectIds)),
    db.select({
      projectId: clientIntakeSubmissionsTable.projectId,
      data: clientIntakeSubmissionsTable.data,
    }).from(clientIntakeSubmissionsTable).where(inArray(clientIntakeSubmissionsTable.projectId, projectIds)),
    db.select({
      projectId: plantsTable.projectId,
      dataAtivacao: plantsTable.dataAtivacao,
      status: plantsTable.status,
    }).from(plantsTable).where(inArray(plantsTable.projectId, projectIds)),
    db.select({
      projectId: paymentsTable.projectId,
      status: paymentsTable.status,
    }).from(paymentsTable).where(inArray(paymentsTable.projectId, projectIds)),
  ]);
  const processByProject = new Map(processes.map((row) => [row.projectId, row]));
  const documentsByProject = groupRows(documents);
  const intakesByProject = groupRows(intakes);
  const plantsByProject = groupRows(plants);
  const paymentsByProject = groupRows(payments);

  return prioritizeAlcides(scopedProjects.map((project) => {
    const process = processByProject.get(project.id);
    const suggestion = suggestHomologacaoStage({
      project,
      process,
      documents: documentsByProject.get(project.id) ?? [],
      intakeData: (intakesByProject.get(project.id)?.[0]?.data as Record<string, unknown> | null | undefined),
      plant: plantsByProject.get(project.id)?.[0],
      payments: paymentsByProject.get(project.id) ?? [],
    });
    return {
      projectId: project.id,
      clientName: project.clientName,
      currentStage: currentStageFor(project, process),
      suggestedStage: suggestion.stage,
      reason: suggestion.reason,
    };
  }));
}

function groupRows<T extends { projectId: number | null }>(rows: T[]): Map<number, T[]> {
  const grouped = new Map<number, T[]>();
  for (const row of rows) {
    if (row.projectId === null) continue;
    grouped.set(row.projectId, [...(grouped.get(row.projectId) ?? []), row]);
  }
  return grouped;
}

const applyStageSchema = z.enum([
  ...HOMOLOGACAO_KANBAN_MAIN_STAGES,
  "pendencias",
  "pausado",
]);

export async function applyHomologacaoReclassification(
  targets: HomologacaoReclassificationTarget[],
): Promise<{
  applied: { projectId: number; fromStage: HomologacaoKanbanStage; toStage: HomologacaoKanbanStage; changed: boolean }[];
  notificationsMarkedRead: number;
  remindersCleared: number;
}> {
  const projectIds = targets.map((target) => target.projectId);
  return db.transaction(async (tx) => {
    const projects = await tx.select({
      id: projectsTable.id,
      clientName: projectsTable.clientName,
      stage: projectsTable.stage,
      subStage: projectsTable.subStage,
      homologacaoTechnicianId: projectsTable.homologacaoTechnicianId,
      dataDePagamento: projectsTable.dataDePagamento,
      dataDeFechamento: projectsTable.dataDeFechamento,
    }).from(projectsTable).where(inArray(projectsTable.id, projectIds)).for("update");
    const projectById = new Map(projects.map((project) => [project.id, project]));
    const outOfScope = projectIds.filter((id) => {
      const project = projectById.get(id);
      return !project || !isHomologacaoProject(project);
    });
    if (outOfScope.length > 0) throw new Error(`HOMOLOGACAO_PROJECTS_OUT_OF_SCOPE:${outOfScope.join(",")}`);

    const processes = await tx.select().from(homologacaoProcessosTable)
      .where(inArray(homologacaoProcessosTable.projectId, projectIds))
      .for("update");
    const processByProject = new Map(processes.map((process) => [process.projectId, process]));
    const now = new Date();
    const applied: {
      projectId: number;
      fromStage: HomologacaoKanbanStage;
      toStage: HomologacaoKanbanStage;
      changed: boolean;
    }[] = [];
    let remindersCleared = 0;

    for (const target of targets) {
      const project = projectById.get(target.projectId)!;
      const process = processByProject.get(target.projectId);
      const fromStage = currentStageFor(project, process);
      const changed = fromStage !== target.stage;
      const previousStage = target.stage === "pendencias" || target.stage === "pausado"
        ? (fromStage === "pendencias" || fromStage === "pausado"
          ? process?.previousKanbanStage ?? "projeto_eletrico"
          : fromStage)
        : null;
      if (process) {
        await tx.update(homologacaoProcessosTable).set({
          ...(changed ? { kanbanStage: target.stage, previousKanbanStage: previousStage } : {}),
          missingDetailsReminderTechnicianId: null,
          missingDetailsReminderNextAt: null,
          missingDetailsReminderWaitingForWindow: false,
          missingDetailsReminderLastStatus: "cancelado",
          updatedAt: now,
        }).where(eq(homologacaoProcessosTable.projectId, target.projectId));
        remindersCleared += Number(
          process.missingDetailsReminderNextAt !== null
          || process.missingDetailsReminderTechnicianId !== null
          || process.missingDetailsReminderWaitingForWindow,
        );
      } else {
        await tx.insert(homologacaoProcessosTable).values({
          projectId: target.projectId,
          kanbanStage: target.stage,
          previousKanbanStage: previousStage,
          missingDetailsReminderLastStatus: "cancelado",
        });
      }
      if (changed) {
        await tx.insert(homologacaoStageHistoryTable).values({
          projectId: target.projectId,
          fromStage,
          toStage: target.stage,
          actorType: "admin",
          actorLabel: "Reclassificação",
          createdAt: now,
        });
      }
      applied.push({ projectId: target.projectId, fromStage, toStage: target.stage, changed });
    }

    const unreadNotifications = await tx.select({ id: notificationsTable.id })
      .from(notificationsTable)
      .where(and(inArray(notificationsTable.projectId, projectIds), eq(notificationsTable.read, false)));
    if (unreadNotifications.length > 0) {
      await tx.update(notificationsTable)
        .set({ read: true })
        .where(and(inArray(notificationsTable.projectId, projectIds), eq(notificationsTable.read, false)));
    }

    return {
      applied,
      notificationsMarkedRead: unreadNotifications.length,
      remindersCleared,
    };
  });
}

export { applyStageSchema };
