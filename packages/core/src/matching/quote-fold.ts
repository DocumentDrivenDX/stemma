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

const LIGATURES: Record<string, string> = {
  "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "ſt", "ﬆ": "st",
};
const QUOTES: Record<string, string> = { "“": '"', "”": '"', "‘": "'", "’": "'" };
const SOFT_HYPHEN = "­";

interface Applied { fold: Fold; at: number; joined?: string }

export interface Folded {
  original: string;
  text: string;
  from(at: number): number;
  to(at: number): number;
  starts(at: number): boolean;
  appliedIn(start: number, end: number): Applied[];
}

const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;

function joinAfter(text: string, at: number): number | undefined {
  let back = at - 1;
  while (back >= 0 && (text[back] === SOFT_HYPHEN || MARK.test(text[back]!))) back--;
  if (!LETTER.test(codeBefore(text, back + 1))) return undefined;
  const rest = /^\r?\n[ \t]*/.exec(text.slice(at + 1, at + 200));
  if (!rest) return undefined;
  const next = at + 1 + rest[0].length;
  const code = text.codePointAt(next);
  return code !== undefined && LETTER.test(String.fromCodePoint(code)) ? next : undefined;
}

function joinedWord(original: string, hyphen: number, next: number): string {
  const before = /[\p{L}\p{M}­]*$/u.exec(original.slice(Math.max(0, hyphen - 60), hyphen))![0];
  const after = /^[\p{L}\p{M}­]*/u.exec(original.slice(next, next + 60))![0];
  return `${before}-|${after}`.replaceAll(SOFT_HYPHEN, "");
}

class Origins {
  private readonly breaks: number[] = [0];
  private readonly shifts: number[] = [0];
  private readonly widths = new Map<number, number>();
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

class Allowed {
  private readonly at: number[] = [];
  private readonly folds: Fold[] = [];
  private readonly joined = new Map<number, string>();

  add(fold: Fold, at: number, joined?: string): void {
    if (joined !== undefined) this.joined.set(this.at.length, joined);
    this.at.push(at);
    this.folds.push(fold);
  }

  within(start: number, end: number): Applied[] {
    const out: Applied[] = [];
    for (let i = firstWhere(this.at.length, (k) => this.at[k]! >= start); i < this.at.length && this.at[i]! < end; i++) {
      const joined = this.joined.get(i);
      out.push({ fold: this.folds[i]!, at: this.at[i]!, ...(joined === undefined ? {} : { joined }) });
    }
    return out;
  }
}

export interface Stretch { start: number; end: number }

function stretchAt(stretches: Stretch[], at: number): Stretch | undefined {
  const found = stretches[firstWhere(stretches.length, (i) => stretches[i]!.end > at)];
  return found && found.start <= at ? found : undefined;
}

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

export const foldQuotation = (quotation: string): Folded => fold(quotation.trim(), "quotation");

const WORDISH = /[\p{L}\p{M}\p{N}]/u;
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const JOINER = /['\-‐]/;

const codeBefore = (text: string, at: number): string => {
  if (at <= 0) return "";
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? text.slice(at - 2, at) : text[at - 1]!;
};
const codeAt = (text: string, at: number): string => (at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : "");

export function insideWord(text: string, at: number): boolean {
  let left = codeBefore(text, at);
  let right = codeAt(text, at);
  if (JOINER.test(left) && WORDISH.test(right)) left = codeBefore(text, at - 1);
  else if (JOINER.test(right) && WORDISH.test(left)) right = codeAt(text, at + 1);
  return WORDISH.test(left) && WORDISH.test(right) && !UNSPACED.test(left) && !UNSPACED.test(right);
}

const DIGIT = /\p{Nd}/u;
const IN_NUMBER = /^[.,:/‐-―−-]$/;
const DASH = /^[‐-―−-]$/;
const BEFORE_POINT = /^[\s([$£€¥+−-]?$/;
const GROUPING_SPACE = /^[    ]$/;
const THREE_DIGITS = /^\p{Nd}{3}(?!\p{Nd})/u;

function insideNumber(text: string, at: number): boolean {
  const left = codeBefore(text, at);
  const right = codeAt(text, at);
  if (IN_NUMBER.test(right)) return DIGIT.test(left) && DIGIT.test(codeAt(text, at + 1));
  if (!IN_NUMBER.test(left) || !DIGIT.test(right)) return false;
  const before = codeBefore(text, at - 1);
  return DIGIT.test(before) || (left === "." && BEFORE_POINT.test(before));
}

function spaceInNumber(stored: Folded, at: number): boolean {
  const { text } = stored;
  if (text[at] !== " " || !DIGIT.test(codeAt(text, at + 1))) return false;
  const gap = () => stored.original.slice(stored.from(at), stored.to(at));
  const left = codeBefore(text, at);
  if (DIGIT.test(left)) return THREE_DIGITS.test(text.slice(at + 1, at + 9)) && GROUPING_SPACE.test(gap());
  return DASH.test(left) && DIGIT.test(codeBefore(text, at - 1)) && gap().includes("\n");
}

export function cutsToken(stored: Folded, at: number): boolean {
  return insideWord(stored.text, at) || insideNumber(stored.text, at) || spaceInNumber(stored, at) || spaceInNumber(stored, at - 1) ||
    (DASH.test(codeAt(stored.text, at)) && spaceInNumber(stored, at + 1));
}

export interface Span {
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

export const PREFORMATTED_PROFILE = "quote-preformatted/0";

const lineFeeds = (text: string): string => text.replace(/\r\n?/g, "\n");
const indentAfter = (gap: string): string => gap.slice(gap.lastIndexOf("\n") + 1);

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
    const next = stretchAt(preformatted, to);
    const enters = next !== undefined && next.start > from;
    if ((enters || holder) && gap.includes("\n") && (!given.includes("\n") || (enters && indentAfter(gap) !== indentAfter(given)))) return false;
  }
  const lines = lineFeeds(quotation);
  if (!lines.trim().includes("\n")) return true;
  const start = stored.from(at);
  const holder = stretchAt(preformatted, start);
  if (!holder) return true;
  const before = stored.original.slice(Math.max(holder.start, stored.original.lastIndexOf("\n", start - 1) + 1), start);
  return !/^[ \t]*$/.test(before) || indentAfter(lines.slice(0, lines.search(/\S/u))) === before;
}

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
    if (kept && span.end <= kept.end) folds.delete("white_space");
    first = { ...span, match: folds.size === 0 ? "exact" : "normalized", folds: [...folds].sort(), joined: here.flatMap((a) => a.joined ?? []) };
  }
  return first;
}

export const NEAR_SHARE = 0.15;
export const CLOSEST_SHARE = 0.4;
export const CLOSEST_LIMIT = 2000;

export interface Closest extends Span {
  distance: number;
  near: boolean;
}

interface Candidate { start: number; end: number; distance: number }

function bitDistances(needle: string): (hay: string, begin: number, until: number, top: 0 | 1, each: (end: number, distance: number) => void) => void {
  const m = needle.length;
  const blocks = Math.ceil(m / 32);
  const rows = new Map<number, number>();
  for (let i = 0; i < m; i++) if (!rows.has(needle.charCodeAt(i))) rows.set(needle.charCodeAt(i), rows.size + 1);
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

function candidatesOf(distances: ReturnType<typeof bitDistances>, needle: string, hay: string, begin: number, until: number, limit: number, keep: (end: number) => boolean): Candidate[] {
  const found: Candidate[] = [];
  distances(hay, begin, until, 0, (end, distance) => { if (distance <= limit && keep(end)) found.push({ start: 0, end, distance }); });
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
    keep = (end) => {
      let at = end - 1;
      while (at >= 0 && hay[at] === " ") at--;
      return at >= 0 && stored.from(at) >= region.start && stored.to(at) <= region.end;
    };
  }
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
    let distance = m;
    distances(hay, start, end, 1, (_, value) => { distance = value; });
    if (distance <= limit && (!best || distance < best.distance)) best = { ...span, distance, near: distance <= m * NEAR_SHARE };
  }
  return best;
}

const WIDENED_CANDIDATES = 40;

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
