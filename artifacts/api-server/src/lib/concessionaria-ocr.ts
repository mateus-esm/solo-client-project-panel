import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import Tesseract from "tesseract.js";

const execFileAsync = promisify(execFile);
const OCR_CACHE_DIR = join(tmpdir(), "solo-concessionaria-ocr-cache");
const PDF_RENDER_DPI = 160;

let workerPromise: Promise<Awaited<ReturnType<typeof Tesseract.createWorker>>> | null = null;
let recognitionQueue = Promise.resolve();

function getOcrWorker() {
  if (!workerPromise) {
    workerPromise = Tesseract.createWorker("por+eng", undefined, {
      cachePath: OCR_CACHE_DIR,
    }).catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function recognizeImage(image: Buffer | Uint8Array): Promise<string> {
  const result = recognitionQueue.then(async () => {
    const worker = await getOcrWorker();
    const recognized = await worker.recognize(image);
    return recognized.data.text.replace(/\s+/g, " ").trim();
  });
  recognitionQueue = result.then(() => undefined, () => undefined);
  return result;
}

export async function recognizeConcessionariaImage(bytes: Uint8Array): Promise<string> {
  return recognizeImage(bytes);
}

export async function recognizeConcessionariaPdfPage(
  pdfBytes: Uint8Array,
  pageNumber: number,
): Promise<string> {
  const tempDir = await mkdtemp(join(tmpdir(), "solo-concessionaria-pdf-ocr-"));
  const pdfPath = join(tempDir, "source.pdf");
  const imagePrefix = join(tempDir, "page");
  const imagePath = `${imagePrefix}.png`;

  try {
    await writeFile(pdfPath, pdfBytes);
    await execFileAsync("pdftoppm", [
      "-f", String(pageNumber),
      "-l", String(pageNumber),
      "-singlefile",
      "-png",
      "-r", String(PDF_RENDER_DPI),
      pdfPath,
      imagePrefix,
    ], {
      timeout: 90_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return await recognizeImage(await readFile(imagePath));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
