// One record, its connections, and the search over records, as pure functions
// over the projection the explorer shows (CONTRACT-002 B, "Reading records";
// FR-49). What the author export leaves out, these leave out too, and say so.
import { recordStates, type RecordStates } from "@stemma/core";
import { compareCodePoints, type Corpus, isObject, isRetired, type Json, KIND_TYPES } from "@stemma/records";
import { exportBlockers, UnreadableProject } from "./export.ts";
import { typeLabel } from "./module.ts";
import { type Entity, project, type Projection } from "./project.ts";

export interface Inspected {
  projection: Projection;
  states: RecordStates;
}

/** The projection and states of the served explorer. `states` is empty where a caller shows none. */
export function inspect(corpus: Corpus, options: { states: boolean; search?: boolean }): Inspected {
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) throw new UnreadableProject(blockers);
  const states = options.states ? recordStates(corpus) : { records: new Map(), computed: [], not_computed: [], checks: [], checks_left_out: [] };
  return { states, projection: project(corpus, states, options.search ? { search: true } : {}) };
}

/** What the served explorer's search reads (CONTRACT-005 M, "Search"). The projection was made with `search`. */
export const searchData = (projection: Projection) => ({
  types: projection.types.map((type) => ({ type, label: typeLabel(type) })),
  entries: projection.entities.map((e, i) => ({ type: e.type, key: e.key, label: String(e.properties.heading), text: projection.search![i]! })),
});

/** The type name of a record kind, as the explorer lists it. */
export const typeOfKind = (kind: string): string | undefined => (Object.hasOwn(KIND_TYPES, kind) ? KIND_TYPES[kind] : undefined);

// ---------- why something is not shown ----------

/**
 * Why a record that something names is not among those shown: `missing`, no
 * readable record has the ID; `broken`, it is retired; `withheld`, the explorer
 * leaves it out because it cannot be read whole or breaks a record rule.
 */
export interface NotShown { status: "missing" | "broken" | "withheld"; why: string; path?: string; replaced_by?: string }

export function whyNotShown(corpus: Corpus, id: string): NotShown {
  const file = corpus.byId.get(id);
  if (!file) return { status: "missing", why: "no readable record has this ID" };
  if (file.data && isRetired(file.data)) {
    const retired = isObject(file.data.retired) ? file.data.retired : {};
    return {
      status: "broken", path: file.path,
      why: `it is retired${typeof retired.reason === "string" ? `: ${retired.reason}` : ""}`,
      ...(typeof retired.replaced_by === "string" ? { replaced_by: retired.replaced_by } : {}),
    };
  }
  return { status: "withheld", path: file.path, why: "it cannot be read whole or breaks a record rule, so the explorer leaves it out; `check` says what is wrong" };
}

// ---------- one record ----------

export interface Named { type: string; id: string; label: string; states: string[] }

export interface Connection extends Named {
  /** The relationship's name in the explorer's graph, and the field that holds the reference. */
  relationship: string;
  field: string;
}

/** A reference this record holds to something the explorer does not show. */
export interface Unshown extends NotShown { field: string; id: string }

export interface RecordPage extends Named {
  type_label: string;
  /** Its fields as the explorer's record page has them. */
  fields: Record<string, Json>;
  /** What it refers to. */
  forward: Connection[];
  /** What refers to it. */
  reverse: Connection[];
  not_shown: Unshown[];
}

const keyed = (type: string, key: string) => `${type}\0${key}`;

/** The projection's entities by type and key, and the links of each. */
function index({ projection }: Inspected) {
  const entities = new Map(projection.entities.map((e) => [keyed(e.type, e.key), e]));
  const relationships = new Map(projection.relationships.map((r) => [r.name, r]));
  const out = new Map<string, { relationship: string; field: string; other: string }[]>();
  const into = new Map<string, { relationship: string; field: string; other: string }[]>();
  const put = (map: typeof out, at: string, value: { relationship: string; field: string; other: string }) => {
    const list = map.get(at);
    if (list) list.push(value);
    else map.set(at, [value]);
  };
  for (const link of projection.links) {
    const r = relationships.get(link.relationship)!;
    const [source, target] = [keyed(r.sourceType, link.source), keyed(r.targetType, link.target)];
    const field = r.path.join(".");
    put(out, source, { relationship: r.name, field, other: target });
    put(into, target, { relationship: r.name, field, other: source });
  }
  return { entities, out, into };
}

const named = (made: Inspected, e: Entity): Named => ({
  type: e.type, id: e.key, label: String(e.properties.heading), states: made.states.records.get(e.key) ?? [],
});

/** The entities with this ID: one record, or link entries of several types that share an ID. */
const withId = (made: Inspected, id: string): Entity[] => made.projection.entities.filter((e) => e.key === id);

const HIDDEN = new Set(["searchText", "heading", "recordId", "stemmaStates"]);

/** The record's page, or undefined when the explorer shows no record of this ID (`whyNotShown` says why). */
export function recordPage(corpus: Corpus, made: Inspected, id: string): RecordPage | undefined {
  const entity = withId(made, id)[0];
  if (!entity) return undefined;
  const { entities, out, into } = index(made);
  const at = keyed(entity.type, entity.key);
  const connections = (map: typeof out): Connection[] => (map.get(at) ?? []).map((l) => ({ relationship: l.relationship, field: l.field, ...named(made, entities.get(l.other)!) }));
  const file = corpus.byId.get(id);
  const seen = new Set<string>();
  const not_shown = (file?.references ?? []).filter((r) => !r.field.startsWith("/legacy/") && !entities.has(keyed(typeOfKind(String(corpus.byId.get(r.id)?.data?.kind)) ?? "", r.id)))
    .flatMap((r): Unshown[] => {
      const field = r.field.slice(1).replaceAll("/", ".");
      if (seen.has(`${field}\0${r.id}`)) return [];
      seen.add(`${field}\0${r.id}`);
      return [{ field, id: r.id, ...whyNotShown(corpus, r.id) }];
    });
  return {
    ...named(made, entity), type_label: typeLabel(entity.type),
    fields: Object.fromEntries(Object.entries(entity.properties).filter(([name]) => !HIDDEN.has(name))),
    forward: connections(out), reverse: connections(into), not_shown,
  };
}

// ---------- neighbours ----------

export interface Neighbor extends Named { distance: number }

export interface Neighborhood {
  center: Named;
  depth: number;
  limit: number;
  /** Nearest first, then in the explorer's type order and by ID. */
  neighbors: Neighbor[];
  /** Each link between two records listed here, in the direction of the reference. */
  links: { from: string; to: string; relationship: string; field: string }[];
  left_out: {
    /** Records within the depth that the limit left out. */
    over_limit: number;
    /** Records one step past the depth, linked to one within it. More may lie beyond them. */
    past_depth: number;
    /** Links from a listed record to one that is not listed. */
    links: number;
    /** References the center holds to records the explorer does not show. */
    not_shown: Unshown[];
  };
}

/** The records connected to one record by links either way, out to `depth` steps. */
export function neighborhood(corpus: Corpus, made: Inspected, id: string, depth: number, limit: number): Neighborhood | undefined {
  const page = recordPage(corpus, made, id);
  if (!page) return undefined;
  const { entities, out, into } = index(made);
  const order = new Map(made.projection.entities.map((e, i) => [keyed(e.type, e.key), i]));
  const start = keyed(page.type, page.id);
  const around = (at: string) => [...(out.get(at) ?? []), ...(into.get(at) ?? [])].map((l) => l.other);
  const distance = new Map([[start, 0]]);
  let frontier = [start];
  const within: string[] = [];
  for (let step = 1; step <= depth && frontier.length > 0; step++) {
    const next = [...new Set(frontier.flatMap(around))].filter((n) => !distance.has(n)).sort((a, b) => order.get(a)! - order.get(b)!);
    for (const n of next) distance.set(n, step);
    within.push(...next);
    frontier = next;
  }
  // Where the walk ran out first, nothing lies past the depth.
  const past = new Set(frontier.flatMap(around).filter((n) => !distance.has(n)));
  const listed = new Set([start, ...within.slice(0, limit)]);
  const links: Neighborhood["links"] = [];
  let cut = 0;
  for (const at of listed) {
    for (const l of out.get(at) ?? []) {
      if (listed.has(l.other)) links.push({ from: entities.get(at)!.key, to: entities.get(l.other)!.key, relationship: l.relationship, field: l.field });
      else cut++;
    }
    for (const l of into.get(at) ?? []) if (!listed.has(l.other)) cut++;
  }
  links.sort((a, b) => compareCodePoints(`${a.from}\0${a.to}\0${a.relationship}`, `${b.from}\0${b.to}\0${b.relationship}`));
  return {
    center: { type: page.type, id: page.id, label: page.label, states: page.states }, depth, limit,
    neighbors: within.slice(0, limit).map((at) => ({ ...named(made, entities.get(at)!), distance: distance.get(at)! })),
    links,
    left_out: { over_limit: Math.max(0, within.length - limit), past_depth: past.size, links: cut, not_shown: page.not_shown },
  };
}
