import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const MAX_CONCESSIONARIA_PDF_PAGES = 500;
export const MAX_CONCESSIONARIA_EXTRACTED_CHARACTERS = 5_000_000;

export type ExtractedPdfPage = { pageNumber: number; content: string };

export async function extractConcessionariaPdfPages(
  buffer: Uint8Array,
): Promise<ExtractedPdfPage[]> {
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useWorkerFetch: false,
  });
  const pdf = await loadingTask.promise;

  try {
    if (pdf.numPages > MAX_CONCESSIONARIA_PDF_PAGES) {
      throw new Error(`PDF excede o limite de ${MAX_CONCESSIONARIA_PDF_PAGES} páginas.`);
    }
    const pages: ExtractedPdfPage[] = [];
    let totalCharacters = 0;

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const text = await page.getTextContent();
      const content = text.items
        .flatMap((item) => ("str" in item ? [item.str] : []))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      totalCharacters += content.length;
      if (totalCharacters > MAX_CONCESSIONARIA_EXTRACTED_CHARACTERS) {
        throw new Error("O texto extraído excede o limite de processamento.");
      }
      if (content) pages.push({ pageNumber, content });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export function buildNormExcerpt(content: string, query: string, maxLength = 700): string {
  const startAt = content.toLocaleLowerCase("pt-BR").indexOf(query.toLocaleLowerCase("pt-BR"));
  if (startAt < 0) return content.slice(0, maxLength);
  const context = Math.max(0, Math.floor((maxLength - query.length) / 2));
  const start = Math.max(0, startAt - context);
  const end = Math.min(content.length, start + maxLength);
  return `${start > 0 ? "…" : ""}${content.slice(start, end)}${end < content.length ? "…" : ""}`;
}

export function validateNormSearchQuery(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const query = value.trim();
  return query.length >= 2 && query.length <= 120 ? query : null;
}

