// The coverage review (FR-18; SD-004 BR-409): the searches and decisions that
// were logged, grouped by the language, period and region they were recorded
// with. A value that is not recorded counts as unknown and is never worked out
// from anything else. It covers what was logged and says nothing of the
// literature.
import { type Corpus, idOf, isObject, type JsonObject } from "@stemma/records";
import { activeRecords } from "./corpus-index.ts";
import { bibValue, compareLimits, type LimitReport } from "./research-record.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const stampAt = (value: unknown): string => (isObject(value) && typeof value.at === "string" ? value.at : "");
const stampBy = (value: unknown): string => (isObject(value) && isObject(value.by) ? `${String(value.by.kind)}:${String(value.by.name)}` : "");

export interface Standing { admitted: number; rejected: number; undecided: number }

export interface LoggedSearch extends LimitReport {
  search: string;
  performed: string;
  by: string;
  scope: string;
  query: string;
  run_by?: string;
  tool?: string;
  limits?: string;
  bounds?: JsonObject;
  locations: { name: string; status: string }[];
  candidates: string[];
  standing: Standing;
  languages: string[];
  periods: string[];
  regions: string[];
}

export interface LoggedDecision { decision: string; source: string; outcome: string; decided: string; by: string; search?: string; reason?: string }

/** One value and the searches recorded with it. `unknown` is the searches recorded with none. */
export interface Group { values: { value: string; searches: string[] }[]; unknown: string[] }

export interface CoverageReport {
  searches: LoggedSearch[];
  decisions: LoggedDecision[];
  /** Searches outside the project only: a search of the project's own sources widens no coverage. */
  by: { language: Group; period: Group; region: Group };
  /** Searches whose every recorded location failed or was not run, which are in no group. */
  nowhere: string[];
  /** The works those searches found, by the language each source record states. */
  candidates_by_language: (Standing & { value: string; sources: number })[];
  candidates_unknown_language: Standing & { sources: number };
  statements: string[];
}

const standingOf = (ids: string[], sourceOf: (id: string) => JsonObject | undefined): Standing => {
  const out = { admitted: 0, rejected: 0, undecided: 0 };
  for (const id of ids) {
    const admission = sourceOf(id)?.admission;
    out[admission === "admitted" ? "admitted" : admission === "rejected" ? "rejected" : "undecided"]++;
  }
  return out;
};

function group(searches: LoggedSearch[], of: (search: LoggedSearch) => string[]): Group {
  const values = new Map<string, string[]>();
  const unknown: string[] = [];
  for (const search of searches) {
    const held = of(search);
    if (held.length === 0) unknown.push(search.search);
    for (const value of held) values.set(value, [...(values.get(value) ?? []), search.search]);
  }
  return { values: [...values].sort(([a], [b]) => (a < b ? -1 : 1)).map(([value, ids]) => ({ value, searches: ids })), unknown };
}

export function researchCoverage(corpus: Corpus): CoverageReport {
  const sourceOf = (id: string) => {
    const data = corpus.byId.get(id)?.data;
    return data?.kind === "source" ? data : undefined;
  };
  const order = <T>(items: T[], at: (item: T) => string, id: (item: T) => string): T[] =>
    items.sort((a, b) => (Date.parse(at(a)) || 0) - (Date.parse(at(b)) || 0) || (id(a) < id(b) ? -1 : 1));
  const searches = order(activeRecords(corpus, "search").map((file): LoggedSearch => {
    const data = file.data!;
    const candidates = strings(data.candidates);
    return {
      search: idOf(file)!, performed: stampAt(data.performed), by: stampBy(data.performed), scope: String(data.scope), query: String(data.query),
      ...(typeof data.run_by === "string" ? { run_by: data.run_by } : {}), ...(typeof data.tool === "string" ? { tool: data.tool } : {}),
      ...(typeof data.limits === "string" ? { limits: data.limits } : {}), ...(isObject(data.bounds) ? { bounds: data.bounds } : {}),
      locations: list(data.locations).map((l) => ({ name: String(l.name), status: String(l.status) })),
      candidates, standing: standingOf(candidates, sourceOf),
      languages: strings(data.languages), periods: strings(data.periods), regions: strings(data.regions),
      ...compareLimits(data, sourceOf),
    };
  }), (s) => s.performed, (s) => s.search);
  const decisions = order(activeRecords(corpus, "decision").map((file): LoggedDecision => {
    const data = file.data!;
    return {
      decision: idOf(file)!, source: String(data.source), outcome: String(data.outcome), decided: stampAt(data.decided), by: stampBy(data.decided),
      ...(typeof data.search === "string" ? { search: data.search } : {}), ...(typeof data.reason === "string" ? { reason: data.reason } : {}),
    };
  }), (d) => d.decided, (d) => d.decision);
  const outside = searches.filter((s) => s.scope === "external");
  const ran = outside.filter((s) => s.locations.length === 0 || s.locations.some((l) => l.status === "searched"));
  const languages = new Map<string, string[]>();
  const unknown: string[] = [];
  for (const id of new Set(outside.flatMap((s) => s.candidates))) {
    const source = sourceOf(id);
    const language = source ? bibValue(source, "language") : undefined;
    if (language === undefined) unknown.push(id);
    else languages.set(language, [...(languages.get(language) ?? []), id]);
  }
  const statements = searches.length === 0 && decisions.length === 0
    ? ["Nothing is logged: no search and no decision is recorded. This says nothing about what has or has not been searched, or about the literature."]
    : [
      "This covers the searches and decisions that were logged, and nothing else. A search made outside Stemma, or not recorded, is not here.",
      "The values are those recorded, as written. None is worked out from anything else; what has no value is counted as unknown.",
      "It does not say whether the coverage is enough. A language, period or region that appears nowhere here may still have been searched.",
    ];
  return {
    searches, decisions,
    by: { language: group(ran, (s) => s.languages), period: group(ran, (s) => s.periods), region: group(ran, (s) => s.regions) },
    nowhere: outside.filter((s) => !ran.includes(s)).map((s) => s.search),
    candidates_by_language: [...languages].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([value, ids]) => ({ value, sources: ids.length, ...standingOf(ids, sourceOf) })),
    candidates_unknown_language: { sources: unknown.length, ...standingOf(unknown, sourceOf) },
    statements,
  };
}
