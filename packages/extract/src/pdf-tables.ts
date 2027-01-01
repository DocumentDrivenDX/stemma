import { encodeText, escapeCell } from "@stemma/records";
import type { PdfItem } from "../../core/src/pdf-layout.ts";
import type { PdfLine } from "./index.ts";
import { type RawItem, readPageItems } from "./pdf-lines.ts";
import { cleanText } from "./model.ts";
import { LOST } from "./preformatted.ts";

export interface TaggedCell {
  header: boolean;
  spans: boolean;
  lines: string[];
  pieces: PdfItem[];
}

export interface TaggedRow { head: boolean; cells: TaggedCell[] }

export interface TaggedTable { rows: TaggedRow[]; nested: boolean }

interface Node { role?: string; type?: string; id?: string; children?: Node[]; colSpan?: number; rowSpan?: number }

interface Outline { rows: { head: boolean; cells: { node: Node; ids: Set<string> }[] }[]; nested: boolean }

function tablesIn(node: Node): Node[] {
  return node.role === "Table" ? [node] : (node.children ?? []).flatMap(tablesIn);
}

function outline(table: Node): Outline {
  const made: Outline = { rows: [], nested: false };
  const idsOf = (node: Node, into: Set<string>) => {
    if (node.role === "Table") made.nested = true;
    if (node.type === "content") into.add(node.id!);
    for (const child of node.children ?? []) idsOf(child, into);
  };
  const walk = (node: Node, head: boolean) => {
    for (const child of node.children ?? []) {
      if (child.role === "Table") made.nested = true;
      else if (child.role === "TR") {
        const cells = (child.children ?? []).filter((c) => c.role === "TD" || c.role === "TH").map((cell) => {
          const ids = new Set<string>();
          for (const kid of cell.children ?? []) idsOf(kid, ids);
          return { node: cell, ids };
        });
        if (cells.length > 0) made.rows.push({ head, cells });
      } else if (child.role !== "Caption") walk(child, head || child.role === "THead");
    }
  };
  walk(table, false);
  return made;
}

type Marked = RawItem & { type?: string; id?: string };

function cellText(pieces: PdfItem[]): { lines: string[]; shown: PdfItem[] } {
  const lines: string[] = [];
  let last: PdfItem | undefined;
  for (const piece of pieces) {
    if (!last || Math.abs(piece.y - last.y) > piece.size * 0.5) lines.push(piece.text);
    else {
      const apart = piece.x - (last.x + last.width) > piece.size * 0.15 && !/\s$/u.test(lines.at(-1)!) && !/^\s/u.test(piece.text);
      lines[lines.length - 1] += `${apart ? " " : ""}${piece.text}`;
    }
    last = piece;
  }
  return { lines: lines.map((l) => l.trim()).filter(Boolean), shown: pieces.filter((p) => p.text.trim() !== "") };
}

export async function readTaggedTables(tree: unknown, content: () => Promise<Marked[]>): Promise<TaggedTable[]> {
  const found = tree ? tablesIn(tree as Node).map(outline) : [];
  if (found.length === 0) return [];
  const items = await content();
  const within: (string | undefined)[] = [];
  const stack: (string | undefined)[] = [];
  for (const item of items) {
    if (typeof item.str === "string") within.push(stack.findLast((id) => id !== undefined));
    else if (item.type === "endMarkedContent") stack.pop();
    else if (item.type?.startsWith("beginMarkedContent")) stack.push(item.id ?? undefined);
  }
  const read = readPageItems(items);
  const placed = new Map<string, { at: number; piece: PdfItem }[]>();
  for (const [at, item] of read.items.entries()) {
    const id = within[at];
    const text = read.kept[at]!.replace(/[\f\0]/g, " ");
    if (id === undefined || text === "") continue;
    const [a, b, , d, x, y] = item.transform as number[];
    const piece = { text, x: x!, y: y!, width: item.width!, size: Math.hypot(a!, b!) || Math.abs(d!) };
    (placed.get(id) ?? placed.set(id, []).get(id)!).push({ at, piece });
  }
  return found.map((table) => ({
    nested: table.nested,
    rows: table.rows.map((row) => ({
      head: row.head,
      cells: row.cells.map(({ node, ids }) => {
        const own = [...ids].flatMap((id) => placed.get(id) ?? []).sort((a, b) => a.at - b.at).map((p) => p.piece);
        const { lines, shown } = cellText(own);
        return { header: node.role === "TH", spans: (node.colSpan ?? 1) > 1 || (node.rowSpan ?? 1) > 1, lines, pieces: shown };
      }),
    })),
  }));
}

export type TableRefusal = "nested" | "unmatched" | "mixed";

export interface TableBlock { from: number; count: number; content: string }

const letters = (text: string): string => [...text.replace(/\s/gu, "")].sort().join("");

const holds = (line: PdfLine, piece: PdfItem): boolean => line.items.some((item) => item.text.trim() !== ""
  && Math.abs(item.y - piece.y) <= piece.size * 0.1 && piece.x >= item.x - 0.5 && piece.x <= item.x + item.width - 0.5);

function pipeRows(rows: TaggedRow[], lost: Set<string>): string {
  let heading = 0;
  while (heading < rows.length && (rows[heading]!.head || rows[heading]!.cells.every((c) => c.header))) heading++;
  return rows.flatMap((row, at) => {
    const cells = row.cells.map((cell) => {
      if (cell.spans) lost.add(LOST.merged);
      if (at >= heading && cell.header) lost.add(LOST.headers);
      if (cell.lines.length > 1) lost.add(LOST.cellLines);
      return escapeCell(encodeText(cleanText(cell.lines.join(" "))));
    });
    const line = `| ${cells.join(" | ")} |`;
    if (line.includes("-") && /^[\s|:-]+$/.test(line)) lost.add(LOST.dashes);
    return at === heading - 1 ? [line, `|${" --- |".repeat(cells.length)}`] : [line];
  }).join("\n");
}

export function placeTable(
  table: TaggedTable, lines: PdfLine[], open: (at: number) => boolean, joins: (before: number, after: number) => boolean, lost: Set<string>,
): TableBlock | { refused: TableRefusal } | undefined {
  const rows = table.rows.filter((row) => row.cells.some((cell) => cell.pieces.length > 0));
  const pieces = rows.flatMap((row) => row.cells.flatMap((cell) => cell.pieces));
  if (pieces.length === 0) return undefined;
  if (table.nested) return { refused: "nested" };
  const found = pieces.map((piece) => lines.findIndex((line) => holds(line, piece)));
  if (found.includes(-1)) return { refused: "unmatched" };
  const own = [...new Set(found)].sort((a, b) => a - b);
  const from = own[0]!;
  if (own.at(-1)! - from !== own.length - 1 || own.some((at, i) => !open(at) || (i > 0 && !joins(own[i - 1]!, at)))) return { refused: "mixed" };
  const cells = rows.flatMap((row) => row.cells.flatMap((cell) => cell.lines)).join("");
  if (letters(own.map((at) => lines[at]!.text).join("")) !== letters(cells)) return { refused: "mixed" };
  return { from, count: own.length, content: pipeRows(rows, lost) };
}
