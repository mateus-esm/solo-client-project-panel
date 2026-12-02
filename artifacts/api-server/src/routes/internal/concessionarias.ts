import { Router, type IRouter, type RequestHandler } from "express";
import { Readable } from "stream";
import multer from "multer";
import { db } from "@workspace/db";
import {
  concessionariasTable,
  concessionariaDocumentsTable,
  plantsTable,
} from "@workspace/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { ObjectStorageService } from "../../lib/objectStorage";
import { ownsConcessionariaDocument } from "../../lib/concessionarias";
import { syncConcessionariaTrackingLinks } from "../../lib/concessionaria-sync";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const ALLOWED_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];

const uploadSingle: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: "Arquivo inválido ou muito grande (máx. 10MB)" });
      return;
    }
    next();
  });
};

const concessionariaSchema = z.object({
  name: z.string().trim().min(1).max(160),
  state: z.string().trim().length(2).transform((value) => value.toUpperCase()),
  trackingUrl: z.string().trim().url().or(z.literal("")).nullable().optional(),
  portalUrl: z.string().trim().url().or(z.literal("")).nullable().optional(),
  links: z.array(z.object({
    label: z.string().trim().min(1).max(120),
    url: z.string().trim().url(),
  })).max(30).default([]),
  contacts: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    role: z.string().trim().max(120).nullable().optional(),
    phone: z.string().trim().max(60).nullable().optional(),
    email: z.string().trim().email().or(z.literal("")).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })).max(30).default([]),
});

const concessionariaDocumentMetadataSchema = z.object({
  title: z.string().trim().min(1).max(180),
  sourceUrl: z.string().trim().url().or(z.literal("")).optional(),
  versionLabel: z.string().trim().max(100).optional(),
  referenceDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
});

async function syncPlantsByName(concessionariaId: number, name: string, state: string) {
  const [sameNameCount] = await db.select({
    count: sql<number>`count(*)::int`,
  }).from(concessionariasTable)
    .where(sql`lower(trim(${concessionariasTable.name})) = lower(trim(${name}))`);
  const [sameNameStateCount] = await db.select({
    count: sql<number>`count(*)::int`,
  }).from(concessionariasTable).where(and(
    sql`lower(trim(${concessionariasTable.name})) = lower(trim(${name}))`,
    sql`upper(trim(${concessionariasTable.state})) = ${state}`,
  ));
  if (sameNameStateCount.count > 1) return;
  await db.update(plantsTable)
    .set({ concessionariaId, updatedAt: new Date() })
    .where(and(
      sql`lower(trim(${plantsTable.concessionaria})) = lower(trim(${name}))`,
      sameNameCount.count === 1
        ? sql`(${plantsTable.state} IS NULL OR upper(trim(${plantsTable.state})) = ${state})`
        : sql`upper(trim(${plantsTable.state})) = ${state}`,
    ));
}

router.get("/concessionarias", async (req, res) => {
  try {
    const rows = await db.select().from(concessionariasTable).orderBy(
      asc(concessionariasTable.state),
      asc(concessionariasTable.name),
    );
    const documents = await db.select().from(concessionariaDocumentsTable)
      .orderBy(asc(concessionariaDocumentsTable.id));
    res.json(rows.map((row) => ({
      ...row,
      documents: documents.filter((document) => document.concessionariaId === row.id)
        .map(({ id, name, title, contentType, sourceUrl, versionLabel, referenceDate, createdAt }) => ({
          id, name, title, contentType, sourceUrl, versionLabel, referenceDate, createdAt,
        })),
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to list concessionarias");
    res.status(500).json({ message: "Não foi possível carregar as concessionárias" });
  }
});

router.post("/concessionarias", async (req, res) => {
  try {
    const parsed = concessionariaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const [created] = await db.insert(concessionariasTable).values({
      ...parsed.data,
      trackingUrl: parsed.data.trackingUrl || null,
      portalUrl: parsed.data.portalUrl || null,
    }).returning();
    await syncPlantsByName(created.id, created.name, created.state);
    await syncConcessionariaTrackingLinks(created.id);
    res.status(201).json({ ...created, documents: [] });
  } catch (err) {
    req.log.error({ err }, "Failed to create concessionaria");
    res.status(500).json({ message: "Não foi possível cadastrar a concessionária" });
  }
});

router.patch("/concessionarias/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const parsed = concessionariaSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Dados inválidos", errors: parsed.error.issues });
      return;
    }
    const values = {
      ...parsed.data,
      ...(parsed.data.trackingUrl !== undefined ? { trackingUrl: parsed.data.trackingUrl || null } : {}),
      ...(parsed.data.portalUrl !== undefined ? { portalUrl: parsed.data.portalUrl || null } : {}),
      updatedAt: new Date(),
    };
    const [updated] = await db.update(concessionariasTable).set(values)
      .where(eq(concessionariasTable.id, id)).returning();
    if (!updated) {
      res.status(404).json({ message: "Concessionária não encontrada" });
      return;
    }
    await syncPlantsByName(updated.id, updated.name, updated.state);
    await syncConcessionariaTrackingLinks(updated.id);
    const documents = await db.select({
      id: concessionariaDocumentsTable.id,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      createdAt: concessionariaDocumentsTable.createdAt,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.concessionariaId, id))
      .orderBy(asc(concessionariaDocumentsTable.id));
    res.json({ ...updated, documents });
  } catch (err) {
    req.log.error({ err }, "Failed to update concessionaria");
    res.status(500).json({ message: "Não foi possível atualizar a concessionária" });
  }
});

router.delete("/concessionarias/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const documents = await db.select({
      objectPath: concessionariaDocumentsTable.objectPath,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.concessionariaId, id));
    for (const document of documents) {
      try {
        const file = await objectStorage.getObjectEntityFile(document.objectPath);
        await file.delete();
      } catch (err) {
        req.log.warn({ err, concessionariaId: id }, "Could not remove concessionaria document object");
      }
    }
    const [deleted] = await db.delete(concessionariasTable)
      .where(eq(concessionariasTable.id, id)).returning({ id: concessionariasTable.id });
    if (!deleted) {
      res.status(404).json({ message: "Concessionária não encontrada" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Failed to delete concessionaria");
    res.status(500).json({ message: "Não foi possível excluir a concessionária" });
  }
});

router.post("/concessionarias/:id/documents", uploadSingle, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ message: "Selecione um arquivo" });
      return;
    }
    const parsedMetadata = concessionariaDocumentMetadataSchema.safeParse(req.body);
    if (!parsedMetadata.success) {
      res.status(400).json({ message: "Informe um título e revise os dados da referência." });
      return;
    }
    if (!ALLOWED_CONTENT_TYPES.includes(req.file.mimetype)) {
      res.status(400).json({ message: "Tipo de arquivo não permitido. Use PDF, JPG ou PNG." });
      return;
    }
    const [parent] = await db.select({ id: concessionariasTable.id })
      .from(concessionariasTable).where(eq(concessionariasTable.id, id)).limit(1);
    if (!parent) {
      res.status(404).json({ message: "Concessionária não encontrada" });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const response = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype },
    });
    if (!response.ok) {
      res.status(502).json({ message: "Falha ao enviar arquivo para o armazenamento" });
      return;
    }
    const [document] = await db.insert(concessionariaDocumentsTable).values({
      concessionariaId: id,
      name: req.file.originalname.slice(0, 255),
      title: parsedMetadata.data.title,
      objectPath,
      contentType: req.file.mimetype,
      sourceUrl: parsedMetadata.data.sourceUrl || null,
      versionLabel: parsedMetadata.data.versionLabel || null,
      referenceDate: parsedMetadata.data.referenceDate || null,
    }).returning({
      id: concessionariaDocumentsTable.id,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      createdAt: concessionariaDocumentsTable.createdAt,
    });
    res.status(201).json(document);
  } catch (err) {
    req.log.error({ err }, "Failed to upload concessionaria document");
    res.status(500).json({ message: "Não foi possível enviar o documento" });
  }
});

router.delete("/concessionarias/:id/documents/:documentId", async (req, res) => {
  try {
    const concessionariaId = Number(req.params.id);
    const documentId = Number(req.params.documentId);
    if (!Number.isInteger(concessionariaId) || !Number.isInteger(documentId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      eq(concessionariaDocumentsTable.concessionariaId, concessionariaId),
    )).limit(1);
    if (!document) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }
    if (!ownsConcessionariaDocument(document, concessionariaId, documentId)) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }
    try {
      const file = await objectStorage.getObjectEntityFile(document.objectPath);
      await file.delete();
    } catch (err) {
      req.log.warn({ err, documentId }, "Could not remove concessionaria document object");
    }
    await db.delete(concessionariaDocumentsTable).where(eq(concessionariaDocumentsTable.id, documentId));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Failed to delete concessionaria document");
    res.status(500).json({ message: "Não foi possível excluir o documento" });
  }
});

router.get("/concessionarias/:id/documents/:documentId/download", async (req, res) => {
  try {
    const concessionariaId = Number(req.params.id);
    const documentId = Number(req.params.documentId);
    if (!Number.isInteger(concessionariaId) || !Number.isInteger(documentId)) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      eq(concessionariaDocumentsTable.concessionariaId, concessionariaId),
    )).limit(1);
    if (!document) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }
    const file = await objectStorage.getObjectEntityFile(document.objectPath);
    const response = await objectStorage.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    req.log.error({ err }, "Failed to download concessionaria document");
    res.status(500).json({ message: "Não foi possível baixar o documento" });
  }
});

export default router;
