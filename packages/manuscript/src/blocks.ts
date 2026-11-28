// The block structure of the CommonMark subset and the fenced blocks of
// CONTRACT-006 E. Anything outside them is refused with its position, never
// dropped or passed through.
import { isRecordId } from "@stemma/records";
import { type Attributes, readAttributes } from "./attributes.ts";
import { a, type BlockKind, checkLabel, type ColumnAlignment, malformed, noteKindOf, type Position, unsupported } from "./model.ts";

/** One line of a block's content, with where its first character lies in the file. */
export interface Line extends Position { text: string }

export interface QuoteGroup extends Position { attributes?: Attributes }

type FenceKind = "figure" | "table" | "alternatives";

/** A fenced block holding others. Blocks of one fence share one object. */
export interface Fence { kind: FenceKind }

export interface RawBlock extends Position {
  kind: BlockKind;
  lines: Line[];
  level?: number;
  id?: string;
  /** The outermost block quote holding this block. */
  quote?: QuoteGroup;
  list: boolean;
  note?: string;
  fence?: Fence;
}

/** The structure over the blocks, in the shape of the model's tree. */
export type RawNode = Position & (
  | { type: "block"; block: RawBlock }
  /** `group` is the outermost quote's, and is given only on that quote. */
  | { type: "quote"; group?: QuoteGroup; children: RawNode[] }
  | { type: "list"; ordered: boolean; start?: number; delimiter: string; tight: boolean; items: RawNode[][] }
  | { type: "figure"; id: string; sha256: string; media: string; alt?: string; width?: string; caption?: RawBlock }
  | { type: "table"; id: string; columns: ColumnAlignment[]; head: RawBlock[]; rows: RawBlock[][]; caption?: RawBlock }
  | { type: "alternatives"; id: string; children: RawNode[] }
);

export interface RawNote { at: Position; blocks: RawBlock[]; nodes: RawNode[] }

export interface RawChapter { blocks: RawBlock[]; nodes: RawNode[]; notes: Map<string, RawNote> }

interface Context { quote?: QuoteGroup; list: boolean; note?: string; fence?: Fence }

const HEADING = /^ {0,3}(#+)(?:[ \t]+|$)/;
const QUOTE = /^ {0,3}>[ \t]?/;
const LIST = /^( {0,3})([-+*]|\d{1,9}[.)])(?:( +)|$)/;
const NOTE = /^\[\^([^\]\s]+)\]:[ \t]*/;
const THEMATIC = /^ {0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/;
const FENCE = /^ {0,3}(```|~~~)/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-{2,}:?[ \t]*\|/;
const ATTRIBUTE_LINE = /^ {0,3}\{.*\}[ \t]*$/;
const FENCE_OPEN = /^::: +(figure|table|alternatives) +(?=\{)/;
const FENCE_CLOSE = /^:::[ \t]*$/;
const ROW = /^ {0,3}\|/;
const DELIMITER = /^:?-+:?$/;

const blank = (line: Line) => /^[ \t]*$/.test(line.text);
const indentOf = (text: string) => /^ */.exec(text)![0].length;
const cut = (line: Line, n: number): Line => ({ text: line.text.slice(n), line: line.line, column: line.column + n });
const where = (line: Line): Position => ({ line: line.line, column: line.column + indentOf(line.text) });

/** Whether a line starts a block that ends the paragraph before it. */
function interrupts(text: string): boolean {
  if (HEADING.test(text) || QUOTE.test(text) || text.startsWith(":::") || NOTE.test(text)) return true;
  const item = LIST.exec(text);
  // As in CommonMark, an empty item or a list not starting at 1 continues the paragraph.
  return item !== null && item[3] !== undefined && (/^[-+*]$/.test(item[2]!) || /^1[.)]$/.test(item[2]!));
}

function refuseOtherSyntax(line: Line, afterParagraph: boolean): void {
  const { text } = line;
  if (/\t/.test(/^[ \t]*/.exec(text)![0])) throw unsupported("tab indentation", where(line));
  if (afterParagraph && SETEXT.test(text)) throw unsupported("underlined heading", where(line));
  if (THEMATIC.test(text)) throw unsupported("thematic break", where(line));
  if (FENCE.test(text)) throw unsupported("code block", where(line));
  if (TABLE_RULE.test(text)) throw unsupported("table outside a `::: table {#tbl-id}` block", where(line));
}

/** An attribute line read whole. */
function attributeLine(line: Line): { attributes: Attributes; at: Position } {
  const at = where(line);
  const text = line.text.trimEnd();
  const { attributes, end } = readAttributes(text, indentOf(text), at);
  if (end !== text.length) throw malformed("text after an attribute line", at);
  return { attributes, at };
}

/** Bullet lists change with their bullet, and ordered lists with `.` or `)`. */
const delimiterOf = (marker: string): string => marker.at(-1)!;

export function readBlocks(source: Line[]): RawChapter {
  const chapter: RawChapter = { blocks: [], nodes: [], notes: new Map() };
  parse(source, { list: false }, chapter, chapter.blocks, chapter.nodes);
  return chapter;
}

function rawBlock(context: Context, kind: BlockKind, at: Position, lines: Line[], extra: Partial<RawBlock> = {}): RawBlock {
  return {
    kind, line: at.line, column: at.column, lines, list: context.list,
    ...(context.quote ? { quote: context.quote } : {}), ...(context.note ? { note: context.note } : {}),
    ...(context.fence ? { fence: context.fence } : {}), ...extra,
  };
}

/** Reads `lines` into blocks and nodes. `spaced` says whether a blank line separates two of the nodes read here. */
function parse(lines: Line[], context: Context, chapter: RawChapter, out: RawBlock[], nodes: RawNode[]): { spaced: boolean } {
  let i = 0;
  let pending: { attributes: Attributes; at: Position } | undefined;
  let gap = false;
  let spaced = false;
  const block = (kind: BlockKind, at: Position, content: Line[], extra: Partial<RawBlock> = {}) => {
    const made = rawBlock(context, kind, at, content, extra);
    out.push(made);
    nodes.push({ type: "block", line: at.line, column: at.column, block: made });
  };

  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) {
      gap ||= nodes.length > 0;
      i++;
      continue;
    }
    spaced ||= gap;
    if (pending && !QUOTE.test(line.text)) throw malformed("an attribute line must stand directly before or after a block quote", pending.at);

    // An attribute line names the quotation or language of the block quote below it.
    if (ATTRIBUTE_LINE.test(line.text)) {
      if (!lines[i + 1] || !QUOTE.test(lines[i + 1]!.text)) {
        throw malformed("an attribute line must stand directly before or after a block quote", where(line));
      }
      pending = attributeLine(line);
      i++;
      continue;
    }
    refuseOtherSyntax(line, false);
    if (indentOf(line.text) >= 4) throw unsupported("indented code block", where(line));

    if (line.text.startsWith(":::")) {
      i = fenced(lines, i, context, chapter, out, nodes);
      continue;
    }

    const note = NOTE.exec(line.text);
    if (note) {
      const label = note[1]!;
      const kind = noteKindOf(label);
      if (context.note || context.quote || context.list || (context.fence && context.fence.kind !== "alternatives")) {
        throw unsupported(`${kind} definition inside another block`, where(line));
      }
      checkLabel(label, where(line));
      if (chapter.notes.has(label)) throw malformed(`${a(kind)} is defined twice`, where(line));
      const content = [cut(line, note[0].length)];
      for (i++; i < lines.length; i++) {
        const next = lines[i]!;
        if (blank(next)) {
          const after = lines.slice(i + 1).find((l) => !blank(l));
          if (!after || indentOf(after.text) < 2) break;
          content.push({ ...next, text: "" });
        } else if (indentOf(next.text) >= 2) content.push(next);
        else if (interrupts(next.text)) break;
        else throw unsupported(`${kind} continuation line that is not indented`, where(next));
      }
      // Continuation lines share one indentation; the first line has already lost its label.
      const indent = Math.min(...content.slice(1).filter((l) => !blank(l)).map((l) => indentOf(l.text)));
      const body = content.map((l, n) => (n === 0 || blank(l) ? l : cut(l, indent)));
      const made: RawNote = { at: where(line), blocks: [], nodes: [] };
      chapter.notes.set(label, made);
      parse(body, { list: false, note: label }, chapter, made.blocks, made.nodes);
      continue;
    }

    const heading = HEADING.exec(line.text);
    if (heading) {
      const level = heading[1]!.length;
      if (level > 4) throw unsupported("heading below level 4", where(line));
      let content = cut(line, heading[0].length);
      const id = /[ \t]+\{#(sec-[^\s{}"]+)\}[ \t]*$/.exec(content.text);
      content = { ...content, text: (id ? content.text.slice(0, id.index) : content.text).replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trimEnd() };
      block("heading", where(line), [content], { level, ...(id ? { id: id[1]! } : {}) });
      i++;
      continue;
    }

    if (QUOTE.test(line.text)) {
      const at = where(line);
      const inner: Line[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!.text); i++) inner.push(cut(lines[i]!, QUOTE.exec(lines[i]!.text)![0].length));
      // The attribute line may also stand directly under the last quoted line.
      if (lines[i] && ATTRIBUTE_LINE.test(lines[i]!.text)) {
        const below = attributeLine(lines[i]!);
        if (lines[i + 1] && QUOTE.test(lines[i + 1]!.text)) {
          throw malformed("an attribute line between two block quotes could belong to either: put a blank line on one side of it", below.at);
        }
        if (pending) throw malformed("a block quote takes one attribute line", below.at);
        pending = below;
        i++;
      }
      const next = lines[i];
      if (next && !blank(next) && !interrupts(next.text)) throw unsupported("line continuing a block quote without `>`", where(next));
      if (pending && context.quote) throw unsupported("attribute line inside a block quote", pending.at);
      const group: QuoteGroup = context.quote ?? { ...at, ...(pending ? { attributes: pending.attributes } : {}) };
      pending = undefined;
      const children: RawNode[] = [];
      parse(inner, { ...context, quote: group }, chapter, out, children);
      nodes.push({ type: "quote", ...at, ...(context.quote ? {} : { group }), children });
      continue;
    }

    let item = LIST.exec(line.text);
    if (item) {
      const at = where(line);
      const marker = item[2]!;
      const ordered = /^\d/.test(marker);
      const items: RawNode[][] = [];
      let tight = true;
      for (;;) {
        const first = lines[i]!;
        const spaces: number = item[3]?.length ?? 1;
        // Five or more spaces after the marker would start a code block inside the item.
        if (spaces > 4) throw unsupported("indented code block", where(first));
        const width = item[1]!.length + item[2]!.length + spaces;
        const content = [cut(first, Math.min(width, first.text.length))];
        for (i++; i < lines.length; i++) {
          const next = lines[i]!;
          if (blank(next)) {
            const after = lines.slice(i + 1).find((l) => !blank(l));
            if (!after || indentOf(after.text) < width) break;
            content.push({ ...next, text: "" });
          } else if (indentOf(next.text) >= width) content.push(cut(next, width));
          else if (LIST.test(next.text) || interrupts(next.text)) break;
          else throw unsupported("line continuing a list item without indentation", where(next));
        }
        const children: RawNode[] = [];
        if (parse(content, { ...context, list: true }, chapter, out, children).spaced) tight = false;
        items.push(children);

        let j = i;
        while (j < lines.length && blank(lines[j]!)) j++;
        const sibling: RegExpExecArray | null = lines[j] && !THEMATIC.test(lines[j]!.text) ? LIST.exec(lines[j]!.text) : null;
        if (!sibling || delimiterOf(sibling[2]!) !== delimiterOf(marker) || /^\d/.test(sibling[2]!) !== ordered) break;
        if (j > i) tight = false;
        i = j;
        item = sibling;
      }
      nodes.push({ type: "list", ...at, ordered, ...(ordered ? { start: Number.parseInt(marker, 10) } : {}), delimiter: delimiterOf(marker), tight, items });
      continue;
    }

    const paragraph = [line];
    for (i++; i < lines.length; i++) {
      const next = lines[i]!;
      if (blank(next)) break;
      refuseOtherSyntax(next, true);
      if (ATTRIBUTE_LINE.test(next.text) && lines[i + 1] && QUOTE.test(lines[i + 1]!.text)) break;
      if (interrupts(next.text)) break;
      paragraph.push(next);
    }
    block("paragraph", where(line), paragraph.map((l) => cut(l, indentOf(l.text))));
  }
  if (pending) throw malformed("an attribute line must stand directly before or after a block quote", pending.at);
  return { spaced };
}

/** The index of the line that closes the fence opened at `from`, or the number of lines. */
function closing(lines: Line[], from: number, nested: boolean): number {
  for (let j = from + 1; j < lines.length; j++) {
    if (FENCE_CLOSE.test(lines[j]!.text)) return j;
    // What a fence inside holds is skipped whole, so that its end does not close the outer one.
    if (nested && lines[j]!.text.startsWith(":::")) j = closing(lines, j, false);
  }
  return lines.length;
}

/** What each fence's attributes may say besides its ID. */
const FENCES: Record<FenceKind, { prefix: string; required: string[]; optional: string[] }> = {
  figure: { prefix: "fig-", required: ["sha256", "media"], optional: ["alt", "width"] },
  table: { prefix: "tbl-", required: [], optional: [] },
  alternatives: { prefix: "alt-", required: [], optional: [] },
};

function fenceAttributes(kind: FenceKind, line: Line, from: number): { id: string; values: Map<string, string> } {
  const at = where(line);
  const text = line.text.trimEnd();
  const { attributes, end } = readAttributes(text, from, at);
  if (end !== text.length) throw malformed("text after a fence's attributes", at);
  const { prefix, required, optional } = FENCES[kind];
  if (attributes.classes.length > 0) throw unsupported("a class on a fenced block", at);
  for (const name of attributes.values.keys()) {
    if (!required.includes(name) && !optional.includes(name)) throw unsupported("unknown attribute", at);
  }
  const [id, second] = attributes.ids;
  if (id === undefined || second !== undefined || !id.startsWith(prefix) || id === prefix) {
    throw malformed(`this block needs one ID that begins \`${prefix}\``, at);
  }
  const missing = required.find((name) => !attributes.values.has(name));
  if (missing !== undefined) throw malformed(`a ${kind} needs the attribute ${missing}`, at);
  const { values } = attributes;
  const sha256 = values.get("sha256");
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) throw malformed("sha256 is 64 lowercase hexadecimal characters", at);
  const media = values.get("media");
  if (media !== undefined && !/^[a-z]+\/[a-z0-9.+-]+$/.test(media)) throw malformed("media is a media type, such as image/svg+xml", at);
  const width = values.get("width");
  if (width !== undefined && !(/^\d{1,3}(?:\.\d+)?%$/.test(width) && Number.parseFloat(width) > 0 && Number.parseFloat(width) <= 100)) {
    throw malformed("width is a percentage above 0 and at most 100", at);
  }
  return { id, values };
}

/** A figure's or a table's caption: one paragraph, or none. */
function caption(lines: Line[], context: Context, chapter: RawChapter, out: RawBlock[], at: Position): RawBlock | undefined {
  const stray = lines.find((l) => ROW.test(l.text));
  if (stray) throw unsupported("table rows in a caption (a table block holds one table, then its caption)", where(stray));
  const nodes: RawNode[] = [];
  parse(lines, context, chapter, out, nodes);
  const [first, second] = nodes;
  if (first === undefined) return undefined;
  if (second !== undefined || first.type !== "block" || first.block.kind !== "paragraph") {
    throw unsupported("a caption that is not one paragraph", second ?? at);
  }
  first.block.kind = "caption";
  return first.block;
}

/** The bars that divide a table row: those with an even number of backslashes before them. */
function bars(text: string): number[] {
  const found: number[] = [];
  let slashes = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "|" && slashes % 2 === 0) found.push(i);
    slashes = text[i] === "\\" ? slashes + 1 : 0;
  }
  return found;
}

/** The cells of a row that begins with `|`; the closing bar may be left out. */
function cells(line: Line): Line[] {
  const text = line.text.trimEnd();
  const at = bars(text);
  const ends = at.at(-1) === text.length - 1 ? at.slice(1) : [...at.slice(1), text.length];
  return ends.map((end, n) => {
    const raw = text.slice(at[n]! + 1, end);
    return { text: raw.trim(), line: line.line, column: line.column + at[n]! + 1 + raw.length - raw.trimStart().length };
  });
}

interface Table { columns: ColumnAlignment[]; head: RawBlock[]; rows: RawBlock[][]; after: number }

/** The pipe table that opens a table block: a header row, a delimiter row, then the rows that begin with `|`. */
function pipeTable(lines: Line[], context: Context, out: RawBlock[], at: Position): Table {
  let i = 0;
  while (i < lines.length && blank(lines[i]!)) i++;
  const header = lines[i];
  const rule = lines[i + 1];
  if (!header || !ROW.test(header.text) || !rule || !ROW.test(rule.text) || !cells(rule).every((c) => DELIMITER.test(c.text))) {
    throw malformed("a table block begins with a pipe table: a header row and a row such as `|---|---|`, each beginning with `|`", header ? where(header) : at);
  }
  const columns = cells(rule).map((c): ColumnAlignment => {
    const [left, right] = [c.text.startsWith(":"), c.text.endsWith(":")];
    return left && right ? "center" : left ? "left" : right ? "right" : "default";
  });
  const row = (line: Line): RawBlock[] => {
    const found = cells(line);
    if (found.length !== columns.length || columns.length === 0) {
      throw malformed("every table row has as many cells as the delimiter row (write `\\|` for the character)", where(line));
    }
    return found.map((cell) => {
      const made = rawBlock(context, "cell", cell, [cell]);
      out.push(made);
      return made;
    });
  };
  const head = row(header);
  const rows: RawBlock[][] = [];
  for (i += 2; i < lines.length && ROW.test(lines[i]!.text); i++) rows.push(row(lines[i]!));
  const next = lines[i];
  // A line with a bar here would be a row to a reader of other Markdown, so it is not taken for the caption.
  if (next && !blank(next) && bars(next.text).length > 0) throw malformed("a table row begins with `|`", where(next));
  return { columns, head, rows, after: i };
}

/** Reads the fenced block that opens at `from`, and returns the index of the line after it. */
function fenced(lines: Line[], from: number, context: Context, chapter: RawChapter, out: RawBlock[], nodes: RawNode[]): number {
  const line = lines[from]!;
  const at = where(line);

  if (/^::: +unconverted(?![A-Za-z0-9-])/.test(line.text)) {
    const open = /^::: +unconverted +\{id="([^"]*)"\}[ \t]*$/.exec(line.text);
    if (!open) throw unsupported("an unconverted block not written `::: unconverted {id=\"itm-…\"}`", at);
    if (!isRecordId("intake_item", open[1]!)) throw malformed("an unconverted block needs an intake item ID", at);
    const end = closing(lines, from, false);
    if (end === lines.length) throw malformed("an unconverted block is not closed", at);
    const made = rawBlock(context, "unconverted", at, lines.slice(from + 1, end), { id: open[1]! });
    out.push(made);
    nodes.push({ type: "block", ...at, block: made });
    return end + 1;
  }

  const open = FENCE_OPEN.exec(line.text);
  if (!open) throw unsupported("a fenced block that is not unconverted, figure, table or alternatives with its attributes", at);
  const kind = open[1] as FenceKind;
  if (context.note || context.quote || context.list) throw unsupported(`${kind} block inside another block`, at);
  if (context.fence && (context.fence.kind !== "alternatives" || kind === "alternatives")) {
    throw unsupported(`${kind} block inside ${context.fence.kind === "alternatives" ? "an alternatives block" : "a caption"}`, at);
  }
  const { id, values } = fenceAttributes(kind, line, open[0].length);
  const end = closing(lines, from, kind === "alternatives");
  if (end === lines.length) throw malformed(`a ${kind} block is not closed`, at);
  const content = lines.slice(from + 1, end);
  const inside: Context = { list: false, fence: { kind } };

  if (kind === "alternatives") {
    const children: RawNode[] = [];
    parse(content, inside, chapter, out, children);
    nodes.push({ type: kind, ...at, id, children });
  } else if (kind === "figure") {
    const alt = values.get("alt");
    const width = values.get("width");
    const text = caption(content, inside, chapter, out, at);
    nodes.push({
      type: kind, ...at, id, sha256: values.get("sha256")!, media: values.get("media")!,
      ...(alt !== undefined ? { alt } : {}), ...(width !== undefined ? { width } : {}), ...(text ? { caption: text } : {}),
    });
  } else {
    const { after, ...table } = pipeTable(content, inside, out, at);
    const text = caption(content.slice(after), inside, chapter, out, at);
    nodes.push({ type: kind, ...at, id, ...table, ...(text ? { caption: text } : {}) });
  }
  return end + 1;
}
