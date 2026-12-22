import { existsSync } from "node:fs";
import { join } from "node:path";

export async function openPdf(bytes: Uint8Array, assets: string, quiet = false, asHeld = false) {
  for (const name of ["cmaps", "standard_fonts"]) {
    if (!existsSync(join(assets, name))) throw new Error(`the PDF library's ${name} data is missing from ${assets}`);
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: `${join(assets, "cmaps")}/`,
    cMapPacked: true,
    ...(asHeld ? { fontExtraProperties: true } : { standardFontDataUrl: `${join(assets, "standard_fonts")}/` }),
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    stopAtErrors: true,
    ...(quiet ? { verbosity: pdfjs.VerbosityLevel.ERRORS } : {}),
  });
  return { pdfjs, task };
}
