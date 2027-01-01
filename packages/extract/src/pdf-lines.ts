import { type Removal, removals, removeFromPieces } from "./stamps.ts";
import type { PdfLine } from "./index.ts";
import type { PdfItem } from "../../core/src/pdf-layout.ts";

export type PdfSourceItem = PdfItem & { fixed?: true };

export interface RawItem { str?: string; hasEOL?: boolean; transform?: number[]; width?: number; dir?: string; fontName?: string }

function setFixed(item: RawItem, fixedFonts: ReadonlySet<string>): boolean {
  const [a, b, c, d] = item.transform as number[];
  return item.dir === "ltr" && fixedFonts.has(item.fontName ?? "") && a! > 0 && d! > 0 && Math.abs(b!) <= a! * 0.01 && Math.abs(c!) <= d! * 0.01;
}

export interface PageItems {
  text: string;
  lines: PdfLine[];
  removed: Removal[];
  items: (RawItem & { str: string })[];
  kept: string[];
}

export function readPageItems(content: RawItem[], fixedFonts?: ReadonlySet<string>): PageItems {
  const items = content.flatMap((item) => (typeof item.str === "string" ? [item as RawItem & { str: string }] : []));
  const cleaned = removeFromPieces(items.map((item) => ({ text: item.str, after: item.hasEOL ? "\n" : "" })));
  const text = items
    .map((item, i) => cleaned.texts[i]! + (item.hasEOL ? "\n" : ""))
    .join("")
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
