// Reads the text layer of a PDF, page by page, with the pinned pdf.js (the page
// facts of a manuscript are read by pdf-facts.ts)
// (SD-002, "Extraction and page mapping"). It recognizes nothing in page images
// and draws nothing. It runs no document script, follows no link, opens no
// attachment and makes no network request.
//
// The library is loaded only when a PDF is read. Whatever it prints is left as
// it is: the plugin ships no native drawing module, and pdf.js says so.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Removal } from "./stamps.ts";
import { type RawItem, readPageItems } from "./pdf-lines.ts";
import { openPdf } from "./pdf-open.ts";
import { readTaggedTables, type TaggedTable } from "./pdf-tables.ts";
import type { PdfItem, PdfLine } from "../../core/src/pdf-layout.ts";

export type { PdfItem, PdfLine };

export interface PdfText {
  /** One string per file page, in file order. A page with no text layer is empty. */
  pages: string[];
  /** The same text divided into lines, with the place of each piece. A piece set in a fixed-width font is marked `fixed`. */
  lines: PdfLine[][];
  /** For each page, the tables the file's own tags state, if it is tagged. */
  tables: TaggedTable[][];
  widths: number[];
  /** For each page, what was removed from its text as it was read: download stamps. */
  removed: Removal[][];
  /** What the file states about itself. */
  info: { title?: string; author?: string; producer?: string; creator?: string };
  /** The labels the file itself states for its pages, if it states any. Not proof of printed numbers. */
  embeddedLabels?: string[];
  tool: { name: "pdfjs-dist"; version: string };
}

export type PdfProblem = "encrypted" | "damaged" | "too_many_pages" | "too_much_text" | "too_many_pieces" | "too_slow";

export class PdfUnreadable extends Error {
  constructor(readonly problem: PdfProblem, detail = "") {
    super(detail || problem);
  }
}

/** `pieces` bounds the pieces of text the library gives, which the memory of everything that holds the reading grows with. */
export interface PdfLimits { pages: number; text_bytes: number; milliseconds: number; pieces?: number }

/** What a reading gives for one page. */
export interface PdfPageRead { page: string; lines: PdfLine[]; width: number; removed: Removal[]; tables: TaggedTable[] }

/** All of a reading that is not told page by page. */
export type PdfRest = Omit<PdfText, "pages" | "lines" | "widths" | "removed" | "tables">;

export const emptyPages = (): Pick<PdfText, "pages" | "lines" | "widths" | "removed" | "tables"> => ({ pages: [], lines: [], widths: [], removed: [], tables: [] });

export function addPage(to: ReturnType<typeof emptyPages>, read: PdfPageRead): void {
  to.pages.push(read.page);
  to.lines.push(read.lines);
  to.widths.push(read.width);
  to.removed.push(read.removed);
  to.tables.push(read.tables);
}

/**
 * The font and character-map data pdf.js needs, as shipped beside the built
 * command line, or in the installed library when run from source. Without the
 * character maps, text in some fonts is lost.
 */
export function assetDirectory(): string {
  const shipped = join(import.meta.dir, "pdfjs");
  if (existsSync(join(shipped, "cmaps"))) return shipped;
  return dirname(Bun.resolveSync("pdfjs-dist/package.json", import.meta.dir));
}

/** The pinned PDF library; a test checks it against what the library reports. */
export const PDFJS_VERSION = "6.5.438";

export async function readPdf(bytes: Uint8Array, limits: PdfLimits, assets = assetDirectory()): Promise<PdfText> {
  const held = emptyPages();
  const rest = await readPdfPages(bytes, limits, (page) => addPage(held, page), assets);
  return { ...held, ...rest };
}

/**
 * The same reading, told page by page and not kept here. `pieces` is how many
 * pieces of text the pages told so far held.
 */
export async function readPdfPages(
  bytes: Uint8Array, limits: PdfLimits, told: (page: PdfPageRead, pieces: number) => void, assets = assetDirectory(),
): Promise<PdfRest> {
  const started = Date.now();
  const { pdfjs, task } = await openPdf(bytes, assets);
  try {
    const document = await task.promise;
    if (document.numPages > limits.pages) throw new PdfUnreadable("too_many_pages");
    let size = 0;
    let pieces = 0;
    for (let number = 1; number <= document.numPages; number++) {
      if (Date.now() - started > limits.milliseconds) throw new PdfUnreadable("too_slow");
      const page = await document.getPage(number);
      // Characters are kept as the file maps them: no compatibility folding.
      const content = await page.getTextContent({ disableNormalization: true });
      // The library calls a font monospace where the widths the file states are all one.
      const fixed = new Set(Object.entries(content.styles).filter(([, style]) => style.fontFamily === "monospace").map(([name]) => name));
      pieces += content.items.length;
      if (limits.pieces !== undefined && pieces > limits.pieces) throw new PdfUnreadable("too_many_pieces");
      const read = readPageItems(content.items as RawItem[], fixed);
      const tables = await readTaggedTables(await page.getStructTree(), async () => (
        await page.getTextContent({ disableNormalization: true, includeMarkedContent: true })).items as RawItem[]);
      size += Buffer.byteLength(read.text) + 1;
      if (size > limits.text_bytes) throw new PdfUnreadable("too_much_text");
      told({ page: read.text, lines: read.lines, width: page.view[2]! - page.view[0]!, removed: read.removed, tables }, pieces);
      page.cleanup();
    }
    const labels = await document.getPageLabels();
    const stated = ((await document.getMetadata()).info ?? {}) as Record<string, unknown>;
    const info = Object.fromEntries((["Title", "Author", "Producer", "Creator"] as const)
      .flatMap((k) => (typeof stated[k] === "string" && (stated[k] as string).trim() ? [[k.toLowerCase(), (stated[k] as string).trim()]] : [])));
    return {
      info,
      ...(labels ? { embeddedLabels: labels } : {}),
      tool: { name: "pdfjs-dist", version: pdfjs.version },
    };
  } catch (error) {
    if (error instanceof PdfUnreadable) throw error;
    const name = (error as { name?: string }).name;
    if (name === "PasswordException") throw new PdfUnreadable("encrypted");
    throw new PdfUnreadable("damaged", error instanceof Error ? error.message : "");
  } finally {
    await task.destroy();
  }
}

export { openPdf } from "./pdf-open.ts";
export * from "./convert.ts";
export * from "./stamps.ts";
export * from "./model.ts";
export { parseTranscription } from "./transcription.ts";
export { type PageDate, type PageDateFrom, pageDates, pageDatesIn, pageDateWords } from "./page-dates.ts";
