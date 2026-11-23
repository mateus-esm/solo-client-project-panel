import { pgTable, serial, integer, text, timestamp, index } from "drizzle-orm/pg-core";

export const clientIntakeInvitationAttemptsTable = pgTable(
  "client_intake_invitation_attempts",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id").notNull(),
    recipient: text("recipient").notNull(),
    status: text("status").notNull().default("pending"),
    error: text("error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (table) => [
    index("IDX_client_intake_invitation_project_created")
      .on(table.projectId, table.createdAt, table.id),
    index("IDX_client_intake_invitation_project_recipient")
      .on(table.projectId, table.recipient),
  ],
);

export type ClientIntakeInvitationAttempt =
  typeof clientIntakeInvitationAttemptsTable.$inferSelect;
