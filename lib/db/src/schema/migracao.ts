import { pgTable, serial, text, real, integer, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";

// Sprint 9 — casamento entre as usinas das contas de monitoramento (inventário do Solo App)
// e as usinas/clientes do Solo Pro. Uma linha por usina de provedor.
export const MATCH_STATUSES = ["sugerido", "confirmado", "sem_cliente", "ignorado"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const providerPlantMatchesTable = pgTable(
  "provider_plant_matches",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").notNull(),
    providerPlantId: text("provider_plant_id").notNull(),
    providerName: text("provider_name"),
    kwp: real("kwp"),
    city: text("city"),
    address: text("address"),
    lastDataAt: timestamp("last_data_at"),
    raw: jsonb("raw"),
    // Cliente do Solo App que já tem essa usina (vem do inventário)
    soloappLinkedClientId: text("soloapp_linked_client_id"),
    suggestedPlantId: integer("suggested_plant_id"),
    suggestionScore: integer("suggestion_score"),
    suggestionReason: text("suggestion_reason"),
    status: text("status").$type<MatchStatus>().notNull().default("sugerido"),
    // Usina do Pro confirmada por uma pessoa
    plantId: integer("plant_id"),
    confirmedBy: text("confirmed_by"),
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("UQ_provider_plant").on(table.provider, table.providerPlantId),
    index("IDX_ppm_status").on(table.status),
    index("IDX_ppm_plant").on(table.plantId),
  ],
);

export type ProviderPlantMatch = typeof providerPlantMatchesTable.$inferSelect;
export type InsertProviderPlantMatch = typeof providerPlantMatchesTable.$inferInsert;
