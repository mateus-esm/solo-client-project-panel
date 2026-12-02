import { Router, type IRouter, type RequestHandler } from "express";
import { Readable } from "stream";
import multer from "multer";
import { db } from "@workspace/db";
import {
  concessionariasTable,
  concessionariaDocumentsTable,
  plantsTable,
} from "@workspace/db/schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { ObjectStorageService } from "../../lib/objectStorage";
import { ownsConcessionariaDocument } from "../../lib/concessionarias";
import { syncConcessionariaTrackingLinks } from "../../lib/concessionaria-sync";
import { indexConcessionariaDocument, searchConcessionariaNorms, type NormSearchScope } from "../../lib/concessionaria-norms";
import { answerConcessionariaNormQuestion } from "../../lib/concessionaria-norm-answer";
import { validateNormSearchQuery } from "../../lib/concessionaria-pdf";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const MAX_CONCESSIONARIA_DOCUMENT_SIZE = 50 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_CONCESSIONARIA_DOCUMENT_SIZE } });
const ALLOWED_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

const uploadSingle: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      res.status(400).json({ message: "Arquivo inválido ou muito grande (máx. 50 MB)" });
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
  links: z.preprocess((value) => Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && !Object.values(item).every((field) => !String(field ?? "").trim()))
    : value, z.array(z.object({
    label: z.string().trim().min(1).max(120),
    url: z.string().trim().url(),
  })).max(30)).default([]),
  contacts: z.preprocess((value) => Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && !Object.values(item).every((field) => !String(field ?? "").trim()))
    : value, z.array(z.object({
    name: z.string().trim().min(1).max(120),
    role: z.string().trim().max(120).nullable().optional(),
    phone: z.string().trim().max(60)
      .refine((value) => !value || value.replace(/\D/g, "").length >= 8, "Informe um telefone completo.")
      .nullable().optional(),
    email: z.string().trim().email().or(z.literal("")).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })).max(30)).default([]),
});

const concessionariaDocumentMetadataSchema = z.object({
  title: z.string().trim().min(1).max(180),
  sourceUrl: z.string().trim().url().or(z.literal("")).optional(),
  versionLabel: z.string().trim().max(100).optional(),
  referenceDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(),
});

const documentUploadRequestSchema = z.object({
  name: z.string().trim().min(1).max(255),
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
  size: z.number().int().positive().max(MAX_CONCESSIONARIA_DOCUMENT_SIZE),
  uploadKey: z.string().uuid(),
});
const documentRegistrationSchema = concessionariaDocumentMetadataSchema.extend({
  name: z.string().trim().min(1).max(255),
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
  objectPath: z.string().startsWith("/objects/").max(1000),
  uploadKey: z.string().uuid(),
});
const normScopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("aneel") }),
  z.object({ type: z.literal("concessionaria"), id: z.number().int().positive() }),
]);

function parseNormRequest(body: unknown): { query: string; scope: NormSearchScope } | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const query = validateNormSearchQuery(value.query);
  const scope = normScopeSchema.safeParse(value.scope);
  return query && scope.success ? { query, scope: scope.data } : null;
}

function normDownloadUrl(match: { concessionariaId: number | null; documentId: number }) {
  return match.concessionariaId === null
    ? `/api/internal/concessionarias/aneel/documents/${match.documentId}/download?inline=true`
    : `/api/internal/concessionarias/${match.concessionariaId}/documents/${match.documentId}/download?inline=true`;
}

function validationMessage(issues: z.ZodIssue[]) {
  const first = issues[0];
  if (!first) return "Dados inválidos.";
  const fieldPath = first.path.join(".");
  if (fieldPath.includes("links")) return `Revise os links: informe um nome e uma URL válida em cada linha preenchida.`;
  if (fieldPath.includes("contacts")) return `Revise os contatos: informe o nome e corrija e-mail ou telefone incompleto.`;
  return first.message;
}

async function createUploadUrl(contentType: string) {
  const uploadURL = await objectStorage.getObjectEntityUploadURL();
  return { uploadURL, objectPath: objectStorage.normalizeObjectEntityPath(uploadURL), contentType };
}

async function saveRegisteredDocument(
  concessionariaId: number | null,
  data: z.infer<typeof documentRegistrationSchema>,
) {
  const [document] = await db.insert(concessionariaDocumentsTable).values({
    concessionariaId,
    uploadKey: data.uploadKey,
    name: data.name,
    title: data.title,
    objectPath: data.objectPath,
    contentType: data.contentType,
    sourceUrl: data.sourceUrl || null,
    versionLabel: data.versionLabel || null,
    referenceDate: data.referenceDate || null,
  }).onConflictDoNothing().returning({
    id: concessionariaDocumentsTable.id,
    concessionariaId: concessionariaDocumentsTable.concessionariaId,
    name: concessionariaDocumentsTable.name,
    title: concessionariaDocumentsTable.title,
    contentType: concessionariaDocumentsTable.contentType,
    sourceUrl: concessionariaDocumentsTable.sourceUrl,
    versionLabel: concessionariaDocumentsTable.versionLabel,
    referenceDate: concessionariaDocumentsTable.referenceDate,
    indexStatus: concessionariaDocumentsTable.indexStatus,
    indexError: concessionariaDocumentsTable.indexError,
    createdAt: concessionariaDocumentsTable.createdAt,
  });
  if (!document) {
    const [existing] = await db.select({
      id: concessionariaDocumentsTable.id,
      concessionariaId: concessionariaDocumentsTable.concessionariaId,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
      createdAt: concessionariaDocumentsTable.createdAt,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.uploadKey, data.uploadKey)).limit(1);
    if (!existing || existing.concessionariaId !== concessionariaId) {
      throw new Error("Não foi possível registrar o documento.");
    }
    return existing;
  }
  const indexStatus = await indexConcessionariaDocument(document.id);
  const [indexedDocument] = await db.select({
    indexError: concessionariaDocumentsTable.indexError,
  }).from(concessionariaDocumentsTable)
    .where(eq(concessionariaDocumentsTable.id, document.id)).limit(1);
  return { ...document, indexStatus, indexError: indexedDocument?.indexError ?? null };
}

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
        .map(({ id, name, title, contentType, sourceUrl, versionLabel, referenceDate, indexStatus, indexError, createdAt }) => ({
          id, name, title, contentType, sourceUrl, versionLabel, referenceDate, indexStatus, indexError, createdAt,
        })),
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to list concessionarias");
    res.status(500).json({ message: "Não foi possível carregar as concessionárias" });
  }
});

router.post("/concessionarias/normas/search", async (req, res) => {
  const request = parseNormRequest(req.body);
  if (!request) {
    res.status(400).json({ message: "Informe uma busca válida e selecione uma concessionária ou as normas da ANEEL." });
    return;
  }
  try {
    const result = await searchConcessionariaNorms(request.query, request.scope);
    res.json({
      ...result,
      matches: result.matches.map((match) => ({
        ...match,
        downloadUrl: normDownloadUrl(match),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to search concessionaria norms");
    res.status(500).json({ message: "Não foi possível pesquisar os documentos." });
  }
});

router.post("/concessionarias/normas/answer", async (req, res) => {
  const request = parseNormRequest(req.body);
  if (!request) {
    res.status(400).json({ message: "Informe uma busca válida e selecione uma concessionária ou as normas da ANEEL." });
    return;
  }
  try {
    const { matches } = await searchConcessionariaNorms(request.query, request.scope);
    const answer = await answerConcessionariaNormQuestion(request.query, matches);
    res.json({
      ...answer,
      sources: matches.slice(0, 6).map((match, index) => ({
        id: `F${index + 1}`,
        ...match,
        downloadUrl: normDownloadUrl(match),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to answer concessionaria norm question");
    res.status(502).json({ message: "Não foi possível gerar a explicação. Tente novamente." });
  }
});

router.get("/concessionarias/aneel/documents", async (req, res) => {
  try {
    const documents = await db.select({
      id: concessionariaDocumentsTable.id,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
      createdAt: concessionariaDocumentsTable.createdAt,
    }).from(concessionariaDocumentsTable)
      .where(isNull(concessionariaDocumentsTable.concessionariaId))
      .orderBy(asc(concessionariaDocumentsTable.id));
    res.json(documents);
  } catch (err) {
    req.log.error({ err }, "Failed to list ANEEL documents");
    res.status(500).json({ message: "Não foi possível carregar as normas gerais da ANEEL." });
  }
});

router.post("/concessionarias/aneel/documents/upload-url", async (req, res) => {
  const parsed = documentUploadRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Selecione um PDF, JPG ou PNG válido." });
    return;
  }
  try {
    const [existing] = await db.select({
      id: concessionariaDocumentsTable.id,
      concessionariaId: concessionariaDocumentsTable.concessionariaId,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
      createdAt: concessionariaDocumentsTable.createdAt,
    }).from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.uploadKey, parsed.data.uploadKey),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
    if (existing) {
      res.json({ alreadyUploaded: true, existingDocument: existing });
      return;
    }
    res.json(await createUploadUrl(parsed.data.contentType));
  } catch (err) {
    req.log.error({ err }, "Failed to create ANEEL document upload URL");
    res.status(500).json({ message: "Não foi possível iniciar o envio do documento." });
  }
});

router.post("/concessionarias/aneel/documents/register", async (req, res) => {
  const parsed = documentRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Revise o título, o arquivo e os dados da referência." });
    return;
  }
  try {
    const document = await saveRegisteredDocument(null, parsed.data);
    res.status(201).json(document);
  } catch (err) {
    req.log.error({ err }, "Failed to register ANEEL document");
    res.status(500).json({ message: "O arquivo foi enviado, mas não foi possível salvar os dados da referência." });
  }
});

router.post("/concessionarias/aneel/documents/:documentId/index", async (req, res) => {
  const documentId = Number(req.params.documentId);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  const [document] = await db.select({ id: concessionariaDocumentsTable.id })
    .from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
  if (!document) {
    res.status(404).json({ message: "Documento da ANEEL não encontrado." });
    return;
  }
  try {
    const indexStatus = await indexConcessionariaDocument(documentId);
    const [updated] = await db.select({ indexError: concessionariaDocumentsTable.indexError })
      .from(concessionariaDocumentsTable).where(eq(concessionariaDocumentsTable.id, documentId)).limit(1);
    res.json({ indexStatus, indexError: updated?.indexError ?? null });
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to reindex ANEEL document");
    res.status(500).json({ message: "Não foi possível reprocessar o documento da ANEEL." });
  }
});

router.post("/concessionarias/aneel/documents/:documentId/upload-url", async (req, res) => {
  const documentId = Number(req.params.documentId);
  const parsed = documentUploadRequestSchema.safeParse(req.body);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ message: "Selecione um PDF, JPG ou PNG válido." });
    return;
  }
  const [document] = await db.select({ id: concessionariaDocumentsTable.id })
    .from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
  if (!document) {
    res.status(404).json({ message: "Documento da ANEEL não encontrado." });
    return;
  }
  try {
    res.json(await createUploadUrl(parsed.data.contentType));
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to create ANEEL replacement upload URL");
    res.status(500).json({ message: "Não foi possível iniciar a substituição do arquivo." });
  }
});

router.put("/concessionarias/aneel/documents/:documentId", async (req, res) => {
  const documentId = Number(req.params.documentId);
  const parsed = z.object({
    name: z.string().trim().min(1).max(255),
    contentType: z.enum(ALLOWED_CONTENT_TYPES),
    objectPath: z.string().startsWith("/objects/").max(1000),
  }).safeParse(req.body);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ message: "Selecione um arquivo PDF, JPG ou PNG válido." });
    return;
  }
  try {
    const [current] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
    if (!current) {
      res.status(404).json({ message: "Documento da ANEEL não encontrado." });
      return;
    }
    await db.update(concessionariaDocumentsTable).set({
      objectPath: parsed.data.objectPath,
      name: parsed.data.name,
      contentType: parsed.data.contentType,
      indexStatus: "pending",
      indexError: null,
      indexedAt: null,
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    try {
      const oldFile = await objectStorage.getObjectEntityFile(current.objectPath);
      await oldFile.delete();
    } catch (err) {
      req.log.warn({ err, documentId }, "Could not remove replaced ANEEL document object");
    }
    const indexStatus = await indexConcessionariaDocument(documentId);
    const [updated] = await db.select({
      indexError: concessionariaDocumentsTable.indexError,
    }).from(concessionariaDocumentsTable).where(eq(concessionariaDocumentsTable.id, documentId)).limit(1);
    res.json({ ok: true, indexStatus, indexError: updated?.indexError ?? null });
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to replace ANEEL document");
    res.status(500).json({ message: "Não foi possível substituir o documento da ANEEL." });
  }
});

router.delete("/concessionarias/aneel/documents/:documentId", async (req, res) => {
  const documentId = Number(req.params.documentId);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  try {
    const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
    if (!document) {
      res.status(404).json({ message: "Documento da ANEEL não encontrado." });
      return;
    }
    try {
      const file = await objectStorage.getObjectEntityFile(document.objectPath);
      await file.delete();
    } catch (err) {
      req.log.warn({ err, documentId }, "Could not remove ANEEL document object");
    }
    await db.delete(concessionariaDocumentsTable).where(eq(concessionariaDocumentsTable.id, documentId));
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to delete ANEEL document");
    res.status(500).json({ message: "Não foi possível excluir o documento da ANEEL." });
  }
});

router.get("/concessionarias/aneel/documents/:documentId/download", async (req, res) => {
  try {
    const documentId = Number(req.params.documentId);
    if (!Number.isInteger(documentId) || documentId <= 0) {
      res.status(400).json({ message: "ID inválido" });
      return;
    }
    const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      isNull(concessionariaDocumentsTable.concessionariaId),
    )).limit(1);
    if (!document) {
      res.status(404).json({ message: "Documento da ANEEL não encontrado." });
      return;
    }
    const file = await objectStorage.getObjectEntityFile(document.objectPath);
    const response = await objectStorage.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const inlinePdf = req.query.inline === "true" && document.contentType === "application/pdf";
    res.setHeader("Content-Disposition", `${inlinePdf ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(document.name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    else res.end();
  } catch (err) {
    req.log.error({ err }, "Failed to download ANEEL document");
    res.status(500).json({ message: "Não foi possível baixar o documento da ANEEL." });
  }
});

router.post("/concessionarias", async (req, res) => {
  try {
    const parsed = concessionariaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: validationMessage(parsed.error.issues), errors: parsed.error.issues });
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
      res.status(400).json({ message: validationMessage(parsed.error.issues), errors: parsed.error.issues });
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
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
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

router.post("/concessionarias/:id/documents/upload-url", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = documentUploadRequestSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ message: "Selecione um PDF, JPG ou PNG válido." });
    return;
  }
  const [parent] = await db.select({ id: concessionariasTable.id })
    .from(concessionariasTable).where(eq(concessionariasTable.id, id)).limit(1);
  if (!parent) {
    res.status(404).json({ message: "Concessionária não encontrada" });
    return;
  }
  try {
    const [existing] = await db.select({
      id: concessionariaDocumentsTable.id,
      concessionariaId: concessionariaDocumentsTable.concessionariaId,
      name: concessionariaDocumentsTable.name,
      title: concessionariaDocumentsTable.title,
      contentType: concessionariaDocumentsTable.contentType,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
      createdAt: concessionariaDocumentsTable.createdAt,
    }).from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.uploadKey, parsed.data.uploadKey),
      eq(concessionariaDocumentsTable.concessionariaId, id),
    )).limit(1);
    if (existing) {
      res.json({ alreadyUploaded: true, existingDocument: existing });
      return;
    }
    res.json(await createUploadUrl(parsed.data.contentType));
  } catch (err) {
    req.log.error({ err, concessionariaId: id }, "Failed to create concessionaria document upload URL");
    res.status(500).json({ message: "Não foi possível iniciar o envio do documento." });
  }
});

router.post("/concessionarias/:id/documents/register", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = documentRegistrationSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ message: "Revise o título, o arquivo e os dados da referência." });
    return;
  }
  const [parent] = await db.select({ id: concessionariasTable.id })
    .from(concessionariasTable).where(eq(concessionariasTable.id, id)).limit(1);
  if (!parent) {
    res.status(404).json({ message: "Concessionária não encontrada" });
    return;
  }
  try {
    const document = await saveRegisteredDocument(id, parsed.data);
    res.status(201).json(document);
  } catch (err) {
    req.log.error({ err, concessionariaId: id }, "Failed to register concessionaria document");
    res.status(500).json({ message: "O arquivo foi enviado, mas não foi possível salvar os dados da referência." });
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
    if (!ALLOWED_CONTENT_TYPES.some((contentType) => contentType === req.file?.mimetype)) {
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
      indexStatus: concessionariaDocumentsTable.indexStatus,
      indexError: concessionariaDocumentsTable.indexError,
      createdAt: concessionariaDocumentsTable.createdAt,
    });
    const indexStatus = await indexConcessionariaDocument(document.id);
    const [indexedDocument] = await db.select({
      indexError: concessionariaDocumentsTable.indexError,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.id, document.id)).limit(1);
    res.status(201).json({ ...document, indexStatus, indexError: indexedDocument?.indexError ?? null });
  } catch (err) {
    req.log.error({ err }, "Failed to upload concessionaria document");
    res.status(500).json({ message: "Não foi possível enviar o documento" });
  }
});

router.post("/concessionarias/:id/documents/:documentId/index", async (req, res) => {
  const concessionariaId = Number(req.params.id);
  const documentId = Number(req.params.documentId);
  if (!Number.isInteger(concessionariaId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  try {
    const [document] = await db.select({
      id: concessionariaDocumentsTable.id,
      concessionariaId: concessionariaDocumentsTable.concessionariaId,
    }).from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      eq(concessionariaDocumentsTable.concessionariaId, concessionariaId),
    )).limit(1);
    if (!document || !ownsConcessionariaDocument(document, concessionariaId, documentId)) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }
    const indexStatus = await indexConcessionariaDocument(documentId);
    const [updated] = await db.select({
      indexError: concessionariaDocumentsTable.indexError,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.id, documentId)).limit(1);
    res.json({ indexStatus, indexError: updated?.indexError ?? null });
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to reindex concessionaria document");
    res.status(500).json({ message: "Não foi possível reprocessar o documento." });
  }
});

router.put("/concessionarias/:id/documents/:documentId", uploadSingle, async (req, res) => {
  const concessionariaId = Number(req.params.id);
  const documentId = Number(req.params.documentId);
  if (!Number.isInteger(concessionariaId) || !Number.isInteger(documentId)) {
    res.status(400).json({ message: "ID inválido" });
    return;
  }
  if (!req.file || !ALLOWED_CONTENT_TYPES.some((contentType) => contentType === req.file?.mimetype)) {
    res.status(400).json({ message: "Selecione um PDF, JPG ou PNG válido." });
    return;
  }
  try {
    const [document] = await db.select().from(concessionariaDocumentsTable).where(and(
      eq(concessionariaDocumentsTable.id, documentId),
      eq(concessionariaDocumentsTable.concessionariaId, concessionariaId),
    )).limit(1);
    if (!document || !ownsConcessionariaDocument(document, concessionariaId, documentId)) {
      res.status(404).json({ message: "Documento não encontrado" });
      return;
    }
    const uploadURL = await objectStorage.getObjectEntityUploadURL();
    const objectPath = objectStorage.normalizeObjectEntityPath(uploadURL);
    const uploadResponse = await fetch(uploadURL, {
      method: "PUT",
      body: req.file.buffer,
      headers: { "Content-Type": req.file.mimetype },
    });
    if (!uploadResponse.ok) {
      res.status(502).json({ message: "Falha ao enviar o novo arquivo para o armazenamento." });
      return;
    }
    await db.update(concessionariaDocumentsTable).set({
      objectPath,
      name: req.file.originalname.slice(0, 255),
      contentType: req.file.mimetype,
      indexStatus: "pending",
      indexError: null,
      indexedAt: null,
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    try {
      const oldFile = await objectStorage.getObjectEntityFile(document.objectPath);
      await oldFile.delete();
    } catch (err) {
      req.log.warn({ err, documentId }, "Could not remove replaced concessionaria document object");
    }
    const indexStatus = await indexConcessionariaDocument(documentId);
    const [updated] = await db.select({
      name: concessionariaDocumentsTable.name,
      contentType: concessionariaDocumentsTable.contentType,
      indexError: concessionariaDocumentsTable.indexError,
    }).from(concessionariaDocumentsTable)
      .where(eq(concessionariaDocumentsTable.id, documentId)).limit(1);
    res.json({ ok: true, indexStatus, ...updated });
  } catch (err) {
    req.log.error({ err, documentId }, "Failed to replace concessionaria document");
    res.status(500).json({ message: "Não foi possível substituir o documento." });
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
    const inlinePdf = req.query.inline === "true" && document.contentType === "application/pdf";
    res.setHeader("Content-Disposition", `${inlinePdf ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(document.name)}`);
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
