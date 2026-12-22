// order, and the pages whose order is in doubt (CONTRACT-003 I, "Removed lines"
import {
  columnSide, columnsOf, edgeLettersOf, edgesOf, isRaised, lineSize, PDF_RULES, type PdfFactsLine, type PdfFactsPage, type PdfRect,
  recurringHeads,
} from "@stemma/core";
import { isStart } from "./lists.ts";
import { fold } from "./text.ts";

export interface Row {
  page: number;
  at: number;
  line: PdfFactsLine;
  text: string;
  spans: { start: number; end: number }[];
  size: number;
  left: number;
  right: number;
  y: number;
  box: PdfRect;
  column: "" | "1" | "2";
  apart: number[];
}

export type RemovalRule = "download_stamp" | "repeated-line" | "page-number" | "list-heading-repeat";

export interface RemovedLine { page: number; rule: RemovalRule; text?: string; stamp?: string }

export const inkedPieces = (line: PdfFactsLine) => line.items.filter((i) => i.text.trim() !== "");

export function rowOf(page: number, at: number, line: PdfFactsLine): Row {
  const first = line.items.findIndex((i) => i.text.trim() !== "");
  const items = line.items.slice(Math.max(0, first));
  let text = "";
  const spans = items.map((item) => {
    let piece = item.text.replace(/[ \t\r\n\f\v]+/g, " ");
    if (piece.startsWith(" ") && (text === "" || text.endsWith(" "))) piece = piece.slice(1);
    const start = text.length;
    text += piece;
    return { start, end: text.length };
  });
  text = text.replace(/ +$/, "");
  for (const span of spans) {
    span.start = Math.min(span.start, text.length);
    span.end = Math.min(span.end, text.length);
  }
  const trimmed: PdfFactsLine = { items, text: items.map((i) => i.text).join("") };
  const inked = inkedPieces(trimmed);
  const size = lineSize({ items: inked, text: trimmed.text });
  const main = inked.find((i) => i.size === size) ?? inked[0]!;
  const box = {
    x0: Math.min(...inked.map((i) => i.x)), y0: Math.min(...inked.map((i) => i.y)),
    x1: Math.max(...inked.map((i) => i.x + i.width)), y1: Math.max(...inked.map((i) => i.y + i.size)),
  };
  return { page, at, line: trimmed, text, spans, size, left: box.x0, right: box.x1, y: main.y, box, column: "", apart: [] };
}

const GAP = 0.04;

function gapsIn(row: Row, width: number): number[] {
  let reach: number | undefined;
  return row.line.items.flatMap((item, i) => {
    if (item.text.trim() === "") return [];
    const gap = reach === undefined ? 0 : item.x - reach;
    reach = Math.max(reach ?? -Infinity, item.x + item.width);
    const typed = row.text.slice(row.spans[i]!.start, row.spans[i]!.end);
    return gap > width * GAP ? [row.spans[i]!.start + typed.length - typed.trimStart().length] : [];
  });
}


const ROMAN = /^(?=[ivxlc])(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/;

export function romanValue(text: string): number | undefined {
  if (!ROMAN.test(text)) return undefined;
  const worth: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  return [...text].reduce((total, c, i) => total + (worth[c]! < (worth[text[i + 1]!] ?? 0) ? -worth[c]! : worth[c]!), 0);
}

export type Numeral = "arabic" | "roman";
export type NumberForm = "raised" | "stop" | "space";

export interface NumberStart {
  form: NumberForm;
  numeral: Numeral;
  value: number;
  label: string;
  length: number;
}

export function numberOf(label: string): { numeral: Numeral; value: number } | undefined {
  if (/^\d{1,3}$/.test(label)) return { numeral: "arabic", value: Number(label) };
  const roman = romanValue(label);
  return roman === undefined ? undefined : { numeral: "roman", value: roman };
}

export function numberStart(row: Row): NumberStart | undefined {
  const first = row.line.items[0]!;
  const raised = first.text.trim();
  if (isRaised(row.line, 0) && numberOf(raised)) {
    const stop = /^\s*\./.exec(row.text.slice(raised.length))?.[0].length ?? 0;
    return { form: "raised", ...numberOf(raised)!, label: raised, length: raised.length + stop };
  }
  const typed = /^(\d{1,3}|[ivxlc]+)(?:(\.)(?=\s|$)|(?=\s))/.exec(row.text);
  const number = typed ? numberOf(typed[1]!) : undefined;
  return typed && number ? { form: typed[2] ? "stop" : "space", ...number, label: typed[1]!, length: typed[0].length } : undefined;
}


export const isSizeHeading = (row: Row, body: number): boolean =>
  body > 0 && row.size >= body * PDF_RULES.heading_ratio && row.text.length <= PDF_RULES.heading_characters;

const unmarked = (row: Row): string => row.spans
  .map((span, i) => (i > 0 && isRaised(row.line, i) ? "" : row.text.slice(span.start, span.end))).join("").trim();

export const isNotesTitle = (row: Row): boolean => ["notes", "endnotes"].includes(fold(unmarked(row)));

/** A line that is only a reference list's title (CONTRACT-003 H, rule 1). */
export const isListTitle = (row: Row): boolean => isStart(unmarked(row));


const PAGE_NUMBER = /^(?:\d{1,4}|[ivxlcdm]+|[IVXLCDM]+)$/;

const pageNumberValue = (text: string): { kind: "arabic" | "roman"; value: number } | undefined => {
  if (!PAGE_NUMBER.test(text)) return undefined;
  if (/^\d/.test(text)) return { kind: "arabic", value: Number(text) };
  const value = romanValue(text.toLowerCase());
  return value === undefined ? undefined : { kind: "roman", value };
};

export function removeFurniture(pages: Row[][]): { pages: Row[][]; removed: RemovedLine[] } {
  const heads = recurringHeads(pages.map((rows) => rows.map((r) => r.line)));
  const offsets = new Map<string, Set<number>>();
  const edges = pages.map((rows) => new Set(edgesOf(rows.map((r) => r.line))));
  const offsetOf = (row: Row) => {
    const found = pageNumberValue(row.text);
    return found ? `${found.kind} ${found.value - (row.page - 1)}` : undefined;
  };
  for (const [n, rows] of pages.entries()) {
    for (const [i, row] of rows.entries()) {
      const offset = edges[n]!.has(i) ? offsetOf(row) : undefined;
      if (offset !== undefined) offsets.set(offset, (offsets.get(offset) ?? new Set()).add(row.page));
    }
  }
  const removed: RemovedLine[] = [];
  const kept = pages.map((rows, n) => rows.filter((row, i) => {
    if (!edges[n]!.has(i)) return true;
    const offset = offsetOf(row);
    const rule: RemovalRule | undefined = offset !== undefined && offsets.get(offset)!.size >= PDF_RULES.recurring_pages ? "page-number"
      : !isListTitle(row) && !isNotesTitle(row) && heads.has(edgeLettersOf(row.text)) ? "repeated-line" : undefined;
    if (rule) removed.push({ page: row.page, rule, text: row.text });
    return !rule;
  }));
  return { pages: kept, removed };
}


function sharedHeight(rows: Row[], width: number): boolean {
  const pieces = rows.flatMap((r) => r.line.items.filter((item, i) => item.text.trim() !== "" && !isRaised(r.line, i))).sort((a, b) => b.y - a.y);
  const bands: (typeof pieces)[] = [];
  for (const piece of pieces) {
    const band = bands.at(-1);
    if (band && band[0]!.y - piece.y < Math.min(band[0]!.size, piece.size) * 0.5) band.push(piece);
    else bands.push([piece]);
  }
  return bands.some((band) => {
    let reach = -Infinity;
    return [...band].sort((a, b) => a.x - b.x).some((piece) => {
      const gap = reach === -Infinity ? 0 : piece.x - reach;
      reach = Math.max(reach, piece.x + piece.width);
      return gap > width * GAP;
    });
  });
}

export type OrderDoubt = "side_by_side" | "out_of_order" | "turned_text";

/**
 * A page's rows in reading order, and why that order is in doubt, if it is. The
 * file's order is kept, except on a page the two-column test of CONTRACT-007 I
 * takes for two columns, which is read left column, then right.
 */
export function readingOrder(rows: Row[], page: PdfFactsPage): { rows: Row[]; doubts: OrderDoubt[] } {
  if (columnsOf(rows.map((r) => r.line), page.width) === "2") for (const row of rows) row.column = columnSide(row.line, page.width);
  for (const row of rows) row.apart = gapsIn(row, page.width);
  const doubts: OrderDoubt[] = [
    ...(sharedHeight(rows, page.width) ? ["side_by_side" as const] : []),
    ...(rows.some((row, i) => i > 0 && row.column === rows[i - 1]!.column && row.y > rows[i - 1]!.y + rows[i - 1]!.size * 0.5) ? ["out_of_order" as const] : []),
    ...(page.rotated || rows.some((r) => r.line.items.some((i) => i.turned)) ? ["turned_text" as const] : []),
  ];
  const ordered = rows.some((r) => r.column !== "") ? [...rows.filter((r) => r.column === "1"), ...rows.filter((r) => r.column !== "1")] : rows;
  return { rows: ordered, doubts };
}
