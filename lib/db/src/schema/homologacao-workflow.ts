import { z } from "zod/v4";

export const HOMOLOGACAO_KANBAN_MAIN_STAGES = [
  "projeto_eletrico",
  "assinatura_documentos",
  "envio_concessionaria",
  "acompanhamento",
  "aprovacao",
  "vistoria_ativacao",
  "pagamento",
  "concluido",
] as const;

export const HOMOLOGACAO_KANBAN_SIDE_STAGES = ["pendencias", "pausado"] as const;
export const HOMOLOGACAO_KANBAN_STAGES = [
  ...HOMOLOGACAO_KANBAN_MAIN_STAGES,
  ...HOMOLOGACAO_KANBAN_SIDE_STAGES,
] as const;

export type HomologacaoKanbanStage = (typeof HOMOLOGACAO_KANBAN_STAGES)[number];
export type HomologacaoKanbanMainStage = (typeof HOMOLOGACAO_KANBAN_MAIN_STAGES)[number];

export const HOMOLOGACAO_KANBAN_LABELS: Record<HomologacaoKanbanStage, string> = {
  projeto_eletrico: "Projeto Elétrico",
  assinatura_documentos: "Assinatura de Documentos",
  envio_concessionaria: "Envio à Concessionária",
  acompanhamento: "Acompanhamento",
  aprovacao: "Aprovação",
  vistoria_ativacao: "Vistoria e Ativação",
  pagamento: "Pagamento",
  concluido: "Concluído",
  pendencias: "Pendências",
  pausado: "Pausado",
};

/** Calendar days from homologation entry; expected dates can be edited per project. */
export const HOMOLOGACAO_STAGE_DEFAULT_DAYS: Record<HomologacaoKanbanMainStage, number> = {
  projeto_eletrico: 7,
  assinatura_documentos: 3,
  envio_concessionaria: 3,
  acompanhamento: 30,
  aprovacao: 3,
  vistoria_ativacao: 15,
  pagamento: 5,
  concluido: 2,
};

export interface HomologacaoStageCriterion {
  id: string;
  label: string;
}

export const HOMOLOGACAO_STAGE_CRITERIA: Record<HomologacaoKanbanMainStage, HomologacaoStageCriterion[]> = {
  projeto_eletrico: [{ id: "projeto_anexado", label: "Projeto elétrico anexado" }],
  assinatura_documentos: [
    { id: "fsa_assinada", label: "FSA assinada pelo cliente" },
    { id: "art_assinada", label: "ART assinada pelo cliente" },
    { id: "rateio_decidido", label: "Aplicação do Rateio confirmada" },
    { id: "rateio_assinado", label: "Rateio assinado pelo cliente, quando aplicável" },
  ],
  envio_concessionaria: [
    { id: "solicitacao_registrada", label: "Número da solicitação registrado" },
    { id: "data_envio_registrada", label: "Data de envio registrada" },
  ],
  acompanhamento: [{ id: "concessionaria_aprovou", label: "Aprovação da concessionária registrada" }],
  aprovacao: [
    { id: "aprovacao_registrada", label: "Aprovação registrada" },
    { id: "montagem_concluida", label: "Montagem concluída confirmada pelo gestor" },
  ],
  vistoria_ativacao: [
    { id: "vistoria_solicitada", label: "Vistoria solicitada" },
    { id: "data_vistoria_registrada", label: "Data da vistoria atualizada" },
    { id: "ativacao_registrada", label: "Ativação registrada" },
  ],
  pagamento: [
    { id: "projeto_ativo", label: "Projeto ativo" },
    { id: "pagamento_liberado", label: "Pagamento liberado" },
  ],
  concluido: [
    { id: "projeto_concluido", label: "Projeto concluído no ERP" },
    { id: "projeto_pago", label: "Pagamento do projeto confirmado" },
  ],
};

export interface HomologacaoDocumentEvidence {
  name: string;
  type: string;
  description: string | null;
  fileUrl: string | null;
  signatureStatus?: string | null;
}

export interface HomologacaoCriteriaInput {
  documents: HomologacaoDocumentEvidence[];
  numeroSolicitacao?: string | null;
  dataEnvio?: string | null;
  enelStatus?: string | null;
  dataAprovacao?: string | null;
  montagemConcluidaAt?: string | Date | null;
  vistoriaSolicitadaAt?: string | Date | null;
  dataVistoria?: string | null;
  dataAtivacao?: string | null;
  pagamentoLiberadoAt?: string | Date | null;
  projectActive?: boolean;
  projectCompleted?: boolean;
  projectPaid?: boolean;
  rateioApplicable?: boolean | null;
}

export interface HomologacaoChecklistItem extends HomologacaoStageCriterion {
  done: boolean;
}

export const HOMOLOGACAO_TECHNICIAN_PROJECT_PATCH_SCHEMA = z.object({
  notes: z.string().optional(),
  estimatedActivation: z.string().optional(),
}).strict();

export interface HomologacaoProjectScope {
  stage: string;
  subStage?: string | null;
  homologacaoTechnicianId?: number | null;
}

export function isHomologacaoProject(project: HomologacaoProjectScope): boolean {
  return project.stage === "projeto_homologacao"
    || (project.subStage ?? "").startsWith("homologacao_")
    || project.homologacaoTechnicianId != null;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

export type HomologacaoWorkflowDocumentKind = "projeto_eletrico" | "fsa" | "art" | "rateio";

export function homologacaoWorkflowDocumentKind(name: string): HomologacaoWorkflowDocumentKind | null {
  const normalized = normalizeText(name);
  if (/\b(?:nf|nota fiscal)\b/.test(normalized)) return null;
  if (/\bfsa\b/.test(normalized)) return "fsa";
  if (/\bart\b/.test(normalized)) return "art";
  if (/\brateio\b/.test(normalized)) return "rateio";
  if (/\bprojeto\b.*\beletric|\beletric.*\bprojeto/.test(normalized)) return "projeto_eletrico";
  return null;
}

export function isHomologacaoSignatureDocumentName(name: string): boolean {
  const kind = homologacaoWorkflowDocumentKind(name);
  return kind === "fsa" || kind === "art" || kind === "rateio";
}

export function isHomologacaoWorkflowDocumentName(name: string): boolean {
  return homologacaoWorkflowDocumentKind(name) !== null;
}

function documentMatches(
  documents: HomologacaoDocumentEvidence[],
  documentPattern: RegExp,
  requireSigned: boolean,
): boolean {
  return documents.some((document) => {
    if (!document.fileUrl) return false;
    const text = normalizeText(`${document.name} ${document.type} ${document.description ?? ""}`);
    const signatureIsComplete = document.signatureStatus != null
      ? document.signatureStatus === "signed"
      : /\bassinad[oa]s?\b|\bsigned\b/.test(text);
    return documentPattern.test(text) && (!requireSigned || signatureIsComplete);
  });
}

function isEnelApproval(status?: string | null): boolean {
  if (!status) return false;
  const normalized = normalizeText(status);
  if (/\b(?:nao|reprovad[oa]|indeferid[oa]|negad[oa])\b/.test(normalized)) return false;
  return /\b(?:aprovad[ao]|deferid[oa])\b/.test(normalized);
}

export function evaluateHomologacaoStageChecklist(
  stage: HomologacaoKanbanStage,
  input: HomologacaoCriteriaInput,
): HomologacaoChecklistItem[] {
  if (stage === "pendencias" || stage === "pausado") return [];

  const checks: Record<string, boolean> = {
    projeto_anexado: input.documents.some((document) =>
      Boolean(document.fileUrl)
      && homologacaoWorkflowDocumentKind(document.name) === "projeto_eletrico"),
    fsa_assinada: documentMatches(input.documents, /\bfsa\b|ficha.{0,30}solicitacao.{0,30}acesso/, true),
    art_assinada: documentMatches(input.documents, /\bart\b|anotacao.{0,30}responsabilidade/, true),
    rateio_decidido: typeof input.rateioApplicable === "boolean",
    rateio_assinado: input.rateioApplicable === false
      || documentMatches(input.documents, /\brateio\b/, true),
    solicitacao_registrada: Boolean(input.numeroSolicitacao?.trim()),
    data_envio_registrada: Boolean(input.dataEnvio?.trim()),
    concessionaria_aprovou: isEnelApproval(input.enelStatus),
    aprovacao_registrada: Boolean(input.dataAprovacao?.trim()) || isEnelApproval(input.enelStatus),
    montagem_concluida: Boolean(input.montagemConcluidaAt),
    vistoria_solicitada: Boolean(input.vistoriaSolicitadaAt),
    data_vistoria_registrada: Boolean(input.dataVistoria?.trim()),
    ativacao_registrada: Boolean(input.dataAtivacao?.trim()) || input.projectActive === true,
    projeto_ativo: input.projectActive === true || Boolean(input.dataAtivacao?.trim()),
    pagamento_liberado: Boolean(input.pagamentoLiberadoAt),
    projeto_concluido: input.projectCompleted === true,
    projeto_pago: input.projectPaid === true,
  };

  return HOMOLOGACAO_STAGE_CRITERIA[stage].map((criterion) => ({
    ...criterion,
    done: checks[criterion.id] ?? false,
  }));
}

export function normalizeHomologacaoStage(
  stage: string | null | undefined,
  context?: { projectCompleted?: boolean; projectPaid?: boolean },
): HomologacaoKanbanStage {
  if ((HOMOLOGACAO_KANBAN_STAGES as readonly string[]).includes(stage ?? "")) {
    return stage as HomologacaoKanbanStage;
  }
  const legacy: Record<string, HomologacaoKanbanStage> = {
    art: "assinatura_documentos",
    vistoria_concluido: context?.projectCompleted && context.projectPaid ? "concluido" : "vistoria_ativacao",
  };
  if (legacy[stage ?? ""]) return legacy[stage ?? ""];
  return "projeto_eletrico";
}

export function nextHomologacaoMainStage(
  stage: HomologacaoKanbanMainStage,
): HomologacaoKanbanMainStage | null {
  const index = HOMOLOGACAO_KANBAN_MAIN_STAGES.indexOf(stage);
  return HOMOLOGACAO_KANBAN_MAIN_STAGES[index + 1] ?? null;
}

export function automaticHomologacaoTarget(
  stage: HomologacaoKanbanStage,
  checklist: readonly HomologacaoChecklistItem[],
): HomologacaoKanbanMainStage | null {
  if (stage === "pendencias" || stage === "pausado" || checklist.length === 0) return null;
  if (checklist.some((item) => !item.done)) return null;
  return nextHomologacaoMainStage(stage);
}

export function resolveHomologacaoStageTransition(
  currentStage: HomologacaoKanbanStage,
  requestedStage: HomologacaoKanbanStage,
  previousStage: HomologacaoKanbanMainStage | null,
): {
  stage: HomologacaoKanbanStage;
  previousStage: HomologacaoKanbanMainStage | null;
  invalidSideReturn: boolean;
} {
  if (requestedStage === "pendencias" || requestedStage === "pausado") {
    return {
      stage: requestedStage,
      previousStage: currentStage === "pendencias" || currentStage === "pausado"
        ? previousStage ?? "projeto_eletrico"
        : currentStage as HomologacaoKanbanMainStage,
      invalidSideReturn: false,
    };
  }
  if (currentStage === "pendencias" || currentStage === "pausado") {
    const destination = previousStage ?? "projeto_eletrico";
    return {
      stage: destination,
      previousStage: null,
      invalidSideReturn: requestedStage !== destination,
    };
  }
  return { stage: requestedStage, previousStage: null, invalidSideReturn: false };
}

export function buildDefaultHomologacaoDates(startDate: Date | string): Record<string, string> {
  const start = typeof startDate === "string" ? new Date(`${startDate.slice(0, 10)}T00:00:00.000Z`) : startDate;
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const dates: Record<string, string> = {};
  for (const stage of HOMOLOGACAO_KANBAN_MAIN_STAGES) {
    cursor.setUTCDate(cursor.getUTCDate() + HOMOLOGACAO_STAGE_DEFAULT_DAYS[stage]);
    dates[stage] = cursor.toISOString().slice(0, 10);
  }
  return dates;
}
