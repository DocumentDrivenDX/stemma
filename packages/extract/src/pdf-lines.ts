// How one PDF page's text items become its text and lines. The converter and the
// reading that places a highlight (CONTRACT-005 M) both use this, so that a page
// read again gives the same text as when it was converted.
import { type Removal, removals, removeFromPieces } from "./stamps.ts";
import type { PdfLine } from "./index.ts";
import type { PdfItem } from "../../core/src/pdf-layout.ts";

export type PdfSourceItem = PdfItem & { fixed?: true };

/** What is read of an item of pdf.js's text content. */
export interface RawItem { str?: string; hasEOL?: boolean; transform?: number[]; width?: number; dir?: string; fontName?: string }

/** Whether a piece is set upright and left to right in a font the file's own widths show to be fixed width. */
function setFixed(item: RawItem, fixedFonts: ReadonlySet<string>): boolean {
  const [a, b, c, d] = item.transform as number[];
  return item.dir === "ltr" && fixedFonts.has(item.fontName ?? "") && a! > 0 && d! > 0 && Math.abs(b!) <= a! * 0.01 && Math.abs(c!) <= d! * 0.01;
}

export interface PageItems {
  /** The page's text as it is saved: items in order, a line feed where a line ends. */
  text: string;
  /** The lines that hold ink, with the place of each piece. */
  lines: PdfLine[];
  removed: Removal[];
  /** The text items, and what is left of each after download stamps are removed. */
  items: (RawItem & { str: string })[];
  kept: string[];
}

/** With `fixedFonts`, each piece of a line set in one of them is marked `fixed`, for the source converter's code rule. */
export function readPageItems(content: RawItem[], fixedFonts?: ReadonlySet<string>): PageItems {
  const items = content.flatMap((item) => (typeof item.str === "string" ? [item as RawItem & { str: string }] : []));
  // A download stamp goes before anything is worked out from the text.
  const cleaned = removeFromPieces(items.map((item) => ({ text: item.str, after: item.hasEOL ? "\n" : "" })));
  const text = items
    .map((item, i) => cleaned.texts[i]! + (item.hasEOL ? "\n" : ""))
    .join("")
    // A form feed marks a page end in the saved text, so none may come from inside a page.
    .replace(/\f/g, " ")
    .replace(/\0/g, "�");
  const lines: PdfLine[] = [{ items: [], text: "" }];
  for (const [i, item] of items.entries()) {
    const line = lines.at(-1)!;
    const piece = cleaned.texts[i]!.replace(/[\f\0]/g, " ");
    line.text += piece;
    if (piece !== "") {
      const [a, b, , d, x, y] = item.transform as number[];
      const placed: PdfSourceItem = { text: piece, x: x!, y: y!, width: item.width!, size: Math.hypot(a!, b!) || Math.abs(d!) };
      if (fixedFonts && setFixed(item, fixedFonts)) placed.fixed = true;
      line.items.push(placed);
    }
    if (item.hasEOL) lines.push({ items: [], text: "" });
  }
  return { text, lines: lines.filter((l) => l.text.trim() !== ""), removed: removals(cleaned.rules), items, kept: cleaned.texts };
}
