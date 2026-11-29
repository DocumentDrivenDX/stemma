// Searching the project's own sources first (FR-19; SD-004 BR-407 and BR-408;
// CONTRACT-002 B8). The match is literal, over the stored text, with no model
// and no network. What was not found is said only of the text that was
// searched: the report names every source it could not search, or could not
// search reliably, with the reason.
import { canonical, citationKeys, type Corpus, isObject, isRetired, type JsonObject, KINDS, RECORD_SCHEMA, recordPath } from "@stemma/records";
import { assertValid, type RecordWrite } from "./capture.ts";
import { activeRecords } from "./corpus-index.ts";
import { SourceTexts } from "./matching/texts.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { type FoundPassage, searchPassages } from "./passages.ts";

/** The most places listed for one query in one source. `total` counts them all. */
export const CORPUS_PLACES = 5;

export const CORPUS_METHOD =
  "Each query was looked for as written, in the stored text of each source (the main text and the notes), ignoring the case of letters and also inside longer words. " +
  "Paraphrases, other spellings, other languages, pictures, and site furniture or running heads are not searched.";

export interface SearchedSource { source: string; key?: string; title?: string; admission: string }
export interface ScopedSource extends SearchedSource { reasons: string[] }

export interface CorpusHit extends SearchedSource {
  total: number;
  /** Whether this source is also listed as not reliably searched. */
  reliable: boolean;
  places: Pick<FoundPassage, "text" | "address" | "match" | "places" | "locator" | "link">[];
}

export interface CorpusReport {
  method: string;
  queries: { query: string; found: boolean; sources: CorpusHit[] }[];
  /** Searched, with nothing known to keep a word of theirs from being found. */
  searched: SearchedSource[];
  /** Searched, but what they do not seem to hold is not reported as absent from them. */
  not_reliably_searched: ScopedSource[];
  not_searched: ScopedSource[];
  /** How many sources whose text was searched hold converted text whose quality no one has assessed. */
  unassessed: number;
  /** What may be said about what was not found, never about work outside the project. */
  statements: string[];
}

const titleOf = (data: JsonObject): string | undefined => (isObject(data.title) && typeof data.title.value === "string" ? data.title.value : undefined);

function named(data: JsonObject): SearchedSource {
  const key = citationKeys(data)[0];
  const title = titleOf(data);
  return { source: String(data.id), ...(key ? { key } : {}), ...(title ? { title } : {}), admission: String(data.admission) };
}

const count = (n: number): string => `${n} source${n === 1 ? "" : "s"}`;

export function searchCorpus(corpus: Corpus, queries: string[]): CorpusReport {
  const wanted = queries.map((q) => q.trim());
  if (wanted.length === 0 || wanted.some((q) => q === "")) throw new InvalidInput("A query is empty.");
  const texts = new SourceTexts(corpus);
  const searched: SearchedSource[] = [];
  const weak: ScopedSource[] = [];
  const unsearched: ScopedSource[] = [];
  let unassessed = 0;
  const withText: { source: SearchedSource; reliable: boolean }[] = [];
  const sources = activeRecords(corpus, "source").map((f) => f.data!).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
  for (const data of sources) {
    const source = named(data);
    const skip = (reason: string) => unsearched.push({ ...source, reasons: [reason] });
    if (data.admission === "rejected") {
      skip("the author's recorded decision rejects it");
      continue;
    }
    const ids = texts.idsOf(source.source);
    const { views, unusable } = texts.of(source.source);
    if (ids.length === 0) {
      skip(activeRecords(corpus, "upstream").some((u) => u.data!.source === source.source)
        ? "its original is recorded and it has no source file: no text was made from it" : "it has no source file");
      continue;
    }
    if (views.length === 0) {
      skip(texts.notHeld(ids) ? "its text is not held in this copy of the project" : "its source files are damaged or their text is not held here");
      continue;
    }
    const reasons: string[] = [];
    if (unusable > 0) reasons.push(`${unusable} of its source files are damaged or not held here, and were not searched`);
    if (views.every((v) => v.level === "poor")) reasons.push("the quality of its text is recorded as poor");
    else if (views.some((v) => v.level === "poor")) reasons.push("the quality of one of its texts is recorded as poor");
    for (const view of views) {
      const manifest = view.loaded.manifest.data!;
      if (manifest.coverage === "partial") {
        reasons.push(`a source file covers only part of the original${typeof manifest.coverage_note === "string" ? ` (${manifest.coverage_note})` : ""}`);
      }
    }
    if (views.some((v) => v.level === "unassessed")) unassessed++;
    if (reasons.length > 0) weak.push({ ...source, reasons });
    else searched.push(source);
    withText.push({ source, reliable: reasons.length === 0 });
  }
  const found = wanted.map((query) => {
    const hits = withText.flatMap(({ source, reliable }): CorpusHit[] => {
      const { found: places, total } = searchPassages(corpus, source.source, query, CORPUS_PLACES, texts);
      // Where a source's words stand, not the words: `excerpt` reads them, within its limits.
      return total === 0 ? [] : [{ ...source, total, reliable, places: places.map(({ exact: _e, quotation: _q, ...place }) => place) }];
    });
    return { query, found: hits.length > 0, sources: hits };
  });
  return {
    method: CORPUS_METHOD, queries: found, searched, not_reliably_searched: weak, not_searched: unsearched, unassessed,
    statements: statementsOf(found, { searched: searched.length, weak: weak.length, unsearched: unsearched.length, unassessed }),
  };
}

function statementsOf(queries: CorpusReport["queries"], n: { searched: number; weak: number; unsearched: number; unassessed: number }): string[] {
  if (n.searched + n.weak === 0) {
    return [`No source's text was searched, so nothing is said about what the project's sources do or do not hold.${n.unsearched > 0 ? ` ${count(n.unsearched)} could not be searched.` : " The project has no source in effect."}`];
  }
  const out = queries.filter((q) => !q.found).map((q) => (n.searched === 0
    ? `"${q.query}" was not found, but no source's text could be searched reliably, so it is not reported as absent from any of them.`
    : `"${q.query}" was not found in the ${count(n.searched)} searched. That is about this literal search of their stored text only.`));
  if (n.weak > 0) out.push(`${count(n.weak)} could not be searched reliably: what was not found in them is not reported as absent from them.`);
  if (n.unsearched > 0) out.push(`${count(n.unsearched)} ${n.unsearched === 1 ? "was" : "were"} not searched.`);
  if (n.unassessed > 0) out.push(`No one has assessed the quality of the converted text of ${count(n.unassessed)} searched; a word that conversion got wrong is not found.`);
  out.push("None of this says anything about work outside this project, or that no such literature or evidence exists.");
  return out;
}

/** The `search` record a corpus search is saved as: what was asked, where, and what the scope was. */
export function planCorpusSearchRecord(report: CorpusReport, request: { actor: Actor; now: Date; token: () => string; tool: string }): RecordWrite {
  report.queries.forEach((q, i) => refuseUnsafe(q.query, `query ${i + 1}`));
  const stamp = { at: stampTime(request.now), by: { ...request.actor } };
  const id = `${KINDS.search!.prefix}${request.token()}`;
  const locations = [
    ...[...report.searched, ...report.not_reliably_searched].map((s) => ({ name: s.source, status: "searched" })),
    ...report.not_searched.map((s) => ({ name: s.source, status: "not_run" })),
  ];
  const gaps = [
    ...report.statements,
    ...report.not_reliably_searched.map((s) => `Not reliably searched: ${s.source}: ${s.reasons.join("; ")}.`),
    ...report.not_searched.map((s) => `Not searched: ${s.source}: ${s.reasons.join("; ")}.`),
  ].join("\n");
  const text = canonical({
    schema: RECORD_SCHEMA, id, kind: "search", created: stamp, scope: "corpus", run_by: "command", tool: request.tool,
    query: report.queries.map((q) => q.query).join(" | "), performed: stamp, gaps, ...(locations.length > 0 ? { locations } : {}),
  });
  assertValid("Search", "search", text);
  return { id, path: recordPath("search", id), text };
}

/** Whether a record in effect is a search of the corpus. */
export const isCorpusSearch = (data: JsonObject): boolean => data.kind === "search" && data.scope === "corpus" && !isRetired(data);
