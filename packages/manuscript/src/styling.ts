// How the writer puts emphasis, strong emphasis and language spans into markup
// (CONTRACT-006 E). It decides nothing about meaning: it takes stretches of a
// block's plain text and finds delimiters that the one reader reads back as
// those stretches. A stretch it cannot write that way is left out and returned,
// so that the caller reports it. White space carries no formatting.
import { type Inline, readInline } from "./inline.ts";

/** A stretch of a block's plain text, in UTF-16 units, with what holds over it. */
export type Styling = { start: number; end: number } & (
  | { style: "emphasis" }
  | { style: "strong" }
  | { style: "language"; lang?: string; dir?: "ltr" | "rtl" }
);

export type Style = Styling["style"];

/** A stretch whose formatting could not be written. */
export interface Unwritten { style: Style; text: string }

/** One way of writing: which kind is split where two cross, and the delimiters. */
export interface Variant { first: "strong" | "emphasis"; emphasis: "*" | "_"; strong: "**" | "__" }

const VARIANTS: Variant[] = (["*", "_"] as const).flatMap((emphasis) => (["**", "__"] as const).flatMap((strong) =>
  (["strong", "emphasis"] as const).map((first) => ({ first, emphasis, strong }))));

const keyOf = (s: Styling): string => (s.style === "language" ? JSON.stringify([s.style, s.lang ?? "", s.dir ?? ""]) : s.style);
const SPACE = /\s/u;
const WORD = /[\p{L}\p{N}\p{M}]/u;

/** The stretch without what `drop` matches at either end, or nothing. */
function trimmed(text: string, s: Styling, drop: (c: string) => boolean): Styling | undefined {
  let { start, end } = s;
  while (start < end && drop(text[start]!)) start++;
  while (end > start && drop(text[end - 1]!)) end--;
  return start < end ? { ...s, start, end } : undefined;
}

const spaceless = (text: string, s: Styling): Styling | undefined => trimmed(text, s, (c) => SPACE.test(c));

/** Each kind's stretches joined where only white space lies between them, without white space at their ends. */
export function normalizeStyles(text: string, styles: Styling[]): Styling[] {
  const out: Styling[] = [];
  const open = new Map<string, Styling>();
  for (const s of [...styles].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const own = spaceless(text, { ...s, start: Math.max(0, s.start), end: Math.min(text.length, s.end) });
    if (!own) continue;
    const key = keyOf(own);
    const last = open.get(key);
    if (last && (own.start <= last.end || text.slice(last.end, own.start).trim() === "")) last.end = Math.max(last.end, own.end);
    else {
      open.set(key, own);
      out.push(own);
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

/**
 * The stretches divided so that any two nest or stand apart, and none reaches
 * over an edge of `fixed`, which are the claim spans. Language spans are placed
 * first, then one kind of emphasis, then the other, and a later one is divided.
 */
function nested(text: string, styles: Styling[], fixed: { start: number; end: number }[], first: Variant["first"]): Styling[] {
  const rank = (s: Styling) => (s.style === "language" ? 0 : s.style === first ? 1 : 2);
  const placed: { start: number; end: number }[] = [];
  const out: Styling[] = [];
  for (const s of [...styles].sort((a, b) => rank(a) - rank(b) || a.start - b.start)) {
    const cuts = [
      // A claim span's brackets are written whole, so nothing opens on one side of an edge and closes on the other.
      ...fixed.flatMap((other) => [other.start, other.end].filter((edge) => s.start < edge && edge < s.end)),
      ...placed.flatMap((other) => {
        const entersFrom = other.start < s.start && s.start < other.end && other.end < s.end;
        const leavesInto = s.start < other.start && other.start < s.end && s.end < other.end;
        return entersFrom ? [other.end] : leavesInto ? [other.start] : [];
      }),
    ];
    const edges = [...new Set([s.start, ...cuts, s.end])].sort((a, b) => a - b);
    const pieces = edges.slice(0, -1).map((start, n) => ({ ...s, start, end: edges[n + 1]! }));
    for (const piece of pieces) {
      const own = spaceless(text, piece);
      if (own) {
        out.push(own);
        placed.push(own);
      }
    }
  }
  return out;
}

export interface Delimiter { at: number; closing: boolean; markup: string }

const attributes = (s: Extract<Styling, { style: "language" }>): string => [
  ...(s.lang !== undefined ? [`lang="${s.lang.replace(/[\\"]/g, "\\$&")}"`] : []),
  ...(s.dir !== undefined ? [`dir="${s.dir}"`] : []),
].join(" ");

/** What to write and where. At one place every closing delimiter comes before every opening one. */
export function delimiters(text: string, styles: Styling[], fixed: { start: number; end: number }[], variant: Variant): Delimiter[] {
  // Outermost first: of two that open together the longer, and of equal ones a language span.
  const ordered = nested(text, styles, fixed, variant.first)
    .sort((a, b) => a.start - b.start || b.end - a.end || (a.style === "language" ? -1 : b.style === "language" ? 1 : 0));
  const markup = (s: Styling, closing: boolean): string =>
    s.style === "language" ? (closing ? `]{${attributes(s)}}` : "[") : variant[s.style];
  const closers = ordered.map((s, n) => ({ s, n })).sort((a, b) => a.s.end - b.s.end || b.s.start - a.s.start || b.n - a.n);
  return [
    ...closers.map(({ s }) => ({ at: s.end, closing: true, markup: markup(s, true) })),
    ...ordered.map((s) => ({ at: s.start, closing: false, markup: markup(s, false) })),
  ].sort((a, b) => a.at - b.at || Number(b.closing) - Number(a.closing));
}

/** What holds over each character that is not white space. */
export function signature(text: string, styles: Styling[]): string {
  if (styles.length === 0) return "";
  const over: Set<string>[] = Array.from({ length: text.length }, () => new Set<string>());
  for (const s of styles) for (let i = s.start; i < s.end; i++) over[i]?.add(keyOf(s));
  return over.map((keys, i) => (SPACE.test(text[i]!) || keys.size === 0 ? "" : `${i}:${[...keys].sort().join("+")}`))
    .filter((part) => part !== "").join(",");
}

/** The formatting a reading of a block holds, claim spans and other marks aside. */
export function stylesRead(events: ({ offset: number; type: string; format?: { type: string; mark?: string; lang?: string; dir?: "ltr" | "rtl" } })[]): Styling[] {
  const open = new Map<string, number[]>();
  const out: Styling[] = [];
  for (const event of [...events].sort((a, b) => a.offset - b.offset || Number(a.type === "close") - Number(b.type === "close"))) {
    const { format } = event;
    if (!format || format.mark !== undefined || (event.type !== "open" && event.type !== "close")) continue;
    const kind = format.type === "emphasis" || format.type === "strong" ? { style: format.type as "emphasis" | "strong" }
      : { style: "language" as const, ...(format.lang !== undefined ? { lang: format.lang } : {}), ...(format.dir !== undefined ? { dir: format.dir } : {}) };
    const key = keyOf({ start: 0, end: 0, ...kind });
    const starts = open.get(key) ?? [];
    open.set(key, starts);
    if (event.type === "open") starts.push(event.offset);
    else out.push({ ...kind, start: starts.pop() ?? event.offset, end: event.offset });
  }
  return out;
}

/** Whether the markup of one block reads back as its text with exactly this formatting. */
function readsAs(markup: string, text: string, styles: Styling[]): boolean {
  let read: Inline;
  try {
    read = readInline(markup.split("\n").map((line, n) => ({ text: line, line: n + 1, column: 1 })));
  } catch {
    return false;
  }
  return read.text === text && signature(text, stylesRead(read.events)) === signature(text, styles);
}

/** The stretches of `wanted` that `kept` leaves without their formatting. */
function unwritten(text: string, wanted: Styling[], kept: Styling[]): Unwritten[] {
  const out: Unwritten[] = [];
  for (const s of wanted) {
    const key = keyOf(s);
    const held = (i: number) => kept.some((k) => keyOf(k) === key && k.start <= i && i < k.end);
    let from: number | undefined;
    for (let i = s.start; i <= s.end; i++) {
      const missing = i < s.end && !held(i) && !SPACE.test(text[i]!);
      if (missing) from ??= i;
      else if (from !== undefined && (i === s.end || !SPACE.test(text[i]!))) {
        out.push({ style: s.style, text: text.slice(from, i).trimEnd() });
        from = undefined;
      }
    }
  }
  return out;
}

/**
 * The markup of one block with as much of its formatting as reads back exactly.
 * `render` writes the block with the delimiters it is given; `inline` takes off
 * what stands before the block's own content, such as a heading's `#` marks.
 */
export function writeStyled(
  text: string, wanted: Styling[], fixed: { start: number; end: number }[],
  render: (marks: Delimiter[]) => string, inline: (markup: string) => string,
): { markup: string; styles: Styling[]; unwritten: Unwritten[] } {
  const styles = normalizeStyles(text, wanted);
  if (styles.length === 0) return { markup: render([]), styles, unwritten: [] };
  const attempt = (set: Styling[]): string | undefined => {
    for (const variant of VARIANTS) {
      const markup = render(delimiters(text, set, fixed, variant));
      if (readsAs(inline(markup), text, set)) return markup;
    }
    return undefined;
  };
  const whole = attempt(styles);
  if (whole !== undefined) return { markup: whole, styles, unwritten: [] };
  // One stretch at a time, so that one that cannot be written takes no other with it.
  let kept: Styling[] = [];
  let markup = render([]);
  for (const s of styles) {
    // Where the whole cannot be written, its words alone often can: Markdown bars some delimiters beside punctuation.
    for (const candidate of [s, trimmed(text, s, (c) => !WORD.test(c))]) {
      const made = candidate && attempt([...kept, candidate]);
      if (made !== undefined) {
        kept = [...kept, candidate!];
        markup = made;
        break;
      }
    }
  }
  return { markup, styles: kept, unwritten: unwritten(text, styles, kept) };
}
