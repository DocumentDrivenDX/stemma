import { inflateSync } from "node:zlib";
import { isObject, type JsonObject } from "@stemma/records";

export const PRINT_PDF = "print.pdf";
export const ARCHIVAL_PDF = "archival-a2b.pdf";
export const ARCHIVAL_LEVEL = "PDF/A-2b";

const MOST_BLEED_POINTS = 72;
const IN_POINTS: Record<string, number> = { in: 72, mm: 72 / 25.4, pt: 1 };

export type Bleed = { points: number; stated: string } | { problem: string } | undefined;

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
    }
  }
  return all;
}

export interface PageBoxes {
  pages: { media: [number, number]; trim?: [number, number] }[];
  bleed_box: boolean;
}

const sizeOf = (box: string): [number, number] => {
  const [a, b, c, d] = box.trim().split(/\s+/).map(Number) as [number, number, number, number];
  return [Number((c - a).toFixed(2)), Number((d - b).toFixed(2))];
};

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

export function statedArchivalLevel(pdf: Uint8Array): string | undefined {
  const text = plainText(pdf);
  const part = /<pdfaid:part>\s*(\d)/.exec(text)?.[1];
  const level = /<pdfaid:conformance>\s*([A-Za-z])/.exec(text)?.[1];
  return part && level ? `${part}${level.toUpperCase()}` : undefined;
}
