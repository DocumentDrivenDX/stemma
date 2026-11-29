// The reviewer allow list and the chapter scope (CONTRACT-005 E; FR-46, FR-64).
// A reviewer export holds only the kinds and fields named here: a new kind or
// field is not in it until it is added. Every string kept passes through the
// reviewer scrub. Source text has no field here at all: no passage quotation or
// context, note text, quotation typed in a citation, citing sentence,
// support-record text, saved lookup, manuscript origin, rights note, or the
// words of a note on a finding.
import { type ReviewerScrub, stringsOf } from "@stemma/core";
import { type Corpus, hidesGeometry, idOf, isObject, isRetired, type Json, type JsonObject } from "@stemma/records";

/** `meta` is a name, title, locator, code or ID. `prose` is words that can copy a source. An object lists what of a value is kept. */
export type Allow = "meta" | "prose" | { readonly [field: string]: Allow };

const NAME_PARTS: Allow = { family: "meta", given: "meta", particle: "meta", suffix: "meta", literal: "meta" };
const text = (kind: "meta" | "prose"): Allow => ({ value: kind, lang: "meta", variants: { kind: "meta", value: kind, lang: "meta", scheme: "meta" } });
const DATE: Allow = { edtf: "meta", calendar: "meta", as_printed: "meta", literal: "meta" };
const LOCATOR: Allow = { label: "meta", value: "meta", end: "meta", page_index: "meta" };
const IDENTIFIERS: Allow = { scheme: "meta", value: "meta" };
const REVIEW: Allow = { state: "meta" };

/** The bibliography fields that say where a work was published. Others, an abstract among them, can hold the work's own words. */
export const BIBLIOGRAPHY_FIELDS = new Set([
  "archive", "archive-place", "chapter-number", "collection-number", "collection-title", "container-title", "container-title-short", "edition",
  "event", "event-place", "genre", "issue", "medium", "number", "number-of-pages", "number-of-volumes", "page", "publisher", "publisher-place",
  "title-short", "version", "volume", "volume-title",
]);

export const REVIEWER_ALLOW: Record<string, Allow> = {
  agent: { name: NAME_PARTS, variants: { kind: "meta", value: "meta", lang: "meta" }, identifiers: IDENTIFIERS },
  annotation: { effect: "meta", check: "meta" },
  attestation: { claim: "meta", evidence: "meta", stance: "meta", basis: "prose", review: REVIEW },
  chapter: { title: "meta", order: "meta", matter: "meta" },
  citation: { chapter: "meta", key: "meta", source: "meta", locator: LOCATOR, claims: "meta", passage: "meta", intake: "meta" },
  claim: { text: "prose", role: "meta", confidence: "meta", reason: "prose", chapters: "meta", constructs: "meta", methods: "meta", own: "meta", review: REVIEW },
  construct: {
    label: text("prose"), ownership: "meta", definition: "prose", originators: "meta", origin_source: "meta", origin_passage: "meta", chapters: "meta",
    relations: { lid: "meta", type: "meta", target: "meta" }, review: REVIEW,
  },
  inference: { premises: "meta", conclusion: "meta", relation: "meta", warrant: "prose", review: REVIEW },
  method: { statement: "prose", applies_to: "prose", draws_on: "meta", review: REVIEW },
  note: { type: "meta", source: "meta", passages: "meta", locator: LOCATOR, review: REVIEW },
  passage: { source: "meta", locator: LOCATOR, quoted_from: { source: "meta", locator: LOCATOR } },
  place: { label: "meta", feature_type: "meta", review: REVIEW },
  place_assertion: { subject: "meta", relation: "meta", place: "meta", polarity: "meta", certainty: "meta", evidence: "meta", review: REVIEW },
  place_location: {
    place: "meta", sensitivity: { class: "meta", release: "meta" }, geometry: { type: "meta", positions: { lon: "meta", lat: "meta" } },
    certainty: "meta", period: DATE, evidence: "meta", review: REVIEW,
  },
  place_name: { place: "meta", name: text("meta"), period: DATE, evidence: "meta", review: REVIEW },
  source: {
    citation_key: "meta", type: "meta", subtype: "meta", title: text("meta"),
    contributions: { lid: "meta", role: "meta", agent: "meta", as_printed: NAME_PARTS },
    issued: DATE, dates: { variable: "meta", date: DATE }, bib: { name: "meta", value: text("meta") }, identifiers: IDENTIFIERS,
    relations: { lid: "meta", type: "meta", target: "meta" }, extents: { label: "meta", first: "meta", last: "meta" }, locator_label: "meta",
    intake: "meta", admission: "meta",
  },
  support_record: {
    claim: "meta", passage: "meta", model: "meta", model_version: "meta", prompt_id: "meta", prompt_version: "meta", separate_context: "meta",
    verdict: "meta", problems: "meta",
  },
};

/** A note on one of these points at a coordinate, so a reviewer export holds none. */
const POINTING_CHECKS = new Set(["restricted.leak", "coordinate.stray"]);

/** The fields every record needs for the projection to read it. Neither holds a word of the project. */
const STRUCTURAL = ["schema", "id", "kind"];

function kept(value: Json, allow: Allow, scrub: ReviewerScrub): Json | undefined {
  if (Array.isArray(value)) {
    return value.flatMap((one) => {
      const out = kept(one, allow, scrub);
      return out === undefined ? [] : [out];
    });
  }
  if (typeof allow === "string") {
    if (typeof value === "string") return allow === "prose" ? scrub.prose(value) : scrub.meta(value);
    // A number or true and false, never an object: a field that holds more than it should is left out.
    return typeof value === "number" || typeof value === "boolean" ? value : undefined;
  }
  if (!isObject(value)) return undefined;
  const out: JsonObject = {};
  for (const [name, one] of Object.entries(value)) {
    const inner = Object.hasOwn(allow, name) ? kept(one, (allow as { [field: string]: Allow })[name]!, scrub) : undefined;
    if (inner !== undefined) out[name] = inner;
  }
  return out;
}

/** The record as a reviewer export may hold it, or nothing where it holds none of its kind. */
export function reviewerRecord(data: JsonObject, scrub: ReviewerScrub): JsonObject | undefined {
  const kind = String(data.kind);
  const allow = Object.hasOwn(REVIEWER_ALLOW, kind) ? REVIEWER_ALLOW[kind]! : undefined;
  if (!allow) return undefined;
  if (kind === "annotation" && POINTING_CHECKS.has(String(data.check))) return undefined;
  let input = data;
  // Only the broad area a person chose to release, or nothing: however the mark is spelled.
  if (kind === "place_location" && hidesGeometry(data)) {
    const { geometry: _, ...rest } = data;
    input = rest;
  }
  if (kind === "source" && Array.isArray(input.bib)) {
    input = { ...input, bib: input.bib.filter((b) => isObject(b) && BIBLIOGRAPHY_FIELDS.has(String(b.name).toLowerCase())) };
  }
  const out = kept(input, allow, scrub) as JsonObject;
  for (const name of STRUCTURAL) if (data[name] !== undefined) out[name] = data[name]!;
  return out;
}

/** How many of a record's own fields a reviewer export leaves out. Bookkeeping fields are not counted. */
export function fieldsWithheld(data: JsonObject, out: JsonObject): number {
  const bookkeeping = new Set([...STRUCTURAL, "created", "changed", "review", "retired", "legacy", "x"]);
  return Object.keys(data).filter((name) => !bookkeeping.has(name) && out[name] === undefined).length;
}

/** The strings a reviewer export may take from the records, so that source text is read once for all of them. */
export function reviewerStrings(corpus: Corpus): string[] {
  return corpus.records.flatMap((f) => (f.data && Object.hasOwn(REVIEWER_ALLOW, String(f.data.kind)) ? stringsOf(f.data) : []));
}

/** Catalogue facts, which a reviewer output shows as recorded though a source states them too: titles, names, where it was published. */
export function catalogueWords(corpus: Corpus): string[] {
  return corpus.records.flatMap((f) => {
    const d = f.data;
    if (!d || isRetired(d)) return [];
    if (d.kind === "source") {
      const bib = Array.isArray(d.bib) ? d.bib.filter((b) => isObject(b) && BIBLIOGRAPHY_FIELDS.has(String(b.name).toLowerCase())) : [];
      return stringsOf([d.title ?? null, d.contributions ?? null, bib]);
    }
    if (d.kind === "agent") return stringsOf([d.name ?? null, d.variants ?? null]);
    return d.kind === "chapter" && typeof d.title === "string" ? [d.title] : [];
  });
}

const list = (value: Json | undefined): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const one = (value: Json | undefined): string[] => (typeof value === "string" ? [value] : []);

/**
 * What a chapter's export holds (CONTRACT-005 E): the chapter, its claims,
 * their attestations, inferences, evidence chains, constructs, and places. The
 * chapter's claims are those that name it and those its citations name.
 */
export function chapterScope(corpus: Corpus, chapter: string): Set<string> {
  const live = corpus.records.flatMap((f) => (f.state === "ok" && f.data && idOf(f) !== undefined && !isRetired(f.data) ? [f.data] : []));
  const byId = new Map(live.map((d) => [String(d.id), d]));
  const grouped = new Map<string, string[]>();
  const group = (key: string, id: string) => grouped.set(key, [...(grouped.get(key) ?? []), id]);
  const of = (key: string) => grouped.get(key) ?? [];
  for (const d of live) {
    const id = String(d.id);
    if (d.kind === "inference") group(`concludes ${String(d.conclusion)}`, id);
    if (d.kind === "attestation") group(`attests ${String(d.claim)}`, id);
    if (d.kind === "place_assertion") group(`about ${String(d.subject)}`, id);
    if (d.kind === "place_name" || d.kind === "place_location") group(`places ${String(d.place)}`, id);
  }
  const scope = new Set<string>([chapter]);
  const queue: string[] = [];
  const add = (...ids: string[]) => {
    for (const id of ids) {
      if (!byId.has(id) || scope.has(id)) continue;
      scope.add(id);
      queue.push(id);
    }
  };
  add(...live.filter((d) => (d.kind === "citation" && d.chapter === chapter) || (d.kind === "claim" && list(d.chapters).includes(chapter))).map((d) => String(d.id)));
  while (queue.length > 0) {
    const id = queue.pop()!;
    const d = byId.get(id)!;
    switch (d.kind) {
      case "citation": add(...list(d.claims), ...one(d.source), ...one(d.passage)); break;
      case "claim": add(...of(`attests ${id}`), ...of(`concludes ${id}`), ...list(d.constructs), ...list(d.methods)); break;
      case "attestation": add(...one(d.evidence)); break;
      case "inference": add(...list(d.premises)); break;
      case "note": add(...one(d.source), ...list(d.passages)); break;
      case "passage": add(...one(d.source), ...(isObject(d.quoted_from) ? one(d.quoted_from.source) : [])); break;
      case "source": add(...(Array.isArray(d.contributions) ? d.contributions.filter(isObject).flatMap((c) => one(c.agent)) : [])); break;
      case "construct": add(...list(d.originators), ...one(d.origin_source), ...one(d.origin_passage)); break;
      case "method": add(...list(d.draws_on)); break;
      case "place_assertion": add(...one(d.place), ...list(d.evidence)); break;
      case "place": add(...of(`places ${id}`)); break;
      case "place_name": case "place_location": add(...list(d.evidence)); break;
      default: break;
    }
    // What is said of an included item and where it is.
    add(...of(`about ${id}`));
  }
  for (const d of live) {
    if (d.kind === "support_record" && scope.has(String(d.claim)) && scope.has(String(d.passage))) scope.add(String(d.id));
    if (d.kind === "annotation" && isObject(d.item) && scope.has(String(d.item.record))) scope.add(String(d.id));
  }
  return scope;
}
