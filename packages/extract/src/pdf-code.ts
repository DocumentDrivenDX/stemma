// Code in a PDF (CONTRACT-007 I, rules version 3; FR-102). A PDF holds no line
// structure of code, only places. Where a run of lines is set in a fixed-width
// font and every piece stands on one character grid, the place of each piece
// says how many characters stand before it, so indents and spacing are read
// exactly. Where any of that does not hold, nothing is made, and why is said.
import { encodeText } from "@stemma/records";
import { lineSize } from "../../core/src/pdf-layout.ts";
import type { PdfLine } from "./index.ts";
import type { PdfSourceItem } from "./pdf-lines.ts";
import { cleanText } from "./model.ts";

export const PDF_CODE_RULES = {
  lines: 2,
  /** A character's width as a part of the size. Fixed-width Latin faces lie inside; full-width East Asian faces do not. */
  narrowest: 0.4, widest: 0.75,
  /** A single line's spacing as a part of the size. Within these, a space of two lines cannot be one line's. */
  tightest: 0.9, loosest: 1.5,
  /** How far, in characters, a piece may stand from its place on the grid, and its width from its characters'. */
  off_grid: 0.15,
  /** How far, in line spacings, a gap may be from a whole number of them, and how many it may be. */
  off_spacing: 0.12, spacings: 4,
};

/** Why lines in a fixed-width font were left as text. */
export type CodeRefusal = "lone" | "spacing" | "grid";

/** A run of lines made into preformatted text: the first line's place among those given, how many, and the content. */
export interface CodeBlock { from: number; count: number; content: string }

export interface CodeRead { blocks: CodeBlock[]; refused: CodeRefusal[] }

const inked = (line: PdfLine): PdfSourceItem[] => line.items.filter((i) => i.text.trim() !== "");

export const isFixedLine = (line: PdfLine): boolean => inked(line).every((i) => i.fixed === true);

/** The characters of a file's lines, and those of them set in a fixed-width font. */
export function fixedShare(pages: PdfLine[][]): number {
  let all = 0;
  let fixed = 0;
  for (const item of pages.flatMap((lines) => lines.flatMap(inked))) {
    all += item.text.length;
    if (item.fixed) fixed += item.text.length;
  }
  return all === 0 ? 0 : fixed / all;
}

const characters = (text: string): number => [...text].length;

/**
 * The lines' text on one character grid, or nothing when some piece does not
 * stand on it. Indents are counted from the leftmost character of the lines.
 */
function onGrid(lines: PdfLine[]): string[] | undefined {
  const pieces = lines.flatMap(inked);
  const size = pieces[0]!.size;
  const advance = pieces.reduce((n, p) => n + p.width, 0) / pieces.reduce((n, p) => n + characters(p.text), 0);
  if (!(advance >= size * PDF_CODE_RULES.narrowest && advance <= size * PDF_CODE_RULES.widest)) return undefined;
  const slack = PDF_CODE_RULES.off_grid;
  // A piece may open with spaces of its own: its first character that shows is what is placed.
  const placed = (p: PdfSourceItem) => {
    const opening = characters(p.text) - characters(p.text.trimStart());
    return p.x + opening * advance;
  };
  const left = Math.min(...pieces.map(placed));
  const made: string[] = [];
  for (const line of lines) {
    const own = inked(line).sort((a, b) => a.x - b.x);
    let out = "";
    for (const piece of own) {
      if (Math.abs(piece.size - size) > 0.05 || Math.abs(piece.y - own[0]!.y) > size * 0.1) return undefined;
      if (Math.abs(piece.width / advance - characters(piece.text)) > slack) return undefined;
      const column = (placed(piece) - left) / advance;
      const at = Math.round(column);
      if (Math.abs(column - at) > slack || at < characters(out)) return undefined;
      out += " ".repeat(at - characters(out)) + piece.text.trim();
    }
    // Every character of the line as read is in it, in the same order: nothing is lost or moved.
    if (out.replace(/\s/gu, "") !== line.text.replace(/\s/gu, "")) return undefined;
    made.push(out);
  }
  return made;
}

/**
 * The code among a page's lines in reading order. `open` says whether a line
 * may be part of a block, and `joins` whether one may follow another, as lines
 * of one column do.
 */
export function readCode(lines: PdfLine[], open: (at: number) => boolean, joins: (before: number, after: number) => boolean): CodeRead {
  const found: CodeRead = { blocks: [], refused: [] };
  const may = (at: number) => open(at) && isFixedLine(lines[at]!) && /\S/u.test(lines[at]!.text);
  const baseline = (at: number) => inked(lines[at]!)[0]!.y;
  const gapAfter = (at: number) => baseline(at) - baseline(at + 1);

  for (let from = 0; from < lines.length;) {
    if (!may(from)) {
      from++;
      continue;
    }
    const size = lineSize(lines[from]!);
    let end = from + 1;
    while (end < lines.length && may(end) && joins(end - 1, end) && Math.abs(lineSize(lines[end]!) - size) <= 0.05
      && gapAfter(end - 1) > 0 && gapAfter(end - 1) <= size * PDF_CODE_RULES.loosest * PDF_CODE_RULES.spacings) end++;
    readRun(from, end, size);
    from = end;
  }
  return found;

  function readRun(from: number, end: number, size: number): void {
    if (end - from < PDF_CODE_RULES.lines) {
      found.refused.push("lone");
      return;
    }
    const spacing = Math.min(...Array.from({ length: end - from - 1 }, (_, i) => gapAfter(from + i)));
    // With a wider spacing than a line's, every pair may be parted by a blank line, or by none.
    if (spacing < size * PDF_CODE_RULES.tightest || spacing > size * PDF_CODE_RULES.loosest) {
      found.refused.push("spacing");
      return;
    }
    /** How many line spacings the gap is, when it is a whole number of them. */
    const spacings = (at: number): number | undefined => {
      const k = Math.round(gapAfter(at) / spacing);
      return k <= PDF_CODE_RULES.spacings && Math.abs(gapAfter(at) / spacing - k) <= PDF_CODE_RULES.off_spacing ? k : undefined;
    };
    // A space that is no whole number of lines parts one block from the next.
    let start = from;
    for (let at = from; at < end; at++) {
      if (at + 1 < end && spacings(at) !== undefined) continue;
      readBlock(start, at + 1, spacings);
      start = at + 1;
    }
  }

  function readBlock(from: number, end: number, spacings: (at: number) => number | undefined): void {
    const own = lines.slice(from, end);
    if (own.length < PDF_CODE_RULES.lines) {
      found.refused.push("lone");
      return;
    }
    const made = onGrid(own);
    // Figures and signs alone may be a column of numbers, in a font that happens to give them one width.
    if (!made || !own.some((l) => /\p{L}/u.test(l.text))) {
      found.refused.push("grid");
      return;
    }
    const text = made.map((line, i) => (i === 0 ? line : `${"\n".repeat(spacings(from + i - 1)!)}${line}`)).join("");
    found.blocks.push({ from, count: own.length, content: encodeText(cleanText(text)) });
  }
}
