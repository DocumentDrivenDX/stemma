import { canonical, copied, type Corpus, groupedByKey, idOf, isObject, type Json, type JsonObject,type LoadedFile, type Place, sha256 } from "@stemma/records";
import { citedPlaces, sectionedViews, spanAmongSections } from "../sections.ts";
import { result } from "../findings.ts";
import { linesOf } from "../lines.ts";
import { keptHyphensIn, readingsWithout } from "../matching/kept-hyphens.ts";
import { type Closest, findClosest, findQuotation, FOLD_WORDS, type Found, PREFORMATTED_PROFILE, QUOTE_PROFILE, quotationPlaces, renderQuotation, type Span, type Within } from "../matching/quote-fold.ts";
import { paragraphNumbers, placeOf, preformatted, SourceTexts, type StreamName, type TextView, unitAt } from "../matching/texts.ts";
import { addressText, anchorsOf, layoutAt, passageQuotation, textAt } from "../passages.ts";
import { asRecorded } from "../layout.ts";
import type { Evidence, Result } from "../report.ts";
import { active, hasManuscript } from "./bibliography.ts";
import { cited, manuscriptOf, positionOf, type QuotedUse, type Unattributed } from "./cited.ts";
import { citedPages, locatorParts, numberOf, writeAs } from "./locators.ts";
import { itemOf, subjectOf } from "./records.ts";

const CHECK = "quote.present";

const HYPHEN_REMOVED = "a hyphen that the chapter's PDF kept at a line end, removed from the quotation";

const at = (name: string, value: string): Evidence => ({ name, class: "location", value });
const meta = (name: string, value: string): Evidence => ({ name, class: "metadata", value });
const sourceText = (name: string, value: string): Evidence => ({ name, class: "source_text", value: copied(value) });

interface Search { view: TextView; stream: StreamName; within?: Within; region?: Span }

type Verdict =
  | { outcome: "pass"; evidence: Evidence[] }
  | { outcome: "fail"; reason: "near_match" | "absent" | "layout_differs" | "passage_differs" | "citation_differs"; evidence: Evidence[] }
  | { outcome: "unverifiable"; reason: "text_unavailable" | "poor_quality" | "anchor_not_found"; evidence: Evidence[] };

function place(search: Search, start: number, end: number): Evidence[] {
  const { view, stream } = search;
  const indexes = view.partsOf(stream, start, end);
  return [
    at("source_text", view.loaded.manifest.path),
    at("found_on", `${indexes.map((i) => placeOf(view, i)).join("; ")}${stream === "notes" ? ", in a note" : ""}`),
    at("address", addressText(view.id, view.address(stream, start, end))),
    meta("text_method", `${view.method}, quality ${view.level}`),
  ];
}

export function compareQuotation(quotation: string, searches: Search[], skipped: number, keptHyphens: string[] = []): Verdict {
  const profile = meta("profile", QUOTE_PROFILE);
  const kept = (search: Search) => (search.stream === "main" ? preformatted(search.view) : []);
  const profileAt = (search: Search, span: Span) => (
    kept(search).some((r) => r.start < span.end && r.end > span.start) ? meta("profile", PREFORMATTED_PROFILE) : profile);
  let found: { search: Search; match: Found; removed: string[] } | undefined;
  for (const search of searches) {
    const match = findQuotation(search.view.folded(search.stream), quotation, search.within, kept(search));
    if (match && (!found || (found.match.match === "normalized" && match.match === "exact"))) found = { search, match, removed: [] };
  }
  const hyphens = found || keptHyphens.length === 0 ? [] : keptHyphensIn(quotation, keptHyphens);
  for (const search of hyphens.length > 0 ? searches : []) {
    const stored = search.view.folded(search.stream);
    for (const reading of readingsWithout(stored, quotation, hyphens)) {
      const match = findQuotation(stored, reading.quotation, search.within, kept(search));
      if (match) found ??= { search, match: { ...match, match: "normalized" }, removed: reading.removed };
    }
  }
  if (found) {
    const { search, match, removed } = found;
    const allowed = [...match.folds.map((f) => FOLD_WORDS[f]), ...(removed.length > 0 ? [HYPHEN_REMOVED] : [])];
    return {
      outcome: "pass",
      evidence: [
        meta("match", match.match), profileAt(search, match),
        ...(allowed.length > 0 ? [meta("differences_allowed", allowed.join("; "))] : []),
        ...match.joined.map((word) => sourceText("joined_at_line_end", word)),
        ...removed.map((word): Evidence => ({ name: "pdf_line_end_hyphen_removed", class: "manuscript", value: word })),
        ...(match.match === "normalized" ? [sourceText("source_passage", search.view.streams[search.stream].text.slice(match.start, match.end))] : []),
        ...place(search, match.start, match.end),
      ],
    };
  }
  if (searches.length === 0) return { outcome: "unverifiable", reason: "text_unavailable", evidence: [profile] };
  for (const search of searches) {
    if (kept(search).length === 0) continue;
    const words = findQuotation(search.view.folded(search.stream), quotation, search.within);
    if (!words) continue;
    return {
      outcome: "fail", reason: "layout_differs",
      evidence: [meta("match", "near"), meta("profile", PREFORMATTED_PROFILE),
        sourceText("source_passage", search.view.streams[search.stream].text.slice(words.start, words.end)), ...place(search, words.start, words.end)],
    };
  }
  let closest: { search: Search; span: Closest } | undefined;
  for (const search of searches) {
    const span = findClosest(search.view.folded(search.stream), quotation, search.within, search.region);
    if (span && (!closest || span.distance < closest.span.distance)) closest = { search, span };
  }
  const shown = closest ? [
    sourceText("source_passage", closest.search.view.streams[closest.search.stream].text.slice(closest.span.start, closest.span.end)),
    ...place(closest.search, closest.span.start, closest.span.end),
  ] : [meta("closest", "no passage of the source text is close enough to show")];
  const evidence = [meta("match", closest?.span.near ? "near" : "none"), profile, ...shown,
    ...(skipped > 0 ? [meta("not_searched", `${skipped} other source file(s) of this source could not be used`)] : [])];
  if (searches.every((s) => s.view.level === "poor")) return { outcome: "unverifiable", reason: "poor_quality", evidence };
  if (closest?.span.near) return { outcome: "fail", reason: "near_match", evidence };
  if (skipped > 0) return { outcome: "unverifiable", reason: "text_unavailable", evidence };
  return { outcome: "fail", reason: "absent", evidence };
}

const searchesOf = (views: TextView[]): Search[] =>
  views.flatMap((view) => (["main", "notes"] as const).filter((s) => view.streams[s].text !== "").map((stream) => ({ view, stream })));

function passageVerdict(texts: SourceTexts, passage: JsonObject): Verdict {
  const quote = isObject(passage.quote) && typeof passage.quote.exact === "string" ? passage.quote.exact : "";
  const now = textAt(texts, passage);
  if (now.state === "unavailable") return { outcome: "unverifiable", reason: "text_unavailable", evidence: [meta("profile", QUOTE_PROFILE)] };
  if (now.state === "changed") {
    return { outcome: "fail", reason: "passage_differs", evidence: [meta("problem", `the page or section at index ${now.index} changed after the passage was captured`)] };
  }
  if (now.text !== quote) {
    return {
      outcome: "fail", reason: "passage_differs",
      evidence: [meta("problem", "the words recorded are not the words at the passage's address"), sourceText("source_passage", now.text)],
    };
  }
  if (passage.layout !== undefined && canonical(passage.layout as Json) !== canonical(asRecorded(layoutAt(now.view, passage), passage.layout) as unknown as Json)) {
    return {
      outcome: "fail", reason: "passage_differs",
      evidence: [meta("problem", "the preformatted text and tables the record says the passage holds are not those at its address"), sourceText("source_passage", now.text)],
    };
  }
  return {
    outcome: "pass",
    evidence: [meta("match", "exact"), meta("profile", QUOTE_PROFILE), at("source_text", now.view.loaded.manifest.path),
      at("found_on", now.indexes.map((i) => placeOf(now.view, i)).join("; ")), meta("text_method", `${now.view.method}, quality ${now.view.level}`)],
  };
}

function departures(corpus: Corpus, texts: SourceTexts, citation: JsonObject): Extract<Verdict, { outcome: "fail" }> | undefined {
  if (citation.passage === undefined) return undefined;
  const passage = corpus.byId.get(String(citation.passage))?.data;
  if (passage?.kind !== "passage" || !isObject(passage.quote)) return undefined;
  const expected = passageQuotation(texts, passage);
  const out: Evidence[] = [];
  if (citation.quotation !== expected) out.push(sourceText("passage_quotation", expected));
  const moved = citation.locator === undefined || canonical(citation.locator) !== canonical(passage.locator);
  if (moved) {
    out.push(meta("passage_locator", isObject(passage.locator) ? `${String(passage.locator.label)} ${String(passage.locator.value)}` : "none"));
  }
  if (out.length === 0) return undefined;
  const joined = !moved && citation.quotation === renderQuotation(String(passage.quote.exact));
  return joined
    ? { outcome: "fail", reason: "layout_differs", evidence: [meta("profile", PREFORMATTED_PROFILE), ...out] }
    : { outcome: "fail", reason: "citation_differs", evidence: out };
}

function usedPassages(corpus: Corpus): LoadedFile[] {
  const used = new Set<string>();
  for (const note of active(corpus, "note")) for (const id of [note.data!.passages].flat()) used.add(String(id));
  for (const link of active(corpus, "attestation")) used.add(String(link.data!.evidence));
  for (const record of active(corpus, "support_record")) used.add(String(record.data!.passage));
  for (const record of active(corpus, "citation")) used.add(String(record.data!.passage));
  return active(corpus, "passage").filter((p) => used.has(idOf(p)!));
}

const unattributed = (found: Unattributed): Result => result({
  check: CHECK, outcome: "unverifiable", reason: "unattributed_quotation", subject: found.subject, locus: `${found.locus}#quotation`,
  keyedFrom: [found.text],
  evidence: [...found.where, { name: "cited_text", class: "manuscript", value: found.text }],
  ...(found.sentence ? { sentence: found.sentence } : {}),
});

function unpairedResults(corpus: Corpus): Result[] {
  if (!hasManuscript(corpus)) return [];
  const files = new Map(corpus.manuscript.map((f) => [f.path, f]));
  return manuscriptOf(corpus).chapters.flatMap((chapter) => {
    if (chapter.unpairedQuoteMarks.length === 0) return [];
    const lines = new TextDecoder().decode(files.get(chapter.path)!.bytes).replace(/\r\n/g, "\n").split("\n");
    const byLine = new Map<number, number>();
    for (const mark of chapter.unpairedQuoteMarks) if (!byLine.has(mark.line)) byLine.set(mark.line, mark.column);
    const seen = new Map<string, number>();
    return [...byLine].sort(([a], [b]) => a - b).map(([line, column]) => {
      const digest = sha256(lines[line - 1] ?? "");
      const n = seen.get(digest) ?? 0;
      seen.set(digest, n + 1);
      return result({
        check: CHECK, outcome: "unverifiable", reason: "unpaired_quote_mark", subject: chapter.path,
        locus: `${chapter.id}#unpaired#${digest}#${n}`, keyedFrom: [lines[line - 1] ?? ""], evidence: [positionOf(chapter.path, { line, column })],
      });
    });
  });
}

export function quoteResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const quoted = cited(corpus).quoted.filter(({ use }) => use.matches.length === 1);
  const results: Result[] = groupedByKey(quoted, ({ use }) => idOf(use.matches[0]!)!, ({ use, text: quotation, locus, keptHyphens }) => {
    const { key, matches } = use;
    const source = idOf(matches[0]!)!;
    const { views, unusable } = texts.of(source);
    const departed = use.written ? undefined : departures(corpus, texts, use.record!.data!);
    const verdict: Verdict = departed ?? compareQuotation(quotation, searchesOf(views), unusable, keptHyphens);
    return result({
      check: CHECK, outcome: verdict.outcome, ...("reason" in verdict ? { reason: verdict.reason } : {}),
      subject: use.subject, locus: `${locus}#quotation`, keyedFrom: [quotation], source,
      evidence: [...use.where, meta("key", key ?? String(matches[0]!.data!.citation_key ?? source)),
        { name: "cited_text", class: "manuscript", value: quotation }, ...verdict.evidence],
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}),
    });
  });
  results.push(...cited(corpus).unattributed.map(unattributed), ...unpairedResults(corpus));

  const record = (file: LoadedFile, verdict: Verdict, cited: string, locus: string): Result => result({
    check: CHECK, outcome: verdict.outcome, ...("reason" in verdict ? { reason: verdict.reason } : {}),
    subject: subjectOf(file), locus: `${idOf(file) ?? file.path}#${locus}`, source: String(file.data!.source),
    evidence: [at("record_file", file.path), sourceText("cited_text", cited), ...verdict.evidence],
    item: itemOf(file),
  });
  const ofSource = (file: LoadedFile) => String(file.data!.source);

  results.push(...groupedByKey(usedPassages(corpus), ofSource, (passage) =>
    record(passage, passageVerdict(texts, passage.data!), isObject(passage.data!.quote) ? String(passage.data!.quote.exact) : "", "passage")));

  results.push(...groupedByKey(active(corpus, "note").filter((n) => n.data!.type === "extract"), ofSource, (note) => {
    const body = String(note.data!.body);
    const searches = [note.data!.passages ?? []].flat().flatMap((id): Search[] => {
      const passage = corpus.byId.get(String(id))?.data;
      const now = passage?.kind === "passage" ? textAt(texts, passage) : undefined;
      if (now?.state !== "ok") return [];
      const found = findQuotation(now.view.folded(now.stream), now.text);
      return found ? [{ view: now.view, stream: now.stream, within: (s) => s.start >= found.start && s.end <= found.end, region: found }] : [];
    });
    return record(note, searches.length === 0
      ? { outcome: "unverifiable", reason: "anchor_not_found", evidence: [meta("profile", QUOTE_PROFILE)] }
      : compareQuotation(body, searches, 0), body, "extract");
  }));
  return results;
}

export interface Occurrence { view: TextView; stream: StreamName; start: number; end: number }

export function occurrences(views: TextView[], quotation: string, keptHyphens: string[] = []): Occurrence[] {
  const out: Occurrence[] = [];
  const collect = (view: TextView, stream: StreamName, words: string) => {
    for (const { start, end } of quotationPlaces(view.folded(stream), words, stream === "main" ? preformatted(view) : [])) {
      out.push({ view, stream, start, end });
    }
  };
  const streams = searchesOf(views);
  for (const { view, stream } of streams) collect(view, stream, quotation);
  if (out.length > 0 || keptHyphens.length === 0) return out;
  const hyphens = keptHyphensIn(quotation, keptHyphens);
  for (const { view, stream } of streams) {
    for (const reading of readingsWithout(view.folded(stream), quotation, hyphens)) collect(view, stream, reading.quotation);
  }
  return out;
}

export type Where = "covered" | "partly" | "elsewhere" | "unknown";

const sameNumber = (a: string, b: string) => {
  const [x, y] = [numberOf(a.toUpperCase()) ?? numberOf(a.toLowerCase()), numberOf(b.toUpperCase()) ?? numberOf(b.toLowerCase())];
  return x && y ? x.value === y.value : a.toLowerCase() === b.toLowerCase();
};

const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function whereIs(o: Occurrence, term: string, cited: string[], places: Place[]): Where {
  if (term === "section") return o.stream === "main" ? spanAmongSections(o.view, o.start, o.end, places) : "unknown";
  const parts = o.view.partsOf(o.stream, o.start, o.end).map((i) => o.view.part(i)!);
  const among = (found: string[], same: (a: string, b: string) => boolean): Where => {
    const inside = found.filter((f) => cited.some((c) => same(c, f))).length;
    return inside === found.length ? "covered" : inside > 0 ? "partly" : "elsewhere";
  };
  if (term === "page" || term === "folio") {
    if (!o.view.paged || parts.some((p) => p.label === undefined)) return "unknown";
    return among(parts.map((p) => p.label!), sameLabel);
  }
  if (term === "chapter") {
    return parts.some((p) => p.chapter === undefined) ? "unknown" : among(parts.map((p) => p.chapter!), sameNumber);
  }
  if (term === "paragraph" && o.stream === "main" && !o.view.paged) {
    const numbers = parts.flatMap((p) => {
      const span = o.view.streams.main.spans.find((s) => s.index === p.index)!;
      return paragraphNumbers(p, o.start - span.start, o.end - span.start).map(String);
    });
    return numbers.length === 0 ? "unknown" : among(numbers, (a, b) => a === b);
  }
  if (term === "line" && o.stream === "main" && o.view.firstLine !== undefined) {
    const { first, last } = linesOf(o.view, o.start, o.end);
    return among(Array.from({ length: last - first + 1 }, (_, i) => String(first + i)), (a, b) => a === b);
  }
  return "unknown";
}

function citedLabels(locator: JsonObject): string[] | undefined {
  const term = String(locator.label);
  if (term === "page" || term === "folio") return citedPages(locator);
  if (term !== "chapter" && term !== "paragraph" && term !== "line") return undefined;
  const longest = term === "line" ? 10_000 : 100;
  const out: string[] = [];
  for (const part of locatorParts(String(locator.value), locator.end)) {
    if (term === "chapter") {
      const [first, last] = [numberOf(part.first), numberOf(part.last)];
      if (!first || !last || last.value < first.value || last.value - first.value >= longest) return undefined;
      if (part.first === part.last) out.push(part.first);
      else if (first.style === last.style) for (let v = first.value; v <= last.value; v++) out.push(writeAs(first.style, v));
      else return undefined;
      continue;
    }
    const [a, b] = [Number(part.first), Number(part.last)];
    if (!Number.isInteger(a) || !Number.isInteger(b) || b < a) return undefined;
    if (part.first === part.last) {
      out.push(part.first);
    } else if (b - a < longest) {
      out.push(...Array.from({ length: b - a + 1 }, (_, i) => String(a + i)));
    } else return undefined;
  }
  return out;
}

const PAGE_TERMS = ["page", "folio", "chapter", "paragraph", "section", "line"];
const UNEXPRESSIBLE_PLACE_TERMS = new Set(["figure", "verse", "table", "col"]);

function pagesListable(value: string, end: unknown, held: Set<string>): boolean {
  for (const part of locatorParts(value, end)) {
    const [first, last] = [numberOf(part.first), numberOf(part.last)];
    if (part.first === part.last) {
      if (!first && !held.has(part.first.toLowerCase())) return false;
    } else if (!first || !last || first.style !== last.style || last.value < first.value || last.value - first.value >= 100) return false;
  }
  return true;
}

export function locatorPlaceComparable(views: TextView[], locator: JsonObject): boolean {
  const term = String(locator.label);
  if (UNEXPRESSIBLE_PLACE_TERMS.has(term)) return false;
  if (!PAGE_TERMS.includes(term)) return false;
  if (term === "section") return true;
  if (term === "page" || term === "folio") {
    const held = new Set(views.flatMap((v) => (v.paged ? v.parts : [])).map((p) => p.label?.toLowerCase()).filter((l): l is string => l !== undefined));
    return pagesListable(String(locator.value), locator.end, held);
  }
  return citedLabels(locator) !== undefined;
}

export function occurrencesFromAnchors(texts: SourceTexts, passage: JsonObject): Occurrence[] {
  const now = textAt(texts, passage);
  if (now.state !== "ok") return [];
  const { view } = now;
  const spans = new Map<StreamName, { start: number; end: number }>();
  for (const a of anchorsOf(passage)) {
    const stream = a.stream as StreamName;
    const span = view.streams[stream].spans.find((s) => s.index === a.index);
    const part = view.part(a.index);
    if (!span || !part) continue;
    const piece = part.streams[stream];
    const start = span.start + unitAt(piece, a.start);
    const end = span.start + unitAt(piece, a.end);
    const held = spans.get(stream);
    spans.set(stream, held ? { start: Math.min(held.start, start), end: Math.max(held.end, end) } : { start, end });
  }
  return [...spans].map(([stream, { start, end }]) => ({ view, stream, start, end }));
}

export function placeJudge(views: TextView[], locator: JsonObject): ((o: Occurrence) => Where) | undefined {
  const term = String(locator.label);
  if (!PAGE_TERMS.includes(term)) return undefined;
  const places = term === "section" && sectionedViews(views).length > 0 ? citedPlaces(locator) : undefined;
  const named = term === "section" ? places && [] : citedLabels(locator);
  return named ? (o) => whereIs(o, term, named, places ?? []) : undefined;
}

const pageQuotations = (corpus: Corpus): QuotedUse[] =>
  cited(corpus).quoted.filter(({ use }) => PAGE_TERMS.includes(String(use.locator?.label)));

export function quotePageResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const quoted = pageQuotations(corpus).filter(({ use }) => use.matches.length === 1);
  return groupedByKey(quoted, ({ use }) => idOf(use.matches[0]!)!, ({ use, text, locus, keptHyphens }): Result[] => {
    const { key, matches } = use;
    const source = idOf(matches[0]!)!;
    const locator = use.locator!;
    const { views } = texts.of(source);
    const judge = placeJudge(views, locator);
    const found = occurrences(views, text, keptHyphens);
    if (locator.label === "line" && !texts.of(source).views.some((v) => v.firstLine !== undefined)) return [];
    if (!judge || found.length === 0) return [];
    const judged = found.map((o) => ({ o, where: judge(o) }));
    const best = (["covered", "partly", "elsewhere", "unknown"] as const).find((w) => judged.some((j) => j.where === w))!;
    const shown = judged.filter((j) => j.where === best).slice(0, 5);
    const outcome = best === "covered" ? "pass" : best === "unknown" ? "unverifiable" : "fail";
    const reason = best === "partly" ? "partly_on_page" : best === "elsewhere" ? "wrong_page" : best === "unknown" ? "place_unknown" : undefined;
    return [result({
      check: "quote.page", outcome, ...(reason ? { reason } : {}), subject: use.subject, locus: `${locus}#page`, keyedFrom: [text], source,
      evidence: [
        ...use.where, meta("key", key ?? String(matches[0]!.data!.citation_key ?? source)),
        ...(use.written ? [{ name: "cited_text", class: "manuscript" as const, value: text }] : []),
        { name: "locator", class: "manuscript", value: `${String(locator.label)} ${String(locator.value)}` },
        ...shown.flatMap((j) => place(j.o, j.o.start, j.o.end).slice(0, 3)),
      ],
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}),
    })];
  }).flat();
}
