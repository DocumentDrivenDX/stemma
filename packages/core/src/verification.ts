import {
  type Corpus, idOf, isObject, type JsonObject, type LoadedFile, type LoadedPart, type LoadedText, madeOnce, recordedConverter, rulesFor, sha256, streamsOf, textDigest,
} from "@stemma/records";
import { activeWhere } from "./corpus-index.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const atOf = (data: JsonObject, field: string): string => String(isObject(data[field]) ? data[field].at : "");

export const reconversions = (corpus: Corpus, text: string): LoadedFile[] =>
  activeWhere(corpus, "comparison_run", "text", text).filter((r) => r.data!.method === "reconversion")
    .sort((a, b) => atOf(b.data!, "run").localeCompare(atOf(a.data!, "run")) || (a.path < b.path ? 1 : -1));

export const comparedDigest = (method: string, blocks: Parameters<typeof streamsOf>[0]): string =>
  method === "reconversion" ? madeOnce(blocks, "reconversion digest", () => sha256(`${textDigest(blocks)}\n${asConverted(blocks)}`)) : textDigest(blocks);

const byPart = new WeakMap<LoadedPart, Map<string, string>>();

export function partDigest(method: string, part: LoadedPart): string {
  const kind = method === "reconversion" ? method : "text";
  let made = byPart.get(part);
  if (!made) byPart.set(part, made = new Map());
  let digest = made.get(kind);
  if (digest === undefined) made.set(kind, digest = comparedDigest(kind, part.blocks));
  return digest;
}

export type PartRange = { from: number; through: number };

export const isShortRun = (run: JsonObject): boolean => Array.isArray(run.scope);

export function scopeOf(indexes: Iterable<number>): PartRange[] {
  const ranges: PartRange[] = [];
  for (const index of [...new Set(indexes)].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && index === last.through + 1) last.through = index;
    else ranges.push({ from: index, through: index });
  }
  return ranges;
}

export function scopeIndexes(run: JsonObject): number[] {
  if (!isShortRun(run)) return list(run.pages).map((p) => Number(p.index));
  return list(run.scope).flatMap((r) => {
    const [from, through] = [Number(r.from), Number(r.through)];
    return Number.isInteger(from) && Number.isInteger(through) && through - from < 1_000_000 ? Array.from({ length: Math.max(0, through - from + 1) }, (_, i) => from + i) : [];
  });
}

export const partSetDigestOf = (rows: Iterable<{ index: number; digest: string }>): string =>
  sha256([...rows].sort((a, b) => a.index - b.index).map((r) => `${r.index}:${r.digest}\n`).join(""));

export function partSetDigest(method: string, text: LoadedText, indexes: number[]): string | undefined {
  const parts = new Map(text.parts.map((p) => [p.index, p]));
  const rows: { index: number; digest: string }[] = [];
  for (const index of indexes) {
    const part = parts.get(index);
    if (!part) return undefined;
    rows.push({ index, digest: partDigest(method, part) });
  }
  return partSetDigestOf(rows);
}

function storedPartSet(run: JsonObject): string {
  if (isShortRun(run)) return String(run.part_set_sha256);
  return partSetDigestOf(list(run.pages).map((p) => ({ index: Number(p.index), digest: String(p.sha256) })));
}

export function comparisonKey(run: JsonObject): string {
  const tools = list(run.tools).map((t) => `${String(t.name)}@${String(t.version)}`).sort();
  return JSON.stringify([
    run.text, run.method, scopeOf(scopeIndexes(run)), storedPartSet(run), tools,
    run.original_sha256 ?? null, run.other_sha256 ?? null, run.against, run.independent === true,
  ]);
}

export const sameComparison = (corpus: Corpus, run: JsonObject): LoadedFile | undefined => {
  const key = comparisonKey(run);
  return activeWhere(corpus, "comparison_run", "text", String(run.text)).find((r) => comparisonKey(r.data!) === key);
};

export function currentRun(run: JsonObject, text: LoadedText, tools: Record<string, string>): boolean {
  const now = new Map(text.parts.map((p) => [p.index, partDigest(String(run.method), p)]));
  const pages = list(run.pages);
  if (pages.some((p) => now.get(Number(p.index)) !== p.sha256)) return false;
  const rules = rulesFor(recordedConverter(text.manifest.data!) ?? "");
  const used = (name: string) => (name === "stemma-convert" && rules !== undefined ? rules : tools[name]);
  const versions = () => list(run.tools).every((t) => used(String(t.name)) === undefined || used(String(t.name)) === t.version);
  if (isShortRun(run)) {
    const scope = new Set(scopeIndexes(run));
    if (scope.size === 0 || pages.some((p) => !scope.has(Number(p.index)))) return false;
    if (partSetDigest(String(run.method), text, [...scope].sort((a, b) => a - b)) !== run.part_set_sha256) return false;
    return run.method !== "reconversion" || versions();
  }
  if (run.method !== "reconversion") return true;
  return pages.length === now.size && versions();
}

export function fullRun(run: JsonObject, text: LoadedText): boolean {
  if (!isShortRun(run)) return true;
  const scope = new Set(scopeIndexes(run));
  return scope.size === text.parts.length && text.parts.every((p) => scope.has(p.index));
}

export function reviewDigest(text: LoadedText, scope: string, index: number): string | undefined {
  const part = text.parts.find((p) => p.index === index);
  if (!part) return undefined;
  return scope === "page_number" ? sha256(String(part.front.label ?? "")) : partDigest("text", part);
}

export function currentReview(review: JsonObject, text: LoadedText): boolean {
  return list(review.pages).every((p) => reviewDigest(text, String(review.scope), Number(p.index)) === p.sha256);
}

export const byPerson = (review: JsonObject): boolean =>
  isObject(review.reviewed) && isObject(review.reviewed.by) && review.reviewed.by.kind === "person";

export interface Disagreement { index: number; reading: string; other: string }

export interface RunCoverage {
  run: string; method: string; against: string; independent: boolean; current: boolean;
  parts: number; differing_parts: number; agreement_permille: number; disagreements: Disagreement[];
}

export interface Coverage {
  text: string;
  source: string;
  directory: string;
  method: string;
  parts: number;
  reviewed_by_person: number;
  stale_reviews: number;
  flags: number;
  runs: RunCoverage[];
  not_held?: boolean;
}

export function coverageOf(corpus: Corpus, text: LoadedText, tools: Record<string, string> = {}): Coverage {
  const id = idOf(text.manifest)!;
  const data = text.manifest.data!;
  const whole = new Set<number>();
  let stale = 0;
  let flags = 0;
  for (const file of activeWhere(corpus, "text_review", "text", id)) {
    const review = file.data!;
    if (!currentReview(review, text)) stale++;
    else if (byPerson(review) && review.scope === "whole_page" && review.outcome !== "flagged") {
      for (const p of list(review.pages)) whole.add(Number(p.index));
    }
    if (review.outcome === "flagged" || review.outcome === "disagrees") flags += Math.max(1, list(review.flags).length);
  }
  const runs = [...activeWhere(corpus, "comparison_run", "text", id)]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((file): RunCoverage => {
      const run = file.data!;
      const pages = list(run.pages);
      const short = isShortRun(run);
      const words = short ? Number(run.words) : pages.reduce((n, p) => n + Number(p.words), 0);
      const differing = short ? Number(run.words) - Number(run.agreed_words) : pages.reduce((n, p) => n + Number(p.differing_words), 0);
      return {
        run: idOf(file)!, method: String(run.method), against: String(run.against), independent: run.independent === true,
        current: currentRun(run, text, tools), parts: scopeIndexes(run).length, differing_parts: pages.filter((p) => Number(p.differing_words) > 0).length,
        agreement_permille: words === 0 ? 1000 : Math.max(0, Math.floor((1000 * (words - differing)) / words)),
        disagreements: pages.flatMap((p) => list(p.differences).map((d) => ({ index: Number(p.index), reading: String(d.reading), other: String(d.other) }))),
      };
    });
  return {
    text: id, source: String(data.source), directory: text.directory,
    method: String(isObject(data.conversion) ? data.conversion.method : ""), parts: text.parts.length,
    reviewed_by_person: whole.size, stale_reviews: stale, flags, runs, ...(text.notHeld ? { not_held: true } : {}),
  };
}

export function coverageWords(c: Coverage): string {
  if (c.not_held) return "its text is not held here";
  const compared = c.runs.filter((r) => r.current).map((r) =>
    `${r.method === "reconversion" ? "fresh conversion" : "second text"}: ${r.parts - r.differing_parts} of ${r.parts} parts agree`);
  return [
    `${c.reviewed_by_person} of ${c.parts} parts reviewed whole by a person`,
    ...compared, ...(c.flags > 0 ? [`${c.flags} flag(s)`] : []), ...(c.stale_reviews > 0 ? [`${c.stale_reviews} stale review(s)`] : []),
  ].join("; ");
}

export interface WordDiff { words: number; differing: number; differences: { reading: string; other: string }[] }

export function diffWords(reading: string, other: string, most = 20): WordDiff {
  const a = reading.split(/\s+/).filter(Boolean);
  const b = other.split(/\s+/).filter(Boolean);
  const words = Math.max(a.length, b.length);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if (x.length === 0 && y.length === 0) return { words, differing: 0, differences: [] };
  if (x.length * y.length > 4_000_000) {
    return { words, differing: Math.max(x.length, y.length), differences: [{ reading: x.slice(0, 40).join(" "), other: y.slice(0, 40).join(" ") }] };
  }
  const width = y.length + 1;
  const table = new Int32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const differences: WordDiff["differences"] = [];
  let differing = 0;
  let left: string[] = [];
  let right: string[] = [];
  const close = () => {
    if (left.length === 0 && right.length === 0) return;
    differing += Math.max(left.length, right.length);
    if (differences.length < most) differences.push({ reading: left.slice(0, 40).join(" "), other: right.slice(0, 40).join(" ") });
    left = [];
    right = [];
  };
  for (let i = 0, j = 0; i < x.length || j < y.length; ) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      close();
      i++;
      j++;
    } else if (j >= y.length || (i < x.length && table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) left.push(x[i++]!);
    else right.push(y[j++]!);
  }
  close();
  return { words, differing, differences };
}

export function asConverted(blocks: Parameters<typeof streamsOf>[0]): string {
  const s = streamsOf(blocks, true);
  return [s.main, s.notes, s.furniture].join("\n");
}
