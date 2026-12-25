import { byteOffset, chapterDigest, type Chapter, type Citation, type CitationItem, clusterAt, editChapter, escapeText, readManuscript, type SpanEdit, writeCluster } from "@stemma/manuscript";
import { InvalidInput } from "./operations.ts";

const HAND = "Stemma cannot make this edit without changing more than the reference, so nothing was written. Edit the chapter file by hand, then run `check`.";

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

export const readOne = (path: string, text: string): Chapter | undefined => readManuscript([{ path, bytes: encode(text) }]).chapters[0];

interface Change { start: number; end: number; text: string }

function apply(path: string, text: string, changes: Change[]): string | undefined {
  const bytes = encode(text);
  const edits: SpanEdit[] = changes.map((c) => ({ start: byteOffset(text, c.start), end: byteOffset(text, c.end), text: c.text }));
  const done = editChapter(path, bytes, chapterDigest(bytes), edits, readManuscript);
  return done.ok ? decode(done.bytes) : undefined;
}

const said = (c: CitationItem): string => JSON.stringify([c.key, c.id ?? "", c.locator?.label ?? "", c.locator?.value ?? "", c.prefix ?? "", c.suffix ?? "", c.mode ?? ""]);
const sorted = (list: string[]): string => JSON.stringify([...list].sort());
const squash = (text: string): string => text.replace(/\s+/g, "");
const blocks = (chapter: Chapter): string[] => chapter.blocks.map((b) => squash(b.text));
const claimIds = (chapter: Chapter): string => sorted(chapter.claims.map((c) => c.ids.join(" ")));

function inserted(shorter: string, longer: string, part: string): boolean {
  if (longer.length !== shorter.length + part.length) return false;
  for (let at = longer.indexOf(part); at >= 0; at = longer.indexOf(part, at + 1)) {
    if (longer.slice(0, at) + longer.slice(at + part.length) === shorter) return true;
  }
  return false;
}

function changedBlock(before: Chapter, after: Chapter): [string, string] | undefined {
  const a = blocks(before);
  const b = blocks(after);
  if (a.length !== b.length) return undefined;
  const differing = a.flatMap((text, i) => (text === b[i] ? [] : [i]));
  return differing.length === 1 ? [a[differing[0]!]!, b[differing[0]!]!] : undefined;
}

export interface Occurrence { chapter: Chapter; citation: Citation; cluster: Citation[] }

export function occurrenceIn(chapter: Chapter, id: string): Occurrence | undefined {
  const citation = chapter.citations.find((c) => c.id === id);
  if (!citation) return undefined;
  return { chapter, citation, cluster: chapter.citations.filter((c) => c.line === citation.line && c.column === citation.column) };
}

function placeOf(text: string, found: Occurrence) {
  const place = clusterAt(text, found.citation);
  const index = found.cluster.indexOf(found.citation);
  if (!place || place.items.length !== found.cluster.length || place.items.some((p, n) => said(p.item) !== said(found.cluster[n]!))) {
    throw new InvalidInput(HAND);
  }
  return { place, index };
}

export function withItem(path: string, text: string, id: string, change: (item: CitationItem) => CitationItem): string {
  const before = readOne(path, text)!;
  const found = occurrenceIn(before, id)!;
  const { place, index } = placeOf(text, found);
  const old = place.items[index]!;
  const next = change({ ...old.item });
  const out = apply(path, text, [{ start: old.start, end: old.end, text: writeCluster([next]).slice(1, -1) }]);
  const after = out === undefined ? undefined : readOne(path, out);
  if (!after || sorted(after.citations.map(said)) !== sorted(before.citations.map((c) => said(c.id === id ? next : c))) ||
    JSON.stringify(blocks(after)) !== JSON.stringify(blocks(before)) || claimIds(after) !== claimIds(before)) throw new InvalidInput(HAND);
  return out!;
}

const CLOSES = /^(?:$|[\s.,;:!?)\]])/;

function withSpace(text: string, start: number, end: number): Change {
  if ((text[start - 1] === " " || text[start - 1] === "\t") && CLOSES.test(text.slice(end, end + 1))) return { start: start - 1, end, text: "" };
  const opens = start === 0 || text[start - 1] === "\n";
  return { start, end: opens && text[end] === " " ? end + 1 : end, text: "" };
}

function noteChanges(text: string, found: Occurrence): Change[] | undefined {
  const { chapter, cluster } = found;
  const indexes = new Set(cluster.map((c) => chapter.citations.indexOf(c)));
  const block = chapter.blocks.find((b) => b.inline.some((e) => e.type === "citations" && e.citations.some((n) => indexes.has(n))));
  if (!block?.note) return undefined;
  const own = chapter.blocks.filter((b) => b.note === block.note);
  if (own.length !== 1 || /[\p{L}\p{N}]/u.test(block.text) || block.inline.filter((e) => e.type === "citations").length !== 1) return undefined;
  const label = block.note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const definition = new RegExp(`^\\[\\^${label}\\]:[^\\n]*(?:\\n|$)`, "m").exec(text);
  const markers = [...text.matchAll(new RegExp(`(?<!(?<!\\\\)\\\\(?:\\\\\\\\)*)\\[\\^${label}\\](?!:)`, "g"))];
  if (!definition || markers.length !== 1) throw new InvalidInput(HAND);
  let from = definition.index;
  const to = definition.index + definition[0].length;
  const blank = /\r?\n(?=\r?\n$)/.exec(text.slice(Math.max(0, from - 4), from));
  if (blank && (to === text.length || /^\r?\n/.test(text.slice(to)))) from -= blank[0].length;
  const marker = markers[0]!;
  return [{ start: marker.index, end: marker.index + marker[0].length, text: "" }, { start: from, end: to, text: "" }];
}

const wordsOf = (value: string): string[] => value.normalize("NFC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];

const markerWords = (items: Citation[]): { part: "prefix" | "suffix"; value: string }[] => items.flatMap((c) =>
  (["prefix", "suffix"] as const).flatMap((part) => (wordsOf(c[part] ?? "").length > 0 ? [{ part, value: c[part]! }] : [])));

const named = (held: { part: string; value: string }[]): string => held.map((w) => `${w.part} ${JSON.stringify(w.value)}`).join(", ");

function unwritten(items: Citation[], written: string): { part: "prefix" | "suffix"; value: string }[] {
  const left: (string | undefined)[] = wordsOf(written);
  return markerWords(items).filter(({ value }) => {
    const run = wordsOf(value);
    const at = left.findIndex((_, from) => run.every((word, n) => left[from + n] === word));
    if (at >= 0) left.fill(undefined, at, at + run.length);
    return at < 0;
  });
}

export function withoutItem(path: string, text: string, id: string): string {
  const before = readOne(path, text)!;
  const found = occurrenceIn(before, id)!;
  const { place, index } = placeOf(text, found);
  const own = markerWords([found.citation]);
  if (own.length > 0) {
    throw new InvalidInput(`The marker of ${id} holds words of its own (${named(own)}), and removing it would drop them, so nothing was written. Edit the chapter file by hand: move the words you want to keep into the sentence, or into the prefix or suffix of another item, and take this item's prefix and suffix out. Then run remove again.`);
  }
  let changes: Change[];
  let dropped = false;
  if (place.items.length > 1) {
    const [from, to] = index === 0 ? [place.items[0]!.start, place.items[1]!.start] : [place.items[index - 1]!.end, place.items[index]!.end];
    changes = [{ start: from, end: to, text: "" }];
  } else {
    const note = noteChanges(text, found);
    dropped = note !== undefined;
    changes = note ?? [withSpace(text, place.start, place.end)];
  }
  const out = apply(path, text, changes);
  const after = out === undefined ? undefined : readOne(path, out);
  const words = (chapter: Chapter) => sorted(blocks(chapter).filter((t) => /[\p{L}\p{N}]/u.test(t)));
  if (!after || sorted(after.citations.map(said)) !== sorted(before.citations.filter((c) => c.id !== id).map(said)) ||
    words(after) !== words(before) || after.blocks.length !== before.blocks.length - (dropped ? 1 : 0) || claimIds(after) !== claimIds(before)) {
    throw new InvalidInput(HAND);
  }
  return out!;
}

export function restored(path: string, text: string, id: string, asFound: string): string {
  const before = readOne(path, text)!;
  const found = occurrenceIn(before, id)!;
  const { place } = placeOf(text, found);
  const ahead = text.slice(0, place.start).trimEnd();
  let rest = asFound;
  for (let k = asFound.length - 1; k > 0; k--) {
    if (!/^[([]/.test(asFound.slice(k)) || !ahead.endsWith(escapeText(asFound.slice(0, k).trimEnd()))) continue;
    rest = asFound.slice(k);
    break;
  }
  const lost = unwritten(found.cluster, rest);
  if (lost.length > 0) {
    throw new InvalidInput(`The marker holds words that the text as found does not put back (${named(lost)}), and restore_text would drop them, so nothing was written. Edit the chapter file by hand: move the words you want to keep into the sentence beside the marker, and take them out of the marker's prefix and suffix. Then run restore_text again.`);
  }
  const markup = escapeText(rest.replace(/\s+/g, " ").trim());
  const out = apply(path, text, [{ start: place.start, end: place.end, text: markup }]);
  const after = out === undefined ? undefined : readOne(path, out);
  const gone = new Set(found.cluster.map((c) => c.id));
  const changed = after ? changedBlock(before, after) : undefined;
  if (!after || !changed || !inserted(changed[0], changed[1], squash(rest)) ||
    sorted(after.citations.map(said)) !== sorted(before.citations.filter((c) => !gone.has(c.id)).map(said)) || claimIds(after) !== claimIds(before)) {
    throw new InvalidInput(HAND);
  }
  return out!;
}

export interface Typed { path: string; line: number; sentence: string; text: string }

export function typedPlaces(path: string, text: string, words: string, marker: CitationItem): Typed[] {
  const before = readOne(path, text)!;
  const pattern = new RegExp(escapeText(words.trim().replace(/\s+/g, " ")).split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");
  const out: Typed[] = [];
  for (const match of text.matchAll(pattern)) {
    const made = apply(path, text, [{ start: match.index, end: match.index + match[0].length, text: writeCluster([marker]) }]);
    const after = made === undefined ? undefined : readOne(path, made);
    const changed = after ? changedBlock(before, after) : undefined;
    if (!after || !changed || !inserted(changed[1], changed[0], squash(words)) ||
      sorted(after.citations.map(said)) !== sorted([...before.citations.map(said), said(marker)]) || claimIds(after) !== claimIds(before)) continue;
    const added = after.citations.find((c) => c.id === marker.id)!;
    out.push({ path, line: added.line, sentence: after.sentences[added.sentence]!.text, text: made! });
  }
  return out;
}
