// The page facts of a PDF manuscript (CONTRACT-003 I): each page's lines and
// places, its state, and what the file holds besides page text. This is the work
// done in the reading process; the command line starts that process, under a
// bound on its memory, and gives what it returns to the manuscript reader as the
// port of `core`. It recognizes and draws nothing, runs no document script,
// follows no link, opens no attachment, and makes no network request.
import type { PdfAnnotationFacts, PdfFacts, PdfFactsLine, PdfFactsPage, PdfPageState, PdfPiece, PdfRect } from "../../core/src/pdf-manuscript.ts";
import { assetDirectory, PdfUnreadable, type PdfProblem } from "./index.ts";
import { type RawItem, readPageItems } from "./pdf-lines.ts";
import { openPdf } from "./pdf-open.ts";

export interface PdfFactsLimits { pages: number; text_bytes: number; pieces: number; annotations: number; milliseconds: number }

export type PdfFactsProblem = PdfProblem | "too_many_pieces" | "too_many_annotations";

export class PdfFactsRefused extends Error {
  constructor(readonly problem: PdfFactsProblem, detail = "") {
    super(detail || problem);
  }
}

/** Characters that are not white space. */
const marks = (text: string): number => [...text.replace(/\s/gu, "")].length;

/**
 * A character that cannot stand in saved text is kept as the replacement
 * character, which the reader counts and reports, and never dropped.
 */
const readable = (text: string): string => text.replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, "�");

interface TextItem extends RawItem { str: string }

/** Whether a piece does not run left to right along the page's own lines: turned, mirrored, or vertical. */
function turned(item: TextItem): boolean {
  const [a, b, , d] = item.transform as number[];
  return item.dir === "ttb" || a! <= 0 || d! <= 0 || Math.abs(b!) > Math.abs(a!) * 0.01;
}

/** The lines that hold ink, after download stamps are removed, with the characters returned and those the stamps removed. */
function linesOf(content: RawItem[]): { lines: PdfFactsLine[]; returned: number; stamped: number; stamps: string[] } {
  const read = readPageItems(content);
  const lines: PdfFactsLine[] = [{ items: [], text: "" }];
  let returned = 0;
  let stamped = 0;
  for (const [i, item] of read.items.entries()) {
    const line = lines.at(-1)!;
    const piece = readable(read.kept[i]!);
    returned += marks(readable(item.str));
    stamped += marks(readable(item.str)) - marks(piece);
    if (piece !== "") {
      const [a, b, , d, x, y] = item.transform as number[];
      const placed: PdfPiece = { text: piece, x: x!, y: y!, width: item.width!, size: Math.hypot(a!, b!) || Math.abs(d!) };
      if (piece.trim() !== "" && turned(item)) placed.turned = true;
      line.items.push(placed);
      line.text += piece;
    }
    if (item.hasEOL) lines.push({ items: [], text: "" });
  }
  return { lines: lines.filter((l) => l.text.trim() !== ""), returned, stamped, stamps: read.removed.map((r) => r.rule) };
}

const SHOWS = new Set(["showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"]);
const IMAGES = new Set([
  "paintImageXObject", "paintInlineImageXObject", "paintInlineImageXObjectGroup", "paintImageXObjectRepeat",
  "paintImageMaskXObject", "paintImageMaskXObjectGroup", "paintImageMaskXObjectRepeat", "paintSolidColorImageMask",
]);

/** What a page's drawing operators say: text drawn invisibly, and whether an image or a shape is painted. */
function drawn(pdfjs: any, list: { fnArray: number[]; argsArray: any[] }): { invisible: number; images: number; paints: boolean } {
  const name = new Map(Object.entries(pdfjs.OPS as Record<string, number>).map(([key, value]) => [value, key]));
  let mode = 0;
  const saved: number[] = [];
  let invisible = 0;
  let images = 0;
  let shapes = false;
  for (let at = 0; at < list.fnArray.length; at++) {
    const op = name.get(list.fnArray[at]!) ?? "";
    const args = list.argsArray[at];
    if (op === "save" || op === "paintFormXObjectBegin") saved.push(mode);
    else if (op === "restore" || op === "paintFormXObjectEnd") mode = saved.pop() ?? mode;
    else if (op === "setTextRenderingMode") mode = args[0];
    else if (SHOWS.has(op) && (mode === 3 || mode === 7)) {
      for (const glyph of args.flat()) {
        if (typeof glyph === "object" && glyph !== null) invisible += marks(String(glyph.unicode ?? ""));
      }
    } else if (IMAGES.has(op)) images++;
    else if (op === "shadingFill") shapes = true;
    else if (op === "constructPath" && name.get(args[0]) !== "endPath") shapes = true;
  }
  return { invisible, images, paints: images > 0 || shapes };
}

const rectOf = (rect: number[] | null | undefined): PdfRect => {
  const [ax = 0, ay = 0, bx = 0, by = 0] = rect ?? [];
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
};

const stringOf = (value: unknown): string => (Array.isArray(value) ? value.map(stringOf).filter(Boolean).join(", ") : typeof value === "string" ? value : "");

/** The text an annotation holds, in whichever of the ways the file gives it. */
function annotationText(note: any): string {
  const plain = stringOf(note.contentsObj?.str);
  if (plain.trim() !== "") return plain;
  const shown = Array.isArray(note.textContent) ? note.textContent.join("\n") : "";
  return shown.trim() !== "" ? shown : stringOf(note.richText?.str);
}

interface Sorted { comments: PdfAnnotationFacts[]; forms: PdfFacts["forms"]; links: PdfFacts["links"]; attachments: PdfFacts["attachments"]; paints: boolean }

function sortAnnotations(page: number, notes: any[]): Sorted {
  const sorted: Sorted = { comments: [], forms: [], links: [], attachments: [], paints: false };
  for (const note of notes) {
    const rect = rectOf(note.rect);
    const subtype = String(note.subtype ?? "Unknown");
    if (subtype === "Link") {
      const address = stringOf(note.url) || stringOf(note.unsafeUrl);
      sorted.links.push({ page, rect, ...(address ? { address } : {}) });
      continue;
    }
    if (note.hasAppearance && subtype !== "Popup") sorted.paints = true;
    if (subtype === "Widget") {
      const value = stringOf(note.fieldValue);
      if (value !== "" && value !== "Off") sorted.forms.push({ page, rect, name: stringOf(note.fieldName), value });
      continue;
    }
    // A popup is the window of the annotation it belongs to, which holds its text.
    if (subtype === "Popup") continue;
    if (subtype === "FileAttachment") sorted.attachments.push({ page, name: stringOf(note.file?.filename) });
    const author = stringOf(note.titleObj?.str);
    const date = stringOf(note.modificationDate) || stringOf(note.creationDate);
    const text = annotationText(note);
    if (subtype === "FileAttachment" && text === "") continue;
    sorted.comments.push({ page, subtype, rect, text, ...(author ? { author } : {}), ...(date ? { date } : {}) });
  }
  return sorted;
}

export async function readPdfFacts(bytes: Uint8Array, limits: PdfFactsLimits, assets = assetDirectory()): Promise<PdfFacts> {
  const started = Date.now();
  const { pdfjs, task } = await openPdf(bytes, assets, true);
  try {
    const document = await task.promise;
    if (document.numPages > limits.pages) throw new PdfFactsRefused("too_many_pages");
    const facts: PdfFacts = { pages: [], annotations: [], forms: [], links: [], attachments: [], layers: [], info: {}, tool: { name: "pdfjs-dist", version: pdfjs.version } };
    let size = 0;
    let pieces = 0;
    let annotations = 0;
    for (let number = 1; number <= document.numPages; number++) {
      if (Date.now() - started > limits.milliseconds) throw new PdfFactsRefused("too_slow");
      const page = await document.getPage(number);
      // Characters are kept as the file maps them: no compatibility folding.
      const content = (await page.getTextContent({ disableNormalization: true })).items as RawItem[];
      pieces += content.filter((i) => typeof i.str === "string").length;
      if (pieces > limits.pieces) throw new PdfFactsRefused("too_many_pieces");
      const read = linesOf(content);
      size += read.lines.reduce((n, l) => n + Buffer.byteLength(l.text) + 1, 0);
      if (size > limits.text_bytes) throw new PdfFactsRefused("too_much_text");
      // Annotations are read apart from the page's own drawing, hidden ones too.
      const notes = (await page.getAnnotations({ intent: "any" })) as unknown[];
      annotations += notes.length;
      if (annotations > limits.annotations) throw new PdfFactsRefused("too_many_annotations");
      const sorted = sortAnnotations(number, notes);
      const operators = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
      const painted = drawn(pdfjs, operators);
      const [x0, y0, x1, y1] = page.view as [number, number, number, number];
      const state: PdfPageState = read.lines.length === 0
        ? painted.paints || sorted.paints ? "no_text" : "blank"
        : painted.invisible > 0 ? "invisible_text" : "converted";
      const made: PdfFactsPage = {
        state, width: x1 - x0, height: y1 - y0, rotated: page.rotate % 360 !== 0,
        lines: state === "converted" ? read.lines : [], returned: read.returned, stamped: read.stamped, stamps: read.stamps,
        invisible: painted.invisible, images: painted.images,
      };
      facts.pages.push(made);
      facts.annotations.push(...sorted.comments);
      facts.forms.push(...sorted.forms);
      facts.links.push(...sorted.links);
      facts.attachments.push(...sorted.attachments);
      page.cleanup();
    }
    const attached = (await document.getAttachments()) as Map<string, { filename?: string }> | Record<string, { filename?: string }> | null;
    for (const [key, spec] of attached instanceof Map ? attached : Object.entries(attached ?? {})) {
      facts.attachments.push({ name: spec.filename || key });
    }
    const layers = await document.getOptionalContentConfig();
    facts.layers = [...(layers as unknown as Iterable<[string, { name?: string | null }]>)].map(([id, group]) => group.name || id);
    const stated = ((await document.getMetadata()).info ?? {}) as Record<string, unknown>;
    for (const [from, to] of [["Producer", "producer"], ["Creator", "creator"]] as const) {
      const value = stated[from];
      if (typeof value === "string" && value.trim()) facts.info[to] = value.trim();
    }
    if (Date.now() - started > limits.milliseconds) throw new PdfFactsRefused("too_slow");
    return facts;
  } catch (error) {
    if (error instanceof PdfFactsRefused) throw error;
    if (error instanceof PdfUnreadable) throw new PdfFactsRefused(error.problem, error.message);
    if ((error as { name?: string }).name === "PasswordException") throw new PdfFactsRefused("encrypted");
    throw new PdfFactsRefused("damaged", error instanceof Error ? error.message : "");
  } finally {
    await task.destroy();
  }
}
