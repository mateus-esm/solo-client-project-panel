import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbMock, downloadMock, extractMock, recognizeImageMock, recognizePdfPageMock, documentRecord } = vi.hoisted(() => ({
  dbMock: {
    select: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
  },
  downloadMock: vi.fn(),
  extractMock: vi.fn(),
  recognizeImageMock: vi.fn(),
  recognizePdfPageMock: vi.fn(),
  documentRecord: {
    id: 7,
    objectPath: "/objects/normas/7",
    contentType: "application/pdf",
  },
}));

vi.mock("@workspace/db", () => ({ db: dbMock }));
vi.mock("../objectStorage", () => ({
  ObjectStorageService: class {
    getObjectEntityFile = vi.fn().mockResolvedValue({ download: downloadMock });
  },
}));
vi.mock("../concessionaria-pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../concessionaria-pdf")>();
  return { ...actual, extractConcessionariaPdfPages: extractMock };
});
vi.mock("../concessionaria-ocr", () => ({
  recognizeConcessionariaImage: recognizeImageMock,
  recognizeConcessionariaPdfPage: recognizePdfPageMock,
}));

import {
  concessionariaDocumentPagesTable,
  concessionariaDocumentsTable,
  concessionariasTable,
} from "@workspace/db/schema";
import { indexConcessionariaDocument, searchConcessionariaNorms } from "../concessionaria-norms";

function updateBuilder() {
  const builder = { set: vi.fn(() => builder), where: vi.fn().mockResolvedValue(undefined) };
  return builder;
}

describe("concessionaria document indexing and literal search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const selection = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockImplementation(() => Promise.resolve([{ ...documentRecord }])),
    };
    dbMock.select.mockReturnValue(selection);
    const deletion = { where: vi.fn().mockResolvedValue(undefined) };
    dbMock.delete.mockReturnValue(deletion);
    dbMock.update.mockImplementation(() => updateBuilder());
    dbMock.insert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
    downloadMock.mockResolvedValue([Buffer.from("pdf")]);
    extractMock.mockResolvedValue([]);
    recognizeImageMock.mockResolvedValue("");
    recognizePdfPageMock.mockResolvedValue("");
    Object.assign(documentRecord, {
      id: 7,
      objectPath: "/objects/normas/7",
      contentType: "application/pdf",
    });
  });

  it("stores extracted page text and marks the document indexed", async () => {
    extractMock.mockResolvedValue([
      { pageNumber: 2, content: "Requisitos de acesso e tensão" },
      { pageNumber: 8, content: "Prazo para análise" },
    ]);

    await expect(indexConcessionariaDocument(7)).resolves.toBe("indexed");
    expect(dbMock.delete).toHaveBeenCalledWith(concessionariaDocumentPagesTable);
    expect(dbMock.insert).toHaveBeenCalledWith(concessionariaDocumentPagesTable);
    expect(dbMock.insert.mock.results[0].value.values).toHaveBeenCalledWith([
      { documentId: 7, pageNumber: 2, content: "Requisitos de acesso e tensão" },
      { documentId: 7, pageNumber: 8, content: "Prazo para análise" },
    ]);
    expect(dbMock.update.mock.results.at(-1)?.value.set).toHaveBeenCalledWith(expect.objectContaining({
      indexStatus: "indexed",
      indexError: null,
      indexedAt: expect.any(Date),
    }));
  });

  it("OCRs only scanned pages in a mixed-text PDF", async () => {
    extractMock.mockResolvedValueOnce([
      { pageNumber: 1, content: "Texto nativo do PDF" },
      { pageNumber: 2, content: "" },
    ]);
    recognizePdfPageMock.mockResolvedValueOnce("Texto reconhecido na página escaneada");

    await expect(indexConcessionariaDocument(7)).resolves.toBe("indexed");
    expect(recognizePdfPageMock).toHaveBeenCalledWith(expect.any(Buffer), 2);
    expect(dbMock.insert.mock.results[0].value.values).toHaveBeenCalledWith([
      { documentId: 7, pageNumber: 1, content: "Texto nativo do PDF" },
      { documentId: 7, pageNumber: 2, content: "Texto reconhecido na página escaneada" },
    ]);
  });

  it("OCRs uploaded images and recognizes scanned PDF text", async () => {
    Object.assign(documentRecord, { contentType: "image/png" });
    recognizeImageMock.mockResolvedValueOnce("Texto reconhecido da imagem");
    await expect(indexConcessionariaDocument(7)).resolves.toBe("indexed");
    expect(recognizeImageMock).toHaveBeenCalledWith(expect.any(Buffer));
    expect(extractMock).not.toHaveBeenCalled();

    vi.clearAllMocks();
    dbMock.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ ...documentRecord, contentType: "application/pdf" }]),
    });
    dbMock.delete.mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    dbMock.update.mockImplementation(() => updateBuilder());
    dbMock.insert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
    downloadMock.mockResolvedValue([Buffer.from("pdf")]);
    extractMock.mockResolvedValueOnce([{ pageNumber: 1, content: "" }]);
    recognizePdfPageMock.mockResolvedValueOnce("Texto reconhecido no PDF");

    await expect(indexConcessionariaDocument(7)).resolves.toBe("indexed");
    expect(recognizePdfPageMock).toHaveBeenCalledWith(expect.any(Buffer), 1);
  });

  it("marks files with no recognizable text and saves OCR errors", async () => {
    extractMock.mockResolvedValueOnce([{ pageNumber: 1, content: "" }]);
    await expect(indexConcessionariaDocument(7)).resolves.toBe("no_text");
    expect(dbMock.update.mock.results.at(-1)?.value.set).toHaveBeenCalledWith(expect.objectContaining({
      indexStatus: "no_text",
    }));

    extractMock.mockResolvedValueOnce([{ pageNumber: 1, content: "" }]);
    recognizePdfPageMock.mockRejectedValueOnce(new Error("OCR engine unavailable"));
    await expect(indexConcessionariaDocument(7)).resolves.toBe("failed");
    expect(dbMock.update.mock.results.at(-1)?.value.set).toHaveBeenCalledWith(expect.objectContaining({
      indexStatus: "failed",
      indexError: "Falha no OCR. Tente novamente ou envie uma cópia mais nítida e pesquisável.",
    }));
  });

  it("searches only concessionaria document pages and returns literal page citations", async () => {
    const rows = [{
      documentId: 21,
      concessionariaId: 4,
      concessionaria: "Distribuidora CE",
      title: "Norma de acesso",
      name: "norma.pdf",
      sourceUrl: null,
      pageNumber: 12,
      content: "O inversor deve atender ao requisito técnico.",
      versionLabel: "Rev. 2",
      referenceDate: "2026-05-01",
    }];
    const queryBuilder = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(rows),
    };
    dbMock.select
      .mockReturnValueOnce({ from: vi.fn().mockResolvedValue([{ indexStatus: "indexed" }, { indexStatus: "no_text" }]) })
      .mockReturnValueOnce(queryBuilder);

    const result = await searchConcessionariaNorms("inversor");
    expect(queryBuilder.from).toHaveBeenCalledWith(concessionariaDocumentPagesTable);
    expect(queryBuilder.innerJoin).toHaveBeenNthCalledWith(1, concessionariaDocumentsTable, expect.anything());
    expect(queryBuilder.leftJoin).toHaveBeenCalledWith(concessionariasTable, expect.anything());
    expect(result.matches[0]).toMatchObject({
      documentId: 21,
      pageNumber: 12,
      versionLabel: "Rev. 2",
      excerpt: "O inversor deve atender ao requisito técnico.",
    });
    expect(result.summary).toMatchObject({ indexed: 1, noText: 1 });
  });

  it("limits ANEEL searches and status summaries to unassigned general documents", async () => {
    const queryBuilder = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{
        documentId: 31,
        concessionariaId: null,
        concessionaria: "ANEEL",
        title: "Resolução normativa",
        name: "resolucao.pdf",
        sourceUrl: "https://www.gov.br/aneel/resolucao",
        pageNumber: 3,
        content: "Regras gerais para conexão.",
        versionLabel: "2026",
        referenceDate: "2026-01-15",
      }]),
    };
    const statusBuilder = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{ indexStatus: "indexed" }]),
    };
    dbMock.select.mockReturnValueOnce(statusBuilder).mockReturnValueOnce(queryBuilder);

    const result = await searchConcessionariaNorms("conexão", { type: "aneel" });
    expect(queryBuilder.leftJoin).toHaveBeenCalledWith(concessionariasTable, expect.anything());
    expect(queryBuilder.where).toHaveBeenCalledWith(expect.anything());
    expect(statusBuilder.where).toHaveBeenCalledWith(expect.anything());
    expect(result.matches[0]).toMatchObject({
      documentId: 31,
      concessionariaId: null,
      concessionaria: "ANEEL",
      sourceUrl: "https://www.gov.br/aneel/resolucao",
      pageNumber: 3,
    });
    expect(result.summary.indexed).toBe(1);
  });

  it("applies a selected concessionaria id to search and document status counts", async () => {
    const queryBuilder = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    };
    const statusBuilder = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{ indexStatus: "pending" }]),
    };
    dbMock.select.mockReturnValueOnce(statusBuilder).mockReturnValueOnce(queryBuilder);

    const result = await searchConcessionariaNorms("inversor", { type: "concessionaria", id: 4 });
    expect(queryBuilder.where).toHaveBeenCalledWith(expect.anything());
    expect(statusBuilder.where).toHaveBeenCalledWith(expect.anything());
    expect(result.matches).toEqual([]);
    expect(result.summary.pending).toBe(1);
  });
});
