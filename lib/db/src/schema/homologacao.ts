import { pgTable, serial, text, integer, real, timestamp, boolean, jsonb, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export {
  HOMOLOGACAO_KANBAN_LABELS,
  HOMOLOGACAO_KANBAN_MAIN_STAGES,
  HOMOLOGACAO_KANBAN_SIDE_STAGES,
  HOMOLOGACAO_KANBAN_STAGES,
  type HomologacaoKanbanMainStage,
  type HomologacaoKanbanStage,
} from "./homologacao-workflow";

export const homologacaoTechniciansTable = pgTable("homologacao_technicians", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  // Entra no grupo de WhatsApp do processo quando atribuído ao projeto.
  phone: text("phone"),
  formaPagamento: text("forma_pagamento"),
  pixKey: text("pix_key"),
  bankDetails: text("bank_details"),
  contactEmail: text("contact_email"),
  whatsappGroupJid: text("whatsapp_group_jid"),
  whatsappGroupName: text("whatsapp_group_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertHomologacaoTechnicianSchema = createInsertSchema(
  homologacaoTechniciansTable
).omit({ id: true, createdAt: true });
export type InsertHomologacaoTechnician = z.infer<
  typeof insertHomologacaoTechnicianSchema
>;
export type HomologacaoTechnician =
  typeof homologacaoTechniciansTable.$inferSelect;

// Per-project contract offer/signature for the assigned homologation technician.
// Keep this separate from installer service contracts: they have different owners.
export const homologacaoProjectContractsTable = pgTable("homologacao_project_contracts", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  technicianId: integer("technician_id").notNull(),
  status: text("status").notNull().default("pending"), // pending | signed
  content: text("content").notNull(),
  contractVersion: integer("contract_version").notNull().default(1),
  templateCode: text("template_code"),
  templateVersion: integer("template_version"),
  signerName: text("signer_name"),
  signerCpf: text("signer_cpf"),
  signedAt: timestamp("signed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("homologacao_project_contracts_project_technician_idx").on(
    table.projectId,
    table.technicianId,
    table.id,
  ),
]);

// Per-project ficha do processo Enel — editable by the assigned technician and by admins.
export const homologacaoProcessosTable = pgTable("homologacao_processos", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().unique(),
  kanbanStage: text("kanban_stage").notNull().default("projeto_eletrico"),
  ucNumero: text("uc_numero"),
  numeroSolicitacao: text("numero_solicitacao"),
  // Last status read from a trusted Enel email; kept separate from the internal kanban.
  enelStatus: text("enel_status"),
  enelStatusUpdatedAt: timestamp("enel_status_updated_at"),
  linksEnel: text("links_enel"),
  emailAcompanhamento: text("email_acompanhamento"),
  // Map kanbanStage -> expected date (YYYY-MM-DD), updated as the process evolves.
  datasPrevistas: jsonb("datas_previstas").$type<Record<string, string>>().default({}),
  previousKanbanStage: text("previous_kanban_stage"),
  dataEnvio: text("data_envio"),
  dataAprovacao: text("data_aprovacao"),
  vistoriaSolicitadaAt: timestamp("vistoria_solicitada_at"),
  dataVistoria: text("data_vistoria"),
  dataAtivacao: text("data_ativacao"),
  montagemConcluidaAt: timestamp("montagem_concluida_at"),
  pagamentoLiberadoAt: timestamp("pagamento_liberado_at"),
  pagamentoAvisoEnviadoAt: timestamp("pagamento_aviso_enviado_at"),
  pagamentoStatus: text("pagamento_status").notNull().default("pendente"),
  comprovanteObjectPath: text("comprovante_object_path"),
  comprovanteFilename: text("comprovante_filename"),
  pagamentoEfetivadoAt: timestamp("pagamento_efetivado_at"),
  pagamentoConfirmadoAt: timestamp("pagamento_confirmado_at"),
  pagamentoContestacao: text("pagamento_contestacao"),
  aprovacaoAvisoEnviadoAt: timestamp("aprovacao_aviso_enviado_at"),
  artPaga: boolean("art_paga").notNull().default(false),
  artNfUrl: text("art_nf_url"),
  artNfObjectPath: text("art_nf_object_path"),
  missingDetailsReminderTechnicianId: integer("missing_details_reminder_technician_id"),
  missingDetailsReminderLastAttemptAt: timestamp("missing_details_reminder_last_attempt_at"),
  missingDetailsReminderLastSentAt: timestamp("missing_details_reminder_last_sent_at"),
  missingDetailsReminderNextAt: timestamp("missing_details_reminder_next_at"),
  missingDetailsReminderWaitingForWindow: boolean("missing_details_reminder_waiting_for_window").notNull().default(false),
  missingDetailsReminderLastStatus: text("missing_details_reminder_last_status"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertHomologacaoProcessoSchema = createInsertSchema(
  homologacaoProcessosTable
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertHomologacaoProcesso = z.infer<typeof insertHomologacaoProcessoSchema>;
export type HomologacaoProcesso = typeof homologacaoProcessosTable.$inferSelect;

export const homologacaoExtraServicesTable = pgTable("homologacao_extra_services", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  type: text("type").notNull(),
  serviceDate: text("service_date").notNull(),
  amount: real("amount").notNull(),
  status: text("status").notNull().default("pendente"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_homologacao_extra_services_project").on(table.projectId, table.createdAt),
]);

export const insertHomologacaoExtraServiceSchema = createInsertSchema(
  homologacaoExtraServicesTable,
).omit({ id: true, createdAt: true });
export type InsertHomologacaoExtraService = z.infer<typeof insertHomologacaoExtraServiceSchema>;
export type HomologacaoExtraService = typeof homologacaoExtraServicesTable.$inferSelect;

export const homologacaoStageHistoryTable = pgTable("homologacao_stage_history", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  fromStage: text("from_stage"),
  toStage: text("to_stage").notNull(),
  actorType: text("actor_type").notNull(),
  actorLabel: text("actor_label").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_homologacao_stage_history_project").on(table.projectId, table.createdAt),
]);

export const homologacaoGmailSettingsTable = pgTable("homologacao_gmail_settings", {
  id: integer("id").primaryKey().default(1),
  connectedEmail: text("connected_email"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  refreshTokenIv: text("refresh_token_iv"),
  refreshTokenTag: text("refresh_token_tag"),
  senderAddress: text("sender_address").notNull().default("portaldageracaodistribuida@enel.com"),
  syncEnabled: boolean("sync_enabled").notNull().default(true),
  lastSyncAt: timestamp("last_sync_at"),
  lastSyncStatus: text("last_sync_status").notNull().default("not_connected"),
  lastSyncError: text("last_sync_error"),
  oauthStateHash: text("oauth_state_hash"),
  oauthStateExpiresAt: timestamp("oauth_state_expires_at"),
  syncLeaseUntil: timestamp("sync_lease_until"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const homologacaoGmailEventsTable = pgTable("homologacao_gmail_events", {
  id: serial("id").primaryKey(),
  gmailMessageId: text("gmail_message_id").notNull().unique(),
  threadId: text("thread_id"),
  sender: text("sender").notNull(),
  subject: text("subject"),
  receivedAt: timestamp("received_at"),
  requestNumber: text("request_number"),
  projectId: integer("project_id"),
  detectedStatus: text("detected_status"),
  previousStatus: text("previous_status"),
  outcome: text("outcome").notNull().default("needs_review"),
  reviewReason: text("review_reason"),
  notificationStatus: text("notification_status").notNull().default("not_sent"),
  notifiedAt: timestamp("notified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_homologacao_gmail_events_created").on(table.createdAt),
  index("IDX_homologacao_gmail_events_outcome").on(table.outcome, table.createdAt),
]);

export const homologacaoReminderSettingsTable = pgTable("homologacao_reminder_settings", {
  id: integer("id").primaryKey().default(1),
  intervalHours: integer("interval_hours").notNull().default(24),
  startTime: text("start_time").notNull().default("09:00"),
  endTime: text("end_time").notNull().default("17:00"),
  timeZone: text("time_zone").notNull().default("America/Sao_Paulo"),
  allowedDays: integer("allowed_days").array().notNull().default([1, 2, 3, 4, 5]),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const homologacaoSessionsTable = pgTable("homologacao_sessions", {
  id: serial("id").primaryKey(),
  technicianId: integer("technician_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
