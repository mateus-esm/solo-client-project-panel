import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import Tesseract from "tesseract.js";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const OCR_LANGUAGE_DATA_DIR = join(tmpdir(), "solo-concessionaria-tessdata");
const PDF_RENDER_DPI = 160;

let workerPromise: Promise<Awaited<ReturnType<typeof Tesseract.createWorker>>> | null = null;
let recognitionQueue = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

async function getOcrWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      await mkdir(OCR_LANGUAGE_DATA_DIR, { recursive: true });
      await Promise.all(["por", "eng"].map(async (code) => {
        const languagePackage = require(`@tesseract.js-data/${code}`) as { langPath: string };
        await copyFile(
          join(`${languagePackage.langPath}_best_int`, `${code}.traineddata.gz`),
          join(OCR_LANGUAGE_DATA_DIR, `${code}.traineddata.gz`),
        );
      }));
      return Tesseract.createWorker("por+eng", undefined, {
        cacheMethod: "none",
        langPath: OCR_LANGUAGE_DATA_DIR,
      });
    })().catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function recognizeImage(image: Buffer | Uint8Array): Promise<string> {
  const result = recognitionQueue.then(async () => {
    clearTimeout(idleTimer);
    const worker = await getOcrWorker();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const activeWorkerPromise = workerPromise;
    try {
      const recognized = await Promise.race([
        worker.recognize(Buffer.from(image)),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("OCR: tempo de leitura excedido. Envie páginas menores e mais nítidas.")), 90_000);
        }),
      ]);
      return recognized.data.text.replace(/\s+/g, " ").trim();
    } catch (error) {
      workerPromise = null;
      await worker.terminate();
      throw error;
    } finally {
      clearTimeout(timeout);
      idleTimer = setTimeout(() => {
        if (workerPromise === activeWorkerPromise) workerPromise = null;
        void worker.terminate();
      }, 30_000);
      idleTimer.unref();
    }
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
