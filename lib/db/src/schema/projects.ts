import { pgTable, serial, text, integer, real, timestamp, boolean, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const SectionVisibilitySchema = z.object({
  payments: z.boolean().default(true),
  scheduling: z.boolean().default(true),
  tracking: z.boolean().default(true),
  chat: z.boolean().default(true),
  documents_cliente: z.boolean().default(true),
  documents_engenharia: z.boolean().default(true),
  documents_fiscal: z.boolean().default(true),
  documents_legal: z.boolean().default(true),
  documents_equipamentos: z.boolean().default(true),
});

export type SectionVisibility = z.infer<typeof SectionVisibilitySchema>;

export const DEFAULT_SECTION_VISIBILITY: SectionVisibility = {
  payments: true,
  scheduling: true,
  tracking: true,
  chat: true,
  documents_cliente: true,
  documents_engenharia: true,
  documents_fiscal: true,
  documents_legal: true,
  documents_equipamentos: true,
};

export const DOCUMENT_DISPLAY_CATEGORIES = [
  "cliente",
  "engenharia",
  "fiscal",
  "legal",
  "equipamentos",
] as const;

export type DocumentDisplayCategory = typeof DOCUMENT_DISPLAY_CATEGORIES[number];

export const projectsTable = pgTable("projects", {
  id: serial("id").primaryKey(),
  jestorId: text("jestor_id"),
  // Card do pipeline comercial que virou este projeto. Chave de idempotência do
  // handoff Vendas → Operação: o webhook faz retry e o mesmo negócio não pode
  // abrir dois projetos.
  salesDealId: text("sales_deal_id"),
  // Corpo cru do webhook, para auditoria e reprocessamento.
  salesPayload: jsonb("sales_payload").$type<Record<string, unknown>>(),
  // Identidade durável do cliente. clientName/clientEmail continuam preenchidos
  // (o portal do cliente e o Jestor dependem deles), mas clientId é a referência.
  clientId: integer("client_id"),
  clientName: text("client_name").notNull(),
  clientEmail: text("client_email").notNull(),
  clientPhone: text("client_phone"),
  systemPower: real("system_power").notNull().default(0),
  statusStep: integer("status_step").notNull().default(1),
  statusProjeto: text("status_projeto"),
  // Internal ERP pipeline macro stage. statusStep stays the client-facing 1-7 view.
  stage: text("stage").notNull().default("onboarding"),
  // Current sub-etapa within the macro stage (checklist group slug; null when the
  // macro has no groups, e.g. pendências).
  subStage: text("sub_stage"),
  capex: real("capex"),
  // Custo agregado de materiais avulsos (alimentado pelas compras registradas)
  custoMateriais: real("custo_materiais"),
  // Custo do serviço de instalação (equipe de execução)
  custoServico: real("custo_servico"),
  receitaBruta: real("receita_bruta"),
  // Plano de pagamento do cliente: avista | cartao | parcelado_solo | entrada_entrega
  paymentPlanType: text("payment_plan_type"),
  trackingCode: text("tracking_code"),
  trackingCarrier: text("tracking_carrier"),
  city: text("city").default(""),
  state: text("state").default(""),
  completionPercent: integer("completion_percent").notNull().default(0),
  estimatedActivation: text("estimated_activation"),
  notes: text("notes"),
  estimatedDate: text("estimated_date"),
  valorProjeto: real("valor_projeto"),
  formaDePagamento: text("forma_de_pagamento"),
  observacoesGerais: text("observacoes_gerais"),
  dataInicioPrevista: text("data_inicio_prevista"),
  dataConclusaoPrevista: text("data_conclusao_prevista"),
  dataDeFechamento: text("data_de_fechamento"),
  dataDePagamento: text("data_de_pagamento"),
  dataDeCompras: text("data_de_compras"),
  dataDeEntregaDoEquipamento: text("data_de_entrega_do_equipamento"),
  schedulingLink: text("scheduling_link"),
  // Homologação: technician assignment + payment info for the homologation service
  homologacaoTechnicianId: integer("homologacao_technician_id"),
  homologacaoValor: real("homologacao_valor"),
  homologacaoPago: boolean("homologacao_pago").notNull().default(false),
  homologacaoFormaPagamento: text("homologacao_forma_pagamento"),
  homologacaoPix: text("homologacao_pix"),
  homologacaoBankDetails: text("homologacao_bank_details"),
  homologacaoContactEmail: text("homologacao_contact_email"),
  homologacaoPhone: text("homologacao_phone"),
  sectionVisibility: jsonb("section_visibility").$type<SectionVisibility>().default(DEFAULT_SECTION_VISIBILITY),
  // Origem comercial — vem do negócio ganho no pipeline de vendas.
  consultorNome: text("consultor_nome"),
  consultorEmail: text("consultor_email"),
  consultorTelefone: text("consultor_telefone"),
  linkProposta: text("link_proposta"),
  linkContrato: text("link_contrato"),
  comissaoEsperada: real("comissao_esperada"),
  comissaoFixa: real("comissao_fixa"),
  // Indicação: quem trouxe este negócio. No projeto, e não no cliente, porque a
  // indicação premia o negócio fechado — o mesmo cliente pode voltar por outra via.
  indicadoPor: text("indicado_por"),
  indicadoPorTelefone: text("indicado_por_telefone"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("projects_jestor_id_unique")
    .on(table.jestorId)
    .where(sql`${table.jestorId} IS NOT NULL`),
  uniqueIndex("UQ_projects_sales_deal").on(table.salesDealId),
]);

export const insertProjectSchema = createInsertSchema(projectsTable).omit({ id: true, createdAt: true });
export type InsertProject = z.infer<typeof insertProjectSchema>;
export type Project = typeof projectsTable.$inferSelect;

export const documentsTable = pgTable("documents", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  /** Links an uploaded equipment invoice to its purchase while keeping it in the client document portal. */
  purchaseId: integer("purchase_id"),
  name: text("name").notNull(),
  type: text("type").notNull(),
  category: text("category").notNull().default("entrada"),
  displayCategory: text("display_category"),
  required: boolean("required").notNull().default(false),
  description: text("description"),
  fileUrl: text("file_url"),
  objectPath: text("object_path"),
  /** Clicksign/manual signature lifecycle; null for ordinary project documents. */
  signatureStatus: text("signature_status"),
  signatureDeliveryMode: text("signature_delivery_mode"),
  signatureApplicable: boolean("signature_applicable"),
  signatureReleasedAt: timestamp("signature_released_at"),
  signatureSignedAt: timestamp("signature_signed_at"),
  signatureOriginalObjectPath: text("signature_original_object_path"),
  signatureResubmissionObjectPath: text("signature_resubmission_object_path"),
  clicksignEnvelopeId: text("clicksign_envelope_id"),
  clicksignDocumentId: text("clicksign_document_id"),
  clicksignSignerId: text("clicksign_signer_id"),
  /** Keep each envelope tied to its Clicksign account when the active environment changes. */
  clicksignEnvironment: text("clicksign_environment").$type<"sandbox" | "production">().notNull().default("sandbox"),
  uploadedAt: timestamp("uploaded_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("UQ_documents_purchase_id").on(table.purchaseId),
]);

export const insertDocumentSchema = createInsertSchema(documentsTable).omit({ id: true, createdAt: true });
export type InsertDocument = z.infer<typeof insertDocumentSchema>;
export type Document = typeof documentsTable.$inferSelect;

export const notificationsTable = pgTable("notifications", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  read: boolean("read").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertNotificationSchema = createInsertSchema(notificationsTable).omit({ id: true, createdAt: true });
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type Notification = typeof notificationsTable.$inferSelect;

export const paymentsTable = pgTable("payments", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  installmentNumber: integer("installment_number").notNull(),
  amount: real("amount").notNull(),
  dueDate: text("due_date").notNull(),
  paidDate: text("paid_date"),
  status: text("status").notNull().default("pending"),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPaymentSchema = createInsertSchema(paymentsTable).omit({ id: true, createdAt: true });
export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof paymentsTable.$inferSelect;

export const schedulingRequestsTable = pgTable("scheduling_requests", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  requestedDate: text("requested_date").notNull(),
  notes: text("notes"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertSchedulingRequestSchema = createInsertSchema(schedulingRequestsTable).omit({ id: true, createdAt: true });
export type InsertSchedulingRequest = z.infer<typeof insertSchedulingRequestSchema>;
export type SchedulingRequest = typeof schedulingRequestsTable.$inferSelect;

export const otpCodesTable = pgTable("otp_codes", {
  id: serial("id").primaryKey(),
  email: text("email").notNull(),
  code: text("code").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const sessionsTable = pgTable("sessions", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const adminSessionsTable = pgTable("admin_sessions", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const clientViewSessionsTable = pgTable("client_view_sessions", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull(),
  adminSessionId: integer("admin_session_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertClientViewSessionSchema = createInsertSchema(clientViewSessionsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertClientViewSession = z.infer<typeof insertClientViewSessionSchema>;
export type ClientViewSession = typeof clientViewSessionsTable.$inferSelect;
