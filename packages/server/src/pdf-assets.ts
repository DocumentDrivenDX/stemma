import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PDF_SCRIPTS: Record<string, string> = {
  "/pdf-worker.js": "pdf-worker.js",
  "/pdfjs/pdf.worker.min.js": "pdf.worker.min.js",
  "/pdfjs/openjpeg_nowasm_fallback.js": "openjpeg_nowasm_fallback.js",
  "/pdfjs/jbig2_nowasm_fallback.js": "jbig2_nowasm_fallback.js",
};

export function pdfData(directory: string): Map<string, Uint8Array> {
  return new Map(["cmaps", "standard_fonts"].flatMap((folder) => readdirSync(join(directory, folder))
    .filter((name) => !name.startsWith("LICENSE"))
    .map((name) => [`${folder}/${name}`, readFileSync(join(directory, folder, name))] as const)));
}
