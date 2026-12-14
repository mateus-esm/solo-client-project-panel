/**
 * Sprint 9 — lógica pura da tela de migração.
 * planMatchUpserts: junta o inventário do Solo App com a tabela provider_plant_matches.
 * sendOutcome: o que gravar no Pro depois de um envio ao Solo App.
 */
import { bestMatch, type Candidate } from "./plant-matching";
import type { MatchStatus } from "@workspace/db/schema";
import type { ImportResult } from "./soloapp-client";

export type InventoryPlant = {
  provider: string;
  id: string;
  name: string;
  capacityKw?: number;
  status: string;
  location?: { city?: string; state?: string; address?: string };
  updatedAt?: string;
  linked: { clientId: string; clientName: string; inverterId: string; plantId: string | null } | null;
};

export type MatchUpsert = {
  provider: string;
  providerPlantId: string;
  providerName: string;
  kwp: number | null;
  city: string | null;
  address: string | null;
  lastDataAt: Date | null;
  raw: InventoryPlant;
  soloappLinkedClientId: string | null;
  // Só preenchidos quando ninguém decidiu ainda (linha nova ou ainda "sugerido").
  status?: MatchStatus;
  suggestedPlantId?: number | null;
  suggestionScore?: number | null;
  suggestionReason?: string | null;
};

export function planMatchUpserts(
  inventory: InventoryPlant[],
  candidates: Candidate[],
  existing: { provider: string; providerPlantId: string; status: MatchStatus }[],
): MatchUpsert[] {
  const decided = new Map(existing.map((e) => [`${e.provider}:${e.providerPlantId}`, e.status]));
  return inventory.map((p) => {
    const base: MatchUpsert = {
      provider: p.provider,
      providerPlantId: p.id,
      providerName: p.name,
      kwp: p.capacityKw ?? null,
      city: p.location?.city ?? null,
      address: p.location?.address ?? null,
      lastDataAt: p.updatedAt ? new Date(p.updatedAt) : null,
      raw: p,
      soloappLinkedClientId: p.linked?.clientId ?? null,
    };
    const status = decided.get(`${p.provider}:${p.id}`);
    if (status && status !== "sugerido") return base; // decisão humana fica
    const m = bestMatch({ name: p.name, kwp: base.kwp, city: base.city, soloappLinkedClientId: base.soloappLinkedClientId }, candidates);
    return { ...base, status: "sugerido", suggestedPlantId: m?.plantId ?? null, suggestionScore: m?.score ?? null, suggestionReason: m?.reason ?? null };
  });
}

export function sendOutcome(result: ImportResult, current: { clientSoloappId: string | null }) {
  const client: { soloappId?: string } = current.clientSoloappId ? {} : { soloappId: result.clientId };
  // Só apaga quando o Solo App usou ESTA senha. "already_connected" = havia conexão saudável e a senha não foi usada.
  const faturapiOk = result.faturapi === "connected" || result.faturapi === "credentials_updated";
  const plant: Record<string, unknown> = {
    soloappPlantId: result.plantId,
    plantaCriadaNoSoloApp: true,
    soloappSyncedAt: new Date(),
    soloappSyncError: result.faturapi === "error" ? `Faturapi: ${result.faturapiError ?? "erro"}` : null,
  };
  // A cópia que vale fica na Faturapi; aqui a senha só serve para reenviar.
  if (faturapiOk) plant.enelPasswordEnc = null;
  return { client, plant };
}
