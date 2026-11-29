// A search and what it found (FR-16 to FR-18; SD-004; CONTRACT-001 G,
// "Searches"; CONTRACT-002 B8). Stemma calls no search service: whoever searched
// reports the query, the limits, where was searched and what came back, and this
// code records it. A result becomes a `source` the author has not decided on,
// beside the `search` record that says where it was found. Everything in a result
// is data: this makes only candidate sources and one search record, and never an
// admission, a change to a limit, or a change to a record that exists.
import {
  canonical, citationKeys, type Corpus, idOf, isObject, isRecordId, isRetired, isSiteName, type Json, type JsonObject,
  JsonUnreadable, KINDS, normalizeSentence, parseJson, type Problem, RECORD_SCHEMA, recordPath, validateRecord,
} from "@stemma/records";
import type { FileWrite } from "./capture.ts";
import { activeRecords } from "./corpus-index.ts";
import { findSource } from "./enrich.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { isCorpusSearch } from "./corpus-search.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** The most candidates one search records, so that a runaway result list is not written out as records. */
export const SEARCH_CANDIDATES = 200;

const SEARCH_KEYS = ["query", "tool", "limits", "bounds", "languages", "periods", "regions", "performed_at", "locations", "gaps", "candidates"];
const CANDIDATE_KEYS = ["source", "location", "record", "supplied_fields", "distinct"];
/** What a search result may say of a work. Nothing here can set admission, rights, relations or a review. */
const RECORD_KEYS = ["type", "citation_key", "title", "contributions", "issued", "dates", "bib", "identifiers", "locator_label"];

/** Identifiers that name one work. An ISBN or ISSN is shared by chapters or issues, so it is left to the likeness rule. */
const ONE_WORK = ["doi", "arxiv", "pmid", "pmcid", "ia"];

export type Likeness = "same" | "possible" | "different";

export interface ResearchRecordRequest {
  input: string;
  actor: Actor;
  now: Date;
  token: () => string;
  corpus: Corpus;
  /** Whether two source records describe one work, by title, authors and year (`compareWorks`, which takeover uses). */
  likeness: (a: JsonObject, b: JsonObject) => Likeness;
}

export interface RecordedCandidate {
  source: string;
  /** Whether this search added the source record. Otherwise the result matched one that was there. */
  added: boolean;
  admission: string;
  key?: string;
  title?: string;
  locations: string[];
  /** Why the result was taken for a source already held, and any others it also matched. */
  matched?: { by: string; also: string[] }[];
  /** Sources a new candidate is like, without being taken for them. */
  near?: { source: string; by: string }[];
  /** Details the result gave that differ from the source's record. The record was not changed. */
  differs: { field: string; recorded: string; offered: string }[];
}

export interface LimitReport {
  /** What was recorded as found, or searched, outside a limit. */
  outside: string[];
  /** What no limit could be compared with, and why. */
  not_compared: string[];
}

export interface ResearchRecordPlan extends LimitReport {
  search: string;
  candidates: RecordedCandidate[];
  notes: string[];
  files: FileWrite[];
}

// ---------- limits ----------

/** The host of a web address or of a bare site name; nothing for a name that is neither, such as "the library catalogue". */
export function hostOf(value: string): string | undefined {
  const text = value.trim();
  if (!/^https?:\/\//i.test(text) && !isSiteName(text)) return undefined;
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/\.$/, "") || undefined;
  } catch {
    return undefined;
  }
}

const within = (host: string, site: string): boolean => {
  const named = hostOf(site) ?? site.toLowerCase();
  return host === named || host.endsWith(`.${named}`);
};

const languageOf = (value: string): string | undefined => /^([A-Za-z]{2,3})(?:[-_].*)?$/.exec(value.trim())?.[1]?.toLowerCase();

export const bibValue = (source: JsonObject, name: string): string | undefined => {
  const value = list(source.bib).find((f) => f.name === name)?.value;
  return isObject(value) && typeof value.value === "string" && value.value !== "" ? value.value : undefined;
};

const yearOf = (source: JsonObject): string | undefined =>
  (isObject(source.issued) ? /^(\d{4})(?!\d)/.exec(String(source.issued.edtf ?? ""))?.[1] : undefined);

const titleOf = (source: JsonObject): string | undefined => (isObject(source.title) && typeof source.title.value === "string" ? source.title.value : undefined);

/**
 * Compares what a search records with the limits it records. It reads only what
 * the records say: it cannot know where else was searched, so a search with
 * nothing outside its limits is not shown to have stayed inside them. Candidates
 * are compared with their source records as these are now.
 */
export function compareLimits(search: JsonObject, sourceOf: (id: string) => JsonObject | undefined): LimitReport {
  const outside = new Set<string>();
  const uncompared = new Set<string>();
  const { bounds } = search;
  if (!isObject(bounds)) return { outside: [], not_compared: [] };
  const sites = strings(bounds.sites);
  const excluded = strings(bounds.excluded_sites);
  if (sites.length + excluded.length > 0) {
    const places = [
      ...list(search.locations).filter((l) => l.status !== "not_run").map((l) => ({ what: l.status === "failed" ? "tried" : "searched", value: String(l.name) })),
      ...list(search.candidate_origins).map((o) => ({ what: `where ${String(o.source)} was found`, value: String(o.location) })),
    ];
    for (const { what, value } of places) {
      const host = hostOf(value);
      if (host === undefined) uncompared.add(`${what}: "${value}" is not a web address, so it was not compared with the site limit.`);
      else if (excluded.some((site) => within(host, site))) outside.add(`${what}: ${value} is on an excluded site.`);
      else if (sites.length > 0 && !sites.some((site) => within(host, site))) outside.add(`${what}: ${value} is on none of the sites the search was limited to.`);
    }
  }
  const from = typeof bounds.from === "string" ? bounds.from.slice(0, 4) : undefined;
  const to = typeof bounds.to === "string" ? bounds.to.slice(0, 4) : undefined;
  const languages = strings(bounds.languages);
  const types = strings(bounds.source_types);
  for (const id of strings(search.candidates)) {
    const source = sourceOf(id);
    if (!source) {
      if (from || to || languages.length > 0 || types.length > 0) uncompared.add(`${id}: its source record cannot be read, so it was not compared.`);
      continue;
    }
    if (from !== undefined || to !== undefined) {
      const year = yearOf(source);
      if (year === undefined) uncompared.add(`${id}: its record states no year, so it was not compared with the date limit.`);
      else if ((from !== undefined && year < from) || (to !== undefined && year > to)) {
        outside.add(`${id}: its year, ${year}, is outside the date limit, ${from ?? "any"} to ${to ?? "any"}. Dates are compared by year.`);
      }
    }
    if (languages.length > 0) {
      const stated = bibValue(source, "language");
      const code = stated === undefined ? undefined : languageOf(stated);
      const allowed = languages.map(languageOf);
      if (code === undefined || allowed.some((a) => a === undefined)) {
        uncompared.add(`${id}: ${stated === undefined ? "its record states no language" : "its language and the limit are not both written as language codes"}, so it was not compared with the language limit.`);
      } else if (!allowed.includes(code)) outside.add(`${id}: its language, ${stated}, is not one the search was limited to.`);
    }
    if (types.length > 0 && !types.includes(String(source.type))) outside.add(`${id}: its type, ${String(source.type)}, is not one the search was limited to.`);
  }
  return { outside: [...outside], not_compared: [...uncompared] };
}

// ---------- recording ----------

const only = (value: JsonObject, keys: string[], what: string): void => {
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) throw new InvalidInput(`${what} has no field \`${extra}\`. It takes ${keys.join(", ")}.`);
};

const textList = (value: Json | undefined, what: string): string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || v.trim() === "")) throw new InvalidInput(`${what} is a list of text values.`);
  return value.length === 0 ? undefined : [...new Set(value as string[])];
};

const optionalText = (value: Json | undefined, what: string): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") throw new InvalidInput(`\`${what}\` is text.`);
  return value;
};

/** What in the input says where something is: there, any whole value that is a path is refused too. */
function refuseUnsafePlaces(input: JsonObject): void {
  list(input.locations).forEach((l, i) => refuseUnsafe(l.name, `locations/${i}/name`, true));
  list(input.candidates).forEach((candidate, i) => {
    const what = `candidates/${i}`;
    refuseUnsafe(candidate.location, `${what}/location`, true);
    if (!isObject(candidate.record)) return;
    list(candidate.record.identifiers).forEach((id, n) => refuseUnsafe(id.value, `${what}/record/identifiers/${n}/value`, true));
    list(candidate.record.bib).forEach((field, n) => {
      if (String(field.name).toLowerCase() === "url" && isObject(field.value)) refuseUnsafe(field.value.value, `${what}/record/bib/${n}/value`, true);
    });
  });
}

function parse(input: string): JsonObject {
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const forbidden = parsed.forbidden[0];
  if (forbidden) throw new InvalidInput(`Writing it would change a value: ${PROBLEMS[forbidden.problem]}. Leave an unknown field out.`);
  if (!isObject(parsed.value)) throw new InvalidInput("The input must be one JSON object.");
  return parsed.value;
}

/** What the result's location is said to have given of a work, field by field. */
const fieldsOf = (record: JsonObject): string[] => Object.keys(record).filter((k) => k !== "citation_key" && k !== "type")
  .flatMap((k) => (k === "bib" ? list(record.bib).map((f) => `bib.${String(f.name)}`) : [k])).sort();

const sameWords = (a: string | undefined, b: string | undefined): boolean =>
  (a === undefined ? "" : normalizeSentence(a).toLowerCase()) === (b === undefined ? "" : normalizeSentence(b).toLowerCase());

/**
 * How a result is like a source that is already there, or nothing. With `merge`
 * it is taken for that source. Without it, it is only near: a likeness that is
 * no more than possible, or a shared address where the title or version differs,
 * which two versions of one page do.
 */
function matchOf(offered: JsonObject, held: JsonObject, likeness: ResearchRecordRequest["likeness"]): { by: string; merge: boolean } | undefined {
  const like = likeness(offered, held);
  if (like === "same") return { by: "the same work by its identifier, or by its title, authors and year", merge: true };
  const possible = { by: "possibly the same work: its title, authors and year agree, and something else may not", merge: false };
  const identifiers = (record: JsonObject) => list(record.identifiers)
    .filter((i) => ONE_WORK.includes(String(i.scheme).toLowerCase()))
    .map((i) => `${String(i.scheme).toLowerCase()}:${String(i.value).trim().toLowerCase()}`);
  const theirs = identifiers(held);
  // Two DOIs that differ are two works, whatever else they share.
  const doi = (all: string[]) => all.filter((i) => i.startsWith("doi:"));
  if (doi(theirs).length > 0 && doi(identifiers(offered)).length > 0 && !doi(identifiers(offered)).some((i) => theirs.includes(i))) {
    return like === "possible" ? possible : undefined;
  }
  const shared = identifiers(offered).find((i) => theirs.includes(i));
  // A shared DOI does not settle what the comparison found only possible: a book's DOI is copied onto its chapters.
  if (shared !== undefined && !(like === "possible" && shared.startsWith("doi:"))) return { by: `the same identifier, ${shared}`, merge: true };
  if (like === "possible") return possible;
  const address = bibValue(offered, "URL");
  if (address === undefined || address !== bibValue(held, "URL")) return undefined;
  const titled = titleOf(offered) !== undefined && sameWords(titleOf(offered), titleOf(held));
  return titled && sameWords(bibValue(offered, "version"), bibValue(held, "version"))
    ? { by: "the same address, with the same title and version", merge: true }
    : { by: "both records give the same address, and their title or version differs or is not stated", merge: false };
}

function disagreements(offered: JsonObject, held: JsonObject): RecordedCandidate["differs"] {
  const pairs: [string, string | undefined, string | undefined][] = [
    ["title", titleOf(held), titleOf(offered)], ["year", yearOf(held), yearOf(offered)],
    ["type", typeof held.type === "string" ? held.type : undefined, typeof offered.type === "string" ? offered.type : undefined],
  ];
  return pairs.flatMap(([field, recorded, given]) => (recorded !== undefined && given !== undefined && recorded !== given ? [{ field, recorded, offered: given }] : []));
}

const withoutCase = (key: string): string => key.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function planResearchRecord(request: ResearchRecordRequest): ResearchRecordPlan {
  const { corpus, actor, now, token } = request;
  const input = parse(request.input);
  only(input, SEARCH_KEYS, "A search");
  // A project may be public: no text of a search or of its results saves a local path or a secret.
  refuseUnsafePlaces(input);
  for (const [name, value] of Object.entries(input)) refuseUnsafe(value, name);
  const query = optionalText(input.query, "query");
  if (query === undefined) throw new InvalidInput("A search needs `query`: what was searched for.");
  const stamp = { at: stampTime(now), by: { ...actor } as unknown as JsonObject };
  const performedAt = optionalText(input.performed_at, "performed_at");
  const notes: string[] = [];

  let locations: JsonObject[] | undefined;
  if (input.locations !== undefined) {
    if (!Array.isArray(input.locations) || input.locations.some((l) => !isObject(l))) throw new InvalidInput('`locations` is a list of {"name": "…", "status": "searched" | "failed" | "not_run"}.');
    locations = (input.locations as JsonObject[]).map((l, i) => {
      only(l, ["name", "status"], `locations/${i}`);
      return l;
    });
  }
  let bounds: JsonObject | undefined;
  if (input.bounds !== undefined) {
    if (!isObject(input.bounds)) throw new InvalidInput("`bounds` is an object: sites, excluded_sites, from, to, languages, source_types.");
    only(input.bounds, ["sites", "excluded_sites", "from", "to", "languages", "source_types"], "`bounds`");
    bounds = Object.keys(input.bounds).length > 0 ? input.bounds : undefined;
  }
  const limits = optionalText(input.limits, "limits");

  if (input.candidates !== undefined && (!Array.isArray(input.candidates) || input.candidates.some((c) => !isObject(c)))) {
    throw new InvalidInput("`candidates` is a list of objects, one for each result.");
  }
  const items = list(input.candidates);
  if (items.length > SEARCH_CANDIDATES) throw new InvalidInput(`One search records at most ${SEARCH_CANDIDATES} candidates. Record the ones worth the author's attention, and say what was left out in \`gaps\`.`);

  const sources = activeRecords(corpus, "source").map((f) => f.data!);
  const added: { data: JsonObject; path: string; text: string }[] = [];
  const found = new Map<string, RecordedCandidate>();
  const origins: JsonObject[] = [];
  const heldKeys = new Map<string, string>();
  for (const file of corpus.records) {
    if (file.state === "ok" && file.data?.kind === "source") for (const key of citationKeys(file.data)) heldKeys.set(withoutCase(key), String(idOf(file)));
  }

  const candidate = (data: JsonObject, isNew: boolean): RecordedCandidate => {
    const id = String(data.id);
    let entry = found.get(id);
    if (!entry) {
      const key = citationKeys(data)[0];
      const title = titleOf(data);
      found.set(id, entry = { source: id, added: isNew, admission: String(data.admission), ...(key ? { key } : {}), ...(title ? { title } : {}), locations: [], differs: [] });
    }
    return entry;
  };

  items.forEach((item, i) => {
    const what = `candidates/${i}`;
    only(item, CANDIDATE_KEYS, what);
    const places = typeof item.location === "string" ? [item.location] : textList(item.location, `${what}/location`) ?? [];
    if (places.length === 0 || places.some((p) => p.trim() === "")) throw new InvalidInput(`${what} needs \`location\`: where this result was found, one address or catalogue name, or a list of them.`);
    if ((item.source === undefined) === (item.record === undefined)) throw new InvalidInput(`${what} gives either \`source\`, an ID or citation key the project holds, or \`record\`, what the result says of the work.`);
    if (item.distinct !== undefined && typeof item.distinct !== "boolean") throw new InvalidInput(`${what}/distinct is true or false.`);
    const stated = textList(item.supplied_fields, `${what}/supplied_fields`);

    let entry: RecordedCandidate;
    let supplied = stated;
    if (item.source !== undefined) {
      if (typeof item.source !== "string") throw new InvalidInput(`${what}/source is an ID or citation key.`);
      const file = findSource(corpus, item.source);
      if (isRetired(file.data!)) throw new InvalidInput(`${what}: the source ${item.source} is retired.`);
      entry = candidate(file.data!, false);
    } else {
      if (!isObject(item.record)) throw new InvalidInput(`${what}/record is an object.`);
      const offered = item.record;
      only(offered, RECORD_KEYS, `${what}/record`);
      // A link ID is bookkeeping, so one is given where the result's entry has none.
      const contributions = Array.isArray(offered.contributions)
        ? offered.contributions.map((c, n) => (isObject(c) && c.lid === undefined ? { lid: `a${n + 1}`, ...c } : c)) : offered.contributions;
      const described: JsonObject = { ...offered, ...(contributions === undefined ? {} : { contributions }) };
      const can = [...new Set([...Object.keys(offered).filter((k) => k !== "citation_key"), ...list(offered.bib).map((f) => `bib.${String(f.name)}`)])];
      const unknown = stated?.find((name) => !can.includes(name));
      if (unknown !== undefined) throw new InvalidInput(`${what}/supplied_fields names ${unknown}, which the record does not give.`);
      supplied = stated ?? fieldsOf(offered);
      const alike = item.distinct === true ? [] : [...sources, ...added.map((a) => a.data)].flatMap((held) => {
        const found = matchOf(described, held, request.likeness);
        return found === undefined ? [] : [{ held, ...found }];
      });
      // Only a match that says the works are one is taken for the source held. A near one is named beside a new candidate.
      const matches = alike.filter((m) => m.merge);
      const match = matches[0];
      if (match) {
        entry = candidate(match.held, added.some((a) => a.data === match.held));
        // Two results of one new work in one search are two places it was found, which is nothing to settle.
        if (!entry.added) (entry.matched ??= []).push({ by: match.by, also: alike.filter((m) => m !== match).map((m) => String(m.held.id)) });
        for (const d of disagreements(described, match.held)) {
          if (!entry.differs.some((e) => e.field === d.field && e.offered === d.offered)) entry.differs.push(d);
        }
      } else {
        const id = `${KINDS.source!.prefix}${token()}`;
        const data: JsonObject = {
          ...described, schema: RECORD_SCHEMA, id, kind: "source", created: stamp, admission: "candidate",
          intake: described.title === undefined ? "raw" : "parsed",
        };
        const text = canonical(data);
        const path = recordPath("source", id);
        const { problems, references } = validateRecord(parseJson(text).value, path);
        const broken: Problem[] = problems.filter((p) => p.reason === "record_invalid" || p.reason === "record_misplaced" || p.reason === "unknown_field");
        if (broken.length > 0) throw new InvalidInput(`${what}/record does not make a valid source record (${broken.map((p) => `${p.code} at ${p.field}`).join(", ")}).`);
        const dangling = references.find((r) => !r.allowed.includes(String(corpus.byId.get(r.id)?.data?.kind)));
        if (dangling) throw new InvalidInput(`${what}/record${dangling.field} names ${dangling.id}, which is no record of a kind allowed there. Give a name as printed in \`as_printed\` instead.`);
        if (typeof data.citation_key === "string") {
          const holder = heldKeys.get(withoutCase(data.citation_key));
          if (holder !== undefined) throw new InvalidInput(`${what}: the citation key ${data.citation_key} is held by ${holder}. Choose another.`);
          heldKeys.set(withoutCase(data.citation_key), id);
        }
        added.push({ data, path, text });
        entry = candidate(data, true);
        if (alike.length > 0) entry.near = alike.map((m) => ({ source: String(m.held.id), by: m.by }));
      }
    }
    for (const location of places) {
      if (!entry.locations.includes(location)) entry.locations.push(location);
      const known = origins.find((o) => o.source === entry.source && o.location === location);
      const fields = [...new Set([...strings(known?.supplied_fields), ...(supplied ?? [])])].sort();
      const origin: JsonObject = { source: entry.source, location, ...(fields.length > 0 ? { supplied_fields: fields } : {}) };
      if (known) origins[origins.indexOf(known)] = origin;
      else origins.push(origin);
    }
  });

  const id = `${KINDS.search!.prefix}${token()}`;
  const optional: [string, Json | undefined][] = [
    ["tool", optionalText(input.tool, "tool")], ["limits", limits], ["bounds", bounds], ["locations", locations && locations.length > 0 ? locations : undefined],
    ["languages", textList(input.languages, "`languages`")], ["periods", textList(input.periods, "`periods`")], ["regions", textList(input.regions, "`regions`")],
    ["gaps", optionalText(input.gaps, "gaps")],
    ["candidates", found.size > 0 ? [...found.keys()] : undefined], ["candidate_origins", origins.length > 0 ? origins : undefined],
    // A person's own search says nothing here; a model's or a script's says an agent ran it.
    ["run_by", actor.kind === "person" ? undefined : "agent"],
  ];
  const search: JsonObject = {
    schema: RECORD_SCHEMA, id, kind: "search", created: stamp, scope: "external", query,
    performed: performedAt === undefined ? stamp : { ...stamp, at: performedAt },
  };
  for (const [name, value] of optional) if (value !== undefined) search[name] = value;
  const text = canonical(search);
  const path = recordPath("search", id);
  const checked = validateRecord(parseJson(text).value, path);
  const broken = checked.problems.filter((p) => p.reason === "record_invalid" || p.reason === "unknown_field");
  if (broken.length > 0) throw new InvalidInput(`These values do not make a valid search record (${broken.map((p) => `${p.code} at ${p.field}`).join(", ")}).`);

  if (limits === undefined && bounds === undefined) notes.push("No limits are recorded for this search. That is saved as it is.");
  if (!locations || locations.length === 0) notes.push("No searched locations are recorded, so this record does not say where was searched.");
  const failed = list(locations).filter((l) => l.status !== "searched");
  if (failed.length > 0) notes.push(`${failed.length} location(s) failed or were not run, and are recorded as not searched: ${failed.map((l) => String(l.name)).join(", ")}.`);

  const all = new Map([...sources, ...added.map((a) => a.data)].map((s) => [String(s.id), s]));
  return {
    search: id, candidates: [...found.values()], notes, ...compareLimits(search, (source) => all.get(source)),
    // The sources come first, so that the search never lists one that is not there.
    files: [...added.map(({ path: at, text: written }) => ({ path: at, text: written })), { path, text }],
  };
}

// ---------- the searches that found a source ----------

/** The searches in effect that list a source as a candidate, the first performed first. */
export function searchesListing(corpus: Corpus, source: string): string[] {
  const at = (data: JsonObject) => (isObject(data.performed) ? Date.parse(String(data.performed.at)) || 0 : 0);
  return activeRecords(corpus, "search")
    .filter((f) => !isCorpusSearch(f.data!) && !f.problems.some((p) => p.reason === "record_invalid") && strings(f.data!.candidates).includes(source))
    .sort((a, b) => at(a.data!) - at(b.data!) || (String(idOf(a)) < String(idOf(b)) ? -1 : 1))
    .map((f) => idOf(f)!)
    .filter((id) => isRecordId("search", id));
}
