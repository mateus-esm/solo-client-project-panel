import { Router, type IRouter, type RequestHandler } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import {
  installerAccountsTable,
  serviceReturnsTable,
  servicesTable,
} from "@workspace/db/schema";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { ObjectStorageService } from "../../lib/objectStorage";
import {
  RETURN_PHOTO_TYPES,
  adminOpenReturnSchema,
  closeReturnSchema,
  isFinalReturnStatus,
  loadReturns,
  resolveServiceAccountId,
  storeReturnPhoto,
  updateReturnSchema,
} from "../../lib/returns";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();

const _upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const uploadSingle: RequestHandler = (req, res, next) => {
  _upload.single("file")(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ message: "Arquivo muito grande. Máximo de 10 MB." });
      return;
    }
    next(err as Error);
  });
};

const intParam = (v: unknown) => {
  const n = Number.parseInt(String(v), 10);
  return Number.isInteger(n) ? n : null;
};

async function accountExists(id: number) {
  const [a] = await db.select({ id: installerAccountsTable.id }).from(installerAccountsTable).where(eq(installerAccountsTable.id, id));
  return Boolean(a);
}

// Lista retornos filtrando por serviço, projeto ou equipe (visões do serviço, projeto e equipe).
router.get("/returns", async (req, res) => {
  try {
    const conditions: SQL[] = [];
    for (const [key, column] of [
      ["serviceId", serviceReturnsTable.serviceId],
      ["projectId", serviceReturnsTable.projectId],
      ["accountId", serviceReturnsTable.accountId],
    ] as const) {
      if (req.query[key] !== undefined) {
        const n = intParam(req.query[key]);
        if (n === null) {
          res.status(400).json({ message: `${key} inválido` });
          return;
        }
        conditions.push(eq(column, n));
      }
    }
    res.json(await loadReturns(conditions.length ? and(...conditions) : undefined));
  } catch (err) {
    req.log.error({ err }, "Failed to list returns");
    res.status(500).json({ message: "Internal server error" });
  }
});

router.post("/services/:id/returns", async (req, res) => {
  try {
    const serviceId = intParam(req.params.id);
    const parsed = adminOpenReturnSchema.safeParse(req.body);
    if (serviceId === null || !parsed.success) {
      res.status(400).json({ message: parsed.success ? "ID inválido" : (parsed.error.issues[0]?.message ?? "Dados inválidos") });
      return;
    }
    const [service] = await db.select().from(servicesTable).where(eq(servicesTable.id, serviceId));
    if (!service) {
      res.status(404).json({ message: "Serviço não encontrado" });
      return;
    }
    let accountId: number | null;
    if (parsed.data.accountId !== undefined && parsed.data.accountId !== null) {
      if (!(await accountExists(parsed.data.accountId))) {
        res.status(400).json({ message: "Equipe não encontrada" });
        return;
      }
      accountId = parsed.data.accountId;
    } else {
      accountId = await resolveServiceAccountId(service);
    }
    const [created] = await db
      .insert(serviceReturnsTable)
      .values({
        serviceId,
        projectId: service.projectId,
        accountId,
        reason: parsed.data.reason,
        description: parsed.data.description || null,
        status: parsed.data.scheduledAt ? "agendado" : "aberto",
        scheduledAt: parsed.data.scheduledAt ?? null,
        openedBy: "admin",
      })
      .returning();
    const [full] = await loadReturns(eq(serviceReturnsTable.id, created.id));
    res.status(201).json(full);
  } catch (err) {
    req.log.error({ err }, "Failed to open return");
    res.status(500).json({ message: "Internal server error" });
  }
});

// Agendar, reatribuir equipe ou ajustar motivo/descrição de um retorno em aberto.
router.patch("/returns/:id", async (req, res) => {
  try {
    const id = intParam(req.params.id);
    const parsed = updateReturnSchema.safeParse(req.body);
    if (id === null || !parsed.success) {
      res.status(400).json({ message: parsed.success ? "ID inválido" : (parsed.error.issues[0]?.message ?? "Dados inválidos") });
      return;
    }
    const [existing] = await db.select().from(serviceReturnsTable).where(eq(serviceReturnsTable.id, id));
    if (!existing) {
      res.status(404).json({ message: "Retorno não encontrado" });
      return;
    }
    if (isFinalReturnStatus(existing.status)) {
      res.status(409).json({ message: "Retornos encerrados não podem ser alterados." });
      return;
    }
    if (parsed.data.accountId != null && !(await accountExists(parsed.data.accountId))) {
      res.status(400).json({ message: "Equipe não encontrada" });
      return;
    }
    const patch: Partial<typeof serviceReturnsTable.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.reason !== undefined) patch.reason = parsed.data.reason;
    if (parsed.data.description !== undefined) patch.description = parsed.data.description || null;
    if (parsed.data.accountId !== undefined) patch.accountId = parsed.data.accountId;
    if (parsed.data.scheduledAt !== undefined) {
      patch.scheduledAt = parsed.data.scheduledAt;
      patch.status = parsed.data.scheduledAt ? "agendado" : "aberto";
    }
    await db.update(serviceReturnsTable).set(patch).where(eq(serviceReturnsTable.id, id));
    const [full] = await loadReturns(eq(serviceReturnsTable.id, id));
    res.json(full);
  } catch (err) {
    req.log.error({ err }, "Failed to update return");
    res.status(500).json({ message: "Internal server error" });
  }
});

async function finish(req: import("express").Request, res: import("express").Response, status: "concluido" | "cancelado") {
  try {
    const id = intParam(req.params.id);
    const parsed = closeReturnSchema.safeParse(req.body);
    if (id === null || !parsed.success) {
      res.status(400).json({ message: parsed.success ? "ID inválido" : (parsed.error.issues[0]?.message ?? "Dados inválidos") });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(serviceReturnsTable)
      .set({ status, resolutionNote: parsed.data.resolutionNote, closedAt: now, closedBy: "admin", updatedAt: now })
      .where(and(eq(serviceReturnsTable.id, id), inArrayOpen()))
      .returning({ id: serviceReturnsTable.id });
    if (!updated) {
      const [existing] = await db.select({ id: serviceReturnsTable.id }).from(serviceReturnsTable).where(eq(serviceReturnsTable.id, id));
      res.status(existing ? 409 : 404).json({ message: existing ? "Este retorno já foi encerrado." : "Retorno não encontrado" });
      return;
    }
    const [full] = await loadReturns(eq(serviceReturnsTable.id, id));
    res.json(full);
  } catch (err) {
    req.log.error({ err }, "Failed to close return");
    res.status(500).json({ message: "Internal server error" });
  }
}

const inArrayOpen = () => inArray(serviceReturnsTable.status, ["aberto", "agendado"]);

router.post("/returns/:id/close", (req, res) => finish(req, res, "concluido"));
router.post("/returns/:id/cancel", (req, res) => finish(req, res, "cancelado"));

router.post("/returns/:id/photos", uploadSingle, async (req, res) => {
  try {
    const id = intParam(req.params.id);
    if (id === null || !req.file) {
      res.status(400).json({ message: "Selecione uma foto" });
      return;
    }
    if (!RETURN_PHOTO_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ message: "Envie uma imagem (JPG, PNG, WEBP ou HEIC)." });
      return;
    }
    const [existing] = await db.select().from(serviceReturnsTable).where(eq(serviceReturnsTable.id, id));
    if (!existing) {
      res.status(404).json({ message: "Retorno não encontrado" });
      return;
    }
    res.status(201).json(await storeReturnPhoto(objectStorage, id, req.file));
  } catch (err) {
    req.log.error({ err }, "Failed to upload return photo");
    res.status(500).json({ message: "Não foi possível salvar a foto" });
  }
});

export default router;
