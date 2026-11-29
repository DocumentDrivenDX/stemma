// The quotation profile `quote-fold/0` (CONTRACT-002 D, SD-007 BR-705 to
// BR-709). It folds both texts the same way, keeps a map back to the unchanged
// originals, and allows exactly the differences the product owner approved:
//   - runs of white space and line breaks
//   - soft hyphens
//   - Latin presentation ligatures against their letters
//   - Unicode canonical equivalence
//   - straight against curly quotation marks of the same level
//   - a word that the stored text splits with a hyphen at a line end, joined
// Nothing else. No stored text is ever changed.

export const QUOTE_PROFILE = "quote-fold/0";

export type Fold = "white_space" | "soft_hyphen" | "ligature" | "canonical_form" | "quotation_marks" | "line_end_join";

export const FOLD_WORDS: Record<Fold, string> = {
  white_space: "white space and line breaks",
  soft_hyphen: "soft hyphens",
  ligature: "Latin ligatures",
  canonical_form: "two Unicode spellings of the same characters",
  quotation_marks: "straight and curly quotation marks",
  line_end_join: "a word joined across a hyphen at a line end",
};

/** Only the Latin presentation forms U+FB00 to U+FB06, as their own letters. */
const LIGATURES: Record<string, string> = {
  "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "ſt", "ﬆ": "st",
};
const QUOTES: Record<string, string> = { "“": '"', "”": '"', "‘": "'", "’": "'" };
const SOFT_HYPHEN = "­";

interface Applied { fold: Fold; at: number; joined?: string }

export interface Folded {
  original: string;
  text: string;
  /** For each unit of `text`, where the span of `original` it came from begins and ends. Neither ever goes down. */
  from(at: number): number;
  to(at: number): number;
  /** Whether a match may start at this unit: it begins a character of the original. */
  starts(at: number): boolean;
  /** What was allowed at the units from `start` up to `end`, in order. */
  appliedIn(start: number, end: number): Applied[];
}

const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;

/** A line-end hyphen inside a word at `at`: where the word goes on, or undefined. */
function joinAfter(text: string, at: number): number | undefined {
  let back = at - 1;
  while (back >= 0 && (text[back] === SOFT_HYPHEN || MARK.test(text[back]!))) back--;
  if (!LETTER.test(codeBefore(text, back + 1))) return undefined;
  // Directly before the line break: a hyphen followed by a space is not a split word.
  const rest = /^\r?\n[ \t]*/.exec(text.slice(at + 1, at + 200));
  if (!rest) return undefined;
  const next = at + 1 + rest[0].length;
  const code = text.codePointAt(next);
  return code !== undefined && LETTER.test(String.fromCodePoint(code)) ? next : undefined;
}

/** The word around a join, for the evidence. */
function joinedWord(original: string, hyphen: number, next: number): string {
  const before = /[\p{L}\p{M}­]*$/u.exec(original.slice(Math.max(0, hyphen - 60), hyphen))![0];
  const after = /^[\p{L}\p{M}­]*/u.exec(original.slice(next, next + 60))![0];
  return `${before}-|${after}`.replaceAll(SOFT_HYPHEN, "");
}

/**
 * Where each folded unit came from. A whole project's source text is folded in
 * one run, so this is not held unit by unit. Most units each stand for one unit
 * of the original, in step with the unit before, so only the places where that
 * changes are held.
 */
class Origins {
  /** From each of these units on, until the next, a unit begins `shift` further on in the original. */
  private readonly breaks: number[] = [0];
  private readonly shifts: number[] = [0];
  /** The units whose span of the original is not one unit long. */
  private readonly widths = new Map<number, number>();
  /** The units that do not begin a character of the original. */
  private readonly inner = new Set<number>();
  length = 0;

  push(count: number, start: number, end: number): void {
    for (let i = 0; i < count; i++) {
      const at = this.length++;
      if (start - at !== this.shifts[this.shifts.length - 1]) {
        this.breaks.push(at);
        this.shifts.push(start - at);
      }
      if (end - start !== 1) this.widths.set(at, end - start);
      if (i > 0) this.inner.add(at);
    }
  }

  from(at: number): number {
    let low = 0;
    let high = this.breaks.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.breaks[middle]! <= at) low = middle;
      else high = middle - 1;
    }
    return at + this.shifts[low]!;
  }

  to(at: number): number {
    return this.from(at) + (this.widths.get(at) ?? 1);
  }

  starts(at: number): boolean {
    return at >= 0 && at < this.length && !this.inner.has(at);
  }
}

/**
 * What was allowed, and at which folded unit. Nearly every line of a stored text
 * has an entry, so they are two lists and not an object each.
 */
class Allowed {
  /** The folded unit of each entry, which never goes down. */
  private readonly at: number[] = [];
  private readonly folds: Fold[] = [];
  private readonly joined = new Map<number, string>();

  add(fold: Fold, at: number, joined?: string): void {
    if (joined !== undefined) this.joined.set(this.at.length, joined);
    this.at.push(at);
    this.folds.push(fold);
  }

  /** Those from `start` up to `end`, found without reading the rest. */
  within(start: number, end: number): Applied[] {
    const out: Applied[] = [];
    for (let i = firstWhere(this.at.length, (k) => this.at[k]! >= start); i < this.at.length && this.at[i]! < end; i++) {
      const joined = this.joined.get(i);
      out.push({ fold: this.folds[i]!, at: this.at[i]!, ...(joined === undefined ? {} : { joined }) });
    }
    return out;
  }
}

/** A stretch of the original that holds preformatted text. Stretches do not overlap and come in order. */
export interface Stretch { start: number; end: number }

/** The stretch that holds `at`, if one does. */
function stretchAt(stretches: Stretch[], at: number): Stretch | undefined {
  const found = stretches[firstWhere(stretches.length, (i) => stretches[i]!.end > at)];
  return found && found.start <= at ? found : undefined;
}

/**
 * `stored` text may split words at line ends, though not inside preformatted
 * text; a quotation's own hyphens are never joined.
 */
export function fold(original: string, side: "stored" | "quotation", preformatted: Stretch[] = []): Folded {
  const chunks: string[] = [];
  let out: string[] = [];
  const origins = new Origins();
  const allowed = new Allowed();
  let length = 0;
  let space: { start: number; end: number; plain: boolean } | undefined;

  const push = (text: string, start: number, end: number) => {
    origins.push(text.length, start, end);
    out.push(text);
    if (out.length === 4096) {
      chunks.push(out.join(""));
      out = [];
    }
    length += text.length;
  };
  const flush = () => {
    if (!space) return;
    if (!space.plain) allowed.add("white_space", length);
    push(" ", space.start, space.end);
    space = undefined;
  };

  for (let i = 0; i < original.length; ) {
    const char = original[i]!;
    if (side === "stored" && (char === "-" || char === "‐" || char === SOFT_HYPHEN) && !stretchAt(preformatted, i)) {
      const next = joinAfter(original, i);
      if (next !== undefined) {
        allowed.add("line_end_join", length, joinedWord(original, i, next));
        i = next;
        continue;
      }
    }
    if (char === SOFT_HYPHEN) {
      allowed.add("soft_hyphen", length);
      i++;
      continue;
    }
    if (/\s/.test(char)) {
      if (space) {
        space.end = i + 1;
        space.plain = false;
      } else space = { start: i, end: i + 1, plain: char === " " };
      i++;
      continue;
    }
    // One character with the marks that follow it: canonical reordering stays inside it.
    let end = i + String.fromCodePoint(original.codePointAt(i)!).length;
    while (end < original.length) {
      const next = String.fromCodePoint(original.codePointAt(end)!);
      if (!MARK.test(next)) break;
      end += next.length;
    }
    flush();
    const cluster = original.slice(i, end);
    let text = cluster.normalize("NFD");
    if (text !== cluster) allowed.add("canonical_form", length);
    if (Object.hasOwn(LIGATURES, text[0]!)) {
      allowed.add("ligature", length);
      text = LIGATURES[text[0]!]! + text.slice(1);
    }
    if (Object.hasOwn(QUOTES, text[0]!)) {
      allowed.add("quotation_marks", length);
      text = QUOTES[text[0]!]! + text.slice(1);
    }
    push(text, i, end);
    i = end;
  }
  flush();
  chunks.push(out.join(""));
  return {
    original, text: chunks.join(""), appliedIn: (start, end) => allowed.within(start, end),
    from: (at) => origins.from(at), to: (at) => origins.to(at), starts: (at) => origins.starts(at),
  };
}

/** The quotation as it is searched for: folded, without white space at its ends. */
export const foldQuotation = (quotation: string): Folded => fold(quotation.trim(), "quotation");

const WORDISH = /[\p{L}\p{M}\p{N}]/u;
/** Scripts written without spaces between words: a boundary may fall between any two of their characters. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const JOINER = /['\-‐]/;

const codeBefore = (text: string, at: number): string => {
  if (at <= 0) return "";
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? text.slice(at - 2, at) : text[at - 1]!;
};
const codeAt = (text: string, at: number): string => (at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : "");

/** Whether `at` falls inside a word, counting an apostrophe or hyphen between letters as part of it. */
export function insideWord(text: string, at: number): boolean {
  let left = codeBefore(text, at);
  let right = codeAt(text, at);
  if (JOINER.test(left) && WORDISH.test(right)) left = codeBefore(text, at - 1);
  else if (JOINER.test(right) && WORDISH.test(left)) right = codeAt(text, at + 1);
  return WORDISH.test(left) && WORDISH.test(right) && !UNSPACED.test(left) && !UNSPACED.test(right);
}

const DIGIT = /\p{Nd}/u;
/** Between two digits, each of these makes them one number or one range: . , : / and the dashes and minus sign. */
const IN_NUMBER = /^[.,:/‐-―−-]$/;
const DASH = /^[‐-―−-]$/;
/** What a decimal point with no digit before it follows, as in ".5". */
const BEFORE_POINT = /^[\s([$£€¥+−-]?$/;
/** The spaces that group a number's thousands: no-break, figure, thin, and narrow no-break. */
const GROUPING_SPACE = /^[    ]$/;
const THREE_DIGITS = /^\p{Nd}{3}(?!\p{Nd})/u;

/**
 * Whether `at` falls inside a number or a range of numbers: between a digit and
 * one of those marks with a digit on its other side.
 */
function insideNumber(text: string, at: number): boolean {
  const left = codeBefore(text, at);
  const right = codeAt(text, at);
  if (IN_NUMBER.test(right)) return DIGIT.test(left) && DIGIT.test(codeAt(text, at + 1));
  if (!IN_NUMBER.test(left) || !DIGIT.test(right)) return false;
  const before = codeBefore(text, at - 1);
  return DIGIT.test(before) || (left === "." && BEFORE_POINT.test(before));
}

/**
 * Whether the folded space at `at` stands inside a number: a grouping space
 * before a group of three digits, or a line break after the dash of a range.
 */
function spaceInNumber(stored: Folded, at: number): boolean {
  const { text } = stored;
  if (text[at] !== " " || !DIGIT.test(codeAt(text, at + 1))) return false;
  const gap = () => stored.original.slice(stored.from(at), stored.to(at));
  const left = codeBefore(text, at);
  if (DIGIT.test(left)) return THREE_DIGITS.test(text.slice(at + 1, at + 9)) && GROUPING_SPACE.test(gap());
  return DASH.test(left) && DIGIT.test(codeBefore(text, at - 1)) && gap().includes("\n");
}

/** Whether a span of the folded text that begins or ends at `at` would cut a word or a number in two. */
export function cutsToken(stored: Folded, at: number): boolean {
  // The last case is just before a range's dash that ends a line.
  return insideWord(stored.text, at) || insideNumber(stored.text, at) || spaceInNumber(stored, at) || spaceInNumber(stored, at - 1) ||
    (DASH.test(codeAt(stored.text, at)) && spaceInNumber(stored, at + 1));
}

export interface Span {
  /** Offsets in the original stored text (UTF-16 units). */
  start: number;
  end: number;
}

export interface Found extends Span {
  match: "exact" | "normalized";
  folds: Fold[];
  joined: string[];
}

export type Within = (span: Span) => boolean;

const anywhere: Within = () => true;

/**
 * The profile for a quotation of preformatted text (FR-107; CONTRACT-002 D):
 * `quote-fold/0`, but within preformatted text line breaks, indentation and
 * spacing count, apart from the style of line ending, and no word is joined
 * across a line break.
 */
export const PREFORMATTED_PROFILE = "quote-preformatted/0";

const lineFeeds = (text: string): string => text.replace(/\r\n?/g, "\n");
/** What follows the last line break of a run of white space: the indent of the next line. */
const indentAfter = (gap: string): string => gap.slice(gap.lastIndexOf("\n") + 1);

/**
 * Whether the quotation lays out its words as the preformatted text does, where
 * its folded form stands at `at` to `after` of the stored folded text.
 */
function layoutKept(stored: Folded, needle: Folded, quotation: string, at: number, after: number, preformatted: Stretch[]): boolean {
  for (let unit = at; unit < after; unit++) {
    if (stored.text[unit] !== " ") continue;
    const from = stored.from(unit);
    const to = stored.to(unit);
    const gap = lineFeeds(stored.original.slice(from, to));
    const given = lineFeeds(needle.original.slice(needle.from(unit - at), needle.to(unit - at)));
    const holder = stretchAt(preformatted, from);
    if (holder && to <= holder.end) {
      if (gap !== given) return false;
      continue;
    }
    // Where preformatted text begins or ends, its line break stays, and its first line keeps its indent.
    const next = stretchAt(preformatted, to);
    const enters = next !== undefined && next.start > from;
    if ((enters || holder) && gap.includes("\n") && (!given.includes("\n") || (enters && indentAfter(gap) !== indentAfter(given)))) return false;
  }
  // A quotation of several lines that begins at the start of a line gives that line's indent too.
  const lines = lineFeeds(quotation);
  if (!lines.trim().includes("\n")) return true;
  const start = stored.from(at);
  const holder = stretchAt(preformatted, start);
  if (!holder) return true;
  const before = stored.original.slice(Math.max(holder.start, stored.original.lastIndexOf("\n", start - 1) + 1), start);
  return !/^[ \t]*$/.test(before) || indentAfter(lines.slice(0, lines.search(/\S/u))) === before;
}

/**
 * Each place the folded quotation stands, in order, as one unbroken span that
 * starts and ends at word boundaries, with where it stands in the folded text.
 * With `preformatted`, only places where the quotation also keeps the layout of
 * that text count.
 */
export function* quotationPlaces(
  stored: Folded, quotation: string, preformatted: Stretch[] = [], needle: Folded = foldQuotation(quotation),
): Generator<Span & { at: number; after: number }> {
  if (needle.text.length === 0) return;
  for (let at = stored.text.indexOf(needle.text); at !== -1; at = stored.text.indexOf(needle.text, at + 1)) {
    const after = at + needle.text.length;
    if (!stored.starts(at) || (after < stored.text.length && !stored.starts(after))) continue;
    if (cutsToken(stored, at) || cutsToken(stored, after)) continue;
    if (preformatted.length > 0 && !layoutKept(stored, needle, quotation, at, after, preformatted)) continue;
    yield { start: stored.from(at), end: stored.to(after - 1), at, after };
  }
}

/** The first of those places that `within` allows. A verbatim occurrence is preferred. */
export function findQuotation(stored: Folded, quotation: string, within: Within = anywhere, preformatted: Stretch[] = []): Found | undefined {
  const needle = foldQuotation(quotation);
  const verbatim = quotation.trim();
  let first: Found | undefined;
  for (const { at, after, ...span } of quotationPlaces(stored, quotation, preformatted, needle)) {
    if (!within(span)) continue;
    const kept = preformatted.length === 0 ? undefined : stretchAt(preformatted, span.start);
    if (stored.original.slice(span.start, span.end) === verbatim) return { ...span, match: "exact", folds: [], joined: [] };
    if (first) continue;
    const here = stored.appliedIn(at, after);
    const folds = new Set<Fold>([...here, ...needle.appliedIn(0, Number.POSITIVE_INFINITY)].map((a) => a.fold));
    // Wholly within preformatted text, white space was compared as it stands, so none of it was allowed to differ.
    if (kept && span.end <= kept.end) folds.delete("white_space");
    first = { ...span, match: folds.size === 0 ? "exact" : "normalized", folds: [...folds].sort(), joined: here.flatMap((a) => a.joined ?? []) };
  }
  return first;
}

/** Starting values, to be tuned on pilot sources (SD-007 BR-709). */
export const NEAR_SHARE = 0.15;
export const CLOSEST_SHARE = 0.4;
/** Longer quotations get no closest-text search. */
export const CLOSEST_LIMIT = 2000;

export interface Closest extends Span {
  /** Insertions, deletions and substitutions between the folded texts. */
  distance: number;
  /** `near` within the near share of the folded quotation's length. */
  near: boolean;
}

interface Candidate { start: number; end: number; distance: number }

/**
 * Myers' bit-parallel form of the edit distance table, 32 rows at a time
 * (Hyyro's blocks), which gives the last row's value after each unit of `hay`
 * from `begin` to `until`. With `top` 0 a stretch may begin anywhere, which is
 * the approximate substring search: the value is the fewest edits of any stretch
 * ending there. With `top` 1 it must begin at `begin`: the value is the edit
 * distance from there. It gives distances only, not where a stretch starts.
 */
function bitDistances(needle: string): (hay: string, begin: number, until: number, top: 0 | 1, each: (end: number, distance: number) => void) => void {
  const m = needle.length;
  const blocks = Math.ceil(m / 32);
  const rows = new Map<number, number>();
  for (let i = 0; i < m; i++) if (!rows.has(needle.charCodeAt(i))) rows.set(needle.charCodeAt(i), rows.size + 1);
  // Row 0 is for every unit the needle does not hold.
  const match = new Int32Array((rows.size + 1) * blocks);
  for (let i = 0; i < m; i++) match[rows.get(needle.charCodeAt(i))! * blocks + (i >> 5)]! |= 1 << (i & 31);
  const plus = new Int32Array(blocks);
  const minus = new Int32Array(blocks);
  const lastRow = 1 << ((m - 1) & 31);
  return (hay, begin, until, top, each) => {
    plus.fill(-1);
    minus.fill(0);
    let score = m;
    for (let j = begin; j < until; j++) {
      const offset = (rows.get(hay.charCodeAt(j)) ?? 0) * blocks;
      let carry: number = top;
      for (let b = 0; b < blocks; b++) {
        let equal = match[offset + b]!;
        const pv = plus[b]!;
        const mv = minus[b]!;
        const xv = equal | mv;
        if (carry < 0) equal |= 1;
        const xh = (((((equal & pv) >>> 0) + (pv >>> 0)) | 0) ^ pv) | equal;
        let ph = mv | ~(xh | pv);
        let mh = pv & xh;
        const high = b === blocks - 1 ? lastRow : 0x80000000 | 0;
        const out = (ph & high) !== 0 ? 1 : (mh & high) !== 0 ? -1 : 0;
        ph <<= 1;
        mh <<= 1;
        if (carry < 0) mh |= 1;
        else if (carry > 0) ph |= 1;
        plus[b] = mh | ~(xv | ph);
        minus[b] = ph & xv;
        carry = out;
      }
      score += carry;
      each(j + 1, score);
    }
  };
}

/**
 * The same search cell by cell from `begin` to `until`, which also follows where
 * each stretch starts; `at` is told for each offset where one ends within the
 * limit. Only the rows that can still be within the limit are kept.
 */
function startsWithin(needle: string, hay: string, begin: number, until: number, limit: number, at: (end: number, start: number) => void): void {
  const m = needle.length;
  const cost = new Int32Array(m + 1);
  const origin = new Int32Array(m + 1).fill(begin);
  for (let i = 0; i <= m; i++) cost[i] = i;
  let last = Math.min(m, limit);
  for (let j = begin; j < until; j++) {
    const unit = hay[j];
    let diagonal = cost[0]!;
    let diagonalOrigin = origin[0]!;
    cost[0] = 0;
    origin[0] = j + 1;
    const top = Math.min(m, last + 1);
    for (let i = 1; i <= top; i++) {
      const left = i <= last ? cost[i]! : limit + 1;
      const leftOrigin = origin[i]!;
      let best = diagonal + (needle[i - 1] === unit ? 0 : 1);
      let start = diagonalOrigin;
      if (left + 1 < best) {
        best = left + 1;
        start = leftOrigin;
      }
      if (cost[i - 1]! + 1 < best) {
        best = cost[i - 1]! + 1;
        start = origin[i - 1]!;
      }
      diagonal = left;
      diagonalOrigin = leftOrigin;
      cost[i] = best;
      origin[i] = start;
    }
    last = top;
    while (last > 0 && cost[last]! > limit) last--;
    if (last === m && cost[m]! <= limit) at(j + 1, origin[m]!);
  }
}

/**
 * Every offset where a stretch within the limit ends, with its fewest edits and
 * where it starts, in the order they are tried: fewest edits, then start, then
 * end. A start depends only on the text a short way before the end, so only the
 * text near the ends is read cell by cell, and none of it twice.
 */
function candidatesOf(distances: ReturnType<typeof bitDistances>, needle: string, hay: string, begin: number, until: number, limit: number, keep: (end: number) => boolean): Candidate[] {
  const found: Candidate[] = [];
  distances(hay, begin, until, 0, (end, distance) => { if (distance <= limit && keep(end)) found.push({ start: 0, end, distance }); });
  // No optimal path to a cell within the limit begins further back than this.
  const reach = needle.length + 2 * limit + 2;
  for (let first = 0; first < found.length; ) {
    const from = Math.max(begin, found[first]!.end - reach);
    let last = first;
    while (last + 1 < found.length && found[last + 1]!.end - reach <= found[last]!.end) last++;
    let next = first;
    startsWithin(needle, hay, from, found[last]!.end, limit, (end, start) => {
      if (found[next]?.end === end) found[next++]!.start = start;
    });
    first = last + 1;
  }
  return found.sort((a, b) => a.distance - b.distance || a.start - b.start || a.end - b.end);
}

/** The first of `count` places where `test` holds, when it holds at every place after it. */
function firstWhere(count: number, test: (i: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (test(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The stored span closest to the quotation, widened to whole words. It is
 * evidence for a person to compare. It never makes a quotation pass.
 *
 * `region`, when given, is a stretch of the original that `within` never lets a
 * span reach outside. Only the text that could give such a span is then read.
 */
export function findClosest(stored: Folded, quotation: string, within: Within = anywhere, region?: Span): Closest | undefined {
  const needle = foldQuotation(quotation).text;
  const m = needle.length;
  if (m === 0 || m > CLOSEST_LIMIT) return undefined;
  const limit = Math.floor(m * CLOSEST_SHARE);
  const hay = stored.text;
  let begin = 0;
  let until = hay.length;
  let keep: (end: number) => boolean = () => true;
  if (region) {
    const first = firstWhere(hay.length, (i) => stored.from(i) >= region.start);
    until = firstWhere(hay.length, (i) => stored.to(i) > region.end);
    while (until < hay.length && hay[until] === " ") until++;
    begin = Math.max(0, first - m - 2 * limit - 2);
    // A span widened from a candidate holds the candidate's last unit that is not a space.
    keep = (end) => {
      let at = end - 1;
      while (at >= 0 && hay[at] === " ") at--;
      return at >= 0 && stored.from(at) >= region.start && stored.to(at) <= region.end;
    };
  }
  // The distance that counts is to the whole words shown, not to a stretch that cuts into one.
  let best: Closest | undefined;
  const tried = new Set<string>();
  const distances = bitDistances(needle);
  for (const candidate of candidatesOf(distances, needle, hay, begin, until, limit, keep)) {
    if (tried.size >= WIDENED_CANDIDATES) break;
    let { start, end } = candidate;
    while (start < end && hay[start] === " ") start++;
    while (end > start && hay[end - 1] === " ") end--;
    while (start > 0 && (cutsToken(stored, start) || !stored.starts(start))) start--;
    while (end < hay.length && (cutsToken(stored, end) || !stored.starts(end))) end++;
    const key = `${start} ${end}`;
    if (end <= start || tried.has(key)) continue;
    const span = { start: stored.from(start), end: stored.to(end - 1) };
    if (!within(span)) continue;
    tried.add(key);
    // The distance to the whole span, which holds at least one unit.
    let distance = m;
    distances(hay, start, end, 1, (_, value) => { distance = value; });
    if (distance <= limit && (!best || distance < best.distance)) best = { ...span, distance, near: distance <= m * NEAR_SHARE };
  }
  return best;
}

const WIDENED_CANDIDATES = 40;

/**
 * A passage's words as a quotation prints them: only the approved line-end join,
 * soft-hyphen removal, and runs of white space made one space. No character is
 * otherwise changed.
 */
export function renderQuotation(exact: string): string {
  let out = "";
  for (let i = 0; i < exact.length; ) {
    const char = exact[i]!;
    if (char === "-" || char === "‐" || char === SOFT_HYPHEN) {
      const next = joinAfter(exact, i);
      if (next !== undefined) {
        i = next;
        continue;
      }
    }
    if (char !== SOFT_HYPHEN) out += char;
    i++;
  }
  return out.replace(/\s+/g, " ").trim();
}
