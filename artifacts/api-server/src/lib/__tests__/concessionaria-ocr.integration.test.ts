import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recognizeConcessionariaImage, recognizeConcessionariaPdfPage } from "../concessionaria-ocr";
import { extractConcessionariaPdfPages } from "../concessionaria-pdf";

const execFileAsync = promisify(execFile);

// A real image-only PDF: the text below exists only as pixels, not PDF text.
function imageOnlyPdf(jpeg: Buffer) {
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 150] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"),
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1600 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
    (() => {
      const stream = Buffer.from("q 800 0 0 150 0 0 cm /Im0 Do Q");
      return Buffer.concat([
        Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),
        stream,
        Buffer.from("\nendstream"),
      ]);
    })(),
  ];
  const parts = [Buffer.from("%PDF-1.4\n")];
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.concat(parts).length);
    parts.push(Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from("\nendobj\n"));
  }
  const xref = Buffer.concat(parts).length;
  parts.push(Buffer.from(
    `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`,
  ));
  return Buffer.concat(parts);
}

describe.skipIf(process.env.RUN_OCR_SMOKE !== "1")("real local OCR", () => {
  it("reads an image and an image-only PDF without remote OCR", async () => {
    const directory = await mkdtemp(join(tmpdir(), "solo-ocr-test-"));
    try {
      const path = join(directory, "norma.jpg");
      await execFileAsync("magick", [
        "-size", "1600x300", "xc:white",
        "-font", "DejaVu-Sans", "-pointsize", "48", "-fill", "black",
        "-annotate", "+35+120", "NORMA TECNICA: INVERSOR SOLAR 220 VOLTS",
        "-colorspace", "sRGB", "-type", "TrueColor", path,
      ]);
      const image = await readFile(path);
      const imageText = await recognizeConcessionariaImage(image);
      expect(imageText.toUpperCase()).toContain("INVERSOR SOLAR");
      const pdf = imageOnlyPdf(image);
      const nativePages = await extractConcessionariaPdfPages(pdf);
      expect(nativePages).toEqual([{ pageNumber: 1, content: "" }]);
      const pdfText = await recognizeConcessionariaPdfPage(pdf, 1);
      expect(pdfText.toUpperCase()).toContain("INVERSOR SOLAR");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 120_000);
});
