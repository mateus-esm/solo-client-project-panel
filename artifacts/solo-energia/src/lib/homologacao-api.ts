// Shared types/constants for the homologação technician portal.
import {
  HOMOLOGACAO_KANBAN_LABELS,
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  HOMOLOGACAO_KANBAN_SIDE_STAGES,
  HOMOLOGACAO_KANBAN_STAGES,
  type HomologacaoChecklistItem,
  type HomologacaoKanbanMainStage,
  type HomologacaoKanbanStage,
} from "@workspace/db/homologacao-workflow";

export const KANBAN_STAGES = HOMOLOGACAO_KANBAN_STAGES;
export const KANBAN_MAIN_STAGES = HOMOLOGACAO_KANBAN_MAIN_STAGES;
export const KANBAN_SIDE_STAGES = HOMOLOGACAO_KANBAN_SIDE_STAGES;
export const KANBAN_LABELS = HOMOLOGACAO_KANBAN_LABELS;
export type KanbanStage = HomologacaoKanbanStage;
export type KanbanMainStage = HomologacaoKanbanMainStage;

export const PIPELINE_STAGE_LABELS: Record<string, string> = {
  onboarding: "Onboarding",
  projeto_homologacao: "Projeto Técnico e Homologação",
  planejamento_execucao: "Pré-execução",
  execucao: "Execução",
  ativacao: "Ativação",
  comissionamento_treinamento: "Comissionamento",
  concluido: "Concluído",
  pendencias: "Pendências",
  pausado: "Pausado",
};

export interface Processo {
  id: number;
  projectId: number;
  kanbanStage: KanbanStage;
  previousKanbanStage: KanbanMainStage | null;
  ucNumero: string | null;
  numeroSolicitacao: string | null;
  dataEnvio: string | null;
  enelStatus: string | null;
  enelStatusUpdatedAt: string | null;
  dataAprovacao: string | null;
  vistoriaSolicitadaAt: string | null;
  dataVistoria: string | null;
  dataAtivacao: string | null;
  montagemConcluidaAt: string | null;
  pagamentoLiberadoAt: string | null;
  datasPrevistas: Record<string, string> | null;
  stageChecklist: HomologacaoChecklistItem[];
  stageHistory: Array<{
    id: number;
    fromStage: string | null;
    toStage: string;
    actorType: string;
    actorLabel: string;
    createdAt: string;
  }>;
  linksEnel: string | null;
  emailAcompanhamento: string | null;
  artPaga: boolean;
  artNfUrl: string | null;
  missingDetails?: Array<{ field: string; label: string; anchor: string }>;
  reminder?: {
    technicianId: number | null;
    lastAttemptAt: string | null;
    lastSentAt: string | null;
    nextAt: string | null;
    lastStatus: string | null;
    lastError: string | null;
    canRetry?: boolean;
    waitingForWindow: boolean;
  };
  updatedAt: string;
}

export interface KanbanProject {
  id: number;
  clientName: string;
  systemPower: number;
  stage: string;
  city: string;
  state: string;
  kanbanStage: KanbanStage;
  previousKanbanStage: KanbanMainStage | null;
  datasPrevistas: Record<string, string>;
  stageChecklist: HomologacaoChecklistItem[];
  artPaga: boolean;
  plant: HomologacaoPlant | null;
}

export interface HomologacaoPlant {
  id: number;
  projectId: number;
  name: string | null;
  tipoUsina: string | null;
  concessionaria: string | null;
  concessionariaId?: number | null;
  enderecoInstalacao: string | null;
  city: string | null;
  state: string | null;
  potenciaInstaladaKwp: number | null;
  moduloFabricante: string | null;
  moduloPotenciaW: number | null;
  moduloQuantidade: number | null;
  inversorFabricante: string | null;
  inversorPotenciaKw: number | null;
  inversorQuantidade: number | null;
  tipoEstrutura: string | null;
  disjuntor: string | null;
  padraoEntradaEnel: string | null;
  distanciaAtePadraoM: number | null;
  fotoPadraoObjectPath: string | null;
  fotoQuadroCasaObjectPath: string | null;
  observacoesTecnicasFechamento: string | null;
  isExpansao: boolean;
  equipamentosExistentes: string | null;
  fichaHomologacaoAnteriorObjectPath: string | null;
  propostaAnteriorObjectPath: string | null;
  listaMateriaisObjectPath: string | null;
}

export interface DashboardData {
  totals: {
    total: number;
    emAndamento: number;
    comPendencias: number;
    concluidos: number;
    artPendentes: number;
  };
  projectsNeedingDetails: Array<{
    id: number;
    clientName: string;
    missingDetails: Array<{ field: string; label: string; anchor: string }>;
    nextRequiredAction: string;
  }>;
  upcomingDeadlines: {
    projectId: number;
    clientName: string;
    count: number;
    deadlines: { label: string; date: string; overdue: boolean }[];
  }[];
  recentProjects: {
    id: number;
    clientName: string;
    stage: string;
    city: string;
    state: string;
    systemPower: number;
    missingDetails: Array<{ field: string; label: string; anchor: string }>;
    nextRequiredAction: string | null;
  }[];
}

export interface FinanceiroData {
  paymentDetails: {
    formaPagamento: string | null;
    pixKey: string | null;
    bankDetails: string | null;
  } | null;
  period?: "all" | "week" | "month" | "custom";
  totals: { recebido: number; aReceber: number; total: number };
  projects: {
    id: number;
    clientName: string;
    stage: string;
    valor: number;
    valorBase: number | null;
    extras: Array<{ id: number; tipo: string; data: string; valor: number; status: string }>;
    pago: boolean;
    formaPagamento: string | null;
    previsaoPagamento: string | null;
    pagamentoStatus: string;
    pagamentoContestacao: string | null;
    comprovanteUrl: string | null;
    comprovanteFilename: string | null;
    dataPagamento: string | null;
  }[];
}

export async function homologacaoGet<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`, { credentials: "include" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).message ?? "Erro ao carregar dados");
  }
  return res.json();
}

export async function homologacaoPatch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).message ?? "Erro ao salvar");
  }
  return res.json();
}

export async function homologacaoPost<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).message ?? "Erro ao executar ação");
  }
  return res.json();
}

export async function homologacaoPostJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).message ?? "Erro ao enviar");
  }
  return res.json();
}
