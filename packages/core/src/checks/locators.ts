// locator.extent (CONTRACT-002 C; SD-007 BR-715): a cited page or other locator
// falls inside the work. A recorded extent for the locator's term governs, and
// where a page extent is not recorded a saved Crossref page range does;
// otherwise the printed pages, chapters or paragraphs of the source's files.
// A page range that meets two chapters of the book fails, and a chapter's
// pages that fall in another chapter of the same book fail. It tests range
// only: quote.page tests where quoted words are.
import { type Corpus, fromRoman, groupedByKey, idOf, isObject, isRetired, type Json, type JsonObject, type LoadedFile, toRoman } from "@stemma/records";
import { SourceTexts } from "../matching/texts.ts";
import { activeRecords, activeWhere, once } from "../corpus-index.ts";
import { lastLine } from "../lines.ts";
import { manifestsUnread } from "./held.ts";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { cited } from "./cited.ts";
import { judgeSections, sectionedViews, sectionsOf } from "../sections.ts";

type Style = "arabic" | "roman_lower" | "roman_upper";
export interface Numbered { style: Style; value: number }

/** A printed label as a number in its numbering style; labels such as `12r` have none. */
export function numberOf(label: string): Numbered | undefined {
  if (/^[1-9]\d{0,6}$/.test(label)) return { style: "arabic", value: Number(label) };
  const lower = fromRoman(label.toLowerCase());
  if (lower === undefined) return undefined;
  if (label === label.toLowerCase()) return { style: "roman_lower", value: lower };
  return label === label.toUpperCase() ? { style: "roman_upper", value: lower } : undefined;
}

export const writeAs = (style: Style, value: number): string =>
  style === "arabic" ? String(value) : style === "roman_lower" ? toRoman(value) : toRoman(value).toUpperCase();

interface Part { first: string; last: string }

/** `41`, `41-43` or `41, 45`, with an optional separate end. `known` labels are taken whole. */
export function locatorParts(value: string, end: unknown, known: Set<string> = new Set()): Part[] {
  const whole = value.trim();
  if (typeof end === "string") return [{ first: whole, last: end.trim() }];
  if (known.has(whole)) return [{ first: whole, last: whole }];
  return whole.split(/\s*,\s*/).map((piece) => {
    const ends = piece.split(/\s*(?:-{1,2}|\u2013|\u2014)\s*/);
    return ends.length === 2 && !known.has(piece) ? { first: ends[0]!, last: ends[1]! } : { first: piece, last: piece };
  });
}

const PAGE_TERMS = new Set(["page", "folio"]);

/** The printed labels a page locator names, when it is plain enough to list. */
export function citedPages(locator: Json | undefined): string[] | undefined {
  if (!isObject(locator) || !PAGE_TERMS.has(String(locator.label)) || typeof locator.value !== "string") return undefined;
  const labels: string[] = [];
  for (const part of locatorParts(locator.value, locator.end)) {
    const [first, last] = [numberOf(part.first), numberOf(part.last)];
    if (part.first === part.last) labels.push(part.first);
    else if (first && last && first.style === last.style && last.value >= first.value && last.value - first.value < 100) {
      for (let v = first.value; v <= last.value; v++) labels.push(writeAs(first.style, v));
    } else return undefined;
  }
  return labels;
}

/**
 * A page or folio locator that cites pages `citedPages` cannot list, such as a range of a hundred pages
 * or more or a range written in two styles. Such a locator names pages that stay unknown.
 */
export function citesUnlisted(locator: Json | undefined): boolean {
  return isObject(locator) && PAGE_TERMS.has(String(locator.label)) && citedPages(locator) === undefined;
}

export interface Mapped {
  labels: Set<string>;
  /** The source files whose parts gave the labels. */
  from: LoadedFile[];
  /** Pages, in those source files, that have no label. */
  unmapped: number;
}

const places = new WeakMap<SourceTexts, Map<string, Mapped>>();

/** The printed page labels, chapters, or paragraph numbers of a source's source files, read once for each source and term. */
export function mappedPlaces(texts: SourceTexts, source: string, term: string): Mapped {
  const made = places.get(texts) ?? new Map<string, Mapped>();
  places.set(texts, made);
  const key = `${term}\0${source}`;
  return made.get(key) ?? made.set(key, readPlaces(texts, source, term)).get(key)!;
}

function readPlaces(texts: SourceTexts, source: string, term: string): Mapped {
  const out: Mapped = { labels: new Set(), from: [], unmapped: 0 };
  for (const view of texts.of(source).views) {
    const found = term === "chapter" ? view.parts.flatMap((p) => p.chapter ?? [])
      : term === "paragraph" ? (view.paged ? [] : view.parts.flatMap((p) => p.paragraphs.map((_, i) => String(p.firstParagraph + i))))
      : term === "line" ? (view.firstLine === undefined ? [] : Array.from({ length: lastLine(view) - view.firstLine + 1 }, (_, i) => String(view.firstLine! + i)))
      : view.paged ? view.parts.flatMap((p) => p.label ?? []) : [];
    if (found.length === 0) continue;
    for (const label of found) out.labels.add(label);
    if (term === "page" || term === "folio") out.unmapped = Math.max(out.unmapped, view.parts.filter((p) => p.label === undefined).length);
    out.from.push(view.loaded.manifest);
  }
  return out;
}

/** `ix-xii, 31-60`, with labels that are not plain numbers listed as they are. */
export function describeLabels(labels: Iterable<string>): string {
  const numbered = new Map<Style, number[]>();
  const other: string[] = [];
  for (const label of labels) {
    const n = numberOf(label);
    if (n) numbered.set(n.style, [...(numbered.get(n.style) ?? []), n.value]);
    else other.push(label);
  }
  const out: string[] = [];
  for (const style of ["roman_lower", "roman_upper", "arabic"] as const) {
    const values = [...new Set(numbered.get(style) ?? [])].sort((a, b) => a - b);
    for (let i = 0, j = 0; i < values.length; i = j + 1) {
      for (j = i; values[j + 1] === values[j]! + 1; j++);
      out.push(i === j ? writeAs(style, values[i]!) : `${writeAs(style, values[i]!)}-${writeAs(style, values[j]!)}`);
    }
  }
  if (other.length > 0) out.push(other.length > 12 ? `${other.slice(0, 12).join(", ")} and ${other.length - 12} more` : other.join(", "));
  return out.join(", ");
}

type Where = "inside" | "outside" | "gap" | "unparsable" | "no_style";

/** Where one part lies against ranges of numbers, each in one style. */
function against(part: Part, ranges: { style: Style; first: number; last: number }[]): Where {
  const [first, last] = [numberOf(part.first), numberOf(part.last)];
  if (!first || !last || first.style !== last.style || last.value < first.value) return "unparsable";
  const same = ranges.filter((r) => r.style === first.style);
  if (same.length === 0) return "no_style";
  if (same.some((r) => first.value >= r.first && last.value <= r.last)) return "inside";
  const low = Math.min(...same.map((r) => r.first));
  const high = Math.max(...same.map((r) => r.last));
  return first.value >= low && last.value <= high ? "gap" : "outside";
}

/** Runs of consecutive mapped numbers, by style. */
function runs(labels: Set<string>): { style: Style; first: number; last: number }[] {
  const values = [...labels].flatMap((l) => numberOf(l) ?? []).sort((a, b) => a.style.localeCompare(b.style) || a.value - b.value);
  const out: { style: Style; first: number; last: number }[] = [];
  for (const { style, value } of values) {
    const last = out.at(-1);
    if (last && last.style === style && value <= last.last + 1) last.last = Math.max(last.last, value);
    else out.push({ style, first: value, last: value });
  }
  return out;
}

type Reason = "outside_extent" | "crosses_chapter" | "wrong_chapter" | "outside_page_map" | "section_not_found" | "unparsable_locator" | "no_extent" | "page_not_mapped" | "record_unreadable" | "text_not_held";
interface Verdict { outcome: "pass" | "fail" | "unverifiable"; reason?: Reason; evidence: Evidence[] }

const meta = (name: string, value: string): Evidence => ({ name, class: "metadata", value });
const unverifiable = (reason: Reason, ...evidence: Evidence[]): Verdict => ({ outcome: "unverifiable", reason, evidence });

/** Several parts: any outside fails; otherwise any that cannot be judged keeps it open. */
function overall(wheres: Where[], outside: Reason): { outcome: Verdict["outcome"]; reason?: Reason } {
  if (wheres.includes("outside")) return { outcome: "fail", reason: outside };
  if (wheres.includes("unparsable")) return { outcome: "unverifiable", reason: "unparsable_locator" };
  if (wheres.includes("no_style")) return { outcome: "unverifiable", reason: "no_extent" };
  if (wheres.includes("gap")) return { outcome: "unverifiable", reason: "page_not_mapped" };
  return { outcome: "pass" };
}

const TERMS = new Set(["page", "folio", "chapter", "paragraph", "line"]);

interface PagePart { first: number; last: number }
interface Chapter { label: string; first: number; last: number; source?: string }

/** A dashed catalogue page range. A single number is a count, not an extent. `143-75` is `143-175`. */
function pageSpan(text: string): PagePart | undefined {
  const folded = text.trim().replace(/[\u2013\u2014]/g, "-").replace(/\s/g, "");
  const match = /^(\d+)-(\d+)$/.exec(folded);
  if (!match) return undefined;
  const rawFirst = match[1]!;
  const rawLast = match[2]!;
  const first = Number(rawFirst);
  let last = Number(rawLast);
  if (rawLast.length < rawFirst.length) {
    const prefix = rawFirst.slice(0, rawFirst.length - rawLast.length);
    last = Number(prefix + rawLast);
    if (last < first) last = Number(`${Number(prefix) + 1}${rawLast}`);
  }
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last - first > 5000) return undefined;
  return { first, last };
}

/** Page locators only. Anything else, including an abbreviated end, is left to the extent comparison. */
function arabicPages(value: string, end: unknown): PagePart[] | undefined {
  const parts = locatorParts(value, end);
  if (parts.length === 0) return undefined;
  const out: PagePart[] = [];
  for (const part of parts) {
    const first = numberOf(part.first);
    const last = numberOf(part.last);
    if (!first || !last || first.style !== "arabic" || last.style !== "arabic" || last.value < first.value) return undefined;
    out.push({ first: first.value, last: last.value });
  }
  return out;
}

const relationsOf = (data: JsonObject): JsonObject[] => (Array.isArray(data.relations) ? data.relations.filter(isObject) : []);

function parentBook(data: JsonObject): string | undefined {
  const parent = relationsOf(data).find((relation) => relation.type === "part_of" && typeof relation.target === "string");
  return parent ? String(parent.target) : undefined;
}

const bookOf = (data: JsonObject): string => parentBook(data) ?? String(data.id);

function labelOf(data: JsonObject): string {
  if (typeof data.citation_key === "string" && data.citation_key.trim() !== "") return data.citation_key;
  const title = data.title;
  if (isObject(title) && typeof title.value === "string" && title.value.trim() !== "") return title.value;
  return "a chapter";
}

const newestFirst = (a: LoadedFile, b: LoadedFile): number =>
  String(b.data!.queried_at).localeCompare(String(a.data!.queried_at)) || (a.path < b.path ? -1 : 1);

function responseOf(data: JsonObject): JsonObject | undefined {
  if (typeof data.response !== "string") return undefined;
  try {
    const value = JSON.parse(data.response) as Json;
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The newest saved Crossref page range for this work. A chapter list has no work page. A bare count is not a range. */
function catalogueExtent(corpus: Corpus, source: string): PagePart | undefined {
  for (const file of [...activeWhere(corpus, "resolution", "source", source)].sort(newestFirst)) {
    if (String(file.data!.resolver) !== "crossref") continue;
    const response = responseOf(file.data!);
    if (!response || Array.isArray(response.chapters) || typeof response.page !== "string") continue;
    const span = pageSpan(response.page);
    if (span) return span;
  }
  return undefined;
}

function recordedSpans(data: JsonObject): PagePart[] | undefined {
  const recorded = (Array.isArray(data.extents) ? data.extents : []).filter(isObject).filter((extent) => extent.label === "page");
  if (recorded.length === 0) return undefined;
  return recorded.flatMap((extent) => {
    const first = numberOf(String(extent.first));
    const last = numberOf(String(extent.last));
    if (!first || !last || first.style !== "arabic" || last.style !== "arabic" || last.value < first.value) return [];
    return [{ first: first.value, last: last.value }];
  });
}

function listSpans(response: JsonObject | undefined): Chapter[] | undefined {
  if (!response || !Array.isArray(response.chapters)) return undefined;
  return response.chapters.filter(isObject).flatMap((chapter) => {
    if (typeof chapter.title !== "string" || typeof chapter.page !== "string") return [];
    const span = pageSpan(chapter.page);
    return span ? [{ label: chapter.title, ...span }] : [];
  });
}

/**
 * Chapters of one book: each source that is part of it, from its recorded page
 * extent or else its Crossref page range, then the newest saved chapter list.
 * The same first and last from two records is one chapter, so a duplicate
 * catalogue row does not make a range that merely runs past that chapter look
 * as if it crossed two.
 */
function chapterIndex(texts: SourceTexts): Map<string, Chapter[]> {
  return once(texts.corpus, "chapter spans", () => {
    const byBook = new Map<string, Chapter[]>();
    const add = (book: string, chapter: Chapter) => {
      const list = byBook.get(book);
      if (list) list.push(chapter);
      else byBook.set(book, [chapter]);
    };
    for (const file of texts.corpus.records) {
      const data = file.data;
      if (file.state !== "ok" || data?.kind !== "source" || isRetired(data) || typeof data.id !== "string") continue;
      const recorded = recordedSpans(data);
      const catalogue = recorded === undefined ? catalogueExtent(texts.corpus, data.id) : undefined;
      const spans = recorded ?? (catalogue ? [catalogue] : []);
      if (spans.length === 0) continue;
      for (const relation of relationsOf(data)) {
        if (relation.type !== "part_of" || typeof relation.target !== "string") continue;
        for (const span of spans) add(relation.target, { label: labelOf(data), ...span, source: data.id });
      }
    }
    const bySource = new Map<string, LoadedFile[]>();
    for (const file of activeRecords(texts.corpus, "resolution")) {
      const source = String(file.data!.source);
      const list = bySource.get(source);
      if (list) list.push(file);
      else bySource.set(source, [file]);
    }
    for (const [source, files] of bySource) {
      for (const file of files.sort(newestFirst)) {
        if (String(file.data!.resolver) !== "crossref") continue;
        const spans = listSpans(responseOf(file.data!));
        if (spans === undefined) continue;
        for (const span of spans) add(source, span);
        break;
      }
    }
    return byBook;
  });
}

const named = (chapters: Chapter[]): Evidence[] => {
  const seen = new Set<string>();
  const out: Evidence[] = [];
  for (const chapter of chapters) {
    const value = `${chapter.label}, pages ${chapter.first}-${chapter.last}`;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(meta("chapter", value));
  }
  return out;
};

/** One span where every part lies inside it. Nested or differing spans are not one chapter. */
function heldChapters(parts: PagePart[], chapters: Chapter[]): Chapter[] {
  const holders = chapters.filter((chapter) => parts.every((part) => part.first >= chapter.first && part.last <= chapter.last));
  const seen = new Set<string>();
  const unique = holders.filter((chapter) => {
    const key = `${chapter.first}-${chapter.last}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length !== 1) return [];
  const one = unique[0]!;
  return holders.filter((chapter) => chapter.first === one.first && chapter.last === one.last);
}

/** `inside` when every part lies in one chapter, `crosses` when a part meets two that are not the same span. */
function judgeChapters(parts: PagePart[], chapters: Chapter[]): "inside" | "crosses" | "outside" {
  const seen = new Set<string>();
  const unique = chapters.filter((chapter) => {
    const key = `${chapter.first}-${chapter.last}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  let crosses = false;
  let outside = false;
  for (const part of parts) {
    const containers = unique.filter((chapter) => part.first >= chapter.first && part.last <= chapter.last);
    const hit = unique.filter((chapter) => part.first <= chapter.last && chapter.first <= part.last);
    const separate = hit.filter((chapter) => containers.every((container) => chapter.last < container.first || chapter.first > container.last));
    if (containers.length >= 1 && separate.length === 0) continue;
    if ((containers.length >= 1 && separate.length > 0) || hit.length >= 2) crosses = true;
    else outside = true;
  }
  if (crosses) return "crosses";
  if (outside) return "outside";
  return "inside";
}

export function judgeLocator(texts: SourceTexts, source: JsonObject, locator: JsonObject): Verdict {
  const term = String(locator.label);
  const value = String(locator.value);
  const pages = term === "page" ? arabicPages(value, locator.end) : undefined;
  const chapters = pages ? chapterIndex(texts).get(bookOf(source)) ?? [] : [];
  const placed = pages && chapters.length > 0 ? judgeChapters(pages, chapters) : undefined;
  if (pages && placed === "crosses") {
    const met = chapters.filter((chapter) => pages.some((part) => part.first <= chapter.last && chapter.first <= part.last));
    return { outcome: "fail", reason: "crosses_chapter", evidence: named(met) };
  }
  const recorded = (Array.isArray(source.extents) ? source.extents : []).filter(isObject).filter((e) => e.label === term);
  const catalogue = recorded.length === 0 && term === "page" ? catalogueExtent(texts.corpus, String(source.id)) : undefined;
  if (recorded.length > 0 || catalogue) {
    const shown = catalogue
      ? meta("extent", `page ${catalogue.first}-${catalogue.last} (in a saved Crossref record)`)
      : meta("extent", `${term} ${recorded.map((e) => `${String(e.first)}-${String(e.last)}`).join(", ")} (recorded on the source)`);
    const ranges = catalogue ? [{ style: "arabic" as const, first: catalogue.first, last: catalogue.last }] : recorded.flatMap((e) => {
      const [first, last] = [numberOf(String(e.first)), numberOf(String(e.last))];
      return first && last && first.style === last.style ? [{ style: first.style, first: first.value, last: last.value }] : [];
    });
    const compared = catalogue ? [{ label: "page", first: String(catalogue.first), last: String(catalogue.last) }] : recorded;
    const wheres = locatorParts(value, locator.end).map((p): Where => {
      if (compared.some((e) => p.first === p.last && (p.first === e.first || p.first === e.last))) return "inside";
      const where = against(p, ranges);
      // A recorded extent is the whole of the work, so a number between two of its ranges is outside it.
      return where === "gap" ? "outside" : where;
    });
    const judged = overall(wheres, "outside_extent");
    if (judged.outcome === "fail" && pages && parentBook(source)) {
      const siblings = chapters.filter((chapter) => chapter.source !== String(source.id));
      const held = siblings.filter((chapter) => pages.some((part) => part.first >= chapter.first && part.last <= chapter.last));
      if (pages.every((part) => siblings.some((chapter) => part.first >= chapter.first && part.last <= chapter.last))) {
        return { outcome: "fail", reason: "wrong_chapter", evidence: [shown, ...named(held)] };
      }
    }
    const evidence = [shown];
    if (judged.outcome === "pass" && pages) evidence.push(...named(heldChapters(pages, chapters)));
    return { ...judged, evidence };
  }
  const ids = texts.idsOf(String(source.id));
  const unused = ids.filter((id) => !texts.usable(id));
  if (manifestsUnread(texts.corpus)) return unverifiable("record_unreadable");
  if (unused.length > 0) return unverifiable(texts.notHeld(unused) ? "text_not_held" : "record_unreadable");
  const { views } = texts.of(String(source.id));
  const sectioned = term === "section" ? sectionedViews(views) : [];
  if (sectioned.length > 0) {
    const { outcome, reason, problems } = judgeSections(sectioned, sectioned.length < views.length, locator);
    return {
      outcome, ...(reason ? { reason } : {}),
      evidence: [
        meta("extent", `${sectioned.reduce((n, v) => n + sectionsOf(v).length, 0)} section heading(s) (in your source files)`),
        ...sectioned.map((v): Evidence => ({ name: "source_text", class: "location", value: v.loaded.manifest.path })),
        ...problems.map((p) => meta("problem", p)),
      ],
    };
  }
  const mapped = TERMS.has(term) ? mappedPlaces(texts, String(source.id), term) : undefined;
  if (!mapped || mapped.labels.size === 0) {
    const unpaged = (term === "page" || term === "folio") && ids.length > 0 && ids.every((id) => !texts.view(id)!.paged);
    // No source file and no extent: a book citation that lies inside one known chapter can still be placed.
    // A file with no page labels stays no_extent, and so does a page in none of the chapters.
    if (!unpaged && pages && placed === "inside" && !parentBook(source) && ids.length === 0) {
      const held = heldChapters(pages, chapters);
      if (held.length > 0) return { outcome: "pass", evidence: named(held) };
    }
    return unverifiable("no_extent", ...(unpaged ? [meta("problem", "the source's text here has no pages, so a page number cannot be checked against it")] : []));
  }
  const name = term === "chapter" ? "chapters" : term === "paragraph" ? "paragraphs" : term === "line" ? "lines" : "printed pages";
  const evidence = [
    meta("extent", `${name} ${describeLabels(mapped.labels)} (in your source files)`),
    ...mapped.from.map((e): Evidence => ({ name: "source_text", class: "location", value: e.path })),
    ...(mapped.unmapped > 0 ? [meta("pages_without_a_label", `${mapped.unmapped} page(s)`)] : []),
  ];
  const ranges = runs(mapped.labels);
  const wheres = locatorParts(value, locator.end, mapped.labels).map((part): Where => {
    if (part.first === part.last && mapped.labels.has(part.first)) return "inside";
    return against(part, ranges);
  });
  const judged = overall(wheres, "outside_page_map");
  if (judged.outcome === "pass" && pages) evidence.push(...named(heldChapters(pages, chapters)));
  return { ...judged, evidence };
}

export function locatorResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const located = cited(corpus).uses.filter((use) => use.locator && use.matches.length === 1);
  return groupedByKey(located, (use) => idOf(use.matches[0]!)!, (use) => {
    const { key, matches } = use;
    const locator = use.locator!;
    const source = matches[0]!;
    const verdict = judgeLocator(texts, source.data!, locator);
    const shown = typeof locator.end === "string" ? `${String(locator.value)} to ${locator.end}` : String(locator.value);
    return result({
      check: "locator.extent", outcome: verdict.outcome, ...(verdict.reason ? { reason: verdict.reason } : {}),
      subject: use.subject, locus: `${use.locus}#locator`, source: idOf(source)!,
      evidence: [
        ...use.where,
        meta("key", key ?? String(source.data!.citation_key ?? idOf(source))),
        { name: "locator", class: "manuscript", value: `${String(locator.label)} ${shown}` },
        { name: "source_file", class: "location", value: source.path },
        ...verdict.evidence,
      ],
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}),
    });
  });
}
