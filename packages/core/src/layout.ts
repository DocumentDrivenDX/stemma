// Text whose layout is part of what it says (FR-107, FR-108): preformatted text,
// such as code, command output and configuration, and tables. Which words of a
// passage are such text is read from the source file's blocks, and a passage
// record keeps it, so that a copy without the text can print it too
// (CONTRACT-007 H; CONTRACT-001 G, "Passages").
import { type Block, isObject, type JsonObject, pipeCells, recordedConverter, rulesFor, tableRows } from "@stemma/records";
import { renderQuotation } from "./matching/quote-fold.ts";
import { codePoints, layoutRegions, slicePoints, type TextView } from "./matching/texts.ts";

export interface LayoutPiece {
  role: "preformatted" | "table";
  /** Where the piece lies in the passage's exact words, in code points. */
  start: number;
  end: number;
  /** The whole rows quoted, as pipe rows. Absent for a table of which part of a row is quoted, whose cells are then not kept. */
  table?: string;
  /**
   * Where `table` holds only body rows of a table with header rows: the header
   * rows, with the delimiter row after them, so that the cells can be read with
   * what their columns mean. Not words of the quotation.
   */
  columns?: string;
}

const pipeRow = (cells: string[]): string => `| ${cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;

/**
 * What of a stretch of a table block is quoted, from offsets in its text.
 * Undefined for words within one cell, which have no rows or cells to keep.
 */
function tablePart(block: Block, from: number, to: number): { table?: string; columns?: string } | undefined {
  const { rows, header } = tableRows(block);
  let at = 0;
  let cells = 0;
  const touched: { cells: string[]; index: number; whole: boolean }[] = [];
  rows.forEach((row, index) => {
    const rowStart = at;
    const text = row.join(" ");
    let cell = at;
    let here = 0;
    for (const value of row) {
      if (value !== "" && cell < to && cell + value.length > from) here++;
      cell += value.length + 1;
    }
    if (here > 0) {
      const lead = text.length - text.trimStart().length;
      touched.push({ cells: row, index, whole: from <= rowStart + lead && to >= rowStart + text.trimEnd().length });
    }
    cells += here;
    at += text.length + 1;
  });
  if (cells <= 1) return undefined;
  if (!touched.every((row) => row.whole)) return {};
  const heads = touched.filter((row) => row.index < header).length;
  const delimiter = (cells: string[]) => `|${" --- |".repeat(cells.length)}`;
  return {
    table: touched.flatMap((row, i) => (heads > 0 && i === heads - 1 ? [pipeRow(row.cells), delimiter(row.cells)] : [pipeRow(row.cells)])).join("\n"),
    ...(heads === 0 && header > 0 ? { columns: [...rows.slice(0, header).map(pipeRow), delimiter(rows[header - 1]!)].join("\n") } : {}),
  };
}

/**
 * Whether the converter of this text can have marked preformatted text, as
 * converter rules 3 do for these originals. A passage of such a text records its
 * layout even where it has none, so that a copy without the text can tell.
 */
export function keepsLayout(manifest: JsonObject): boolean {
  const recorded = recordedConverter(manifest);
  const files = isObject(manifest.original) && Array.isArray(manifest.original.files) ? manifest.original.files.filter(isObject) : [];
  return recorded !== undefined && rulesFor(recorded) === "3"
    && files.some((f) => ["text/html", "application/xhtml+xml", "text/markdown", "application/pdf"].includes(String(f.media_type)));
}

/** The pieces of a stretch of a joined stream that are preformatted text or rows of a table. Notes keep no layout. */
export function layoutOf(view: TextView, stream: "main" | "notes", start: number, end: number): LayoutPiece[] {
  if (stream !== "main") return [];
  const text = view.streams.main.text;
  const at = (offset: number) => codePoints(text.slice(start, offset));
  return layoutRegions(view).flatMap((region): LayoutPiece[] => {
    const from = Math.max(start, region.start);
    const to = Math.min(end, region.end);
    if (to <= from || !/\S/u.test(text.slice(from, to))) return [];
    if (region.block.role === "preformatted") return [{ role: "preformatted", start: at(from), end: at(to) }];
    const part = tablePart(region.block, from - region.start, to - region.start);
    return part ? [{ role: "table", start: at(from), end: at(to), ...part }] : [];
  });
}

/** The layout a passage record keeps, where it is well formed. */
export function recordedLayout(passage: JsonObject): LayoutPiece[] | undefined {
  if (!Array.isArray(passage.layout)) return undefined;
  let at = 0;
  const pieces: LayoutPiece[] = [];
  for (const piece of passage.layout) {
    if (!isObject(piece) || (piece.role !== "preformatted" && piece.role !== "table")) return undefined;
    const { start, end, table, columns } = piece;
    if (typeof start !== "number" || typeof end !== "number" || start < at || end <= start) return undefined;
    at = end;
    pieces.push({ role: piece.role, start, end, ...(typeof table === "string" ? { table } : {}), ...(typeof columns === "string" ? { columns } : {}) });
  }
  return pieces;
}

/** Preformatted words as they stand: every line, indent and space, with one style of line ending. */
export const keptLines = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/u, "");

/**
 * The quotation a passage yields (CONTRACT-002 D). Preformatted words keep their
 * line breaks, indentation and spacing; all other words are given as
 * `renderQuotation` gives them.
 */
export function quotationText(exact: string, pieces: LayoutPiece[]): string {
  const kept = pieces.filter((p) => p.role === "preformatted");
  if (kept.length === 0) return renderQuotation(exact);
  const chunks: string[] = [];
  let at = 0;
  for (const piece of kept) {
    chunks.push(renderQuotation(slicePoints(exact, at, piece.start)), keptLines(slicePoints(exact, piece.start, piece.end)));
    at = piece.end;
  }
  chunks.push(renderQuotation(slicePoints(exact, at)));
  return chunks.filter((chunk) => chunk !== "").join("\n");
}

/** The cells of the rows a table piece keeps. */
export const pieceRows = (table: string): { rows: string[][]; header: number } => pipeCells(table);

/**
 * The layout recomputed from the text, as a record that keeps this layout would
 * hold it: a piece recorded without `columns`, as before the field, is compared
 * without it.
 */
export function asRecorded(now: LayoutPiece[], recorded: unknown): LayoutPiece[] {
  const kept = Array.isArray(recorded) ? recorded : [];
  return now.map((piece, i) => {
    const was = kept[i];
    if (piece.columns === undefined || (isObject(was) && was.columns !== undefined)) return piece;
    const { columns: _, ...rest } = piece;
    return rest;
  });
}
