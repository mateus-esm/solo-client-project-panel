import { pgTable, serial, text, integer, jsonb, timestamp, index, date, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export type ConcessionariaLink = {
  label: string;
  url: string;
};

export type ConcessionariaContact = {
  name: string;
  role?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
};

export const concessionariasTable = pgTable("concessionarias", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(),
  trackingUrl: text("tracking_url"),
  portalUrl: text("portal_url"),
  links: jsonb("links").$type<ConcessionariaLink[]>().notNull().default([]),
  contacts: jsonb("contacts").$type<ConcessionariaContact[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_concessionarias_name_state").on(table.name, table.state),
]);

export const concessionariaDocumentsTable = pgTable("concessionaria_documents", {
  id: serial("id").primaryKey(),
  concessionariaId: integer("concessionaria_id")
    .references(() => concessionariasTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  title: text("title").notNull(),
  objectPath: text("object_path").notNull(),
  contentType: text("content_type").notNull(),
  sourceUrl: text("source_url"),
  versionLabel: text("version_label"),
  referenceDate: date("reference_date", { mode: "string" }),
  uploadKey: text("upload_key"),
  indexStatus: text("index_status").notNull().default("pending"),
  indexError: text("index_error"),
  indexedAt: timestamp("indexed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_concessionaria_documents_parent").on(table.concessionariaId, table.id),
  uniqueIndex("UQ_concessionaria_documents_upload_key").on(table.uploadKey).where(sql`${table.uploadKey} IS NOT NULL`),
]);

export const concessionariaDocumentPagesTable = pgTable("concessionaria_document_pages", {
  id: serial("id").primaryKey(),
  documentId: integer("document_id")
    .notNull()
    .references(() => concessionariaDocumentsTable.id, { onDelete: "cascade" }),
  pageNumber: integer("page_number").notNull(),
  content: text("content").notNull(),
}, (table) => [
  index("IDX_concessionaria_document_pages_document_page").on(table.documentId, table.pageNumber),
]);
