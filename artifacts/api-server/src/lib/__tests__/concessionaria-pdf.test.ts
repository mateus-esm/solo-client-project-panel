import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDocumentMock } = vi.hoisted(() => ({ getDocumentMock: vi.fn() }));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  getDocument: getDocumentMock,
}));

import {
  buildNormExcerpt,
  extractConcessionariaPdfPages,
  MAX_CONCESSIONARIA_PDF_PAGES,
  validateNormSearchQuery,
} from "../concessionaria-pdf";

describe("concessionaria PDF text extraction", () => {
  beforeEach(() => getDocumentMock.mockReset());

  it("extracts text page by page and preserves empty pages for OCR", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    const getPage = vi.fn()
      .mockResolvedValueOnce({ getTextContent: async () => ({ items: [{ str: "A tensão" }, { str: "máxima" }] }) })
      .mockResolvedValueOnce({ getTextContent: async () => ({ items: [] }) })
      .mockResolvedValueOnce({ getTextContent: async () => ({ items: [{ str: "é 13,8 kV" }] }) });
    getDocumentMock.mockReturnValue({ promise: Promise.resolve({ numPages: 3, getPage, destroy }), destroy });

    await expect(extractConcessionariaPdfPages(new Uint8Array([1, 2]))).resolves.toEqual([
      { pageNumber: 1, content: "A tensão máxima" },
      { pageNumber: 2, content: "" },
      { pageNumber: 3, content: "é 13,8 kV" },
    ]);
    expect(getDocumentMock).toHaveBeenCalledWith(expect.objectContaining({ data: expect.any(Uint8Array) }));
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("rejects PDFs beyond the page limit and still releases the parser", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    getDocumentMock.mockReturnValue({
      promise: Promise.resolve({ numPages: MAX_CONCESSIONARIA_PDF_PAGES + 1, destroy }),
      destroy,
    });
    await expect(extractConcessionariaPdfPages(new Uint8Array())).rejects.toThrow("páginas");
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("returns the exact matching excerpt and validates bounded literal searches", () => {
    expect(buildNormExcerpt("Texto inicial e REGRA de acesso final", "regra")).toContain("REGRA");
    expect(validateNormSearchQuery("  tensão máxima  ")).toBe("tensão máxima");
    expect(validateNormSearchQuery("x")).toBeNull();
    expect(validateNormSearchQuery("a".repeat(121))).toBeNull();
    expect(validateNormSearchQuery({ query: "energia" })).toBeNull();
  });
});
