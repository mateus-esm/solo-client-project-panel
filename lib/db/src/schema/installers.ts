import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Installer accounts — one per installation team.
 * teamName maps to the equipe_execucao field on services.
 */
export const installerAccountsTable = pgTable("installer_accounts", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  teamName: text("team_name").notNull(), // must match equipe_execucao values in services table
  passwordHash: text("password_hash").notNull(),
  // Empresa (equipe cadastrada como empresa)
  razaoSocial: text("razao_social"),
  cnpj: text("cnpj"),
  responsavelNome: text("responsavel_nome"),
  responsavelTelefone: text("responsavel_telefone"),
  pixKey: text("pix_key"),
  formaPagamento: text("forma_pagamento"),
  bankDetails: text("bank_details"),
  contactEmail: text("contact_email"),
  whatsappGroupJid: text("whatsapp_group_jid"),
  whatsappGroupName: text("whatsapp_group_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertInstallerAccountSchema = createInsertSchema(
  installerAccountsTable
).omit({ id: true, createdAt: true });
export type InsertInstallerAccount = z.infer<typeof insertInstallerAccountSchema>;
export type InstallerAccount = typeof installerAccountsTable.$inferSelect;

// Membros da equipe (com foto e documento de identidade)
export const installerTeamMembersTable = pgTable("installer_team_members", {
  id: serial("id").primaryKey(),
  accountId: integer("account_id").notNull(),
  name: text("name").notNull(),
  documento: text("documento"), // RG/CPF
  photoUrl: text("photo_url"),
  docUrl: text("doc_url"), // foto do documento de identidade
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertInstallerTeamMemberSchema = createInsertSchema(
  installerTeamMembersTable
).omit({ id: true, createdAt: true });
export type InsertInstallerTeamMember = z.infer<typeof insertInstallerTeamMemberSchema>;
export type InstallerTeamMember = typeof installerTeamMembersTable.$inferSelect;

// Quais membros vão para cada serviço
export const serviceTeamMembersTable = pgTable("service_team_members", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull(),
  memberId: integer("member_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type ServiceTeamMember = typeof serviceTeamMembersTable.$inferSelect;

export const installerSessionsTable = pgTable("installer_sessions", {
  id: serial("id").primaryKey(),
  accountId: integer("account_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertInstallerSessionSchema = createInsertSchema(
  installerSessionsTable
).omit({ id: true, createdAt: true });
export type InsertInstallerSession = z.infer<typeof insertInstallerSessionSchema>;
export type InstallerSession = typeof installerSessionsTable.$inferSelect;

// Qualificações (NR-10, NR-35...) da empresa (memberId nulo) ou de um membro.
// Datas em YYYY-MM-DD. Arquivo privado: só a administração acessa.
export const teamQualificationsTable = pgTable("team_qualifications", {
  id: serial("id").primaryKey(),
  accountId: integer("account_id").notNull(),
  memberId: integer("member_id"),
  type: text("type").notNull(), // chave sugerida (ex: nr35) ou "outro"
  customName: text("custom_name"),
  number: text("number"),
  issuedAt: text("issued_at"),
  expiresAt: text("expires_at"),
  fileUrl: text("file_url"),
  fileName: text("file_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type TeamQualification = typeof teamQualificationsTable.$inferSelect;

// Nota de qualidade pós-serviço (uma por serviço), registrada pela administração.
export const serviceQualityRatingsTable = pgTable("service_quality_ratings", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull().unique(),
  accountId: integer("account_id"),
  rating: integer("rating").notNull(), // 1..5
  notes: text("notes"),
  ratedBy: text("rated_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type ServiceQualityRating = typeof serviceQualityRatingsTable.$inferSelect;
