// Finding source text in what is about to leave the project (FR-46;
// CONTRACT-002 E1, "The package scan"). Text is compared as letters and digits
// only, in one case, so that line breaks, hyphenation, spacing and punctuation
// do not hide a copy. It finds copies, never a paraphrase, a translation, a
// picture of words, or a copy with its letters changed.
import { blockText, compareCodePoints, type Corpus, idOf, isObject, type Json, type JsonObject, parseBlocks, splitFrontMatter, streamsOf } from "@stemma/records";

/** A run of this many letters and digits that source text also holds is a long run, about eight English words. */
export const LONG_RUN = 40;
/** The same, for writing that puts no spaces between words. */
export const LONG_RUN_UNSPACED = 16;
/**
 * No excerpt is kept (CONTRACT-002 E1), so shorter copies go too where they can
 * be told: words between quotation marks that source text holds, and the whole
 * of a quotation a record captured.
 */
export const SHORT_COPY = 12;

export const SOURCE_WITHHELD = "[source text withheld]";

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const KEPT = /[\p{L}\p{N}]/u;
const QUOTED = /“([^“”]{1,4000})”|"([^"]{1,4000})"|«([^«»]{1,4000})»|„([^“”„]{1,4000})[“”]|‘([^‘’]{3,4000})’(?!\p{L})|「([^「」]{1,4000})」|『([^『』]{1,4000})』/gu;

export interface Comparable {
  text: string;
  /** For each unit of `text`, where its character starts and ends in the original. */
  from: number[];
  to: number[];
}

export function foldForCompare(original: string): Comparable {
  let text = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const point of original) {
    const end = at + point.length;
    for (const one of point.normalize("NFKC").toLowerCase()) {
      if (!KEPT.test(one)) continue;
      text += one;
      for (let i = 0; i < one.length; i++) {
        from.push(at);
        to.push(end);
      }
    }
    at = end;
  }
  return { text, from, to };
}

const folded = (value: string): string => foldForCompare(value).text;

const strings = (value: Json | undefined): string[] => (typeof value === "string" ? [value] : []);
const objects = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);

/** The words records copy from sources, and whether each is one captured quotation, whose whole is not kept anywhere. */
function recordedSourceText(data: JsonObject): { text: string; captured: boolean }[] {
  const all = (values: string[], captured = false) => values.map((text) => ({ text, captured }));
  const quote = isObject(data.quote) ? data.quote : {};
  switch (data.kind) {
    case "passage":
      return [
        ...all(strings(quote.exact), true),
        ...all([[quote.prefix, quote.exact, quote.suffix].filter((v) => typeof v === "string").join(" ")]),
      ];
    case "note":
      return data.type === "extract" ? all(strings(data.body), true) : [];
    case "citation":
      return all(strings(data.quotation), true);
    case "support_record":
      return [...all(strings(data.quoted), true), ...all(strings(data.passage_text))];
    case "resolution":
      return all(strings(data.response));
    case "annotation": {
      const compared = isObject(data.compared) ? data.compared : {};
      return all([...strings(compared.cited_text), ...strings(compared.stored_text)], true);
    }
    case "text_review":
      return all(objects(data.flags).flatMap((f) => [...strings(f.reading), ...strings(f.suggested)]));
    case "comparison_run":
      return all(objects(data.pages).flatMap((p) => objects(p.differences).flatMap((d) => [...strings(d.reading), ...strings(d.other)])));
    default:
      return [];
  }
}

/** The text of each source file's directory, as its blocks read and as one stream, so a run over a page break is found. */
function sourceFileTexts(corpus: Corpus): string[] {
  const directories = new Map<string, { path: string; text: string }[]>();
  for (const file of corpus.sources) {
    if (!file.bytes || !file.path.endsWith(".md")) continue;
    const directory = file.path.split("/").slice(0, 2).join("/");
    const parts = directories.get(directory) ?? [];
    directories.set(directory, parts);
    parts.push({ path: file.path, text: new TextDecoder().decode(file.bytes) });
  }
  return [...directories.values()].flatMap((files) => {
    const asBlocks: string[] = [];
    const asStream: string[] = [];
    for (const { text } of files.sort((a, b) => compareCodePoints(a.path, b.path))) {
      const split = splitFrontMatter(text.replace(/\r\n/g, "\n"));
      const body = "problem" in split ? text : split.body;
      const { blocks, problems } = parseBlocks(body);
      // A file that does not read as a source file is compared as it is written.
      if (blocks.length === 0 || problems.length > 0) {
        const bare = body.replace(/<!--[\s\S]*?-->/g, " ");
        asBlocks.push(bare);
        asStream.push(bare);
        continue;
      }
      asBlocks.push(...blocks.map((b) => blockText(b)), ...blocks.map((b) => blockText(b, true)));
      asStream.push(streamsOf(blocks).main);
    }
    return [asBlocks.join("\n"), asStream.join("\n")];
  });
}

export interface CopySpan { start: number; end: number }

interface Known {
  /** Windows of a long run that source text holds. */
  runs: Set<string>;
  /** Quoted words that source text holds. */
  quoted: Set<string>;
}

/** Whether a window is mostly writing that puts no spaces between words. */
const mostlyUnspaced = (window: string): boolean => [...window].filter((c) => UNSPACED.test(c)).length * 2 > window.length;

/** Windows of a candidate worth looking for. */
function windows(text: string, size: number): string[] {
  const out: string[] = [];
  for (let at = 0; at + size <= text.length; at++) {
    const window = text.slice(at, at + size);
    if (size === LONG_RUN || mostlyUnspaced(window)) out.push(window);
  }
  return out;
}

/** Whether a stretch of compared text is long enough to be a long run on its own. */
const isLongRun = (text: string): boolean => text.length >= LONG_RUN || (UNSPACED.test(text) && windows(text, LONG_RUN_UNSPACED).length > 0);

/** What of `ranges` lies outside every one of `holes`. Both are in order and joined. */
function without(ranges: [number, number][], holes: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (let [a, b] of ranges) {
    for (const [s, e] of holes) {
      if (e <= a || s >= b) continue;
      if (s > a) out.push([a, s]);
      a = Math.min(e, b);
    }
    if (a < b) out.push([a, b]);
  }
  return out;
}

const quotedIn = (value: string): { start: number; inner: string }[] => [...value.matchAll(QUOTED)].map((m) => {
  const inner = m.slice(1).find((g) => g !== undefined)!;
  return { start: m.index + 1, inner };
});

export class SourceGuard {
  private readonly protectedTexts: string[];
  private readonly captured = new Map<string, string[]>();
  private readonly known: Known = { runs: new Set(), quoted: new Set() };
  private readonly prepared = new Set<string>();
  private readonly allowed = new WeakMap<readonly string[], string[]>();
  /** Source files with no text here, so nothing was compared with them. */
  readonly uncompared: string[];

  constructor(corpus: Corpus) {
    const recorded = corpus.records.flatMap((f) => (f.data ? recordedSourceText(f.data) : []));
    this.protectedTexts = [...sourceFileTexts(corpus), ...recorded.map((r) => r.text)].map(folded).filter((t) => t.length >= SHORT_COPY);
    for (const { text, captured } of recorded) {
      const whole = captured ? folded(text) : "";
      if (whole.length < SHORT_COPY) continue;
      const anchor = whole.slice(0, SHORT_COPY);
      const held = this.captured.get(anchor) ?? [];
      if (!held.includes(whole)) held.push(whole);
      this.captured.set(anchor, held);
    }
    // Every part that is here is compared, a damaged one too; what is missing or cannot be read is not.
    this.uncompared = [...corpus.texts].filter(([, t]) => t.notHeld || t.damage.some((d) => d.code === "part_missing" || d.code === "part_unreadable"))
      .map(([id]) => id).filter((id) => idOf(corpus.texts.get(id)!.manifest) !== undefined).sort(compareCodePoints);
  }

  /** Learns which parts of these strings source text holds. Source text is read once for all of them. */
  prepare(values: Iterable<string>): void {
    const wanted = new Map<string, boolean>();
    const unspaced = new Map<string, boolean>();
    const quoted = new Map<string, boolean>();
    for (const value of values) {
      if (this.prepared.has(value)) continue;
      this.prepared.add(value);
      const text = folded(value);
      for (const window of windows(text, LONG_RUN)) wanted.set(window, false);
      if (UNSPACED.test(text)) for (const window of windows(text, LONG_RUN_UNSPACED)) unspaced.set(window, false);
      for (const { inner } of quotedIn(value)) {
        const words = folded(inner);
        if (words.length >= SHORT_COPY) quoted.set(words, false);
      }
    }
    if (wanted.size === 0 && unspaced.size === 0 && quoted.size === 0) return;
    for (const source of this.protectedTexts) {
      for (const [map, size] of [[wanted, LONG_RUN], [unspaced, LONG_RUN_UNSPACED]] as const) {
        if (map.size === 0) continue;
        for (let at = 0; at + size <= source.length; at++) {
          const window = source.slice(at, at + size);
          if (map.has(window)) this.known.runs.add(window);
        }
      }
      for (const words of quoted.keys()) if (source.includes(words)) this.known.quoted.add(words);
    }
  }

  /** A list of strings an output may show in full, folded once for the many strings compared with it. */
  private allowing(own: readonly string[]): string[] {
    let held = this.allowed.get(own);
    if (!held) {
      held = [...new Set(own.map(folded))].filter((one) => one.length >= SHORT_COPY);
      this.allowed.set(own, held);
    }
    return held;
  }

  /**
   * Where a string holds source text, as offsets into it, in order and joined.
   * `own` are strings the output may show in full, such as a source's title.
   * Where one stands in the string, it is taken out of the long runs, and what
   * is left of a run counts only if it is still a long run by itself. A copied
   * quotation shorter than that, whole or between quotation marks, counts
   * unless it lies wholly within one of those strings. With `longOnly`, only
   * long runs count: that is what is asked of the book, whose short quotations
   * are its own (CONTRACT-002 E1).
   */
  spans(value: string, own: readonly string[] = [], longOnly = false): CopySpan[] {
    if (!this.prepared.has(value)) this.prepare([value]);
    const { text, from, to } = foldForCompare(value);
    const runs: [number, number][] = [];
    for (const size of [LONG_RUN, LONG_RUN_UNSPACED]) {
      for (let at = 0; at + size <= text.length; at++) if (this.known.runs.has(text.slice(at, at + size))) runs.push([at, at + size]);
    }
    const short: [number, number][] = [];
    for (let at = 0; !longOnly && at + SHORT_COPY <= text.length; at++) {
      for (const whole of this.captured.get(text.slice(at, at + SHORT_COPY)) ?? []) {
        if (text.startsWith(whole, at)) short.push([at, at + whole.length]);
      }
    }
    const allowed: [number, number][] = [];
    const shown = own.length > 0 && (runs.length > 0 || short.length > 0) ? this.allowing(own) : [];
    for (const one of shown) {
      for (let at = text.indexOf(one); at >= 0; at = text.indexOf(one, at + 1)) allowed.push([at, at + one.length]);
    }
    const left = allowed.length === 0 ? joined(runs)
      // Runs are joined first, so that a copy that passes through a title is measured whole on each side of it.
      : without(joined(runs), joined(allowed)).filter(([a, b]) => isLongRun(text.slice(a, b)));
    const found = [...left, ...short.filter(([a, b]) => !allowed.some(([s, e]) => s <= a && b <= e))];
    const spans = joined(found).map(([a, b]): [number, number] => [from[a]!, to[b - 1]!]);
    for (const { start, inner } of longOnly ? [] : quotedIn(value)) {
      const words = folded(inner);
      if (this.known.quoted.has(words) && !(own.length > 0 && this.allowing(own).some((one) => one.includes(words)))) spans.push([start, start + inner.length]);
    }
    return joined(spans).map(([start, end]) => ({ start, end }));
  }

  /** The string with each copy of source text replaced, and how many were. */
  withhold(value: string, own: readonly string[] = []): { text: string; count: number } {
    const spans = this.spans(value, own);
    let out = "";
    let at = 0;
    for (const { start, end } of spans) {
      out += `${value.slice(at, start)}${SOURCE_WITHHELD}`;
      at = end;
    }
    return { text: out + value.slice(at), count: spans.length };
  }
}

/** Overlapping and touching ranges as one. */
function joined(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
