// Typed fetch helper + shared types/constants for the internal ERP pages.
// Mirrors lib/db/src/schema/pipeline.ts (kept in sync manually — spec decision for hour-1).
import type { HomologacaoChecklistItem, HomologacaoKanbanStage } from "@workspace/db/homologacao-workflow";

// Macro-etapas do pipeline (colunas do kanban). Compras + Logística não são mais
// etapas: viraram trilha paralela de suprimentos derivada das compras do projeto.
export const STAGES = [
  "onboarding",
  "projeto_homologacao",
  "planejamento_execucao",
  "execucao",
  "ativacao",
  "comissionamento_treinamento",
  "concluido",
  "pendencias",
  "pausado",
] as const;

export type StageId = (typeof STAGES)[number];

export const STAGE_LABELS: Record<StageId, string> = {
  onboarding: "Onboarding",
  projeto_homologacao: "Projeto Técnico e Homologação",
  planejamento_execucao: "Pré-execução",
  execucao: "Execução",
  ativacao: "Ativação",
  comissionamento_treinamento: "Comissionamento e Treinamento",
  concluido: "Concluído",
  pendencias: "Pendências",
  pausado: "Pausado",
};

// Colunas do kanban: fluxo principal primeiro, Pendências/Pausado à parte no fim.
export const KANBAN_MAIN_STAGES: StageId[] = [
  "onboarding",
  "projeto_homologacao",
  "planejamento_execucao",
  "execucao",
  "ativacao",
  "comissionamento_treinamento",
  "concluido",
];
export const KANBAN_SIDE_STAGES: StageId[] = ["pendencias", "pausado"];

export interface ChecklistTemplateGroup {
  slug: string;
  title: string;
}

export const CHECKLIST_TEMPLATE: Record<StageId, ChecklistTemplateGroup[]> = {
  onboarding: [
    { slug: "onboarding_documentacao_do_cliente", title: "Documentação e Informações" },
    { slug: "onboarding_boas_vindas", title: "Boas-vindas e Portal" },
    { slug: "onboarding_financeiro", title: "Atualização Financeira" },
    { slug: "onboarding_revisao_tecnica", title: "Revisão Técnica" },
    { slug: "onboarding_lista_materiais", title: "Lista de Materiais" },
  ],
  projeto_homologacao: [
    { slug: "projeto_tecnico_elaboracao", title: "Elaboração do Projeto" },
    { slug: "projeto_tecnico_validacao", title: "Validação do Projeto" },
    { slug: "homologacao_envio_a_concessionaria", title: "Envio à Concessionária" },
    { slug: "homologacao_acompanhamento_e_retornos", title: "Acompanhamento e Retornos" },
    { slug: "homologacao_aprovacao_e_registro", title: "Aprovação e Registro" },
    { slug: "homologacao_validacao_de_homologacao", title: "Validação de Homologação" },
  ],
  comissionamento_treinamento: [
    { slug: "comissionamento_treinamento_do_cliente", title: "Treinamento do Cliente" },
  ],
  pendencias: [],
  planejamento_execucao: [
    { slug: "planejamento_de_execucao_recebimento_de_material", title: "Recebimento de Material" },
    { slug: "planejamento_de_execucao_logistica_de_materiais", title: "Logística de Materiais" },
    { slug: "planejamento_de_execucao_designacao_de_equipe", title: "Designação de Equipe" },
    { slug: "planejamento_de_execucao_agendamento_com_cliente", title: "Agendamento com Cliente" },
    { slug: "planejamento_de_execucao_mapeamento_de_riscos", title: "Mapeamento de Riscos" },
    { slug: "planejamento_de_execucao_validacao_de_planejament", title: "Validação de Planejamento" },
  ],
  execucao: [
    { slug: "execucao_preparacao_para_obra", title: "Preparação para Obra" },
    { slug: "execucao_instalacao_dos_equipamentos", title: "Instalação dos Equipamentos" },
    { slug: "execucao_conexao_eletrica_e_comissionamento", title: "Conexão Elétrica e Comissionamento" },
    { slug: "execucao_registros_e_documentacao", title: "Registros e Documentação" },
    { slug: "execucao_vistoria_de_obra", title: "Vistoria de Obra" },
    { slug: "execucao_validacao_de_execucao", title: "Validação de Execução" },
  ],
  ativacao: [
    { slug: "ativacao_autorizacao_para_ativacao", title: "Autorização para Ativação" },
    { slug: "ativacao_ativacao_fisica_e_testes", title: "Ativação Física e Testes" },
    { slug: "ativacao_configuracao_do_monitoramento", title: "Configuração do Monitoramento" },
    { slug: "ativacao_entrega_tecnica", title: "Entrega Técnica" },
    { slug: "ativacao_validacao_de_ativacao", title: "Validação de Ativação" },
  ],
  concluido: [
    { slug: "concluido_confirmacao_tecnica_de_entrega", title: "Confirmação Técnica de Entrega" },
    { slug: "concluido_documentacao_do_projeto", title: "Documentação do Projeto" },
    { slug: "ativacao_passagem_de_bastao_para_suporte", title: "Passagem de Bastão para Suporte" },
    { slug: "concluido_fechamento_do_projeto", title: "Fechamento do Projeto" },
  ],
  pausado: [{ slug: "pausado_gestao_da_pausa", title: "Gestão da Pausa" }],
};

// ─── Sub-etapas ───────────────────────────────────────────────────────────────
// Sub-etapas são os grupos de checklist da macro-etapa (project.subStage guarda o
// slug do grupo atual). Trocar a sub-etapa não muda a coluna do kanban.

export const subStagesFor = (stage: StageId): ChecklistTemplateGroup[] =>
  CHECKLIST_TEMPLATE[stage] ?? [];

export const subStageTitle = (stage: StageId, slug: string | null): string | null =>
  subStagesFor(stage).find((g) => g.slug === slug)?.title ?? null;

// ─── Trilha de suprimentos ────────────────────────────────────────────────────
// Selo derivado das compras do projeto, visível em qualquer macro-etapa.

export interface SupplySummary {
  total: number;
  cotacao: number;
  comprada: number;
  logisticaProgramada: number;
  recebida: number;
}

export function supplyBadge(s: SupplySummary | undefined | null): {
  label: string;
  tone: "muted" | "pending" | "progress" | "done";
} {
  if (!s || s.total === 0) return { label: "Sem compras", tone: "muted" };
  if (s.recebida === s.total) return { label: `${s.recebida}/${s.total} recebidas`, tone: "done" };
  if (s.cotacao === s.total) return { label: "Em cotação", tone: "pending" };
  if (s.recebida > 0) return { label: `${s.recebida}/${s.total} recebidas`, tone: "progress" };
  if (s.logisticaProgramada > 0) return { label: "Logística programada", tone: "progress" };
  return { label: "Compras em andamento", tone: "progress" };
}

export const SERVICE_TIPOS = [
  "Instalação Usina",
  "O&M",
  "Instalação",
  "Manutenção",
  "Visita Técnica",
  "Projeto Elétrico",
  "Retorno ao Cliente",
  "Vistoria de Pós-Obra",
  "Acompanhamento de Obra",
  "Outro",
] as const;

export const SERVICE_STATUS = ["Agendado", "Em Execução", "Concluído", "Cancelado"] as const;

export const SERVICE_STATUS_PAGAMENTO = [
  "Pendente",
  "Aguardando Aprovação",
  "Aprovado",
  "Pago",
] as const;

// --- Types (API JSON shapes) ---

export interface InternalProject {
  id: number;
  jestorId: string | null;
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  systemPower: number;
  stage: StageId;
  subStage: string | null;
  supply?: SupplySummary;
  capex: number | null;
  custoMateriais: number | null;
  custoServico: number | null;
  receitaBruta: number | null;
  formaDePagamento: string | null;
  paymentPlanType: PaymentPlanType | null;
  statusStep: number;
  statusProjeto: string | null;
  trackingCode: string | null;
  trackingCarrier: string | null;
  city: string;
  state: string;
  completionPercent: number;
  estimatedActivation: string | null;
  notes: string | null;
  estimatedDate: string | null;
  valorProjeto: number | null;
  homologacaoTechnicianId: number | null;
  homologacaoValor: number | null;
  homologacaoPago: boolean;
  homologacaoFormaPagamento: string | null;
  homologacaoPix: string | null;
  homologacaoBankDetails: string | null;
  homologacaoContactEmail: string | null;
  homologacaoPhone: string | null;
  enelStatus?: string | null;
  enelStatusUpdatedAt?: string | null;
  homologacaoKanbanStage?: HomologacaoKanbanStage | null;
  homologacaoPreviousStage?: HomologacaoKanbanStage | null;
  homologacaoDatasPrevistas?: Record<string, string>;
  homologacaoStageChecklist?: HomologacaoChecklistItem[];
  clientPaymentSummary?: {
    planTotal: number;
    received: number;
    remaining: number;
  } | null;
  // Origem comercial — preenchido pelo handoff do pipeline de vendas.
  salesDealId: string | null;
  consultorNome: string | null;
  consultorEmail: string | null;
  consultorTelefone: string | null;
  linkProposta: string | null;
  linkContrato: string | null;
  comissaoEsperada: number | null;
  comissaoFixa: number | null;
  indicadoPor: string | null;
  indicadoPorTelefone: string | null;
  clientIntakeStatus?: "draft" | "submitted" | null;
  missingDetails?: Array<{ field: string; label: string; anchor: string }>;
  nextRequiredAction?: string | null;
  createdAt: string;
}

export interface ClientIntakeSubmission {
  id: number;
  projectId: number;
  status: "draft" | "submitted";
  data: Record<string, unknown>;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientIntakeInvitationAttempt {
  id: number;
  projectId: number;
  recipient: string;
  status: "pending" | "sent" | "failed";
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ProjectDocument {
  id: number;
  projectId: number;
  name: string;
  type: string;
  category: string;
  displayCategory: string | null;
  required: boolean;
  description: string | null;
  fileUrl: string | null;
  uploadedAt: string | null;
  createdAt: string;
  signatureStatus?: string | null;
  signatureDeliveryMode?: "portal" | "whatsapp" | null;
  signatureApplicable?: boolean | null;
  signatureOriginalObjectPath?: string | null;
  signatureResubmissionObjectPath?: string | null;
  clicksignEnvelopeId?: string | null;
}

/** Uma pessoa que indicou, com todos os negócios que ela trouxe. */
export interface Indicacao {
  nome: string;
  telefone: string | null;
  total: number;
  valorTotal: number;
  projetos: Array<{
    id: number;
    clientName: string;
    valorProjeto: number | null;
    stage: StageId;
    indicadoPor: string | null;
    indicadoPorTelefone: string | null;
    createdAt: string;
  }>;
}

export interface TeamMember {
  id: number;
  accountId: number;
  name: string;
  documento: string | null;
  photoUrl: string | null;
  docUrl: string | null;
  createdAt: string;
}

export type QualificationStatus = "valida" | "vencendo" | "vencida" | "sem_validade";

export interface TeamQualification {
  id: number;
  accountId: number;
  memberId: number | null;
  type: string;
  customName: string | null;
  number: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  fileUrl: string | null;
  fileName: string | null;
  status: QualificationStatus;
}

export interface QualificationSummary {
  missingRequired: string[];
  expired: number;
  expiring: number;
}

export interface TeamScorecard {
  accountId: number;
  servicesExecuted: number;
  ratedServices: number;
  averageQuality: number | null;
  servicesWithReturn: number | null;
  openPendencies: number;
  openServices: number;
}

export interface ServiceQualityRating {
  id: number;
  serviceId: number;
  rating: number;
  notes: string | null;
}

export interface InstallerAccount {
  bankDetails: string | null;
  contactEmail: string | null;
  whatsappGroupJid: string | null;
  whatsappGroupName: string | null;
  id: number;
  name: string;
  email: string;
  teamName: string;
  razaoSocial: string | null;
  cnpj: string | null;
  responsavelNome: string | null;
  responsavelTelefone: string | null;
  pixKey: string | null;
  formaPagamento: string | null;
  createdAt: string;
  members: TeamMember[];
  qualifications: TeamQualification[];
  qualificationSummary: QualificationSummary;
}

// ─── Fornecedores e compras ───────────────────────────────────────────────────

export const SUPPLIER_TIPOS = ["equipamentos", "materiais"] as const;
export type SupplierTipo = (typeof SUPPLIER_TIPOS)[number];

export const SUPPLIER_TIPO_LABELS: Record<SupplierTipo, string> = {
  equipamentos: "Equipamentos (capex)",
  materiais: "Outros materiais",
};

export interface Supplier {
  id: number;
  name: string;
  tipo: SupplierTipo;
  contatoNome: string | null;
  telefone: string | null;
  email: string | null;
  platformUrl: string | null;
  platformLogin: string | null;
  platformPassword: string | null;
  observacoes: string | null;
  createdAt: string;
}

export const PURCHASE_STATUS = ["cotacao", "comprada", "logistica_programada", "recebida"] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUS)[number];

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  cotacao: "Cotação",
  comprada: "Comprada",
  logistica_programada: "Logística programada",
  recebida: "Recebida",
};

export interface Purchase {
  id: number;
  projectId: number;
  supplierId: number;
  supplierName: string;
  categoria: SupplierTipo;
  descricao: string;
  status: PurchaseStatus;
  valorCotacao: number | null;
  valor: number | null;
  dataCompra: string | null;
  numeroNfe: string | null;
  formaPagamento: string | null;
  transportadora: string | null;
  codigoRastreio: string | null;
  previsaoEntrega: string | null;
  dataRecebimento: string | null;
  recebidoPor: string | null;
  observacoes: string | null;
  supplierNotifiedAt: string | null;
  supplierQuoteRequestedAt: string | null;
  invoiceDocument?: { id: number; name: string; fileUrl: string | null; uploadedAt: string | null } | null;
  serviceId: number | null;
  entregaTipo: "entrega" | "retirada";
  createdAt: string;
}

export interface MaterialChainStep {
  key: string;
  label: string;
  done: boolean;
}

export interface MaterialChain {
  executionServiceId: number | null;
  visitServiceIds: number[];
  items: { id: number; descricao: string; quantidade: number; unidade: string }[];
  ownItems: { id: number; descricao: string; quantidade: number; unidade: string }[];
  listaTravada: boolean;
  purchases: Purchase[];
  steps: MaterialChainStep[];
  liberado: boolean;
  motivo: string | null;
}

// ─── Financeiro do projeto ────────────────────────────────────────────────────

export const PAYMENT_PLAN_TYPES = ["avista", "cartao", "parcelado_solo", "entrada_entrega"] as const;
export type PaymentPlanType = (typeof PAYMENT_PLAN_TYPES)[number];

export const PAYMENT_PLAN_LABELS: Record<PaymentPlanType, string> = {
  avista: "À vista",
  cartao: "Cartão de crédito",
  parcelado_solo: "Parcelado com a Solo",
  entrada_entrega: "Entrada + entrega",
};

export interface ProjectPayment {
  id: number;
  projectId: number;
  installmentNumber: number;
  amount: number;
  dueDate: string;
  paidDate: string | null;
  status: "pending" | "paid" | "overdue";
  description: string | null;
  createdAt: string;
}

export interface FinanceSummaryInstallment {
  id: number;
  projectId: number;
  clientName: string;
  installmentNumber: number;
  amount: number;
  dueDate: string;
  description: string | null;
  status: "pending" | "paid" | "overdue";
  overdue: boolean;
}

export interface FinanceSummary {
  totals: {
    receitaBruta: number;
    custos: number;
    receitaLiquida: number;
    recebido: number;
    aReceber: number;
    atrasado: number;
  };
  projectCount: number;
  openInstallments: FinanceSummaryInstallment[];
}

export interface Technician {
  formaPagamento: string | null;
  pixKey: string | null;
  bankDetails: string | null;
  contactEmail: string | null;
  whatsappGroupJid: string | null;
  whatsappGroupName: string | null;
  id: number;
  name: string;
  email: string;
  /** Necessário para entrar no grupo de WhatsApp da homologação. */
  phone: string | null;
  createdAt: string;
}

export type ChecklistItemKind = "check" | "form" | "service" | "client_notify";

export interface ChecklistFieldDef {
  key: string;
  label: string;
  type: "text" | "date" | "select" | "currency" | "phone";
  options?: readonly string[];
}

// Field definitions per checklist group slug (mirrors lib/db/src/schema/pipeline.ts).
// Used to render the structured form when a "form" item is filled in.
export const CHECKLIST_FIELD_DEFS: Record<string, ChecklistFieldDef[]> = {
  onboarding_lista_materiais: [
    { key: "listaMateriais", label: "Lista de materiais", type: "text" },
    { key: "observacoes", label: "Observações", type: "text" },
  ],
  planejamento_de_execucao_recebimento_de_material: [
    { key: "dataRecebimento", label: "Data de recebimento", type: "date" },
    { key: "recebidoPor", label: "Recebido por", type: "text" },
  ],
  projeto_tecnico_elaboracao: [
    { key: "responsavelTecnico", label: "Responsável técnico", type: "text" },
    { key: "dataPrevistaConclusao", label: "Data prevista de conclusão", type: "date" },
  ],
  homologacao_envio_a_concessionaria: [
    { key: "numeroProtocolo", label: "Número do protocolo", type: "text" },
    { key: "dataEnvio", label: "Data de envio", type: "date" },
    { key: "concessionaria", label: "Concessionária", type: "text" },
  ],
  homologacao_aprovacao_e_registro: [
    { key: "dataAprovacao", label: "Data da aprovação", type: "date" },
    { key: "numeroRegistro", label: "Número de registro", type: "text" },
  ],
  // compras_* groups were retired with the supply track (procurement module).
  planejamento_de_execucao_logistica_de_materiais: [
    { key: "localArmazenamento", label: "Local de armazenamento", type: "text" },
    { key: "dataDisponibilidade", label: "Materiais disponíveis em", type: "date" },
  ],
  pausado_gestao_da_pausa: [
    { key: "motivoPausa", label: "Motivo da pausa", type: "text" },
    { key: "previsaoRetomada", label: "Previsão de retomada", type: "date" },
  ],
};

export interface ChecklistItem {
  origem?: string;
  id: number;
  projectId: number;
  stage: StageId;
  checklistSlug: string;
  label: string;
  kind: ChecklistItemKind;
  metadata: Record<string, unknown> | null;
  done: boolean;
  doneBy: string | null;
  doneAt: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface ServiceFileItem {
  id: number;
  serviceId: number;
  kind: string;
  name: string | null;
  url: string;
  createdAt: string;
}

export interface ServiceItem {
  id: number;
  execucaoServicoId: number | null;
  projectId: number | null;
  name: string;
  tipoServico: string | null;
  valorServico: number | null;
  status: string;
  statusPagamento: string;
  pagamentoRealizado: boolean;
  dataExecucao: string | null;
  dataInicio: string | null;
  dataTermino: string | null;
  equipeExecucao: string | null;
  endereco: string | null;
  responsavelEmail: string | null;
  observacoes: string | null;
  valorProposto: number | null;
  valorFechado: number | null;
  custoLogistica: number | null;
  outrosCustos: number | null;
  formaPagamento: string | null;
  pixConta: string | null;
  bankDetails: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  comprovanteUrl: string | null;
  contratoUrl: string | null;
  contratoStatus: string;
  contratoAceitoEm: string | null;
  contratoAceitoPor: string | null;
  propostaEquipe: string | null;
  propostaEquipeContaId: number | null;
  propostaStatus: "rascunho" | "enviada" | "aceita" | "ajuste_data_solicitado" | "recusada" | "assinada" | null;
  propostaEscopo: string | null;
  propostaValor: number | null;
  propostaFormaPagamento: string | null;
  propostaCondicoesPagamento: string | null;
  propostaDataSolicitada: string | null;
  propostaEnviadaEm: string | null;
  propostaRespondidaEm: string | null;
  propostaRespondidaPor: string | null;
  contratoTermos: string | null;
  contratoConteudo: string | null;
  contratoVersao: number | null;
  contratoTemplateCode: string | null;
  contratoTemplateVersao: number | null;
  contratoAssinadoEm: string | null;
  contratoAssinadoPor: string | null;
  contratoAssinadoCpf: string | null;
  contratoAssinadoContaId: number | null;
  escalacaoStatus: 'pendente' | 'aprovada' | 'recusada' | null;
  escalacaoEnviadaPor: string | null;
  escalacaoEnviadaEm: string | null;
  escalacaoDecididaPor: string | null;
  escalacaoDecididaEm: string | null;
  createdAt: string;
  updatedAt: string;
  files: ServiceFileItem[];
  members?: TeamMember[];
}

export interface ProjectDetail {
  project: InternalProject;
  checklist: ChecklistItem[];
  services: ServiceItem[];
  supply: SupplySummary;
  acoesCumpridas?: ChecklistAcao[];
  documents?: ProjectDocument[];
  clientIntake?: ClientIntakeSubmission | null;
  clientIntakeInvitationAttempts?: ClientIntakeInvitationAttempt[];
  clientIntakeRetryableRecipients?: string[];
}

// --- Fetch helper ---

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = await res.json();
      if (data?.message) message = data.message;
    } catch {
      // keep statusText
    }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T = void>(path: string) => request<T>("DELETE", path),
};

export const formatBRL = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "—"
    : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ─── Clientes, usinas e estoque (Sprint 1.2) ─────────────────────────────────

export interface Client {
  id: number;
  name: string;
  phone: string | null;
  phoneNormalized: string | null;
  email: string | null;
  cpfCnpj: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  origem: string;
  canalCaptacao: string | null;
  observacoes: string | null;
  createdAt: string;
  projectCount?: number;
}

export interface Plant {
  id: number;
  projectId: number | null;
  clientId: number | null;
  name: string | null;
  tipoUsina: string | null;
  status: string | null;
  concessionaria: string | null;
  enderecoInstalacao: string | null;
  city: string | null;
  state: string | null;
  potenciaInstaladaKwp: number | null;
  areaConstruidaM2: number | null;
  geracaoEstimadaKwh: number | null;
  receitaEstimada: number | null;
  consumoMedioMensal: number | null;
  dataInicio: string | null;
  dataAtivacao: string | null;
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
  tipoMonitoramento: string | null;
  monitoramentoUrl: string | null;
  monitoramentoLoginSolo: string | null;
  monitoramentoSenhaSolo: string | null;
  monitoramentoLoginCliente: string | null;
  monitoramentoSenhaCliente: string | null;
  monitoramentoIntegradoSolo: boolean;
  plantaCriadaNoMonitoramento: boolean;
  plantaCriadaNoSoloApp: boolean;
  driveUrl: string | null;
  observacoes: string | null;
  // Sprint 9 — envio ao Solo App (a senha Enel nunca vem; só enelPasswordSet)
  soloappPlantId: string | null;
  enelInstallationNumber: string | null;
  enelLogin: string | null;
  enelPasswordSet: boolean;
  soloappSyncedAt: string | null;
  soloappSyncError: string | null;
}

export type MatchStatus = "sugerido" | "confirmado" | "sem_cliente" | "ignorado";

export interface ProviderPlantMatch {
  id: number;
  provider: string;
  providerPlantId: string;
  providerName: string | null;
  kwp: number | null;
  city: string | null;
  lastDataAt: string | null;
  soloappLinkedClientId: string | null;
  suggestedPlantId: number | null;
  suggestionScore: number | null;
  suggestionReason: string | null;
  status: MatchStatus;
  plantId: number | null;
}

export interface MigracaoPlant {
  plant: Plant;
  client: Client;
  inverters: number;
  bloqueantes: string[];
  pendentes: string[];
}

export interface MigracaoData {
  matches: ProviderPlantMatch[];
  plants: MigracaoPlant[];
}

export interface SoloAppImportResult {
  clientId: string;
  clientCreated: boolean;
  plantId: string;
  inverterIds: string[];
  faturapi: "connected" | "credentials_updated" | "already_connected" | "skipped" | "error";
  faturapiError?: string;
  backfill: Record<string, "queued" | "unsupported">;
}

export interface ClientDetail {
  client: Client;
  projects: InternalProject[];
  plants: Plant[];
}

export const STOCK_CATEGORIAS = [
  "modulo",
  "inversor",
  "estrutura",
  "cabo",
  "protecao",
  "ferramenta",
  "outro",
] as const;
export type StockCategoria = (typeof STOCK_CATEGORIAS)[number];

export const STOCK_CATEGORIA_LABELS: Record<StockCategoria, string> = {
  modulo: "Módulo",
  inversor: "Inversor",
  estrutura: "Estrutura",
  cabo: "Cabo",
  protecao: "Proteção",
  ferramenta: "Ferramenta",
  outro: "Outro",
};

export interface StockItem {
  id: number;
  sku: string | null;
  name: string;
  categoria: string;
  unidade: string;
  quantidade: number;
  custoUnitario: number | null;
  estoqueMinimo: number | null;
  supplierId: number | null;
  localizacao: string | null;
  observacoes: string | null;
}

/** (85) 9 8888-7777 a partir de 85988887777 — só para exibição. */
export function formatPhone(raw: string | null | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return raw ?? "—";
}

// ─── Itens-ação do checklist (Sprint 2) ──────────────────────────────────────
// Espelha lib/db/src/schema/pipeline.ts. Item-ação não é caixinha: é cumprido
// quando a ação real acontece, e o cumprimento vem derivado do backend.

export type ChecklistAcao =
  | "atribuir_tecnico_homologacao"
  | "protocolo_concessionaria"
  | "anexar_documentos_cliente"
  | "registrar_compra"
  | "receber_material"
  | "criar_servico_instalacao"
  | "concluir_servico_instalacao"
  | "agendar_com_cliente"
  | "cadastrar_usina"
  | "liberar_monitoramento"
  | "registrar_pagamento"
  | "criar_grupo_whatsapp";

export interface ChecklistActionItem {
  label: string;
  acao: ChecklistAcao;
  atalho: { tipo: "rota" | "aba"; destino: string };
}

export const ACAO_CTA: Record<ChecklistAcao, string> = {
  atribuir_tecnico_homologacao: "Atribuir técnico",
  protocolo_concessionaria: "Registrar protocolo",
  anexar_documentos_cliente: "Anexar documentos",
  registrar_compra: "Registrar compra",
  receber_material: "Dar baixa no material",
  criar_servico_instalacao: "Criar serviço",
  concluir_servico_instalacao: "Concluir serviço",
  agendar_com_cliente: "Agendar",
  cadastrar_usina: "Cadastrar usina",
  liberar_monitoramento: "Liberar monitoramento",
  registrar_pagamento: "Registrar pagamento",
  criar_grupo_whatsapp: "Criar grupo",
};

export const CHECKLIST_ACTION_ITEMS: Record<string, ChecklistActionItem[]> = {
  onboarding_documentacao_do_cliente: [
    { label: "Receber documentos do cliente", acao: "anexar_documentos_cliente", atalho: { tipo: "aba", destino: "documentos" } },
  ],
  onboarding_boas_vindas: [
    { label: "Criar o grupo de WhatsApp com o cliente", acao: "criar_grupo_whatsapp", atalho: { tipo: "aba", destino: "whatsapp" } },
  ],
  onboarding_financeiro: [
    { label: "Registrar o pagamento / entrada", acao: "registrar_pagamento", atalho: { tipo: "aba", destino: "financeiro" } },
  ],
  homologacao_envio_a_concessionaria: [
    { label: "Atribuir técnico de homologação", acao: "atribuir_tecnico_homologacao", atalho: { tipo: "aba", destino: "homologacao" } },
    { label: "Registrar protocolo na concessionária", acao: "protocolo_concessionaria", atalho: { tipo: "aba", destino: "homologacao" } },
  ],
  planejamento_de_execucao_logistica_de_materiais: [
    { label: "Registrar a compra dos equipamentos", acao: "registrar_compra", atalho: { tipo: "aba", destino: "compras" } },
  ],
  planejamento_de_execucao_recebimento_de_material: [
    { label: "Confirmar recebimento do material", acao: "receber_material", atalho: { tipo: "aba", destino: "compras" } },
  ],
  planejamento_de_execucao_designacao_de_equipe: [
    { label: "Criar o serviço de instalação", acao: "criar_servico_instalacao", atalho: { tipo: "rota", destino: "/interno/servicos" } },
  ],
  planejamento_de_execucao_agendamento_com_cliente: [
    { label: "Agendar a instalação com o cliente", acao: "agendar_com_cliente", atalho: { tipo: "aba", destino: "agendamento" } },
  ],
  execucao_instalacao_dos_equipamentos: [
    { label: "Concluir o serviço de instalação", acao: "concluir_servico_instalacao", atalho: { tipo: "rota", destino: "/interno/servicos" } },
  ],
  ativacao_configuracao_do_monitoramento: [
    { label: "Cadastrar a ficha da usina", acao: "cadastrar_usina", atalho: { tipo: "aba", destino: "usina" } },
    { label: "Liberar o monitoramento para o cliente", acao: "liberar_monitoramento", atalho: { tipo: "aba", destino: "usina" } },
  ],
};

export const acoesFor = (slug: string): ChecklistActionItem[] =>
  CHECKLIST_ACTION_ITEMS[slug] ?? [];

// ─── Notificação por WhatsApp (Sprint 3) ─────────────────────────────────────
// O catálogo de templates NÃO é espelhado aqui: vem de
// GET /internal/whatsapp/templates. São 43 mensagens — duas cópias divergiriam.

export interface TemplateVar {
  key: string;
  label: string;
  auto?: string;
  multiline?: boolean;
}

export interface NotificationTemplate {
  code: string;
  categoria: string;
  nome: string;
  quandoUsar: string;
  publico: "cliente" | "equipe";
  vars: TemplateVar[];
  body: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  actions?: TemplateAction[];
}

export interface TemplateAction {
  kind: "reply" | "link";
  label: string;
  value: string;
}

export interface TemplateCatalog {
  categorias: string[];
  templates: NotificationTemplate[];
}

export type WhatsappGroupKind = "cliente" | "instalacao" | "homologacao";

export interface WhatsappDestino {
  id: string;
  tipo: "grupo" | "privado";
  kind: WhatsappGroupKind;
  label: string;
  jid: string | null;
  detalhe: string;
  podeCriar: boolean;
}

export interface WhatsappContexto {
  configurado: boolean;
  projeto: { id: number; clientName: string; clientPhone: string | null; potencia: number | null };
  contexto: Record<string, string>;
  destinos: WhatsappDestino[];
}

export interface WhatsappSend {
  id: number;
  projectId: number | null;
  templateCode: string | null;
  targetType: "grupo" | "privado";
  targetKind: WhatsappGroupKind;
  targetJid: string;
  targetLabel: string | null;
  body: string;
  attachmentUrl: string | null;
  attachmentName: string | null;
  actions: TemplateAction[];
  status: "enviado" | "falhou";
  error: string | null;
  sentBy: string | null;
  createdAt: string;
}

export interface WhatsappGroup {
  id: number;
  projectId: number;
  kind: WhatsappGroupKind;
  jid: string;
  subject: string;
  subjectFull: string | null;
  inviteUrl: string | null;
  createdAt: string;
}

/** Grupo que já existe no WhatsApp da Solo, candidato a ser vinculado. */
export interface GrupoDisponivel {
  jid: string;
  subject: string;
  size: number;
  vinculadoA: { projectId: number; kind: WhatsappGroupKind } | null;
  /** 0–1: parecença com o nome do cliente do projeto consultado. */
  score?: number;
}

export interface GruposDisponiveis {
  grupos: GrupoDisponivel[];
  clientName: string | null;
}

/** Troca {{chave}} pelos valores; buraco vira [chave], bem visível no preview. */
export function renderTemplate(
  body: string,
  values: Record<string, string | undefined>,
): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const v = values[key];
    return v != null && v.trim() !== "" ? v.trim() : `[${key}]`;
  });
}

// ─── Biblioteca editável de templates ─────────────────────────────────────────

/** Chaves que vêm do projeto e não viram campo do formulário. */
export const CHAVES_DE_CONTEXTO = new Set(["concessionaria"]);

/**
 * Variáveis de um template saem do próprio corpo. Espelha extrairChaves() do
 * servidor — o editor precisa reagir enquanto se digita, sem ida ao servidor.
 */
export function extrairChavesDoCorpo(body: string): string[] {
  const achadas = [...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  return [...new Set(achadas)].filter((k) => !CHAVES_DE_CONTEXTO.has(k));
}

export interface TemplateRow {
  id: number;
  code: string;
  categoria: string;
  nome: string;
  quandoUsar: string;
  publico: string;
  vars: TemplateVar[];
  body: string;
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentMimeType: string | null;
  actions: TemplateAction[];
  ativo: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutoFillOption {
  value: string;
  label: string;
}

export interface TemplateAdminPayload {
  categorias: string[];
  autoFills: AutoFillOption[];
  templates: TemplateRow[];
}

// ─── Retornos de serviço ─────────────────────────────────────────────────────

export type ReturnStatus = "aberto" | "agendado" | "concluido" | "cancelado";

export interface ServiceReturnItem {
  id: number;
  serviceId: number;
  projectId: number | null;
  accountId: number | null;
  teamName: string | null;
  serviceName: string | null;
  tipoServico: string | null;
  endereco: string | null;
  reason: string;
  description: string | null;
  status: ReturnStatus;
  scheduledAt: string | null;
  openedBy: string;
  resolutionNote: string | null;
  closedAt: string | null;
  closedBy: string | null;
  createdAt: string;
  photos: { id: number; name: string | null; url: string }[];
}
