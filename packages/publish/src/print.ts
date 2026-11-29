// The print PDF and the archival PDF of a camera-ready build (CONTRACT-006 G,
// "Print and archival PDF"; FR-57): the bleed asked for, and what a finished
// PDF states about its pages and its standard. Reading these back shows what the
// file says, not that it meets any standard or suits any printer.
import { inflateSync } from "node:zlib";
import { isObject, type JsonObject } from "@stemma/records";

export const PRINT_PDF = "print.pdf";
/** The archival file is named for the level Typst is asked for, which is no statement that it conforms. */
export const ARCHIVAL_PDF = "archival-a2b.pdf";
export const ARCHIVAL_LEVEL = "PDF/A-2b";

const MOST_BLEED_POINTS = 72;
const IN_POINTS: Record<string, number> = { in: 72, mm: 72 / 25.4, pt: 1 };

export type Bleed = { points: number; stated: string } | { problem: string } | undefined;

/** `book_style.bleed`: a length in inches, millimetres or points, above none and at most an inch. Undefined where none is set. */
export function bleedOf(settings: JsonObject | undefined): Bleed {
  const style = settings && isObject(settings.book_style) ? settings.book_style : {};
  if (style.bleed === undefined) return undefined;
  const found = typeof style.bleed === "string" ? /^(\d{1,3}(?:\.\d{1,4})?|\.\d{1,4}) ?(in|mm|pt)$/.exec(style.bleed.trim()) : null;
  const points = found ? Number(found[1]) * IN_POINTS[found[2]!]! : 0;
  if (!found || points <= 0 || points > MOST_BLEED_POINTS + 1e-9) {
    return { problem: 'book_style.bleed must be a length such as "0.125in" or "3mm", above none and at most one inch' };
  }
  return { points: Number(points.toFixed(3)), stated: `${found[1]} ${found[2]}` };
}

/** A PDF's bytes, with each compressed stream also unpacked, as text to look in. */
function plainText(pdf: Uint8Array): string {
  const text = Buffer.from(pdf).toString("latin1");
  let all = text;
  for (const found of text.matchAll(/stream\r?\n/g)) {
    const from = found.index + found[0].length;
    const to = text.indexOf("endstream", from);
    if (to < 0) continue;
    try {
      all += `\n${inflateSync(pdf.subarray(from, to), { maxOutputLength: 64 * 1024 * 1024 }).toString("latin1")}`;
    } catch {
      // Not a compressed stream.
    }
  }
  return all;
}

export interface PageBoxes {
  /** Each different pair of boxes the pages state, as widths and heights in points. */
  pages: { media: [number, number]; trim?: [number, number] }[];
  bleed_box: boolean;
}

const sizeOf = (box: string): [number, number] => {
  const [a, b, c, d] = box.trim().split(/\s+/).map(Number) as [number, number, number, number];
  return [Number((c - a).toFixed(2)), Number((d - b).toFixed(2))];
};

/** The page boxes a PDF Typst wrote states, read from its page objects. */
export function pageBoxes(pdf: Uint8Array): PageBoxes {
  const text = plainText(pdf);
  const found = new Map<string, PageBoxes["pages"][number]>();
  for (const object of text.split(/\bendobj\b/)) {
    if (!/\/Type\s*\/Page\b/.test(object)) continue;
    const media = /\/MediaBox\s*\[([^\]]+)\]/.exec(object)?.[1];
    const trim = /\/TrimBox\s*\[([^\]]+)\]/.exec(object)?.[1];
    if (media === undefined) continue;
    const page = { media: sizeOf(media), ...(trim === undefined ? {} : { trim: sizeOf(trim) }) };
    found.set(JSON.stringify(page), page);
  }
  return { pages: [...found.values()], bleed_box: /\/BleedBox\b/.test(text) };
}

/** The PDF/A part and conformance level a PDF's own metadata states, such as "2B", or undefined. */
export function statedArchivalLevel(pdf: Uint8Array): string | undefined {
  const text = plainText(pdf);
  const part = /<pdfaid:part>\s*(\d)/.exec(text)?.[1];
  const level = /<pdfaid:conformance>\s*([A-Za-z])/.exec(text)?.[1];
  return part && level ? `${part}${level.toUpperCase()}` : undefined;
}
