// The writer of a Stemma copy chapter (CONTRACT-006 A to F; SD-015, Manuscript
// writer). It takes plain text with the places where citations and note markers
// stand, what holds over stretches of it, and how its blocks nest in block
// quotes and lists, and writes markup that the one reader reads back as that.
// `writeChapter` is pure; `verifyChapter` says how a reading differs from what
// was meant, and an import whose copy differs fails.
import type { CitationItem } from "./attributes.ts";
import type { Chapter, Node } from "./model.ts";
import { doubleQuotes, type Range, splitSentences } from "./sentences.ts";
import { type Delimiter, signature, stylesRead, type Styling, type Unwritten, writeStyled } from "./styling.ts";

export type { CitationItem } from "./attributes.ts";
export { normalizeStyles, type Style, type Styling, type Unwritten } from "./styling.ts";

/** A place in a block's plain text. Offsets are in UTF-16 units. */
export type Event = { at: number } & ({ cluster: CitationItem[] } | { marker: string });

export interface OutText {
  kind: "text";
  text: string;
  /** Makes it a heading, from 1 to 4. */
  level?: number;
  /** In reading order. */
  events: Event[];
  /** Emphasis, strong emphasis and language spans over stretches of the text. */
  styles?: Styling[];
  /** The caller's own number for the block, given back with what could not be written. */
  from?: number;
}

export type ListDelimiter = "-" | "*" | "+" | "." | ")";

/**
 * A list. `start` is an ordered list's first number, and each item's number
 * follows the one before. Two lists of one kind that stand side by side need
 * different delimiters, or they are read as one.
 */
export interface OutList { kind: "list"; ordered: boolean; start?: number; delimiter: ListDelimiter; items: OutBlock[][] }

export type OutBlock =
  | OutText
  /** Text the markup cannot carry, kept as lines that no check reads. */
  | { kind: "unconverted"; id: string; lines: string[] }
  | { kind: "quote"; blocks: OutBlock[] }
  | OutList;

export interface OutNote { label: string; blocks: OutBlock[] }

export interface OutChapter { blocks: OutBlock[]; notes: OutNote[] }

export interface WrittenClaim { id: string; items: string[] }

/** A block as the reader should see it. `formatting` says what holds over which of its characters. */
export interface Meant { note?: string; text: string; kind: "paragraph" | "heading" | "unconverted"; level?: number; formatting: string }

/** How the blocks nest, with each text block as its place in `Written.meant`. */
export type Shape =
  | number
  | { quote: Shape[] }
  | { list: Shape[][]; ordered: boolean; start?: number; delimiter: string; tight: boolean };

export interface Written {
  text: string;
  /** The claim spans, one for each sentence that carries a citation (SD-015 BR-1512). */
  claims: WrittenClaim[];
  /** What the reader should find, in the order it lists blocks: the body, then each note. */
  meant: Meant[];
  /** The structure the reader should find: the body's, and each note's by its label. */
  shape: { body: Shape[]; notes: { label: string; blocks: Shape[] }[] };
  /** Every citation item written, as it should be read. */
  items: CitationItem[];
  /** Formatting that no markup reads back as, which is therefore left off. The words are written. */
  unwritten: (Unwritten & { from?: number })[];
}

/** The text blocks and unconverted blocks of a tree, in reading order. */
export const leaves = (blocks: OutBlock[]): Extract<OutBlock, { kind: "text" | "unconverted" }>[] =>
  blocks.flatMap((b) => (b.kind === "quote" ? leaves(b.blocks) : b.kind === "list" ? b.items.flatMap(leaves) : [b]));

/**
 * Brings plain text to a form that markup can carry, keeping each event beside
 * the same characters: control characters become spaces, line breaks lose the
 * spaces around them and never repeat, and the ends are trimmed. `follow` are
 * further places to carry along, which do not keep an end from being trimmed.
 */
export function tidy(text: string, offsets: number[], follow: number[] = []): { text: string; offsets: number[]; follow: number[] } {
  const flat = text.replace(/[^\S\n]/g, (c) => (c === " " || /\p{Zs}/u.test(c) ? c : " ")).replace(/(?!\n)\p{Cc}/gu, " ");
  const keep: boolean[] = new Array(flat.length).fill(true);
  for (const m of flat.matchAll(/[ ]*\n[ \n]*/g)) {
    let broken = false;
    for (let i = m.index; i < m.index + m[0].length; i++) {
      if (flat[i] === "\n" && !broken) broken = true;
      else keep[i] = false;
    }
  }
  // The ends are trimmed only as far as the outermost event: a space typed beside a citation stays.
  const first = Math.min(flat.length, ...offsets);
  const last = Math.max(0, ...offsets);
  let from = 0;
  let to = flat.length;
  // Every kind of space counts at the ends: the reader's trimming takes non-breaking spaces too.
  while (from < Math.min(to, first) && (!keep[from] || /\s/.test(flat[from]!))) from++;
  while (to > Math.max(from, last) && (!keep[to - 1] || /\s/.test(flat[to - 1]!))) to--;
  const moved: number[] = [];
  let out = "";
  for (let i = 0; i <= flat.length; i++) {
    moved[i] = out.length;
    if (i < flat.length && keep[i] && i >= from && i < to) out += flat[i];
  }
  const carried = (all: number[]) => all.map((o) => moved[Math.max(0, Math.min(o, flat.length))]!);
  return { text: out, offsets: carried(offsets), follow: carried(follow) };
}

/** Characters that could be read as markup wherever they stand. */
const ALWAYS = new Set([..."\\`*_[]{}<@^"]);
/** Characters that start a block when they open a line. */
const AT_LINE_START = new Set([..."#>-+=|~:"]);

/** Plain text as markup that reads back as that text, wherever on a line it stands. */
export const escapeText = (text: string): string => escaped(text, 0, text.length, false);

/** The markup of `text[start, end)`. */
function escaped(text: string, start: number, end: number, heading: boolean): string {
  let out = "";
  for (let i = start; i < end; i++) {
    const c = text[i]!;
    if (c === "\n") {
      out += "\\\n";
      continue;
    }
    const lineStart = i === 0 || text[i - 1] === "\n";
    let escape = ALWAYS.has(c);
    // A closing run of `#` would be dropped from a heading.
    if (c === "#" && heading) escape = true;
    if (lineStart && AT_LINE_START.has(c)) escape = true;
    if (c === "&" && /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/.test(text.slice(i))) escape = true;
    // `1.` or `1)` at the start of a line would start a list.
    if ((c === "." || c === ")") && /(?:^|\n)\d{1,9}$/.test(text.slice(Math.max(0, i - 11), i))) escape = true;
    out += escape ? `\\${c}` : c;
  }
  return out;
}

const value = (text: string): string => `"${text.replace(/\s+/g, " ").replace(/[\\"]/g, "\\$&")}"`;

export function writeCluster(items: CitationItem[]): string {
  return `[${items.map((item) => [
    `@${item.key}`,
    ...(item.id !== undefined ? [`id=${value(item.id)}`] : []),
    ...(item.locator ? [`${item.locator.label}=${value(item.locator.value)}`] : []),
    ...(item.prefix !== undefined ? [`prefix=${value(item.prefix)}`] : []),
    ...(item.suffix !== undefined ? [`suffix=${value(item.suffix)}`] : []),
    ...(item.mode !== undefined ? [`mode=${value(item.mode)}`] : []),
  ].join(" ")).join("; ")}]`;
}

/** The sentence holding an offset, as the reader decides it: a point between sentences belongs to the one before. */
const sentenceAt = (ranges: Range[], offset: number): number => Math.max(0, ranges.findLastIndex((r) => r.start < offset));

interface Span { start: number; end: number; first: number; last: number; claim: WrittenClaim }

export function writeChapter(chapter: OutChapter, newClaimId: () => string): Written {
  const claims: WrittenClaim[] = [];
  const meant: Meant[] = [];
  const items: CitationItem[] = [];
  const unwritten: Written["unwritten"] = [];
  const notes = new Map(chapter.notes.map((n) => [n.label, n]));
  const textBlocks = (note: OutNote) => leaves(note.blocks).filter((b): b is OutText => b.kind === "text");
  /** A note with no words of its own: its citations belong to the sentence that carries its marker. */
  const citationOnly = (note: OutNote): boolean => leaves(note.blocks).every((b) => b.kind === "text" && !/[\p{L}\p{N}]/u.test(b.text));

  const block = (out: Extract<OutBlock, { kind: "text" | "unconverted" }>, note: OutNote | undefined): string => {
    if (out.kind === "unconverted") {
      // A line that is only `:::` would close the block early.
      const lines = out.lines.flatMap((l) => l.split("\n")).map((l) => (/^:::[ \t]*$/.test(l) ? ` ${l}.` : l));
      meant.push({ kind: "unconverted", text: lines.join("\n"), formatting: "", ...(note ? { note: note.label } : {}) });
      return [`::: unconverted {id="${out.id}"}`, ...lines, ":::"].join("\n");
    }
    const heading = out.level !== undefined;
    const text = heading ? out.text.replace(/\n/g, " ") : out.text;
    for (const event of out.events) if ("cluster" in event) items.push(...event.cluster);

    const ranges = splitSentences(text, doubleQuotes(text).pairs);
    if (ranges.length === 0 && out.events.length > 0) ranges.push({ start: 0, end: text.length });
    const spans: Span[] = [];
    // A citation-only note gets no claim: the sentence that carries its marker does.
    if (!note || !citationOnly(note)) {
      for (const [index, range] of ranges.entries()) {
        const own = out.events.map((event, n) => ({ event, n })).filter(({ event }) => sentenceAt(ranges, event.at) === index);
        const cited = own.flatMap(({ event }) => {
          if ("cluster" in event) return event.cluster;
          const referred = notes.get(event.marker);
          return referred && citationOnly(referred)
            ? textBlocks(referred).flatMap((b) => b.events.flatMap((e) => ("cluster" in e ? e.cluster : []))) : [];
        });
        // A sentence of citations alone states nothing, so it yields no claim.
        if (cited.length === 0 || !/[\p{L}\p{N}]/u.test(text.slice(range.start, range.end))) continue;
        const claim: WrittenClaim = { id: newClaimId(), items: cited.flatMap((c) => (c.id === undefined ? [] : [c.id])) };
        claims.push(claim);
        spans.push({
          claim,
          start: Math.min(range.start, ...own.map(({ event }) => event.at)),
          end: Math.max(range.end, ...own.map(({ event }) => event.at)),
          first: own[0]?.n ?? 0, last: own.at(-1)?.n ?? -1,
        });
      }
    }

    const render = (marks: Delimiter[]): string => {
      // Events, span edges and formatting delimiters, merged in order of place. At
      // one place: what closes the formatting that ends there, the events of the
      // sentence that ends there, its closing edge, the next opening one, and
      // what opens formatting.
      let markup = "";
      let done = 0;
      let next = 0;
      let mark = 0;
      /** `!` before a bracket would be read as an image. Text alone never writes it escaped. */
      const beforeBracket = () => {
        if (done > 0 && text[done - 1] === "!" && markup.endsWith("!")) markup = `${markup.slice(0, -1)}\\!`;
      };
      const delimit = (closing: boolean) => {
        while (marks[mark]?.at === done && marks[mark]!.closing === closing) {
          if (marks[mark]!.markup === "[") beforeBracket();
          markup += marks[mark++]!.markup;
        }
      };
      const upTo = (to: number) => {
        while (done < to) {
          delimit(true);
          delimit(false);
          const stop = Math.min(to, marks[mark]?.at ?? to);
          markup += escaped(text, done, stop, heading);
          done = stop;
          delimit(true);
        }
      };
      const event = (n: number) => {
        const e = out.events[n]!;
        upTo(e.at);
        beforeBracket();
        markup += "cluster" in e ? writeCluster(e.cluster) : `[^${e.marker}]`;
        // `[^1]:` at the start of a line would be read as a note's definition.
        if ("marker" in e && text[e.at] === ":" && done === e.at && marks[mark]?.at !== done) {
          markup += "\\:";
          done++;
          delimit(true);
        }
      };
      for (const span of spans) {
        while (next < out.events.length && next < span.first) event(next++);
        upTo(span.start);
        beforeBracket();
        markup += "[";
        while (next <= span.last) event(next++);
        upTo(span.end);
        markup += `]{.claim ids="${span.claim.id}"}`;
      }
      while (next < out.events.length) event(next++);
      upTo(text.length);
      return heading ? `${"#".repeat(out.level!)} ${markup}` : markup;
    };

    const styled = writeStyled(text, out.styles ?? [], spans, render, (markup) => (heading ? markup.slice(out.level! + 1) : markup));
    unwritten.push(...styled.unwritten.map((u) => ({ ...u, ...(out.from !== undefined ? { from: out.from } : {}) })));
    meant.push({
      kind: heading ? "heading" : "paragraph", text, ...(heading ? { level: out.level! } : {}),
      formatting: signature(text, styled.styles), ...(note ? { note: note.label } : {}),
    });
    return styled.markup;
  };

  /** The markup of blocks standing together, and how they nest. */
  const arranged = (blocks: OutBlock[], note: OutNote | undefined): { markup: string; shape: Shape[] } => {
    const made = blocks.map((b): { markup: string; shape: Shape } => {
      if (b.kind === "quote") {
        const inner = arranged(b.blocks, note);
        return { markup: inner.markup.split("\n").map((l) => (l === "" ? ">" : `> ${l}`)).join("\n"), shape: { quote: inner.shape } };
      }
      if (b.kind === "list") return list(b, note);
      const at = meant.length;
      return { markup: block(b, note), shape: at };
    });
    return { markup: made.map((m) => m.markup).join("\n\n"), shape: made.map((m) => m.shape) };
  };

  const list = (out: OutList, note: OutNote | undefined): { markup: string; shape: Shape } => {
    let tight = true;
    const items = out.items.map((blocks, n) => {
      const marker = out.ordered ? `${(out.start ?? 1) + n}${out.delimiter}` : out.delimiter;
      const made = blocks.map((b) => arranged([b], note));
      let inner = "";
      for (const [k, part] of made.entries()) {
        const here = blocks[k]!;
        // A list may follow on the next line, except an ordered one that does not start at 1, which
        // would continue the paragraph. Anything else needs a blank line, which makes the list loose.
        const close = here.kind === "list" && (blocks[k - 1]?.kind === "list" || !here.ordered || (here.start ?? 1) === 1);
        if (k > 0 && !close) tight = false;
        inner += `${k === 0 ? "" : close ? "\n" : "\n\n"}${part.markup}`;
      }
      const indent = " ".repeat(marker.length + 1);
      return {
        markup: inner.split("\n").map((l, i) => (i === 0 ? `${marker} ${l}` : l === "" ? "" : `${indent}${l}`)).join("\n"),
        shape: made.flatMap((m) => m.shape),
      };
    });
    return {
      markup: items.map((i) => i.markup).join("\n"),
      shape: { list: items.map((i) => i.shape), ordered: out.ordered, ...(out.ordered ? { start: out.start ?? 1 } : {}), delimiter: out.delimiter, tight },
    };
  };

  const body = arranged(chapter.blocks, undefined);
  const definitions = chapter.notes.map((note) => {
    const written = arranged(note.blocks, note);
    // A quote or a list begins on its own line, so that all its lines are indented alike.
    const own = note.blocks[0]?.kind === "quote" || note.blocks[0]?.kind === "list";
    // Later lines of a definition are indented two spaces.
    const indented = written.markup.split("\n").map((l, n) => (l === "" || (n === 0 && !own) ? l : `  ${l}`)).join("\n");
    return { markup: `[^${note.label}]:${own ? "\n" : " "}${indented}`, shape: { label: note.label, blocks: written.shape } };
  });
  return {
    text: `${[...(body.markup === "" ? [] : [body.markup]), ...definitions.map((d) => d.markup)].join("\n\n")}\n`,
    claims, meant, items, unwritten, shape: { body: body.shape, notes: definitions.map((d) => d.shape) },
  };
}

/** How a reading of the written chapter differs from what was meant; nothing when it does not. */
export function verifyChapter(read: Chapter, written: Written): string[] {
  const problems: string[] = [];
  const shown = (b: { note?: string; text: string; kind: string; level?: number }, formatting: string) =>
    JSON.stringify([b.note ?? "", b.kind, b.level ?? 0, b.kind === "unconverted" ? b.text.trimEnd() : b.text, formatting]);
  // In reading order, so that two blocks that changed places do not pass.
  const meant = written.meant.map((b) => shown(b, b.formatting));
  const found = read.blocks.map((b) => shown(b, signature(b.text, stylesRead(b.inline))));
  if (meant.length !== found.length) problems.push(`${meant.length} blocks were written and ${found.length} read`);
  if (meant.some((m, i) => m !== found[i])) problems.push("a block does not read back as its own text and formatting");
  // Every line break the writer keeps is a hard one.
  if (read.blocks.some((b) => b.kind === "paragraph" && b.inline.filter((e) => e.type === "break").length !== b.text.split("\n").length - 1)) {
    problems.push("a line break does not read back as a hard one");
  }

  const shapeOf = (node: Node): unknown => {
    if (node.type === "block") return node.block;
    if (node.type === "quote" && !node.language) return { quote: node.children.map(shapeOf) };
    if (node.type === "list") {
      return {
        list: node.items.map((item) => item.map(shapeOf)), ordered: node.ordered, ...(node.ordered ? { start: node.start } : {}),
        delimiter: node.delimiter, tight: node.tight,
      };
    }
    return node.type;
  };
  const readShape = { body: read.body.map(shapeOf), notes: read.notes.map((n) => ({ label: n.note, blocks: n.children.map(shapeOf) })) };
  if (JSON.stringify(readShape) !== JSON.stringify(written.shape)) problems.push("the block quotes and lists read differ from those written");

  // The writer writes paragraphs, headings, quotes, lists, emphasis, language spans, claim spans, citations
  // and note markers. Anything else read back means some of the text was taken for markup.
  const taken = read.blocks.some((b) => b.inline.some((e) =>
    e.type === "reference" || e.type === "index"
    || (e.type === "open" && e.format.type === "span" && e.format.mark !== undefined && e.format.mark !== "claim")));
  if (taken || read.anchors.length > 0) problems.push("text reads as markup that was not written");

  const item = (c: CitationItem) => JSON.stringify([c.id, c.key, c.locator?.label, c.locator?.value, c.prefix?.replace(/\s+/g, " "), c.suffix?.replace(/\s+/g, " "), c.mode]);
  const wanted = written.items.map(item).sort();
  const got = read.citations.map(item).sort();
  if (JSON.stringify(wanted) !== JSON.stringify(got)) problems.push("the citations read differ from those written");

  const spans = new Map(read.claims.flatMap((span) => span.ids.map((id) => [id, span])));
  for (const claim of written.claims) {
    const span = spans.get(claim.id);
    const inside = new Set(span?.citations.map((c) => c.id));
    if (!span || claim.items.some((id) => !inside.has(id))) {
      problems.push("a claim span does not hold the citations of its sentence");
      break;
    }
  }
  if (read.claims.length !== written.claims.length) problems.push("the claim spans read differ from those written");
  return problems;
}
