import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Removal } from "./stamps.ts";
import { type RawItem, readPageItems } from "./pdf-lines.ts";
import { openPdf } from "./pdf-open.ts";
import { readTaggedTables, type TaggedTable } from "./pdf-tables.ts";
import type { PdfItem, PdfLine } from "../../core/src/pdf-layout.ts";

export type { PdfItem, PdfLine };

export interface PdfText {
  pages: string[];
  lines: PdfLine[][];
  tables: TaggedTable[][];
  widths: number[];
  removed: Removal[][];
  info: { title?: string; author?: string; producer?: string; creator?: string };
  embeddedLabels?: string[];
  tool: { name: "pdfjs-dist"; version: string };
}

export type PdfProblem = "encrypted" | "damaged" | "too_many_pages" | "too_much_text" | "too_many_pieces" | "too_slow";

export class PdfUnreadable extends Error {
  constructor(readonly problem: PdfProblem, detail = "") {
    super(detail || problem);
  }
}

export function unreadable(error: unknown): PdfUnreadable {
  if (error instanceof PdfUnreadable) return error;
  if ((error as { name?: string }).name === "PasswordException") return new PdfUnreadable("encrypted");
  return new PdfUnreadable("damaged", error instanceof Error ? error.message : "");
}

export interface PdfLimits { pages: number; text_bytes: number; milliseconds: number; pieces?: number }

export interface PdfPageRead { page: string; lines: PdfLine[]; width: number; removed: Removal[]; tables: TaggedTable[] }

export type PdfRest = Omit<PdfText, "pages" | "lines" | "widths" | "removed" | "tables">;

export const emptyPages = (): Pick<PdfText, "pages" | "lines" | "widths" | "removed" | "tables"> => ({ pages: [], lines: [], widths: [], removed: [], tables: [] });

export function addPage(to: ReturnType<typeof emptyPages>, read: PdfPageRead): void {
  to.pages.push(read.page);
  to.lines.push(read.lines);
  to.widths.push(read.width);
  to.removed.push(read.removed);
  to.tables.push(read.tables);
}

export function assetDirectory(): string {
  const shipped = join(import.meta.dir, "pdfjs");
  if (existsSync(join(shipped, "cmaps"))) return shipped;
  return dirname(Bun.resolveSync("pdfjs-dist/package.json", import.meta.dir));
}

export const PDFJS_VERSION = "6.5.438";

export async function readPdf(bytes: Uint8Array, limits: PdfLimits, assets = assetDirectory()): Promise<PdfText> {
  const held = emptyPages();
  const rest = await readPdfPages(bytes, limits, (page) => addPage(held, page), assets);
  return { ...held, ...rest };
}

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
      const content = await page.getTextContent({ disableNormalization: true });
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
    throw unreadable(error);
  } finally {
    await task.destroy();
  }
}

export interface PdfPageText { page: number; text: string }

export async function readPdfTexts(bytes: Uint8Array, limits: PdfLimits, assets = assetDirectory()): Promise<PdfPageText[]> {
  const started = Date.now();
  const { task } = await openPdf(bytes, assets, true);
  try {
    const document = await task.promise;
    if (document.numPages > limits.pages) throw new PdfUnreadable("too_many_pages");
    const pages: PdfPageText[] = [];
    let size = 0;
    let pieces = 0;
    for (let number = 1; number <= document.numPages; number++) {
      if (Date.now() - started > limits.milliseconds) throw new PdfUnreadable("too_slow");
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      pieces += items.length;
      if (limits.pieces !== undefined && pieces > limits.pieces) throw new PdfUnreadable("too_many_pieces");
      const text = items.map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : "")).join("");
      size += Buffer.byteLength(text);
      if (size > limits.text_bytes) throw new PdfUnreadable("too_much_text");
      pages.push({ page: number, text });
      page.cleanup();
    }
    return pages;
  } catch (error) {
    throw unreadable(error);
  } finally {
    await task.destroy();
  }
}

export { openPdf } from "./pdf-open.ts";
export { ZIP_LIMITS } from "./zip.ts";
export * from "./convert.ts";
export * from "./stamps.ts";
export * from "./model.ts";
export { parseTranscription } from "./transcription.ts";
export { type PageDate, type PageDateFrom, pageDates, pageDatesIn, pageDateWords } from "./page-dates.ts";
