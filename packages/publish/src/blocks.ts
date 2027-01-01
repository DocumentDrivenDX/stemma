import { keptLines, type LayoutPiece, pieceRows } from "@stemma/core";

export type QuoteBlock =
  | { kind: "prose"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; head: string[][]; rows: string[][]; context?: string[][] };

export const COLUMNS_SHOWN = "Column headings from the source table, shown for context; they are not quoted.";

export const ROWS_NOT_KEPT = "only part of a row of a table is quoted, so its cells are not marked: the quoted rows are printed as lines in a fixed-width face, and may not read as exact. Quote whole rows to keep the cells";

export const blockPlain = (block: QuoteBlock): string => (
  block.kind === "table" ? [...block.head, ...block.rows].map((cells) => cells.join(" ")).join("\n") : block.text);

export function mapBlock(block: QuoteBlock, change: (text: string) => string): QuoteBlock {
  if (block.kind !== "table") return { ...block, text: change(block.text) };
  const cells = (rows: string[][]) => rows.map((row) => row.map(change));
  return { kind: "table", head: cells(block.head), rows: cells(block.rows), ...(block.context ? { context: block.context } : {}) };
}

export interface Segment { exact: string; pieces: LayoutPiece[]; join?: string }

export function quoteBlocks(segments: Segment[], prose: (text: string) => string): { blocks: QuoteBlock[]; lost: string[] } {
  const blocks: QuoteBlock[] = [];
  const lost = new Set<string>();
  let joinsProse: string | undefined;
  const words = (text: string) => {
    if (text.trim() === "") return;
    const last = blocks.at(-1);
    if (last?.kind === "prose" && joinsProse !== undefined) last.text = `${last.text}${joinsProse}${text}`;
    else blocks.push({ kind: "prose", text });
    joinsProse = undefined;
  };
  segments.forEach((segment, n) => {
    joinsProse = undefined;
    if (n > 0) {
      const join = segment.join ?? " ";
      if (join.trim() === "") joinsProse = join.replaceAll("\n", " ");
      else if (blocks.at(-1)?.kind === "prose") {
        joinsProse = join.replaceAll("\n", " ");
        words("");
      } else blocks.push({ kind: "prose", text: join.trim() });
    }
    const points = [...segment.exact];
    const between = (from: number, to?: number) => prose(points.slice(from, to).join("")).trim();
    let at = 0;
    for (const piece of segment.pieces) {
      words(between(at, piece.start));
      const own = points.slice(piece.start, piece.end).join("");
      if (piece.role === "table" && piece.table !== undefined) {
        const { rows, header } = pieceRows(piece.table);
        const context = header === 0 && piece.columns !== undefined ? pieceRows(piece.columns).rows : [];
        blocks.push({ kind: "table", head: rows.slice(0, header), rows: rows.slice(header), ...(context.length > 0 ? { context } : {}) });
      } else {
        if (piece.role === "table") lost.add(ROWS_NOT_KEPT);
        blocks.push({ kind: "code", text: keptLines(own) });
      }
      joinsProse = undefined;
      at = piece.end;
    }
    words(between(at));
  });
  return { blocks, lost: [...lost] };
}


const MARKDOWN_SPECIAL = /[\\`*_[\]<>|~&$^]/g;

const topRows = (block: Extract<QuoteBlock, { kind: "table" }>): string[][] => (block.head.length > 0 ? block.head : block.context ?? []);

function markdownTable(block: Extract<QuoteBlock, { kind: "table" }>): string {
  const top = topRows(block);
  const width = Math.max(...[...top, ...block.rows].map((row) => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => (cells[i] ?? "").replace(MARKDOWN_SPECIAL, "\\$&")).join(" | ")} |`;
  const [first = [], ...more] = top;
  const table = [line(first), `|${" --- |".repeat(width)}`, ...[...more, ...block.rows].map(line)].join("\n");
  return block.context && block.head.length === 0 ? `${table}\n\n*${COLUMNS_SHOWN}*` : table;
}

const MARKDOWN_RULE = /^\s{0,3}(?:([-*_])(?:[ \t]*\1){2,}|=+|-+)[ \t]*$/;
const MARKDOWN_OPENER = /^(\s{0,3}(?:\d{1,9}(?=[.)](?:\s|$)))?)((?<!\d)(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|>|```|~~~|\||<)|(?<=\d)[.)])/;

const asRunningText = (line: string): string => (MARKDOWN_RULE.test(line) ? line.replace(/\S/, "\\$&") : line.replace(MARKDOWN_OPENER, "$1\\$2"));

export function markdownBlock(block: QuoteBlock): string {
  if (block.kind === "prose") return block.text.split("\n").map((line) => `> ${asRunningText(line)}`).join("\n");
  if (block.kind === "table") return markdownTable(block);
  const fence = "`".repeat(Math.max(3, ...[...block.text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}\n${block.text}\n${fence}`;
}

export function markdownLimits(block: QuoteBlock): string[] {
  if (block.kind !== "table") return [];
  const top = topRows(block);
  return [
    ...(top.length === 0 ? ["report.md shows an empty heading row above the table, which Markdown requires and the source does not have"] : []),
    ...(top.length > 1 ? ["report.md marks only the first heading row as a heading; the others read as ordinary rows"] : []),
  ];
}


const ADVANCE = 0.6021;
export const TEXT_WIDTH = { body: 440, note: 428 };
const SIZE = { body: 8.8, note: 7.2 };
const SMALLEST = 5.5;

const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const TAB = 8;

function atTabStops(line: string): { shown: string; columns: number } {
  let shown = "";
  let columns = 0;
  for (const char of line) {
    const spaces = char === "\t" ? TAB - (columns % TAB) : 0;
    shown += spaces > 0 ? " ".repeat(spaces) : char;
    columns += spaces > 0 ? spaces : WIDE.test(char) ? 2 : 1;
  }
  return { shown, columns };
}

export const columnsOf = (text: string): number => Math.max(0, ...text.split("\n").map((line) => atTabStops(line).columns));

export type Widths = Record<"body" | "note", number>;

export function typstLimits(block: QuoteBlock, place: "body" | "note", widths: Widths = TEXT_WIDTH, pdf = "report.pdf"): string[] {
  const strings = block.kind === "table" ? [...block.head, ...block.rows].flat() : [block.text];
  const out: string[] = [];
  if (block.kind === "code") {
    const most = Math.floor(widths[place] / (ADVANCE * SMALLEST));
    if (columnsOf(block.text) > most) out.push(`a line is longer than ${most} characters, so ${pdf} wraps it: its line breaks there are not the source's`);
  }
  if (block.kind !== "prose" && strings.some((s) => WIDE.test(s))) out.push(`${pdf} may not show East Asian characters in this block, which its pinned faces may lack`);
  if (block.kind === "table" && new Set([...topRows(block), ...block.rows].map((row) => row.length)).size > 1) {
    out.push("the table's rows have different numbers of cells, so shorter rows end in empty cells and columns may not line up");
  }
  return out;
}

export const literal = (text: string): string => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")
  .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;

const OPEN = "#block(width: 100%, above: 0.8em, below: 0.8em)[\n#set par(justify: false, first-line-indent: 0pt, leading: 0.5em, spacing: 0.5em)";

export function typstTable(head: string[][], rows: string[][], after: string[] = [], align: string[] = []): string {
  const width = Math.max(...[...head, ...rows].map((row) => row.length));
  const aligned = align.some((a) => a !== "left") ? ` align: (${Array.from({ length: width }, (_, i) => align[i] ?? "left").join(", ")}),` : "";
  const header = head.length > 0 ? [`table.header(${head.map((row) => row.join(", ")).join(", ")}),`] : [];
  return [OPEN, `#table(columns: ${width},${aligned}`, ...header, ...rows.map((row) => `${row.join(", ")},`), ")", ...after, "]"].join("\n");
}

export function typstBlock(
  block: QuoteBlock, place: "body" | "note", text: (markdown: string) => string, widths: Widths = TEXT_WIDTH,
  fixed = '"DejaVu Sans Mono"',
): string {
  if (block.kind === "prose") return `${OPEN}\n#pad(x: 1.5em)[${text(block.text)}]\n]`;
  if (block.kind === "code") {
    const fits = widths[place] / (ADVANCE * Math.max(1, columnsOf(block.text)));
    const size = Math.max(SMALLEST, Math.floor(Math.min(SIZE[place], fits) * 10) / 10);
    const shown = block.text.split("\n").map((line) => atTabStops(line).shown).join("\n");
    return `${OPEN}\n#show raw: set text(font: ${fixed}, size: ${size}pt)\n#raw(block: true, ${literal(shown)})\n]`;
  }
  const shown = block.head.length === 0 && block.context ? block.context : undefined;
  const top = shown ?? block.head;
  const width = Math.max(...[...top, ...block.rows].map((row) => row.length));
  const cells = (row: string[], context = false) => Array.from({ length: width }, (_, i) => (context ? `[#emph[#${literal(row[i] ?? "")}]]` : `[#${literal(row[i] ?? "")}]`));
  const note = shown ? [`#text(size: 0.85em, style: "italic")[#${literal(COLUMNS_SHOWN)}]`] : [];
  return typstTable(top.map((row) => cells(row, shown !== undefined)), block.rows.map((row) => cells(row)), note);
}
