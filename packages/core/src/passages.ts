import { canonical, type Corpus, isObject, isRetired, type Json, type JsonObject, recordPath, RECORD_SCHEMA, KINDS } from "@stemma/records";
import { cutsToken, type Folded, foldQuotation } from "./matching/quote-fold.ts";
import { type Anchor, codePoints, paragraphNumbers, placeOf, preformatted, SourceTexts, type StreamName, type TextView, unitAt } from "./matching/texts.ts";
import { keepsLayout, type LayoutPiece, layoutOf, quotationText, recordedLayout } from "./layout.ts";
import { type Actor, InvalidInput } from "./operations.ts";
import { sourceBinding } from "./checks/changed.ts";
import { numberOf } from "./checks/locators.ts";
import { citesBySection, placeLink, sectionLocator } from "./sections.ts";
import { lineSpan, linesOf, parseLineAddress } from "./lines.ts";
import { textAt } from "./passage-text.ts";
export { textAt } from "./passage-text.ts";

export interface Locator { label: string; value: string; anchor?: string }

export const addressText = (text: string, anchor: Anchor[]): string =>
  `${text}/${anchor.map((a) => `${a.index}:${a.stream}:${a.start}-${a.end}`).join("+")}`;

export function parseAddress(address: string): { text: string; from: { index: number; offset: number }; to: { index: number; offset?: number }; stream: StreamName } {
  const slash = address.indexOf("/");
  const text = address.slice(0, slash);
  const pieces = address.slice(slash + 1).split("+").map((p) => /^(\d+):(main|notes):(\d*)-(\d*)$/.exec(p));
  const bad = () => new InvalidInput("An address looks like txt-…/105:main:120-240, or txt-…/105:main:900-+106:main:-80 across pages.");
  if (slash < 0 || pieces.some((p) => !p)) throw bad();
  const [first, last] = [pieces[0]!, pieces.at(-1)!];
  if (first[3] === "" || pieces.some((p) => p![2] !== first[2])) throw bad();
  return {
    text, stream: first[2] as StreamName, from: { index: Number(first[1]), offset: Number(first[3]) },
    to: { index: Number(last[1]), ...(last[4] === "" ? {} : { offset: Number(last[4]) }) },
  };
}

export function resolveSpan(view: TextView, address: ReturnType<typeof parseAddress>): { start: number; end: number } {
  const place = (index: number, offset: number | undefined) => {
    const span = view.streams[address.stream].spans.find((s) => s.index === index);
    const part = view.part(index);
    if (!span || !part) throw new InvalidInput(`The source file has no ${address.stream} text at index ${index}.`);
    const text = part.streams[address.stream];
    if (offset !== undefined && offset > codePoints(text)) throw new InvalidInput(`Index ${index} has fewer than ${offset} characters.`);
    return span.start + (offset === undefined ? text.length : unitAt(text, offset));
  };
  const start = place(address.from.index, address.from.offset);
  const end = place(address.to.index, address.to.offset);
  if (end <= start) throw new InvalidInput("The address ends before it starts.");
  return { start, end };
}

const rangeOf = (labels: string[]): string => (labels.length === 1 ? labels[0]! : `${labels[0]}-${labels.at(-1)}`);

export function locatorOf(view: TextView, stream: StreamName, start: number, end: number): Locator | undefined {
  const indexes = view.partsOf(stream, start, end);
  const parts = indexes.map((i) => view.part(i)!);
  if (parts.length === 0) return undefined;
  if (view.firstLine !== undefined) {
    if (stream !== "main") return undefined;
    const { first, last } = linesOf(view, start, end);
    return { label: "line", value: rangeOf(first === last ? [String(first)] : [String(first), String(last)]) };
  }
  if (view.paged) {
    if (parts.every((p) => p.label !== undefined)) return { label: "page", value: rangeOf(parts.map((p) => p.label!)) };
    const identity = view.loaded.manifest.data?.identity;
    const titlePages = isObject(identity) && Array.isArray(identity.title_pages) ? identity.title_pages.map(Number) : [];
    return parts.length === 1 && parts[0]!.labelStatus !== "labelled" && titlePages.includes(parts[0]!.index) ? { label: "page", value: "title page" } : undefined;
  }
  const section = stream === "main" && citesBySection(view) ? sectionLocator(view, start, end) : undefined;
  if (section) return section;
  const chapter = parts[0]!.chapter;
  if (parts.some((p) => p.chapter !== chapter)) return undefined;
  if (stream === "main") {
    const numbers = parts.flatMap((p) => {
      const span = view.streams.main.spans.find((s) => s.index === p.index)!;
      return paragraphNumbers(p, start - span.start, end - span.start);
    });
    if (!chapter && numbers.length > 0) return { label: "paragraph", value: rangeOf([...new Set(numbers.map(String))]) };
  }
  return chapter && (numberOf(chapter) || /^[a-z]+$/i.test(chapter)) ? { label: "chapter", value: chapter } : undefined;
}

export interface FoundPassage {
  text: string; address: string; match: "exact" | "normalized" | "loose"; places: string[]; locator?: Locator; link?: string; exact: string; quotation: string;
  columns?: string;
}

export const headerRowsOf = (layout: LayoutPiece[]): string | undefined => layout.find((p) => p.columns !== undefined)?.columns;

const anyCase = (text: string): string => text.replace(/[\p{Lu}\p{Lt}ς]/gu, (c) => {
  const lower = c === "ς" ? "σ" : c.toLowerCase();
  return lower.length === c.length ? lower : c;
});

interface Hit { view: TextView; stream: StreamName; start: number; end: number; match: FoundPassage["match"] }

function hitsIn(view: TextView, stream: StreamName, words: string, stored: Folded): Hit[] {
  const needle = foldQuotation(words).text;
  if (needle === "") return [];
  const hay = anyCase(stored.text);
  const sought = anyCase(needle);
  const hits = new Map<string, Hit>();
  for (let at = hay.indexOf(sought); at !== -1; at = hay.indexOf(sought, at + 1)) {
    let start = at;
    let end = at + sought.length;
    while (start > 0 && (cutsToken(stored, start) || !stored.starts(start))) start--;
    while (end < stored.text.length && (cutsToken(stored, end) || !stored.starts(end))) end++;
    const span = { start: stored.from(start), end: stored.to(end - 1) };
    const quoted = start === at && end === at + sought.length && stored.text.slice(start, end) === needle;
    const match = !quoted ? "loose" : view.streams[stream].text.slice(span.start, span.end) === words.trim() ? "exact" : "normalized";
    const key = `${span.start}-${span.end}`;
    const known = hits.get(key);
    if (!known || known.match === "loose") hits.set(key, { view, stream, ...span, match });
  }
  return [...hits.values()];
}

export function searchPassages(corpus: Corpus, source: string, words: string, most = 20, texts = new SourceTexts(corpus)): { found: FoundPassage[]; total: number } {
  const hits = texts.of(source).views.flatMap((view) => (["main", "notes"] as const).flatMap((stream) => hitsIn(view, stream, words, view.folded(stream))));
  const ordered = [...hits.filter((h) => h.match !== "loose"), ...hits.filter((h) => h.match === "loose")];
  const found = ordered.slice(0, most).map(({ view, stream, start, end, match }): FoundPassage => {
    const exact = view.streams[stream].text.slice(start, end);
    const locator = locatorOf(view, stream, start, end);
    const link = placeLink(corpus, view.id, locator);
    const layout = layoutOf(view, stream, start, end);
    const columns = headerRowsOf(layout);
    return {
      text: view.id, address: addressText(view.id, view.address(stream, start, end)), match,
      places: view.partsOf(stream, start, end).map((i) => placeOf(view, i)), ...(locator ? { locator } : {}), ...(link ? { link } : {}),
      exact, quotation: quotationText(exact, layout), ...(columns ? { columns } : {}),
    };
  });
  return { found, total: hits.length };
}

export const findPassages = (corpus: Corpus, source: string, words: string, most = 20): FoundPassage[] => searchPassages(corpus, source, words, most).found;

export interface CaptureRequest {
  address: string;
  to?: string; locator?: never; note?: string; actor: Actor; now: Date; token: () => string;
  texts?: SourceTexts;
}

export function capturePassage(corpus: Corpus, request: CaptureRequest) {
  const lines = parseLineAddress(request.address);
  const address = lines ? undefined : parseAddress(request.address);
  const named = (lines ?? address!).text;
  const texts = request.texts ?? new SourceTexts(corpus);
  if (!corpus.texts.has(named)) throw new InvalidInput(`No source file has the ID ${named}.`);
  if (isRetired(corpus.texts.get(named)!.manifest.data!)) throw new InvalidInput(`The source file ${named} is retired.`);
  const view = texts.view(named);
  if (!view) {
    throw new InvalidInput(texts.notHeld([named]) ?"That source file's text is not held here, so nothing can be copied from it. `check` explains how to fetch it again."
      : "That source file is damaged, so nothing is copied from it. `check` explains why.");
  }
  if (lines && view.firstLine === undefined) throw new InvalidInput("That source file was not kept line for line, so no passage of it is addressed by line. Give an address in characters, as `passage find` prints it.");
  if (lines && request.to !== undefined) throw new InvalidInput("Lines are given as one address, <text id>/lines:<first>-<last>; --to goes with an address in characters.");
  const stream: StreamName = address?.stream ?? "main";
  let { start, end } = lines ? lineSpan(view, lines.first, lines.last) : resolveSpan(view, address!);
  if (request.to !== undefined) {
    const last = parseAddress(request.to);
    if (last.text !== named || last.stream !== stream) {
      throw new InvalidInput("A range runs within one source file, and within its main text or its notes: the two addresses are not in the same one.");
    }
    const to = resolveSpan(view, last);
    if (to.start < start || to.end < end) throw new InvalidInput("The range ends before it starts: give the earlier place with --address and the later one with --to.");
    end = to.end;
  }
  if (stream === "main") start = withFirstIndent(view, start, end);
  const exact = view.streams[stream].text.slice(start, end);
  if (!/\S/u.test(exact)) throw new InvalidInput("The address holds only white space.");
  const locator = locatorOf(view, stream, start, end);
  if (!locator) {
    throw new InvalidInput(view.paged
      ? "A page this passage lies on has no established printed label, so no locator can be copied. Label the page first (`source pages`, `source label`)."
      : "This source has no pages, and the passage lies in no one chapter or numbered paragraph, so no locator can be copied.");
  }
  const source = corpus.byId.get(view.source);
  if (source?.data?.kind !== "source") throw new InvalidInput("The source file names no readable source record.");
  const id = `${KINDS.passage!.prefix}${request.token()}`;
  const anchor = view.address(stream, start, end);
  const layout = layoutOf(view, stream, start, end);
  const record = {
    schema: RECORD_SCHEMA, id, kind: "passage", created: { at: request.now.toISOString().replace(/\.\d+Z$/, "Z"), by: { ...request.actor } },
    source: view.source, text: view.id, anchor: anchor as unknown as Json, quote: { exact }, locator: { ...locator },
    ...(layout.length > 0 || keepsLayout(view.loaded.manifest.data!) ? { layout: layout as unknown as Json } : {}),
    source_record_sha256: sourceBinding(source.data),
  };
  return {
    record: { id, path: recordPath("passage", id), text: canonical(record) },
    passage: id, text: view.id, address: addressText(view.id, anchor), exact, quotation: quotationText(exact, layout), locator,
    places: view.partsOf(stream, start, end).map((i) => placeOf(view, i)), method: view.method,
    ...(placeLink(corpus, view.id, locator) ? { link: placeLink(corpus, view.id, locator)! } : {}),
    ...(headerRowsOf(layout) ? { columns: headerRowsOf(layout)! } : {}),
  };
}

export const anchorsOf = (passage: JsonObject): Anchor[] =>
  (Array.isArray(passage.anchor) ? passage.anchor.filter(isObject) : []) as unknown as Anchor[];

function withFirstIndent(view: TextView, start: number, end: number): number {
  const text = view.streams.main.text;
  const holder = preformatted(view).find((r) => r.start <= start && start < r.end);
  if (!holder || !text.slice(start, end).trim().includes("\n")) return start;
  const lineStart = Math.max(holder.start, text.lastIndexOf("\n", start - 1) + 1);
  return /^[ \t]*$/.test(text.slice(lineStart, start)) ? lineStart : start;
}

export function layoutAt(view: TextView, passage: JsonObject): LayoutPiece[] {
  const anchor = anchorsOf(passage);
  const stream = anchor[0]!.stream;
  const place = (index: number, offset: number) => view.streams[stream].spans.find((s) => s.index === index)!.start
    + unitAt(view.part(index)!.streams[stream], offset);
  const last = anchor.at(-1)!;
  return layoutOf(view, stream, place(anchor[0]!.index, anchor[0]!.start), place(last.index, last.end));
}

export function passageQuotation(texts: SourceTexts, passage: JsonObject): string {
  const exact = isObject(passage.quote) ? String(passage.quote.exact) : "";
  const at = textAt(texts, passage);
  return quotationText(exact, at.state === "ok" && at.text === exact ? layoutAt(at.view, passage) : recordedLayout(passage) ?? []);
}

export function copiedFrom(texts: SourceTexts, passage: JsonObject): { quotation: string; locator: JsonObject } {
  const at = textAt(texts, passage);
  if (at.state !== "ok" || !isObject(passage.quote) || at.text !== passage.quote.exact) {
    throw new InvalidInput("The text at the passage's address is no longer what the passage copied. Capture it again.");
  }
  return { quotation: quotationText(at.text, layoutAt(at.view, passage)), locator: { ...(passage.locator as JsonObject) } };
}

export function citationFromPassage(corpus: Corpus, record: JsonObject, texts = new SourceTexts(corpus)): void {
  const passage = corpus.byId.get(String(record.passage))?.data;
  if (passage?.kind !== "passage" || isRetired(passage)) throw new InvalidInput(`No passage record in effect has the ID ${String(record.passage).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?")}.`);
  if (record.quotation !== undefined || record.locator !== undefined) {
    throw new InvalidInput("A citation made from a passage takes its quotation and locator from the passage. Leave both out; they are never typed.");
  }
  const copied = copiedFrom(texts, passage);
  record.quotation = copied.quotation;
  record.locator = copied.locator;
  const source = corpus.byId.get(String(passage.source))?.data;
  if (record.key === undefined && record.source === undefined && source) {
    if (typeof source.citation_key === "string") record.key = source.citation_key;
    else record.source = passage.source!;
  }
}
