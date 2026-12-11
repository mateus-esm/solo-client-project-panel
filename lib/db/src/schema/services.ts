import { pgTable, serial, integer, text, real, boolean, timestamp, jsonb, date } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// Mirrors the Jestor "Serviços / Contratos" table.
export const servicesTable = pgTable("services", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id"),
  name: text("name").notNull(),
  tipoServico: text("tipo_servico"),
  valorServico: real("valor_servico"),
  status: text("status").notNull().default("Agendado"),
  statusPagamento: text("status_pagamento").notNull().default("Pendente"),
  pagamentoRealizado: boolean("pagamento_realizado").notNull().default(false),
  dataExecucao: timestamp("data_execucao"),
  dataInicio: timestamp("data_inicio"),
  dataTermino: timestamp("data_termino"),
  equipeExecucao: text("equipe_execucao"),
  endereco: text("endereco"),
  responsavelEmail: text("responsavel_email"),
  observacoes: text("observacoes"),
  checklistData: jsonb("checklist_data")
    .$type<Record<string, { done: boolean; notes?: string }>>()
    .notNull()
    .default({}),
  // Financeiro do serviço
  valorProposto: real("valor_proposto"),
  valorFechado: real("valor_fechado"),
  custoLogistica: real("custo_logistica"),
  outrosCustos: real("outros_custos"),
  formaPagamento: text("forma_pagamento"),
  pixConta: text("pix_conta"),
  bankDetails: text("bank_details"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  comprovanteUrl: text("comprovante_url"),
  // Service-team proposal and in-app contract signature lifecycle.
  propostaEquipe: text("proposta_equipe"),
  propostaEquipeContaId: integer("proposta_equipe_conta_id"),
  propostaStatus: text("proposta_status").notNull().default("rascunho"), // rascunho | enviada | aceita | recusada | assinada
  propostaEscopo: text("proposta_escopo"),
  propostaValor: real("proposta_valor"),
  propostaFormaPagamento: text("proposta_forma_pagamento"),
  propostaCondicoesPagamento: text("proposta_condicoes_pagamento"),
  propostaDataSolicitada: date("proposta_data_solicitada", { mode: "string" }),
  propostaEnviadaEm: timestamp("proposta_enviada_em"),
  propostaRespondidaEm: timestamp("proposta_respondida_em"),
  propostaRespondidaPor: text("proposta_respondida_por"),
  contratoTermos: text("contrato_termos"),
  contratoConteudo: text("contrato_conteudo"),
  contratoVersao: integer("contrato_versao"),
  contratoTemplateCode: text("contrato_template_code"),
  contratoTemplateVersao: integer("contrato_template_versao"),
  contratoAssinadoEm: timestamp("contrato_assinado_em"),
  contratoAssinadoPor: text("contrato_assinado_por"),
  contratoAssinadoCpf: text("contrato_assinado_cpf"),
  contratoAssinadoContaId: integer("contrato_assinado_conta_id"),
  // Contrato de prestação de serviço
  contratoUrl: text("contrato_url"),
  contratoStatus: text("contrato_status").notNull().default("pendente"), // pendente | enviado | aceito
  contratoAceitoEm: timestamp("contrato_aceito_em"),
  contratoAceitoPor: text("contrato_aceito_por"),
  // Escalação de equipe proposta pelo instalador (aprovação do admin)
  escalacaoStatus: text("escalacao_status"), // null | pendente | aprovada | recusada
  escalacaoEnviadaPor: text("escalacao_enviada_por"),
  escalacaoEnviadaEm: timestamp("escalacao_enviada_em"),
  escalacaoDecididaPor: text("escalacao_decidida_por"),
  escalacaoDecididaEm: timestamp("escalacao_decidida_em"),
  /** Visita Técnica: serviço de execução que esta visita libera (mesmo projeto). */
  execucaoServicoId: integer("execucao_servico_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertServiceSchema = createInsertSchema(servicesTable)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    dataExecucao: z.coerce.date().nullish(),
    dataInicio: z.coerce.date().nullish(),
    dataTermino: z.coerce.date().nullish(),
    contratoAceitoEm: z.coerce.date().nullish(),
  });
export type InsertService = z.infer<typeof insertServiceSchema>;
export type Service = typeof servicesTable.$inferSelect;

// Hour-1 file handling: URL references (Drive etc.). Object storage upload is a follow-up.
export const serviceFilesTable = pgTable("service_files", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull(),
  kind: text("kind").notNull().default("imagens_documentacao"), // contrato_escopo | imagens_documentacao
  name: text("name"),
  url: text("url").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertServiceFileSchema = createInsertSchema(serviceFilesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertServiceFile = z.infer<typeof insertServiceFileSchema>;
export type ServiceFile = typeof serviceFilesTable.$inferSelect;

// ─── Execução ao vivo: sessões de trabalho e RDO ─────────────────────────────
// Uma sessão = um dia de trabalho (início → fim do dia ou conclusão). Um serviço
// de vários dias tem várias sessões; cada sessão encerrada tem um RDO.
export const SESSION_END_KINDS = ["dia", "final"] as const;
export type SessionEndKind = (typeof SESSION_END_KINDS)[number];

/** Resultado do aviso ao grupo do WhatsApp: visível, nunca silencioso. */
export interface NotifyResult {
  status: "enviado" | "falhou";
  error?: string | null;
  at: string;
}

export const serviceWorkSessionsTable = pgTable("service_work_sessions", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull(),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  startedBy: text("started_by").notNull(),
  startedByAccountId: integer("started_by_account_id"),
  /** Nomes de quem estava no local ao iniciar (membros da escalação ou a equipe). */
  teamOnSite: jsonb("team_on_site").$type<string[]>().notNull().default([]),
  endedAt: timestamp("ended_at"),
  endedBy: text("ended_by"),
  endKind: text("end_kind"), // dia | final
  startNotify: jsonb("start_notify").$type<NotifyResult>(),
  endNotify: jsonb("end_notify").$type<NotifyResult>(),
  /** Dia (YYYY-MM-DD, America/Sao_Paulo) em que o lembrete das 17:30 já saiu. */
  reminderDate: text("reminder_date"),
  reminderNotify: jsonb("reminder_notify").$type<NotifyResult>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ServiceWorkSession = typeof serviceWorkSessionsTable.$inferSelect;

export const serviceDailyReportsTable = pgTable("service_daily_reports", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull(),
  sessionId: integer("session_id").notNull().unique(),
  /** Dia do trabalho (YYYY-MM-DD, America/Sao_Paulo). */
  reportDate: text("report_date").notNull(),
  // Pontos objetivos
  modulesInstalled: integer("modules_installed"),
  stringsDone: integer("strings_done"),
  hoursWorked: real("hours_worked").notNull(),
  headcount: integer("headcount").notNull(),
  progressPercent: integer("progress_percent").notNull(),
  // Pontos qualitativos
  occurrences: text("occurrences"),
  difficulties: text("difficulties"),
  weather: text("weather").notNull(),
  safety: text("safety").notNull(),
  nextSteps: text("next_steps"),
  submittedBy: text("submitted_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ServiceDailyReport = typeof serviceDailyReportsTable.$inferSelect;

// ─── Levantamento de materiais da Visita Técnica ─────────────────────────────
// Itens vinculados à visita; a lista alimenta cotação → compra → entrega do
// serviço de execução ligado. Nunca contém custos nem fornecedor.
export const serviceMaterialItemsTable = pgTable("service_material_items", {
  id: serial("id").primaryKey(),
  visitServiceId: integer("visit_service_id").notNull(),
  descricao: text("descricao").notNull(),
  quantidade: real("quantidade").notNull(),
  unidade: text("unidade").notNull().default("un"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ServiceMaterialItem = typeof serviceMaterialItemsTable.$inferSelect;
