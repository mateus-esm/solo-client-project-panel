import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  concessionariaDocumentPagesTable,
  concessionariaDocumentsTable,
  concessionariasTable,
} from "@workspace/db/schema";
import { ObjectStorageService } from "./objectStorage";
import {
  extractConcessionariaPdfPages,
  buildNormExcerpt,
  MAX_CONCESSIONARIA_EXTRACTED_CHARACTERS,
} from "./concessionaria-pdf";
import { recognizeConcessionariaImage, recognizeConcessionariaPdfPage } from "./concessionaria-ocr";
import { logger } from "./logger";

const objectStorage = new ObjectStorageService();
const MAX_SEARCH_RESULTS = 30;
const MAX_OCR_PAGES = 100;
const queuedDocuments = new Set<number>();
let indexQueue = Promise.resolve();

// Keep slow OCR outside the upload request and limit processing to one document at a time.
export async function queueConcessionariaDocumentIndex(documentId: number): Promise<NormIndexStatus> {
  if (queuedDocuments.has(documentId)) return "indexing";
  queuedDocuments.add(documentId);
  try {
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "pending",
      indexError: null,
    }).where(eq(concessionariaDocumentsTable.id, documentId));
  } catch (error) {
    queuedDocuments.delete(documentId);
    throw error;
  }
  indexQueue = indexQueue.then(async () => {
    try {
      await indexConcessionariaDocument(documentId);
    } catch (err) {
      logger.error({ err, documentId }, "Failed to index queued reference");
    } finally {
      queuedDocuments.delete(documentId);
    }
  });
  return "indexing";
}

export async function resumeConcessionariaIndexing() {
  const documents = await db.select({ id: concessionariaDocumentsTable.id })
    .from(concessionariaDocumentsTable)
    .where(inArray(concessionariaDocumentsTable.indexStatus, ["pending", "indexing"]));
  for (const document of documents) await queueConcessionariaDocumentIndex(document.id);
}

export type NormSearchMatch = {
  documentId: number;
  concessionariaId: number | null;
  concessionaria: string;
  title: string;
  name: string;
  sourceUrl?: string | null;
  pageNumber: number;
  versionLabel: string | null;
  referenceDate: string | null;
  excerpt: string;
};

export type NormIndexStatus = "indexed" | "no_text" | "not_supported" | "failed" | "pending" | "indexing";
export type NormSearchScope =
  | { type: "all" }
  | { type: "aneel" }
  | { type: "concessionaria"; id: number };

function scopeCondition(scope: NormSearchScope): SQL | undefined {
  if (scope.type === "aneel") return isNull(concessionariaDocumentsTable.concessionariaId);
  if (scope.type === "concessionaria") return eq(concessionariaDocumentsTable.concessionariaId, scope.id);
  return undefined;
}

export async function indexConcessionariaDocument(documentId: number): Promise<NormIndexStatus | null> {
  const [document] = await db.select({
    id: concessionariaDocumentsTable.id,
    objectPath: concessionariaDocumentsTable.objectPath,
    contentType: concessionariaDocumentsTable.contentType,
  }).from(concessionariaDocumentsTable)
    .where(eq(concessionariaDocumentsTable.id, documentId))
    .limit(1);
  if (!document) return null;

  await db.update(concessionariaDocumentsTable).set({
    indexStatus: "indexing",
    indexError: null,
    indexedAt: null,
  }).where(eq(concessionariaDocumentsTable.id, documentId));
  await db.delete(concessionariaDocumentPagesTable)
    .where(eq(concessionariaDocumentPagesTable.documentId, documentId));

  if (!["application/pdf", "image/jpeg", "image/png"].includes(document.contentType)) {
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "not_supported",
      indexError: "Formato não compatível com a busca. Envie PDF, JPG ou PNG.",
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    return "not_supported";
  }

  try {
    const file = await objectStorage.getObjectEntityFile(document.objectPath);
    const [bytes] = await file.download();
    const pages = document.contentType === "application/pdf"
      ? await extractConcessionariaPdfPages(bytes)
      : [{ pageNumber: 1, content: "" }];
    if (pages.filter((page) => !page.content.trim()).length > MAX_OCR_PAGES) {
      throw new Error(`OCR: limite de ${MAX_OCR_PAGES} páginas digitalizadas por arquivo. Divida o documento em partes.`);
    }
    const deadline = Date.now() + 12 * 60_000;
    for (const page of pages) {
      if (page.content.trim()) continue;
      if (Date.now() > deadline) throw new Error("OCR: tempo total excedido. Divida o documento em arquivos menores.");
      page.content = document.contentType === "application/pdf"
        ? await recognizeConcessionariaPdfPage(bytes, page.pageNumber)
        : await recognizeConcessionariaImage(bytes);
      if (page.content.length > 0) {
        const totalCharacters = pages.reduce((total, current) => total + current.content.length, 0);
        if (totalCharacters > MAX_CONCESSIONARIA_EXTRACTED_CHARACTERS) {
          throw new Error("O texto extraído excede o limite de processamento.");
        }
      }
    }
    const searchablePages = pages.filter((page) => page.content.trim());
    if (searchablePages.length === 0) {
      await db.update(concessionariaDocumentsTable).set({
        indexStatus: "no_text",
        indexError: "Não foi possível reconhecer texto. Envie uma versão mais nítida ou pesquisável.",
      }).where(eq(concessionariaDocumentsTable.id, documentId));
      return "no_text";
    }

    await db.insert(concessionariaDocumentPagesTable).values(searchablePages.map((page) => ({
      documentId,
      pageNumber: page.pageNumber,
      content: page.content,
    })));
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "indexed",
      indexError: null,
      indexedAt: new Date(),
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    return "indexed";
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("PDF excede o limite")
      ? error.message
      : error instanceof Error && error.message.startsWith("O texto extraído excede")
        ? error.message
        : error instanceof Error && error.message.startsWith("OCR:")
          ? error.message
          : "Falha no OCR. Tente novamente ou envie uma cópia mais nítida e pesquisável.";
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "failed",
      indexError: message,
      indexedAt: null,
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    return "failed";
  }
}

export async function searchConcessionariaNorms(query: string, scope: NormSearchScope = { type: "all" }) {
  const selectedScope = scopeCondition(scope);
  const conditions = [
    eq(concessionariaDocumentsTable.indexStatus, "indexed"),
    sql`position(lower(${query}) in lower(${concessionariaDocumentPagesTable.content})) > 0`,
    ...(selectedScope ? [selectedScope] : []),
  ];
  const statusQueryBuilder = db.select({ indexStatus: concessionariaDocumentsTable.indexStatus })
    .from(concessionariaDocumentsTable);
  const statusQuery = selectedScope ? statusQueryBuilder.where(selectedScope) : statusQueryBuilder;
  const [rows, statuses] = await Promise.all([
    db.select({
      documentId: concessionariaDocumentsTable.id,
      concessionariaId: concessionariaDocumentsTable.concessionariaId,
      concessionaria: sql<string>`coalesce(${concessionariasTable.name}, 'ANEEL')`,
      title: concessionariaDocumentsTable.title,
      name: concessionariaDocumentsTable.name,
      sourceUrl: concessionariaDocumentsTable.sourceUrl,
      pageNumber: concessionariaDocumentPagesTable.pageNumber,
      content: concessionariaDocumentPagesTable.content,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
    }).from(concessionariaDocumentPagesTable)
      .innerJoin(
        concessionariaDocumentsTable,
        eq(concessionariaDocumentPagesTable.documentId, concessionariaDocumentsTable.id),
      )
      .leftJoin(
        concessionariasTable,
        eq(concessionariaDocumentsTable.concessionariaId, concessionariasTable.id),
      )
      .where(and(...conditions))
      .orderBy(
        sql`${concessionariaDocumentsTable.referenceDate} DESC NULLS LAST`,
        asc(concessionariaDocumentsTable.id),
        asc(concessionariaDocumentPagesTable.pageNumber),
      )
      .limit(MAX_SEARCH_RESULTS),
    statusQuery,
  ]);

  const summary = {
    pending: 0,
    failed: 0,
    indexing: 0,
    noText: 0,
    unsupported: 0,
    indexed: 0,
  };
  for (const row of statuses) {
    if (row.indexStatus === "pending") summary.pending += 1;
    else if (row.indexStatus === "failed") summary.failed += 1;
    else if (row.indexStatus === "indexing") summary.indexing += 1;
    else if (row.indexStatus === "no_text") summary.noText += 1;
    else if (row.indexStatus === "not_supported") summary.unsupported += 1;
    else if (row.indexStatus === "indexed") summary.indexed += 1;
  }

  const matches: NormSearchMatch[] = rows.map((row) => ({
    documentId: row.documentId,
    concessionariaId: row.concessionariaId,
    concessionaria: row.concessionaria,
    title: row.title,
    name: row.name,
    sourceUrl: row.sourceUrl,
    pageNumber: row.pageNumber,
    versionLabel: row.versionLabel,
    referenceDate: row.referenceDate,
    excerpt: buildNormExcerpt(row.content, query),
  }));
  return { matches, summary };
}
