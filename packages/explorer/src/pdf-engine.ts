import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

export const DRAW_LIMITS = { canvasPixels: 16_000_000, imagePixels: 100_000_000, ms: 60_000 };

export class CannotDraw extends Error {}

const STUCK = "The part of the page that draws PDFs failed or stopped answering. While browse is running, loading the page again starts it afresh.";

export interface PdfPages {
  pageCount: number;
  draw(page: number, canvas: HTMLCanvasElement, width: number, stop: AbortSignal): Promise<void>;
  close(): void;
}

export interface PdfEngine {
  open(bytes: Uint8Array, data: (name: string) => Promise<Uint8Array>): Promise<PdfPages>;
}

export function canvasSize(across: number, down: number, width: number): { width: number; height: number; scale: number } {
  let scale = width / across;
  if (across * down * scale * scale > DRAW_LIMITS.canvasPixels) scale = Math.sqrt(DRAW_LIMITS.canvasPixels / (across * down));
  return { width: Math.max(1, Math.floor(across * scale)), height: Math.max(1, Math.floor(down * scale)), scale };
}

export function startPdfEngine(script = "/pdf-worker.js"): PdfEngine {
  let broken = false;
  let worker: InstanceType<typeof pdfjs.PDFWorker> | undefined;
  try {
    const port = new Worker(script, { type: "module" });
    port.addEventListener("error", () => (broken = true));
    worker = pdfjs.PDFWorker.create({ port });
  } catch {
    broken = true;
  }
  const timed = <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      work,
      new Promise<never>((_, reject) => (timer = setTimeout(() => {
        broken = true;
        reject(new CannotDraw(STUCK));
      }, DRAW_LIMITS.ms))),
    ]).finally(() => clearTimeout(timer));
  };
  return {
    async open(bytes, data) {
      if (broken || !worker) throw new CannotDraw(STUCK);
      class ProvedData {
        async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
          const folder = kind === "cMapUrl" ? "cmaps" : kind === "standardFontDataUrl" ? "standard_fonts" : undefined;
          if (!folder) throw new Error(`The page gives the PDF library no ${kind}.`);
          return (await data(`${folder}/${filename}`)).slice();
        }
      }
      const task = pdfjs.getDocument({
        data: bytes.slice(),
        worker,
        cMapUrl: "cmaps/", cMapPacked: true, standardFontDataUrl: "standard_fonts/",
        wasmUrl: "/pdfjs/",
        BinaryDataFactory: ProvedData,
        useWorkerFetch: false, useWasm: false,
        enableXfa: false,
        disableFontFace: true, useSystemFonts: false,
        disableWorkerRendering: true,
        maxImageSize: DRAW_LIMITS.imagePixels,
        verbosity: pdfjs.VerbosityLevel.ERRORS,
      });
      let document: Awaited<typeof task.promise>;
      try {
        document = await timed(task.promise);
      } catch (error) {
        void task.destroy().catch(() => {});
        if (error instanceof CannotDraw) throw error;
        throw new CannotDraw((error as { name?: string }).name === "PasswordException" ? "The PDF is encrypted and needs a password." : "The PDF library could not read this file as a PDF.");
      }
      return {
        pageCount: document.numPages,
        async draw(number, canvas, width, stop) {
          if (broken) throw new CannotDraw(STUCK);
          try {
            const page = await timed(document.getPage(number));
            const view = page.getViewport({ scale: 1 });
            const size = canvasSize(view.width, view.height, width);
            if (stop.aborted) return;
            canvas.width = size.width;
            canvas.height = size.height;
            const task = page.render({ canvas, viewport: page.getViewport({ scale: size.scale }), annotationMode: pdfjs.AnnotationMode.DISABLE });
            const cancel = () => task.cancel();
            stop.addEventListener("abort", cancel, { once: true });
            try {
              await timed(task.promise);
            } finally {
              stop.removeEventListener("abort", cancel);
            }
          } catch (error) {
            if (stop.aborted) return;
            throw error instanceof CannotDraw ? error : new CannotDraw("The PDF library could not draw this page.");
          }
        },
        close: () => void task.destroy().catch(() => {}),
      };
    },
  };
}

export function statedSize(bytes: Uint8Array, type: string): { width: number; height: number } | undefined {
  const two = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  const four = (at: number) => two(at) * 65536 + two(at + 2);
  if (type === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 24 || !signature.every((value, i) => bytes[i] === value) || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return undefined;
    return { width: four(16), height: four(20) };
  }
  if (type === "image/jpeg") {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
    for (let at = 2; at + 9 < bytes.length; ) {
      if (bytes[at] !== 0xff) return undefined;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) at += 1;
      else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: two(at + 7), height: two(at + 5) };
      else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
      else if (marker === 0xd9 || marker === 0xda) return undefined;
      else at += 2 + two(at + 2);
    }
  }
  return undefined;
}

export async function drawImage(bytes: Uint8Array<ArrayBuffer>, type: string, canvas: HTMLCanvasElement, width: number, stop: AbortSignal): Promise<void> {
  const stated = statedSize(bytes, type);
  if (!stated || stated.width < 1 || stated.height < 1) throw new CannotDraw(`The file does not begin as a ${type} image does.`);
  if (stated.width * stated.height > DRAW_LIMITS.imagePixels) throw new CannotDraw(`The image states ${stated.width} by ${stated.height} pixels, more than the page decodes.`);
  const picture = await createImageBitmap(new Blob([bytes], { type })).catch(() => {
    throw new CannotDraw("The browser could not decode the image.");
  });
  try {
    if (stop.aborted) return;
    const size = canvasSize(picture.width, picture.height, Math.min(width, picture.width));
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new CannotDraw("The browser gave no canvas to draw on.");
    context.drawImage(picture, 0, 0, size.width, size.height);
  } finally {
    picture.close();
  }
}
