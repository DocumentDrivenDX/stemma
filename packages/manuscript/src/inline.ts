// A block's inline content: its plain text, and where the citations, footnote
// and endnote markers, marked spans, emphasis, hard line breaks,
// cross-references and index entries lie in it (CONTRACT-006 B, C and E).
import { type CitationItem, indexTerm, readAttributes, readCluster, referenceForm, type SpanAttributes, spanAttributes } from "./attributes.ts";
import { type Line } from "./blocks.ts";
import { checkLabel, type CrossReference, type Format, type IndexTerm, malformed, type Position, unsupported } from "./model.ts";

export interface Cluster extends Position { offset: number; items: CitationItem[] }
export interface Marker extends Position { offset: number; label: string }
export interface Span extends Position { start: number; end: number; attributes: SpanAttributes }
export interface Reference extends CrossReference { offset: number }
export interface Entry extends Position, IndexTerm { offset: number }

/** One thing in the text, in the order written. */
export type Piecewise = { offset: number } & (
  | { type: "open" | "close"; format: Format }
  | { type: "cluster"; cluster: Cluster }
  | { type: "marker"; marker: Marker }
  | { type: "reference"; reference: Reference }
  | { type: "index"; entry: Entry }
  | { type: "break" }
);

export interface Inline {
  /** Plain text; offsets in the other fields point into it. */
  text: string;
  clusters: Cluster[];
  markers: Marker[];
  spans: Span[];
  references: Reference[];
  entries: Entry[];
  events: Piecewise[];
  positionAt(offset: number): Position;
}

interface Run {
  mark: string;
  length: number;
  opens: boolean;
  closes: boolean;
  /** Where the run starts in the source, and how many of its delimiters closers have used from its left. */
  source: number;
  used: number;
}

/** A piece of output: a literal character, or an emphasis delimiter run not yet matched. */
interface Piece { text: string; at: Position; run?: Run }

/** One matched pair of delimiters: the pieces it lies between, and where its delimiters were written. */
interface Emphasis { open: Piece; openSource: number; close: Piece; closeSource: number; strong: boolean }

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WHITE = /\s/u;

function flanking(mark: string, before: string, after: string): { opens: boolean; closes: boolean } {
  const space = (c: string) => c === "" || WHITE.test(c);
  const punct = (c: string) => c !== "" && PUNCTUATION.test(c);
  const left = !space(after) && (!punct(after) || space(before) || punct(before));
  const right = !space(before) && (!punct(before) || space(after) || punct(after));
  if (mark === "*") return { opens: left, closes: right };
  return { opens: left && (!right || punct(before)), closes: right && (!left || punct(after)) };
}

/**
 * CommonMark's delimiter matching: matched delimiters leave the text and say
 * what they enclose, and unmatched ones stay as text.
 */
function matchEmphasis(pieces: Piece[]): Emphasis[] {
  const open: Piece[] = [];
  const found: Emphasis[] = [];
  for (const piece of pieces) {
    const run = piece.run;
    if (!run) continue;
    while (run.closes && piece.text.length > 0) {
      let k = open.length - 1;
      for (; k >= 0; k--) {
        const other = open[k]!.run!;
        // The "multiple of three" rule for runs that can both open and close.
        const barred = (run.opens || other.closes) && (run.length + other.length) % 3 === 0 && !(run.length % 3 === 0 && other.length % 3 === 0);
        if (other.mark === run.mark && !barred) break;
      }
      if (k < 0) break;
      const opener = open[k]!;
      const used = Math.min(2, opener.text.length, piece.text.length);
      found.push({
        open: opener, openSource: opener.run!.source + opener.run!.used + opener.text.length - used,
        close: piece, closeSource: run.source + run.used, strong: used === 2,
      });
      opener.text = opener.text.slice(used);
      piece.text = piece.text.slice(used);
      run.used += used;
      open.length = opener.text.length > 0 ? k + 1 : k;
    }
    if (run.opens && piece.text.length > 0) open.push(piece);
  }
  return found;
}

export function readInline(lines: Line[]): Inline {
  const source = lines.map((l) => l.text).join("\n");
  const starts: number[] = [];
  lines.reduce((n, l) => (starts.push(n), n + l.text.length + 1), 0);
  const at = (i: number): Position => {
    let k = starts.length - 1;
    while (k > 0 && starts[k]! > i) k--;
    return { line: lines[k]!.line, column: lines[k]!.column + i - starts[k]! };
  };

  const pieces: Piece[] = [];
  // Markers are placed by piece index, then turned into text offsets once emphasis is settled.
  const clusters: (Position & { source: number; piece: number; items: CitationItem[] })[] = [];
  const markers: (Position & { source: number; piece: number; label: string })[] = [];
  const references: (CrossReference & { source: number; piece: number })[] = [];
  const entries: (Position & IndexTerm & { source: number; piece: number })[] = [];
  const spans: (Position & { source: number; closeSource: number; first: number; last: number; attributes: SpanAttributes })[] = [];
  const breaks: { source: number; piece: number }[] = [];
  const openSpans: { source: number; first: number }[] = [];
  const add = (text: string, i: number) => pieces.push({ text, at: at(i) });

  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    const rest = source.slice(i);
    if (c === "\\") {
      const next = source[i + 1] ?? "";
      if (next === "\n") {
        // A hard line break; the line end is added next.
        breaks.push({ source: i, piece: pieces.length });
        add("\n", i + 1);
        i += 2;
      } else if (/^[!-/:-@[-`{-~]$/.test(next)) {
        add(next, i);
        i += 2;
      } else add(c, i++);
    } else if (c === "\n") {
      // Two or more spaces before a line end are a hard line break too.
      if (source.slice(i - 2, i) === "  ") breaks.push({ source: i, piece: pieces.length });
      add(c, i++);
    } else if (c === "<" && /^<(?:!--|\/?[A-Za-z][A-Za-z0-9-]*(?:[\s/>])|[A-Za-z][A-Za-z0-9+.-]+:[^\s<>]*>|[^\s<>@]+@[^\s<>]+>|![A-Za-z]|\?)/.test(rest)) {
      throw unsupported("raw HTML or automatic link", at(i));
    } else if (c === "&" && /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/.test(rest)) {
      throw unsupported("character reference (write the character itself, or `\\&`)", at(i));
    } else if (c === "`") {
      const ticks = /^`+/.exec(rest)![0];
      if (new RegExp(`(?<!\`)${ticks}(?!\`)`).test(rest.slice(ticks.length))) throw unsupported("code span", at(i));
      for (let n = 0; n < ticks.length; n++) add("`", i++);
    } else if (c === "!" && source[i + 1] === "[") {
      throw unsupported("image", at(i));
    } else if (c === "*" || c === "_") {
      let n = 1;
      while (source[i + n] === c) n++;
      const run: Run = { mark: c, length: n, source: i, used: 0, ...flanking(c, source[i - 1] ?? "", source[i + n] ?? "") };
      pieces.push({ text: c.repeat(n), at: at(i), run });
      i += n;
    } else if (c === "[") {
      const note = /^\[\^([^\]\s]+)\]/.exec(rest);
      const reference = /^\[\]\(#([^\s{}"()]+)\)(?=\{)/.exec(rest);
      if (note) {
        checkLabel(note[1]!, at(i));
        markers.push({ ...at(i), source: i, piece: pieces.length, label: note[1]! });
        i += note[0].length;
      } else if (source[i + 1] === "@") {
        const { items, end } = readCluster(source, i, at(i));
        clusters.push({ ...at(i), source: i, piece: pieces.length, items });
        i = end;
      } else if (reference) {
        const from = at(i);
        const { attributes, end } = readAttributes(source, i + reference[0].length, from);
        references.push({ ...from, source: i, piece: pieces.length, id: reference[1]!, form: referenceForm(attributes, from) });
        i = end;
      } else if (rest.startsWith("[]{")) {
        const from = at(i);
        const { attributes, end } = readAttributes(source, i + 2, from);
        if (!attributes.classes.includes("index")) throw unsupported("an empty span that is not an index entry", from);
        entries.push({ ...from, source: i, piece: pieces.length, ...indexTerm(attributes, from) });
        i = end;
      } else {
        openSpans.push({ source: i, first: pieces.length });
        i++;
      }
    } else if (c === "]") {
      const open = openSpans.pop();
      if (!open) throw malformed("`]` without `[` (write `\\]` for the character)", at(i));
      const from = at(open.source);
      if (source[i + 1] === "(") throw unsupported("link, or a cross-reference not written `[](#id){.ref form=\"…\"}`", from);
      if (source[i + 1] !== "{") throw malformed("`[…]` must be followed by `{…}` (write `\\[` for the character)", from);
      const { attributes, end } = readAttributes(source, i + 1, from);
      if (open.first === pieces.length) throw unsupported("empty span that is not an index entry or a cross-reference", from);
      spans.push({ ...from, source: open.source, closeSource: i, first: open.first, last: pieces.length, attributes: spanAttributes(attributes, from) });
      i = end;
    } else if (c === "{" || c === "}") {
      throw malformed("a brace outside attributes (write `\\{` or `\\}` for the character)", at(i));
    } else add(c, i++);
  }
  if (openSpans.length > 0) throw malformed("`[` is not closed (write `\\[` for the character)", at(openSpans.at(-1)!.source));

  const emphasis = matchEmphasis(pieces);

  let text = "";
  const offsets: number[] = [];
  const positions: { offset: number; at: Position }[] = [];
  const index = new Map<Piece, number>();
  for (const [n, piece] of pieces.entries()) {
    index.set(piece, n);
    offsets.push(text.length);
    positions.push({ offset: text.length, at: piece.at });
    text += piece.text;
  }
  offsets.push(text.length);

  /** Each with where it was written, which orders those at one offset. */
  const events: [number, Piecewise][] = [];
  const place = <T extends { source: number; piece: number }>({ source, piece, ...rest }: T) => ({ source, value: { ...rest, offset: offsets[piece]! } });
  const placed = {
    clusters: clusters.map(place), markers: markers.map(place), references: references.map(place), entries: entries.map(place),
  };
  for (const { source: s, value } of placed.clusters) events.push([s, { type: "cluster", offset: value.offset, cluster: value }]);
  for (const { source: s, value } of placed.markers) events.push([s, { type: "marker", offset: value.offset, marker: value }]);
  for (const { source: s, value } of placed.references) events.push([s, { type: "reference", offset: value.offset, reference: value }]);
  for (const { source: s, value } of placed.entries) events.push([s, { type: "index", offset: value.offset, entry: value }]);
  for (const b of breaks) events.push([b.source, { type: "break", offset: offsets[b.piece]! }]);
  for (const pair of emphasis) {
    const format: Format = { type: pair.strong ? "strong" : "emphasis" };
    // What is left of a run lies outside what its used delimiters enclose.
    events.push([pair.openSource, { type: "open", offset: offsets[index.get(pair.open)! + 1]!, format }]);
    events.push([pair.closeSource, { type: "close", offset: offsets[index.get(pair.close)!]!, format }]);
  }
  for (const { source: from, closeSource, first, last, attributes } of spans) {
    const { mark, lang, dir } = attributes;
    const format: Format = { type: "span", ...(mark ? { mark } : {}), ...(lang !== undefined ? { lang } : {}), ...(dir !== undefined ? { dir } : {}) };
    events.push([from, { type: "open", offset: offsets[first]!, format }]);
    events.push([closeSource, { type: "close", offset: offsets[last]!, format }]);
  }

  const out: Inline = {
    text,
    clusters: placed.clusters.map((p) => p.value),
    markers: placed.markers.map((p) => p.value),
    references: placed.references.map((p) => p.value),
    entries: placed.entries.map((p) => p.value),
    events: events.sort((a, b) => a[0] - b[0]).map(([, event]) => event),
    spans: spans.map(({ source: _, closeSource: __, first, last, ...s }) => ({ ...s, start: offsets[first]!, end: offsets[last]! })),
    positionAt: (offset) => positions.findLast((p) => p.offset <= offset)?.at ?? at(0),
  };
  const claims = out.spans.filter((s) => s.attributes.mark === "claim").sort((a, b) => a.start - b.start || b.end - a.end);
  claims.forEach((span, n) => {
    if (n > 0 && span.start < claims[n - 1]!.end) throw malformed("claim spans may not overlap or nest", span);
  });
  return out;
}
