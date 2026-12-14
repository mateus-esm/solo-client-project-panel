/**
 * Sprint 9 — migração de clientes para o Solo App.
 * POST  /internal/migracao/inventario  — puxa as usinas das contas de monitoramento (Solo App) e sugere casamentos
 * GET   /internal/migracao             — casamentos + usinas do Pro com pendências
 * PATCH /internal/migracao/:id         — confirma / descarta um casamento
 * PATCH /internal/plants/:id/enel      — login, senha e nº da instalação Enel (senha cifrada)
 * POST  /internal/migracao/enviar      — envia uma usina (cliente + inversores confirmados) ao Solo App
 */
import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { clientsTable, plantsTable, providerPlantMatchesTable, MATCH_STATUSES } from "@workspace/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { soloAppFromEnv, SoloAppError } from "../../lib/soloapp-client";
import { planMatchUpserts, sendOutcome } from "../../lib/migracao-sync";
import { buildImportPayload, pendencias, type PayloadInput } from "../../lib/soloapp-payload";
import { encryptSecret, publicPlant } from "../../lib/enel-credentials";
import type { Candidate } from "../../lib/plant-matching";

const router: IRouter = Router();

async function loadCandidates(): Promise<Candidate[]> {
  const rows = await db
    .select({
      plantId: plantsTable.id,
      plantName: plantsTable.name,
      kwp: plantsTable.potenciaInstaladaKwp,
      plantCity: plantsTable.city,
      clientName: clientsTable.name,
      clientCity: clientsTable.city,
      soloappId: clientsTable.soloappId,
    })
    .from(plantsTable)
    .innerJoin(clientsTable, eq(plantsTable.clientId, clientsTable.id));
  return rows.map((r) => ({ plantId: r.plantId, plantName: r.plantName, kwp: r.kwp, city: r.plantCity ?? r.clientCity, clientName: r.clientName, soloappId: r.soloappId }));
}

router.post("/migracao/inventario", async (req, res) => {
  try {
    const inventory = await soloAppFromEnv().fetchProviderPlants({ force: Boolean(req.body?.force) });
    const existing = await db
      .select({ provider: providerPlantMatchesTable.provider, providerPlantId: providerPlantMatchesTable.providerPlantId, status: providerPlantMatchesTable.status })
      .from(providerPlantMatchesTable);
    const upserts = planMatchUpserts(inventory.plants, await loadCandidates(), existing);
    for (const u of upserts) {
      await db
        .insert(providerPlantMatchesTable)
        .values({ ...u, status: u.status ?? "sugerido" })
        .onConflictDoUpdate({
          target: [providerPlantMatchesTable.provider, providerPlantMatchesTable.providerPlantId],
          set: { ...u, updatedAt: new Date() },
        });
    }
    res.json({ generatedAt: inventory.generatedAt, total: upserts.length, errors: inventory.errors });
  } catch (err) {
    sendError(req, res, err, "Falha ao puxar o inventário do Solo App");
  }
});

router.get("/migracao", async (req, res) => {
  try {
    const matches = await db.select().from(providerPlantMatchesTable).orderBy(asc(providerPlantMatchesTable.provider), asc(providerPlantMatchesTable.providerName));
    const plantIds = [...new Set(matches.flatMap((m) => [m.plantId, m.suggestedPlantId]).filter((v): v is number => v != null))];
    const plants = await loadPlantsWithClient();
    const confirmedByPlant = groupConfirmed(matches);
    res.json({
      matches: matches.map(({ raw: _raw, ...m }) => m),
      plants: plants.map(({ plant, client }) => {
        const own = confirmedByPlant.get(plant.id) ?? [];
        return {
          plant: publicPlant(plant),
          client,
          inverters: own.length,
          ...pendencias(toPayloadInput(plant, client, own)),
        };
      }),
      referencedPlantIds: plantIds,
    });
  } catch (err) {
    sendError(req, res, err, "Falha ao listar a migração");
  }
});

const patchMatchSchema = z.object({
  status: z.enum(MATCH_STATUSES),
  plantId: z.coerce.number().int().nullish(),
});

router.patch("/migracao/:id", async (req, res) => {
  try {
    const parsed = patchMatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const { status, plantId } = parsed.data;
    if (status === "confirmado" && !plantId) {
      res.status(400).json({ message: "Escolha a usina do Pro para confirmar" });
      return;
    }
    const [row] = await db
      .update(providerPlantMatchesTable)
      .set({
        status,
        plantId: status === "confirmado" ? plantId! : null,
        confirmedBy: status === "sugerido" ? null : "admin",
        confirmedAt: status === "sugerido" ? null : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(providerPlantMatchesTable.id, Number(req.params.id)))
      .returning();
    if (!row) {
      res.status(404).json({ message: "Casamento não encontrado" });
      return;
    }
    const { raw: _raw, ...out } = row;
    res.json(out);
  } catch (err) {
    sendError(req, res, err, "Falha ao atualizar casamento");
  }
});

const enelSchema = z.object({
  enelLogin: z.string().trim().nullish(),
  enelPassword: z.string().min(1).nullish(),
  enelInstallationNumber: z.string().trim().nullish(),
});

router.patch("/plants/:id/enel", async (req, res) => {
  try {
    const parsed = enelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos" }); // sem ecoar o corpo: pode ter senha
      return;
    }
    const { enelLogin, enelPassword, enelInstallationNumber } = parsed.data;
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (enelLogin !== undefined) set.enelLogin = enelLogin || null;
    if (enelInstallationNumber !== undefined) set.enelInstallationNumber = enelInstallationNumber || null;
    if (enelPassword !== undefined) set.enelPasswordEnc = enelPassword ? encryptSecret(enelPassword) : null;
    const [plant] = await db.update(plantsTable).set(set).where(eq(plantsTable.id, Number(req.params.id))).returning();
    if (!plant) {
      res.status(404).json({ message: "Usina não encontrada" });
      return;
    }
    res.json(publicPlant(plant));
  } catch (err) {
    sendError(req, res, err, "Falha ao salvar credenciais Enel");
  }
});

router.post("/migracao/enviar", async (req, res) => {
  const plantId = Number(req.body?.plantId);
  try {
    const [row] = await loadPlantsWithClient(plantId);
    if (!row) {
      res.status(404).json({ message: "Usina sem cliente vinculado" });
      return;
    }
    const matches = await db
      .select()
      .from(providerPlantMatchesTable)
      .where(and(eq(providerPlantMatchesTable.plantId, plantId), eq(providerPlantMatchesTable.status, "confirmado")))
      .orderBy(asc(providerPlantMatchesTable.id)); // ordem estável entre reenvios
    const input = toPayloadInput(row.plant, row.client, matches);
    const { bloqueantes } = pendencias(input);
    if (bloqueantes.length) {
      res.status(422).json({ message: `Falta para enviar: ${bloqueantes.join(", ")}`, bloqueantes });
      return;
    }

    let result;
    try {
      result = await soloAppFromEnv().importClient(buildImportPayload(input));
    } catch (err) {
      const message = err instanceof Error ? err.message : "erro desconhecido";
      await db.update(plantsTable).set({ soloappSyncError: message, updatedAt: new Date() }).where(eq(plantsTable.id, plantId));
      throw err;
    }

    const outcome = sendOutcome(result, { clientSoloappId: row.client.soloappId });
    if (outcome.client.soloappId) {
      await db.update(clientsTable).set({ soloappId: outcome.client.soloappId, updatedAt: new Date() }).where(eq(clientsTable.id, row.client.id));
    }
    await db.update(plantsTable).set({ ...outcome.plant, updatedAt: new Date() }).where(eq(plantsTable.id, plantId));
    res.json(result);
  } catch (err) {
    sendError(req, res, err, "Falha ao enviar ao Solo App");
  }
});

async function loadPlantsWithClient(onlyPlantId?: number) {
  const rows = await db
    .select({ plant: plantsTable, client: clientsTable })
    .from(plantsTable)
    .innerJoin(clientsTable, eq(plantsTable.clientId, clientsTable.id))
    .where(onlyPlantId != null ? eq(plantsTable.id, onlyPlantId) : sql`true`)
    .orderBy(asc(clientsTable.name));
  return rows;
}

type MatchRow = typeof providerPlantMatchesTable.$inferSelect;

function groupConfirmed(matches: MatchRow[]) {
  const map = new Map<number, MatchRow[]>();
  for (const m of matches) {
    if (m.status !== "confirmado" || m.plantId == null) continue;
    map.set(m.plantId, [...(map.get(m.plantId) ?? []), m]);
  }
  return map;
}

function toPayloadInput(plant: typeof plantsTable.$inferSelect, client: typeof clientsTable.$inferSelect, matches: MatchRow[]): PayloadInput {
  return {
    client: { id: client.id, name: client.name, cpfCnpj: client.cpfCnpj, email: client.email, phone: client.phone, address: client.address, soloappId: client.soloappId },
    plant: {
      id: plant.id, name: plant.name, potenciaInstaladaKwp: plant.potenciaInstaladaKwp, enderecoInstalacao: plant.enderecoInstalacao,
      city: plant.city, state: plant.state, dataAtivacao: plant.dataAtivacao, enelInstallationNumber: plant.enelInstallationNumber,
      enelLogin: plant.enelLogin, enelPasswordEnc: plant.enelPasswordEnc,
    },
    matches: matches.map((m) => ({ provider: m.provider, providerPlantId: m.providerPlantId, providerName: m.providerName, kwp: m.kwp })),
  };
}

/** Erros do Solo App saem com o status dele (409 conflito etc.); nada de corpo de requisição no log. */
function sendError(req: { log: { error: (o: object, m: string) => void } }, res: import("express").Response, err: unknown, what: string) {
  if (err instanceof SoloAppError) {
    res.status(err.status >= 500 ? 502 : err.status).json({ message: err.message, details: err.details });
    return;
  }
  req.log.error({ message: err instanceof Error ? err.message : String(err) }, what);
  res.status(500).json({ message: err instanceof Error && /SOLOAPP_|ENEL_CREDENTIALS_KEY/.test(err.message) ? err.message : "Internal server error" });
}

export default router;
