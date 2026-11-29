// How the pinned pdf.js is opened to read a file's text and what else it states.
// It runs no document script, follows no link, opens no attachment and makes no
// network request, and a page that cannot be read fails the whole reading.
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * With `quiet`, the library prints errors only, so that nothing of its own reaches a command's output. With `asHeld`,
 * it is given no stand-in for a standard font and says what each font is, so that a font the file does not hold is
 * seen to be missing.
 */
export async function openPdf(bytes: Uint8Array, assets: string, quiet = false, asHeld = false) {
  for (const name of ["cmaps", "standard_fonts"]) {
    if (!existsSync(join(assets, name))) throw new Error(`the PDF library's ${name} data is missing from ${assets}`);
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // The worker runs in this process. Naming it here puts it inside the one built
  // file; left to itself the library would look for a second file at run time.
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  const task = pdfjs.getDocument({
    // The library takes ownership of the buffer it is given.
    data: new Uint8Array(bytes),
    cMapUrl: `${join(assets, "cmaps")}/`,
    cMapPacked: true,
    ...(asHeld ? { fontExtraProperties: true } : { standardFontDataUrl: `${join(assets, "standard_fonts")}/` }),
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    // A page that cannot be read fails the whole reading instead of coming out short.
    stopAtErrors: true,
    ...(quiet ? { verbosity: pdfjs.VerbosityLevel.ERRORS } : {}),
  });
  return { pdfjs, task };
}
