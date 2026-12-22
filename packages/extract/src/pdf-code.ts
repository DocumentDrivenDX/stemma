import { encodeText } from "@stemma/records";
import { lineSize } from "../../core/src/pdf-layout.ts";
import type { PdfLine } from "./index.ts";
import type { PdfSourceItem } from "./pdf-lines.ts";
import { cleanText } from "./model.ts";

export const PDF_CODE_RULES = {
  lines: 2,
  narrowest: 0.4, widest: 0.75,
  tightest: 0.9, loosest: 1.5,
  off_grid: 0.15,
  off_spacing: 0.12, spacings: 4,
};

export type CodeRefusal = "lone" | "spacing" | "grid";

export interface CodeBlock { from: number; count: number; content: string }

export interface CodeRead { blocks: CodeBlock[]; refused: CodeRefusal[] }

const inked = (line: PdfLine): PdfSourceItem[] => line.items.filter((i) => i.text.trim() !== "");

export const isFixedLine = (line: PdfLine): boolean => inked(line).every((i) => i.fixed === true);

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

function onGrid(lines: PdfLine[]): string[] | undefined {
  const pieces = lines.flatMap(inked);
  const size = pieces[0]!.size;
  const advance = pieces.reduce((n, p) => n + p.width, 0) / pieces.reduce((n, p) => n + characters(p.text), 0);
  if (!(advance >= size * PDF_CODE_RULES.narrowest && advance <= size * PDF_CODE_RULES.widest)) return undefined;
  const slack = PDF_CODE_RULES.off_grid;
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
    if (out.replace(/\s/gu, "") !== line.text.replace(/\s/gu, "")) return undefined;
    made.push(out);
  }
  return made;
}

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
    if (spacing < size * PDF_CODE_RULES.tightest || spacing > size * PDF_CODE_RULES.loosest) {
      found.refused.push("spacing");
      return;
    }
    const spacings = (at: number): number | undefined => {
      const k = Math.round(gapAfter(at) / spacing);
      return k <= PDF_CODE_RULES.spacings && Math.abs(gapAfter(at) / spacing - k) <= PDF_CODE_RULES.off_spacing ? k : undefined;
    };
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
    if (!made || !own.some((l) => /\p{L}/u.test(l.text))) {
      found.refused.push("grid");
      return;
    }
    const text = made.map((line, i) => (i === 0 ? line : `${"\n".repeat(spacings(from + i - 1)!)}${line}`)).join("");
    found.blocks.push({ from, count: own.length, content: encodeText(cleanText(text)) });
  }
}
