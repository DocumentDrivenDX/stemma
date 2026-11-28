// Lays out the pages of invented PDF manuscripts for the reader's tests: lines
// from the top of a page down, with hanging and first-line indents, raised
// markers, and smaller foot lines. All names, titles, and sentences are invented.
import { PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { readPdfFacts } from "../packages/extract/src/pdf-facts.ts";
import { type AuthorDateResult, type Bracket, matchAuthorDate, type PdfReading, readPdfLayout } from "../packages/intake/src/index.ts";
import { makePdf, type PdfLineSpec, type PdfOptions } from "./pdf.ts";

export const MARGIN = 72;
export const INDENT = 90;
/** A line of 10-point Helvetica holds about this much before the right margin. */
const PITCH = 14;

type Segment = PdfLineSpec["segments"][number];

export interface Spec {
  text: string | Segment[];
  x?: number;
  size?: number;
  /** Extra space above the line. */
  space?: number;
  /** Where the line stands, in place of the next place down. */
  y?: number;
  mode?: number;
  turned?: boolean;
}

/** A raised marker. */
export const up = (text: string): Segment => ({ text, size: 6, rise: 4 });
export const run = (text: string): Segment => ({ text });

/** An indented line. */
export const indented = (text: string | Segment[]): Spec => ({ text, x: INDENT });
/** A line with space above it. */
export const spaced = (text: string | Segment[], more: Partial<Spec> = {}): Spec => ({ text, space: PITCH, ...more });
export const heading = (text: string): Spec => ({ text, size: 16, space: 10 });
/** A smaller line, as of a note. */
export const small = (text: string | Segment[], more: Partial<Spec> = {}): Spec => ({ text, size: 8, ...more });
/** A line placed near the page's foot or head, outside the flow. */
export const placed = (text: string, y: number, x = MARGIN, size = 10): Spec => ({ text, y, x, size });

export function pageOf(lines: (string | Spec)[]): PdfLineSpec[] {
  let y = 740;
  return lines.map((line) => {
    const spec: Spec = typeof line === "string" ? { text: line } : line;
    if (spec.y === undefined) y -= PITCH + (spec.space ?? 0);
    const segments = typeof spec.text === "string" ? [{ text: spec.text }] : spec.text;
    return {
      segments, x: spec.x ?? MARGIN, y: spec.y ?? y, size: spec.size ?? 10,
      ...(spec.mode !== undefined ? { mode: spec.mode } : {}), ...(spec.turned ? { turned: true } : {}),
    };
  });
}

/** A line of body text that reaches the right margin. */
export const FULL = "The weirs of the lower reach were repaired in most winters, as the toll books of the keepers show.";

const LIMITS = { ...PDF_MANUSCRIPT_LIMITS };

export async function readPages(pages: (string | Spec)[][], more: Partial<PdfOptions> = {}): Promise<PdfReading> {
  return readPdfLayout("chapter.pdf", await readPdfFacts(makePdf({ ...more, pages: pages.map(pageOf) }), LIMITS));
}

export const texts = (reading: PdfReading): string[] => reading.document.paragraphs.map((p) => p.text);

export const match = (reading: PdfReading): AuthorDateResult => matchAuthorDate([reading.document]);

const outcome = (b: Bracket): string => (b.state === "unlinked" ? `${b.text} => unlinked ${b.reason}`
  : `${b.text} => ${b.items.map((i) => (i.state === "linked" ? `linked ${i.entry.asFound}` : `unresolved ${i.reason}`)).join(" | ")}`);

export const outcomes = (reading: PdfReading): string[] => match(reading).brackets.map(outcome);

export const kinds = (reading: PdfReading): string[] => reading.reported.map((r) => r.kind);
