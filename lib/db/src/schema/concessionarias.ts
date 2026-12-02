import { pgTable, serial, text, integer, jsonb, timestamp, index, date } from "drizzle-orm/pg-core";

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
    .notNull()
    .references(() => concessionariasTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  title: text("title").notNull(),
  objectPath: text("object_path").notNull(),
  contentType: text("content_type").notNull(),
  sourceUrl: text("source_url"),
  versionLabel: text("version_label"),
  referenceDate: date("reference_date", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("IDX_concessionaria_documents_parent").on(table.concessionariaId, table.id),
]);
