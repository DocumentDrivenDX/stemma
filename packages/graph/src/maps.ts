// The argument map and the places map as data (CONTRACT-005 J, `stemma.maps/0`;
// FR-66, FR-67; SD-013 BR-1301 to BR-1308). Both are made only from records the
// graph projection holds, so what the export leaves out they leave out too, and
// neither reads the restricted store. A map draws only what records state.
import { hasManuscript, InvalidInput, isReviewed, manuscriptOf, pairOf, type PairStatus, type RecordStates, SourceTexts, supportingPassages } from "@stemma/core";
import {
  compareCodePoints, type Corpus, idOf, isObject, isRetired, type Json, type JsonObject, KIND_TYPES, type LoadedFile, maybeRestricted, releasedArea, TYPES,
} from "@stemma/records";
import type { Projection } from "./project.ts";

export const MAPS_SCHEMA = "stemma.maps/0";

export const ARGUMENT_LEGEND = "A link is marked unverified when its record is unreviewed or, for evidence, has no current support record that answers supported for each passage it offers; the reasons say which. Support is judged only for evidence offered as support, so a link recorded as contradicting, qualifying or giving context is always marked. A link with no mark is not shown to be right: a review mark records what a person said, and a support record what a model answered. Neither is proof, and the map does not judge whether the argument is sound.";
export const PLACES_LEGEND = "Each location is one source's statement, drawn apart from the others: where they differ, none is merged or preferred. A distance of uncertainty that is not stated is unstated, never nothing. No name is looked up to give a position. A location not marked restricted is public and is shown. A restricted one shows the broad area its author chose, or nothing; names, relations, other locations and prose can still give a site away. An unreviewed mark records only that nobody has recorded a review.";

type Reason =
  | "unreviewed" | "no_support_judgment_for_this_stance" | "no_passage" | "support_missing" | "support_stale" | "support_only_partial"
  | "support_unsupported" | "support_cannot_be_told";

const SUPPORT_REASONS: Record<Exclude<PairStatus, "supported">, Reason> = {
  missing: "support_missing", passage_changed: "support_missing", stale: "support_stale", partly_supported: "support_only_partial",
  unsupported: "support_unsupported", passage_unavailable: "support_cannot_be_told", text_unavailable: "support_cannot_be_told",
  record_unreadable: "support_cannot_be_told",
};

export interface MapNode {
  id: string;
  kind: "claim" | "note" | "passage" | "inference" | "construct";
  /** A claim's recorded role: thesis, claim, rival_reading or objection. */
  role?: string;
  /** An inference's recorded relation. */
  relation?: string;
  label: string;
  states: string[];
}

export interface MapLink {
  from: string;
  to: string;
  /** The record that states the link. */
  record: string;
  /** For evidence, the attestation's stance. */
  stance?: string;
  /** `premise`, an inference's relation, `uses`, or a relation between constructs. */
  relation?: string;
  states: string[];
  /** Why the link is marked unverified; empty when it is not. */
  unverified: Reason[];
}

export interface NotDrawn { record: string; reason: string }

export interface ArgumentMap {
  scope: { chapter?: string; branch?: string };
  /** Why the map holds no claim. */
  empty?: string;
  nodes: MapNode[];
  links: MapLink[];
  /** Thesis claims that no link in this map reaches. */
  unconnected_thesis: { id: string; label: string }[];
  /** What a record of this scope names and the map cannot show. */
  not_drawn: NotDrawn[];
}

export interface MapScope { chapter?: string; branch?: string }

const strings = (value: Json | undefined): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** The records the projection holds, by ID. */
function shownRecords(corpus: Corpus, projection: Projection) {
  const entities = new Map(projection.entities.map((e) => [`${e.type}\0${e.key}`, e]));
  const types = new Set(Object.values(KIND_TYPES));
  const out = new Map<string, { file: LoadedFile; data: JsonObject; label: string }>();
  for (const file of corpus.records) {
    const id = idOf(file);
    const type = id === undefined || !file.data ? undefined : KIND_TYPES[String(file.data.kind)];
    if (!type || !types.has(type) || isRetired(file.data!)) continue;
    const entity = entities.get(`${type}\0${id}`);
    if (entity && corpus.byId.get(id!) === file) out.set(id!, { file, data: file.data!, label: String(entity.properties.heading) });
  }
  return out;
}

const grouped = (list: [string, string][]): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const [key, value] of list) {
    const held = out.get(key);
    if (held) held.push(value);
    else out.set(key, [value]);
  }
  return out;
};

export function argumentMap(corpus: Corpus, projection: Projection, states: RecordStates, scope: MapScope = {}): ArgumentMap {
  const shown = shownRecords(corpus, projection);
  const of = (id: string, kind: string) => {
    const found = shown.get(id);
    return found && found.data.kind === kind ? found : undefined;
  };
  const ids = (kind: string) => [...shown].filter(([, r]) => r.data.kind === kind).map(([id]) => id).sort(compareCodePoints);
  const claims = ids("claim");
  const attestationsOf = grouped(ids("attestation").map((id) => [String(shown.get(id)!.data.claim), id]));
  const inferences = ids("inference");
  const concluding = grouped(inferences.map((id) => [String(shown.get(id)!.data.conclusion), id]));
  const using = grouped(inferences.flatMap((id) => strings(shown.get(id)!.data.premises).map((p): [string, string] => [p, id])));
  const isRival = (id: string) => of(id, "claim")?.data.role === "rival_reading";

  const claimsIn = new Set<string>();
  const inferencesIn = new Set<string>();
  /** Attestations that are premises, whose evidence comes with them. */
  const premiseEvidence = new Map<string, Set<string>>();
  const notDrawn = new Map<string, string>();
  const missing = (id: string) => {
    const file = corpus.byId.get(id);
    notDrawn.set(id, !file ? "no_record" : file.data && isRetired(file.data) ? "retired" : "record_left_out");
  };

  /** Brings an inference and its premises, and what undercuts it. Gives the premise claims it brought. */
  const bring = (id: string): string[] => {
    if (inferencesIn.has(id)) return [];
    inferencesIn.add(id);
    const added: string[] = [];
    for (const premise of strings(shown.get(id)!.data.premises)) {
      if (of(premise, "claim")) {
        claimsIn.add(premise);
        added.push(premise);
      } else if (of(premise, "attestation")) {
        premiseEvidence.set(premise, (premiseEvidence.get(premise) ?? new Set()).add(id));
      } else missing(premise);
    }
    for (const undercut of concluding.get(id) ?? []) added.push(...bring(undercut));
    return added;
  };

  let seeds: string[];
  if (scope.branch !== undefined) {
    if (!of(scope.branch, "claim")) throw new InvalidInput(`No claim in effect that the map can show has the ID ${scope.branch}.`);
    seeds = [scope.branch];
    // A branch is a claim and the premises that reach it, however many steps away.
    const walked = new Set<string>();
    for (let queue = [scope.branch]; queue.length > 0;) {
      const claim = queue.pop()!;
      if (walked.has(claim)) continue;
      walked.add(claim);
      claimsIn.add(claim);
      for (const inference of concluding.get(claim) ?? []) queue.push(...bring(inference));
    }
  } else if (scope.chapter !== undefined) {
    if (!of(scope.chapter, "chapter")) throw new InvalidInput(`No chapter in effect that the map can show has the ID ${scope.chapter}.`);
    const anchored = new Set(hasManuscript(corpus)
      ? manuscriptOf(corpus).chapters.filter((c) => c.id === scope.chapter).flatMap((c) => c.claims.flatMap((span) => span.ids)) : []);
    seeds = claims.filter((id) => anchored.has(id) || strings(shown.get(id)!.data.chapters).includes(scope.chapter!));
    for (const claim of seeds) claimsIn.add(claim);
    for (const claim of seeds) {
      for (const inference of concluding.get(claim) ?? []) bring(inference);
      // A rival reading comes with the claim it bears on, whichever way the relation runs.
      for (const inference of using.get(claim) ?? []) {
        const conclusion = String(shown.get(inference)!.data.conclusion);
        if (isRival(conclusion)) {
          claimsIn.add(conclusion);
          bring(inference);
        }
      }
    }
  } else {
    seeds = claims;
    for (const claim of claims) claimsIn.add(claim);
    for (const inference of inferences) bring(inference);
  }

  const texts = new SourceTexts(corpus);
  const nodes = new Map<string, MapNode>();
  const links: MapLink[] = [];
  const stateOf = (id: string) => states.records.get(id) ?? [];
  const node = (id: string, more: Partial<MapNode> = {}): boolean => {
    const found = shown.get(id);
    if (!found) {
      missing(id);
      return false;
    }
    if (!nodes.has(id)) nodes.set(id, { id, kind: found.data.kind as MapNode["kind"], label: found.label, states: stateOf(id), ...more });
    return true;
  };
  const link = (from: string, to: string, record: string, more: Pick<MapLink, "stance" | "relation">, reasons: Reason[] = []) => {
    const unverified: Reason[] = [...(isReviewed(shown.get(record)!.file) ? [] : ["unreviewed" as const]), ...reasons];
    links.push({ from, to, record, ...more, states: stateOf(record), unverified });
  };

  /** Why an evidence link has no current supporting support record, if it has none. */
  const unsupported = (attestation: string): Reason[] => {
    const data = shown.get(attestation)!.data;
    if (data.stance !== "supports" && data.stance !== "partly_supports") return ["no_support_judgment_for_this_stance"];
    const claim = shown.get(String(data.claim));
    if (!claim) return ["support_cannot_be_told"];
    const mine = [...supportingPassages(corpus, String(data.claim)).passages]
      .filter(([, through]) => through.some((l) => idOf(l.attestation) === attestation));
    if (mine.length === 0) return ["no_passage"];
    return [...new Set(mine.flatMap(([passage, through]): Reason[] => {
      const { status } = pairOf(corpus, texts, claim.file, passage, through);
      return status === "supported" ? [] : [SUPPORT_REASONS[status]];
    }))].sort();
  };
  const claimNode = (id: string) => node(id, { role: String(shown.get(id)!.data.role) });

  for (const id of [...claimsIn].sort(compareCodePoints)) {
    claimNode(id);
    for (const attestation of attestationsOf.get(id) ?? []) {
      const data = shown.get(attestation)!.data;
      const evidence = String(data.evidence);
      if (node(evidence)) link(evidence, id, attestation, { stance: String(data.stance) }, unsupported(attestation));
    }
  }
  for (const [attestation, drawing] of [...premiseEvidence].sort(([a], [b]) => compareCodePoints(a, b))) {
    const evidence = String(shown.get(attestation)!.data.evidence);
    if (!node(evidence)) continue;
    for (const inference of [...drawing].sort(compareCodePoints)) link(evidence, inference, attestation, { relation: "premise" }, unsupported(attestation));
  }
  for (const id of [...inferencesIn].sort(compareCodePoints)) {
    const data = shown.get(id)!.data;
    const relation = String(data.relation);
    node(id, { relation });
    for (const premise of strings(data.premises)) if (claimsIn.has(premise)) link(premise, id, id, { relation: "premise" });
    const conclusion = String(data.conclusion);
    if (claimsIn.has(conclusion) || inferencesIn.has(conclusion)) link(id, conclusion, id, { relation });
    else missing(conclusion);
  }
  const constructs = new Set<string>();
  for (const id of [...claimsIn].sort(compareCodePoints)) {
    for (const construct of strings(shown.get(id)!.data.constructs)) {
      if (!node(construct)) continue;
      constructs.add(construct);
      link(id, construct, id, { relation: "uses" });
    }
  }
  // Relations between the constructs the map already shows; none brings another in.
  for (const id of [...constructs].sort(compareCodePoints)) {
    const relations = shown.get(id)!.data.relations;
    for (const entry of (Array.isArray(relations) ? relations : []).filter(isObject)) {
      const target = String(entry.target);
      if (constructs.has(target)) link(id, target, id, { relation: String(entry.type) });
    }
  }

  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  return {
    scope,
    ...(seeds.length === 0 ? {
      empty: scope.chapter !== undefined ? "No claim in effect names this chapter or is marked in its text." : "The project has no claim in effect that the map can show.",
    } : {}),
    nodes: [...nodes.values()].sort((a, b) => compareCodePoints(a.id, b.id)),
    links: links.sort((a, b) => compareCodePoints(`${a.from}\0${a.to}\0${a.record}`, `${b.from}\0${b.to}\0${b.record}`)),
    unconnected_thesis: claims.filter((id) => shown.get(id)!.data.role === "thesis" && !linked.has(id)).map((id) => ({ id, label: shown.get(id)!.label })),
    not_drawn: [...notDrawn].sort(([a], [b]) => compareCodePoints(a, b)).map(([record, reason]) => ({ record, reason })),
  };
}

// ---------- places ----------

/**
 * Only what the record format defines, however deep. A record can hold a field
 * of its own beside these, which the graph leaves out and a map must too: beside
 * a released area's corners it could hold the exact position.
 */
function known(typeName: string, value: Json): Json {
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(TYPES[typeName]!).flatMap(([name, spec]): [string, Json][] => {
    const item = value[name];
    if (item === undefined) return [];
    if (typeof spec.type !== "object") return [[name, item]];
    const type = spec.type.value;
    return [[name, Array.isArray(item) ? item.map((one) => known(type, one)) : known(type, item)]];
  }));
}

export interface MapSource { id: string; label: string; passage?: string }

export interface LocationAssertion {
  place: string;
  place_label: string;
  location: string;
  geometry: Json;
  /** Set where the geometry is the broad area a person chose to show for a restricted site. */
  restricted?: "broad_area";
  certainty: string;
  method: string;
  /** Absent where no distance is stated, which is not zero. */
  uncertainty_m?: number;
  period?: Json;
  sources: MapSource[];
  states: string[];
  unverified: ("unreviewed")[];
}

export type PlaceReason = "restricted_not_shown" | "restricted_no_area" | "untraced" | "no_geometry" | "no_location" | "record_left_out";

export const PLACE_REASONS: Record<PlaceReason, string> = {
  restricted_not_shown: "Restricted: not shown",
  restricted_no_area: "Restricted: not shown, because no broad area is recorded",
  untraced: "untraced: no source or passage that can be shown is recorded as its evidence, so it is not drawn",
  no_geometry: "no position is recorded; a name is never looked up",
  no_location: "no location is recorded for this place",
  record_left_out: "its record cannot be read or breaks a record rule, so nothing of it is shown; `check` explains it",
};

export interface PlaceRow {
  /** The location, or the place where it has none. */
  record: string;
  place?: string;
  place_label?: string;
  reason: PlaceReason;
  sources: MapSource[];
}

export interface PlacesMap {
  assertions: LocationAssertion[];
  not_drawn: PlaceRow[];
  /** Places that show a public location beside a restricted one, which can give the restricted site away. */
  public_beside_restricted: string[];
}

export function placesMap(corpus: Corpus, projection: Projection, states: RecordStates): PlacesMap {
  const shown = shownRecords(corpus, projection);
  const assertions: LocationAssertion[] = [];
  const notDrawn: PlaceRow[] = [];
  const located = new Set<string>();
  const restrictedAt = new Set<string>();
  const publicAt = new Set<string>();

  const sourceOf = (id: string): MapSource[] => {
    const found = shown.get(id);
    const source = found?.data.kind === "source" ? id : found?.data.kind === "passage" ? String(found.data.source) : undefined;
    const record = source === undefined ? undefined : shown.get(source);
    return record?.data.kind === "source" ? [{ id: source!, label: record.label, ...(source === id ? {} : { passage: id }) }] : [];
  };

  for (const file of corpus.records) {
    const data = file.data;
    const id = idOf(file);
    if (!data || data.kind !== "place_location" || id === undefined || isRetired(data)) continue;
    const named = typeof data.place === "string" ? data.place : undefined;
    // A restriction counts for the place even where the record is left out.
    if (maybeRestricted(data) && named !== undefined) restrictedAt.add(named);
    const record = shown.get(id);
    if (record?.file !== file) {
      // Nothing of a record the export leaves out is copied, not even which place it names.
      notDrawn.push({ record: file.path, reason: "record_left_out", sources: [] });
      continue;
    }
    const place = shown.get(String(data.place));
    const at = place?.data.kind === "place" ? { place: String(data.place), place_label: place.label } : undefined;
    if (at) located.add(at.place);
    const sources = strings(data.evidence).flatMap(sourceOf);
    const row = (reason: PlaceReason) => notDrawn.push({ record: id, ...at, reason, sources });
    const restricted = maybeRestricted(data);
    // The one place a map takes geometry from: public, or a released broad area, and nothing else.
    const geometry = !restricted || releasedArea(data) ? data.geometry : undefined;
    if (restricted && geometry === undefined) {
      row(isObject(data.sensitivity) && data.sensitivity.release === "area" ? "restricted_no_area" : "restricted_not_shown");
    } else if (sources.length === 0) row("untraced");
    else if (geometry === undefined || !at) row("no_geometry");
    else {
      if (!restricted) publicAt.add(at.place);
      assertions.push({
        ...at, location: id, geometry: known("Geometry", geometry), ...(restricted ?{ restricted: "broad_area" as const } : {}),
        certainty: String(data.certainty), method: String(data.method),
        ...(typeof data.uncertainty_m === "number" ? { uncertainty_m: data.uncertainty_m } : {}),
        ...(data.period === undefined ? {} : { period: known("PartialDate", data.period) }),
        sources, states: states.records.get(id) ?? [], unverified: isReviewed(file) ? [] : ["unreviewed"],
      });
    }
  }
  for (const [id, record] of shown) {
    if (record.data.kind === "place" && !located.has(id)) notDrawn.push({ record: id, place: id, place_label: record.label, reason: "no_location", sources: [] });
  }
  return {
    assertions: assertions.sort((a, b) => compareCodePoints(`${a.place}\0${a.location}`, `${b.place}\0${b.location}`)),
    not_drawn: notDrawn.sort((a, b) => compareCodePoints(a.record, b.record)),
    public_beside_restricted: [...publicAt].filter((p) => restrictedAt.has(p)).sort(compareCodePoints),
  };
}
