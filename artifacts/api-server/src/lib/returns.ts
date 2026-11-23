import { db } from "@workspace/db";
import {
  installerAccountsTable,
  serviceReturnPhotosTable,
  serviceReturnsTable,
  servicesTable,
  type ServiceReturn,
  type ServiceReturnPhoto,
} from "@workspace/db/schema";
import { desc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { ObjectStorageService } from "./objectStorage";

export const RETURN_PHOTO_TYPES = ["image/jpeg", "image/png", "image/jpg", "image/webp", "image/heic", "image/heif"];

const text = (max: number) => z.string().trim().max(max);

export const openReturnSchema = z.object({
  reason: text(200).min(3, "Informe o motivo do retorno."),
  description: text(4000).nullish(),
});

export const adminOpenReturnSchema = openReturnSchema.extend({
  accountId: z.number().int().positive().nullish(),
  scheduledAt: z.coerce.date().nullish(),
});

export const updateReturnSchema = z.object({
  reason: text(200).min(3).optional(),
  description: text(4000).nullish(),
  accountId: z.number().int().positive().nullable().optional(),
  scheduledAt: z.coerce.date().nullable().optional(),
});

export const closeReturnSchema = z.object({
  resolutionNote: text(4000).min(3, "Descreva como o retorno foi resolvido."),
});

/** Conta (equipe) que executou o serviço — padrão para atender um retorno. */
export async function resolveServiceAccountId(service: typeof servicesTable.$inferSelect): Promise<number | null> {
  if (service.propostaStatus === "assinada" && service.propostaEquipeContaId) return service.propostaEquipeContaId;
  if (!service.equipeExecucao) return null;
  const [account] = await db
    .select({ id: installerAccountsTable.id })
    .from(installerAccountsTable)
    .where(eq(installerAccountsTable.teamName, service.equipeExecucao))
    .limit(1);
  return account?.id ?? null;
}

export type ReturnWithPhotos = ServiceReturn & {
  photos: ServiceReturnPhoto[];
  serviceName: string | null;
  tipoServico: string | null;
  endereco: string | null;
  teamName: string | null;
};

export async function loadReturns(where?: SQL): Promise<ReturnWithPhotos[]> {
  const rows = await db
    .select()
    .from(serviceReturnsTable)
    .where(where)
    .orderBy(desc(serviceReturnsTable.createdAt), desc(serviceReturnsTable.id));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const serviceIds = [...new Set(rows.map((r) => r.serviceId))];
  const accountIds = [...new Set(rows.map((r) => r.accountId).filter((v): v is number => v != null))];
  const [photos, services, accounts] = await Promise.all([
    db.select().from(serviceReturnPhotosTable).where(inArray(serviceReturnPhotosTable.returnId, ids)),
    db.select().from(servicesTable).where(inArray(servicesTable.id, serviceIds)),
    accountIds.length
      ? db
          .select({ id: installerAccountsTable.id, teamName: installerAccountsTable.teamName })
          .from(installerAccountsTable)
          .where(inArray(installerAccountsTable.id, accountIds))
      : Promise.resolve([]),
  ]);
  const serviceById = new Map(services.map((s) => [s.id, s]));
  const teamById = new Map(accounts.map((a) => [a.id, a.teamName]));
  return rows.map((r) => {
    const s = serviceById.get(r.serviceId);
    return {
      ...r,
      photos: photos.filter((p) => p.returnId === r.id),
      serviceName: s?.name ?? null,
      tipoServico: s?.tipoServico ?? null,
      endereco: s?.endereco ?? null,
      teamName: r.accountId != null ? teamById.get(r.accountId) ?? null : null,
    };
  });
}

/** Visão da equipe: apenas campos operacionais (sem nenhum dado financeiro). */
export function toInstallerReturn(r: ReturnWithPhotos) {
  return {
    id: r.id,
    serviceId: r.serviceId,
    serviceName: r.serviceName,
    tipoServico: r.tipoServico,
    endereco: r.endereco,
    reason: r.reason,
    description: r.description,
    status: r.status,
    scheduledAt: r.scheduledAt,
    openedBy: r.openedBy,
    resolutionNote: r.resolutionNote,
    closedAt: r.closedAt,
    createdAt: r.createdAt,
    photos: r.photos.map((p) => ({ id: p.id, name: p.name, url: p.url })),
  };
}

export async function storeReturnPhoto(
  storage: ObjectStorageService,
  returnId: number,
  file: Express.Multer.File,
): Promise<ServiceReturnPhoto> {
  const uploadURL = await storage.getObjectEntityUploadURL();
  const objectPath = storage.normalizeObjectEntityPath(uploadURL);
  const res = await fetch(uploadURL, { method: "PUT", body: file.buffer, headers: { "Content-Type": file.mimetype } });
  if (!res.ok) throw new Error("storage upload failed");
  const [photo] = await db
    .insert(serviceReturnPhotosTable)
    .values({ returnId, name: file.originalname || "Foto do retorno", url: `/api/storage${objectPath}` })
    .returning();
  return photo;
}

export const isFinalReturnStatus = (status: string) => status === "concluido" || status === "cancelado";

