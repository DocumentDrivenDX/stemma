import { PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { readPdfFacts } from "../packages/extract/src/pdf-facts.ts";
import { type AuthorDateResult, type Bracket, matchAuthorDate, type PdfReading, readPdfLayout } from "../packages/intake/src/index.ts";
import { makePdf, type PdfLineSpec, type PdfOptions } from "./pdf.ts";

export const MARGIN = 72;
export const INDENT = 90;
const PITCH = 14;

type Segment = PdfLineSpec["segments"][number];

export interface Spec {
  text: string | Segment[];
  x?: number;
  size?: number;
  space?: number;
  y?: number;
  mode?: number;
  turned?: boolean;
}

export const up = (text: string): Segment => ({ text, size: 6, rise: 4 });
export const run = (text: string): Segment => ({ text });

export const indented = (text: string | Segment[]): Spec => ({ text, x: INDENT });
export const spaced = (text: string | Segment[], more: Partial<Spec> = {}): Spec => ({ text, space: PITCH, ...more });
export const heading = (text: string): Spec => ({ text, size: 16, space: 10 });
export const small = (text: string | Segment[], more: Partial<Spec> = {}): Spec => ({ text, size: 8, ...more });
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
