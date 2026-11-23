import { pgTable, serial, integer, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Retorno de serviço: nova ida ao local por um motivo (defeito, pendência, ajuste…).
 * Fica ligado ao serviço original, ao projeto e à equipe responsável pelo retorno
 * (que pode ser diferente da equipe que executou o serviço).
 */
export const RETURN_STATUSES = ["aberto", "agendado", "concluido", "cancelado"] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

export const serviceReturnsTable = pgTable("service_returns", {
  id: serial("id").primaryKey(),
  serviceId: integer("service_id").notNull(),
  projectId: integer("project_id"),
  /** Conta (equipe) responsável por atender o retorno. */
  accountId: integer("account_id"),
  reason: text("reason").notNull(),
  description: text("description"),
  status: text("status").notNull().default("aberto"), // aberto | agendado | concluido | cancelado
  scheduledAt: timestamp("scheduled_at"),
  openedBy: text("opened_by").notNull(),
  openedByAccountId: integer("opened_by_account_id"),
  resolutionNote: text("resolution_note"),
  closedAt: timestamp("closed_at"),
  closedBy: text("closed_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type ServiceReturn = typeof serviceReturnsTable.$inferSelect;

export const serviceReturnPhotosTable = pgTable("service_return_photos", {
  id: serial("id").primaryKey(),
  returnId: integer("return_id").notNull(),
  name: text("name"),
  url: text("url").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type ServiceReturnPhoto = typeof serviceReturnPhotosTable.$inferSelect;
