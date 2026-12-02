import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  concessionariaDocumentPagesTable,
  concessionariaDocumentsTable,
  concessionariasTable,
} from "@workspace/db/schema";
import { ObjectStorageService } from "./objectStorage";
import { extractConcessionariaPdfPages, buildNormExcerpt } from "./concessionaria-pdf";

const objectStorage = new ObjectStorageService();
const MAX_SEARCH_RESULTS = 30;

export type NormSearchMatch = {
  documentId: number;
  concessionariaId: number;
  concessionaria: string;
  title: string;
  name: string;
  pageNumber: number;
  versionLabel: string | null;
  referenceDate: string | null;
  excerpt: string;
};

export type NormIndexStatus = "indexed" | "no_text" | "not_supported" | "failed" | "pending" | "indexing";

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

  if (document.contentType !== "application/pdf") {
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "not_supported",
      indexError: "A busca textual está disponível somente para PDFs.",
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    return "not_supported";
  }

  try {
    const file = await objectStorage.getObjectEntityFile(document.objectPath);
    const [bytes] = await file.download();
    const pages = await extractConcessionariaPdfPages(bytes);
    if (pages.length === 0) {
      await db.update(concessionariaDocumentsTable).set({
        indexStatus: "no_text",
        indexError: "Nenhum texto selecionável foi encontrado. PDFs escaneados não são pesquisáveis.",
      }).where(eq(concessionariaDocumentsTable.id, documentId));
      return "no_text";
    }

    await db.insert(concessionariaDocumentPagesTable).values(pages.map((page) => ({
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
        : "Falha ao processar o PDF. Tente novamente ou envie outra cópia pesquisável.";
    await db.update(concessionariaDocumentsTable).set({
      indexStatus: "failed",
      indexError: message,
      indexedAt: null,
    }).where(eq(concessionariaDocumentsTable.id, documentId));
    return "failed";
  }
}

export async function searchConcessionariaNorms(query: string) {
  const [rows, statuses] = await Promise.all([
    db.select({
      documentId: concessionariaDocumentsTable.id,
      concessionariaId: concessionariasTable.id,
      concessionaria: concessionariasTable.name,
      title: concessionariaDocumentsTable.title,
      name: concessionariaDocumentsTable.name,
      pageNumber: concessionariaDocumentPagesTable.pageNumber,
      content: concessionariaDocumentPagesTable.content,
      versionLabel: concessionariaDocumentsTable.versionLabel,
      referenceDate: concessionariaDocumentsTable.referenceDate,
    }).from(concessionariaDocumentPagesTable)
      .innerJoin(
        concessionariaDocumentsTable,
        eq(concessionariaDocumentPagesTable.documentId, concessionariaDocumentsTable.id),
      )
      .innerJoin(
        concessionariasTable,
        eq(concessionariaDocumentsTable.concessionariaId, concessionariasTable.id),
      )
      .where(and(
        eq(concessionariaDocumentsTable.indexStatus, "indexed"),
        sql`position(lower(${query}) in lower(${concessionariaDocumentPagesTable.content})) > 0`,
      ))
      .orderBy(
        sql`${concessionariaDocumentsTable.referenceDate} DESC NULLS LAST`,
        asc(concessionariaDocumentsTable.id),
        asc(concessionariaDocumentPagesTable.pageNumber),
      )
      .limit(MAX_SEARCH_RESULTS),
    db.select({ indexStatus: concessionariaDocumentsTable.indexStatus })
      .from(concessionariaDocumentsTable),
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
    pageNumber: row.pageNumber,
    versionLabel: row.versionLabel,
    referenceDate: row.referenceDate,
    excerpt: buildNormExcerpt(row.content, query),
  }));
  return { matches, summary };
}
