// Quotations of preformatted text and of tables, printed as blocks (FR-108;
// CONTRACT-006 I, "Quotations as blocks"). Their lines, indentation, rows and
// cells are the passage's own. Where an output cannot keep them as they are,
// this says so; it never reflows or retypes them to make them fit.
import { keptLines, type LayoutPiece, pieceRows } from "@stemma/core";

export type QuoteBlock =
  | { kind: "prose"; text: string }
  | { kind: "code"; text: string }
  /** `context`: the table's header rows, not quoted, shown above quoted body rows so their cells can be read (CONTRACT-006 I). */
  | { kind: "table"; head: string[][]; rows: string[][]; context?: string[][] };

/** What a build prints under a table whose column headings it shows for context. */
export const COLUMNS_SHOWN = "Column headings from the source table, shown for context; they are not quoted.";

export const ROWS_NOT_KEPT = "only part of a row of a table is quoted, so its cells are not marked: the quoted rows are printed as lines in a fixed-width face, and may not read as exact. Quote whole rows to keep the cells";

export const blockPlain = (block: QuoteBlock): string => (
  block.kind === "table" ? [...block.head, ...block.rows].map((cells) => cells.join(" ")).join("\n") : block.text);

/** Every string of a block that holds quoted words, so that a correction or italic can be applied to each. */
export function mapBlock(block: QuoteBlock, change: (text: string) => string): QuoteBlock {
  if (block.kind !== "table") return { ...block, text: change(block.text) };
  const cells = (rows: string[][]) => rows.map((row) => row.map(change));
  return { kind: "table", head: cells(block.head), rows: cells(block.rows), ...(block.context ? { context: block.context } : {}) };
}

/** One passage of a quotation: its recorded words, which of them have a layout, and what joins it to the one before. */
export interface Segment { exact: string; pieces: LayoutPiece[]; join?: string }

/** The blocks of a quotation, whose other words `prose` gives as any quotation's words are given. */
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
      // White space between two passages sets no words; anything else is the author's, and stays.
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
        // Body rows alone are read with the table's header rows, which the passage records as `columns` and does not quote.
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

// ---------- Markdown ----------

/** Characters that Markdown would read as formatting inside a table cell. */
const MARKDOWN_SPECIAL = /[\\`*_[\]<>|~&$^]/g;

/** The rows a table block prints above its body: the quoted header rows, or else the table's own shown for context. */
const topRows = (block: Extract<QuoteBlock, { kind: "table" }>): string[][] => (block.head.length > 0 ? block.head : block.context ?? []);

function markdownTable(block: Extract<QuoteBlock, { kind: "table" }>): string {
  const top = topRows(block);
  const width = Math.max(...[...top, ...block.rows].map((row) => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => (cells[i] ?? "").replace(MARKDOWN_SPECIAL, "\\$&")).join(" | ")} |`;
  const [first = [], ...more] = top;
  const table = [line(first), `|${" --- |".repeat(width)}`, ...[...more, ...block.rows].map(line)].join("\n");
  return block.context && block.head.length === 0 ? `${table}\n\n*${COLUMNS_SHOWN}*` : table;
}

/** A rule or a setext underline, which takes its whole line. */
const MARKDOWN_RULE = /^\s{0,3}(?:([-*_])(?:[ \t]*\1){2,}|=+|-+)[ \t]*$/;
/**
 * A heading, bullet, quotation, code fence, table or HTML marker that opens a
 * line, or the stop of the number that opens an ordered list.
 */
const MARKDOWN_OPENER = /^(\s{0,3}(?:\d{1,9}(?=[.)](?:\s|$)))?)((?<!\d)(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|>|```|~~~|\||<)|(?<=\d)[.)])/;

/**
 * A line of quoted prose that Markdown reads as running text: only what would
 * make a block of the line's start is escaped, so italics already set stay.
 */
const asRunningText = (line: string): string => (MARKDOWN_RULE.test(line) ? line.replace(/\S/, "\\$&") : line.replace(MARKDOWN_OPENER, "$1\\$2"));

export function markdownBlock(block: QuoteBlock): string {
  if (block.kind === "prose") return block.text.split("\n").map((line) => `> ${asRunningText(line)}`).join("\n");
  if (block.kind === "table") return markdownTable(block);
  const fence = "`".repeat(Math.max(3, ...[...block.text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}\n${block.text}\n${fence}`;
}

/** What `report.md` cannot keep of a table, which has to be said and changes none of its words. */
export function markdownLimits(block: QuoteBlock): string[] {
  if (block.kind !== "table") return [];
  const top = topRows(block);
  return [
    ...(top.length === 0 ? ["report.md shows an empty heading row above the table, which Markdown requires and the source does not have"] : []),
    ...(top.length > 1 ? ["report.md marks only the first heading row as a heading; the others read as ordinary rows"] : []),
  ];
}

// ---------- Typst ----------

/** The advance of a character of Typst's own fixed-width face, DejaVu Sans Mono, as a share of the size. */
const ADVANCE = 0.6021;
/** The width of text on the page of `toTypst`, A4 with its margins, and within a footnote, in points, a little less than both. */
export const TEXT_WIDTH = { body: 440, note: 428 };
const SIZE = { body: 8.8, note: 7.2 };
const SMALLEST = 5.5;

/** East Asian characters, which a fixed-width face sets two columns wide where it has them at all. */
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const TAB = 8;

/** A line as the PDF sets it, each tab as spaces to the next stop, and how many columns it takes. */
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

/** How many columns the longest line takes. */
export const columnsOf = (text: string): number => Math.max(0, ...text.split("\n").map((line) => atTabStops(line).columns));

/** The width of text on a page and within a footnote of it, in points. */
export type Widths = Record<"body" | "note", number>;

/** What a PDF, `report.pdf` unless named, cannot keep of a block set at this place. */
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

/** A Typst string literal, which is shown as it stands: nothing in it is read as markup or code. */
export const literal = (text: string): string => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")
  .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;

export function typstBlock(
  block: QuoteBlock, place: "body" | "note", text: (markdown: string) => string, widths: Widths = TEXT_WIDTH,
  /** The font of fixed-width text, as Typst takes it. */
  fixed = '"DejaVu Sans Mono"',
): string {
  const open = "#block(width: 100%, above: 0.8em, below: 0.8em)[\n#set par(justify: false, first-line-indent: 0pt, leading: 0.5em, spacing: 0.5em)";
  if (block.kind === "prose") return `${open}\n#pad(x: 1.5em)[${text(block.text)}]\n]`;
  if (block.kind === "code") {
    // The type shrinks, down to a floor, so that the longest line stays one line.
    const fits = widths[place] / (ADVANCE * Math.max(1, columnsOf(block.text)));
    const size = Math.max(SMALLEST, Math.floor(Math.min(SIZE[place], fits) * 10) / 10);
    // A PDF holds no tab, and Typst gives one in such a string less than its stop, so the stops are set here.
    const shown = block.text.split("\n").map((line) => atTabStops(line).shown).join("\n");
    return `${open}\n#show raw: set text(font: ${fixed}, size: ${size}pt)\n#raw(block: true, ${literal(shown)})\n]`;
  }
  const shown = block.head.length === 0 && block.context ? block.context : undefined;
  const top = shown ?? block.head;
  const width = Math.max(...[...top, ...block.rows].map((row) => row.length));
  // Headings shown for context are set in italic, and a line under the table says they are not quoted.
  const cells = (row: string[], context = false) => Array.from({ length: width }, (_, i) => (context ? `[#emph[#${literal(row[i] ?? "")}]]` : `[#${literal(row[i] ?? "")}]`)).join(", ");
  const head = top.length > 0 ? [`table.header(${top.map((row) => cells(row, shown !== undefined)).join(", ")}),`] : [];
  const note = shown ? [`#text(size: 0.85em, style: "italic")[#${literal(COLUMNS_SHOWN)}]`] : [];
  return [open, `#table(columns: ${width},`, ...head, ...block.rows.map((row) => `${cells(row)},`), ")", ...note, "]"].join("\n");
}
