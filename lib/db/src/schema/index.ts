// Export your models here. Add one export per file
// export * from "./posts";
//
// Each model/table should ideally be split into different files.
// Each model/table should define a Drizzle table, insert schema, and types:
//
//   import { pgTable, text, serial } from "drizzle-orm/pg-core";
//   import { createInsertSchema } from "drizzle-zod";
//   import { z } from "zod/v4";
//
//   export const postsTable = pgTable("posts", {
//     id: serial("id").primaryKey(),
//     title: text("title").notNull(),
//   });
//
//   export const insertPostSchema = createInsertSchema(postsTable).omit({ id: true });
//   export type InsertPost = z.infer<typeof insertPostSchema>;
//   export type Post = typeof postsTable.$inferSelect;

export * from "./projects";
export * from "./project-access";
export * from "./pipeline";
export * from "./services";
export * from "./checklists";
export * from "./homologacao";
export * from "./homologacao-workflow";
export * from "./installers";
export * from "./procurement";
export * from "./clients";
export * from "./migrations-table";
export * from "./conversations";
export * from "./messages";
export * from "./whatsapp";
export * from "./client-intake";
export * from "./client-intake-invitations";
export * from "./returns";
export * from "./contracts";
export * from "./concessionarias";
export * from "./migracao";
