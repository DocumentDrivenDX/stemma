// `restricted set` and `restricted mark`, and what no command may write into a
// restricted record (CONTRACT-001 H; CONTRACT-002 B12). No message made here
// holds any part of a position.
import {
  canonical, checkShape, type Corpus, geometryProblems, hidesGeometry, idOf, isObject, isRetired, type Json, type JsonObject, JsonUnreadable,
  KIND_TYPES, type LoadedFile, maybeRestricted, parseJson, type Problem, releasedArea, TYPES,
} from "@stemma/records";
import type { RecordWrite } from "./capture.ts";
import { itemOf } from "./checks/records.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, stampTime } from "./operations.ts";
import type { RestrictedEntry } from "./restricted-match.ts";
import { isReviewed } from "./review.ts";

/** Said wherever places are recorded (FR-81, LOC-08). */
export const PUBLIC_NOTICE = "A location not marked restricted is public: its position will be shown on maps and written into exports. To hide it, run `restricted mark <location id> --class restricted --release withhold`.";
export const MARK_LIMITS = "The mark covers this location only. A place's name, a gazetteer identifier, a relation such as near, another public location of the place, prose, images, git history, and text already sent to a model can still disclose the site.";

const HOW = "Record the location with `sensitivity` {\"class\": \"restricted\", \"release\": \"withhold\"} and no geometry, then store the exact position outside the project with `restricted set <location id> --input -`. A file you wrote for this command may hold the position: delete it.";

/**
 * Refuses a restricted record that would put a position into the project: its
 * geometry, unless it is a broad area a person released, or a field the format
 * does not have, which could hold one. `record add` and `record edit` ask this.
 */
export function refuseRestrictedWrite(record: JsonObject): void {
  if (record.kind !== "place_location" || !maybeRestricted(record)) return;
  if (hidesGeometry(record)) {
    throw new InvalidInput(`A restricted location's record holds no exact position. It may hold one broad Polygon, with release area chosen by a person. ${HOW}`);
  }
  const extra = Object.keys(record).filter((name) => !Object.hasOwn(TYPES[KIND_TYPES.place_location!]!, name));
  const problems: Problem[] = [];
  checkShape(KIND_TYPES.place_location!, record, "", "place_location", problems, []);
  if (extra.length > 0 || problems.some((p) => p.reason === "unknown_field")) {
    throw new InvalidInput(`A restricted location's record holds only the fields of the record format: another field, \`x\` included, could hold the position. ${HOW}`);
  }
}

/** A location record that can be rewritten without changing a value. */
function location(corpus: Corpus, id: string, retiredToo: boolean): LoadedFile {
  const file = corpus.byId.get(id);
  if (file?.data?.kind !== "place_location") throw new InvalidInput(`No readable location record (place_location) has the ID ${id}.`);
  if (corpus.records.filter((f) => idOf(f) === id).length > 1) throw new InvalidInput(`More than one record has the ID ${id}. See the record.valid finding.`);
  if (!retiredToo && isRetired(file.data)) throw new InvalidInput(`${id} is retired.`);
  if (!file.formattable) throw new InvalidInput(`${file.path} holds values that rewriting would change. Correct it first.`);
  return file;
}

// ---------- restricted set ----------

const SET_SHAPE = 'The input is {"geometry": {"type": "Point" or "Polygon", "positions": [{"lon": "<decimal>", "lat": "<decimal>"}]}, "strings": ["<other written form to look for>"]}; `strings` may be left out.';

/** The entry `restricted set` stores, which keeps whatever it replaces so that the scan still looks for it. */
export function planRestrictedSet(corpus: Corpus, id: string, input: string, held: RestrictedEntry | undefined): RestrictedEntry {
  const file = location(corpus, id, false);
  const { sensitivity } = file.data!;
  if (!isObject(sensitivity) || sensitivity.class !== "restricted") {
    throw new InvalidInput(`${id} is not marked restricted, so nothing was stored. Mark it first: \`restricted mark ${id} --class restricted --release withhold --actor <kind>:<name>\`.`);
  }
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}). ${SET_SHAPE}`);
    throw new InvalidInput(`The input cannot be read. ${SET_SHAPE}`);
  }
  const value = parsed.value;
  if (!isObject(value) || Object.keys(value).some((key) => key !== "geometry" && key !== "strings") || !isObject(value.geometry)) throw new InvalidInput(SET_SHAPE);
  const { geometry, strings = [] } = value;
  const problems: Problem[] = [];
  checkShape("Geometry", geometry, "", "geometry", problems, []);
  // Only the rule broken is named: a field's own name could be part of what was typed.
  const broken = [...new Set([...parsed.forbidden.map((f) => PROBLEMS[f.problem]), ...problems.map((p) => PROBLEMS[p.code]), ...geometryProblems(geometry as Json).map((p) => PROBLEMS[p.code])])];
  if (broken.length > 0) throw new InvalidInput(`The geometry cannot be stored: ${broken.join("; ")}.`);
  if (!Array.isArray(strings) || strings.some((s) => typeof s !== "string" || s.trim().length < 3)) {
    throw new InvalidInput("`strings` is a list of texts of three characters or more, each another way the position is written.");
  }
  return replaced(held, id, geometry as JsonObject, strings as string[]);
}

const same = (a: Json, b: Json): boolean => canonical({ value: a }) === canonical({ value: b });

function replaced(held: RestrictedEntry | undefined, id: string, geometry: JsonObject, strings: string[]): RestrictedEntry {
  if (!held) return { location_id: id, geometry, strings: [...new Set(strings)], earlier: [] };
  const earlier = same(held.geometry, geometry) ? held.earlier : [held.geometry, ...held.earlier.filter((g) => !same(g, geometry))];
  return { location_id: id, geometry, strings: [...new Set([...held.strings, ...strings])], earlier };
}

// ---------- restricted mark ----------

export interface MarkRequest {
  corpus: Corpus; id: string; class: string; release: string; actor: Actor; now: Date; reason?: string;
  /** What the store holds for this location now. */
  held: RestrictedEntry | undefined;
}

export interface MarkPlan {
  id: string;
  class: "public" | "restricted";
  release: "exact" | "area" | "withhold";
  /** The record and any note bound to it, written together. Empty when nothing differs. */
  files: RecordWrite[];
  /** The entry to write to the store before the record changes, so that the value is never lost. */
  store?: RestrictedEntry;
  /** Whether an exact position left the record, or a released area did. */
  moved: boolean;
  area_removed: boolean;
  /** Notes whose digest of the earlier record was cleared. */
  notes_cleared: string[];
  /** Other files that hold a digest made from the earlier record. */
  digest_in: string[];
}

const CLEARED = "0".repeat(64);

export function planRestrictedMark(request: MarkRequest): MarkPlan {
  const { corpus, id, actor } = request;
  const { class: kind, release } = request;
  if (kind !== "public" && kind !== "restricted") throw new InvalidInput("--class is public or restricted.");
  if (release !== "exact" && release !== "area" && release !== "withhold") throw new InvalidInput("--release is exact, area or withhold.");
  if (kind === "restricted" && release === "exact") throw new InvalidInput("A restricted location is never released exactly: --release is withhold, or area.");
  if (kind === "public" && release !== "exact") throw new InvalidInput("A public location is shown as recorded: --release is exact. To hide or generalize it, use --class restricted.");
  if (kind === "public" && actor.kind !== "person") {
    throw new InvalidInput(`Only the author makes a location public, so --actor is person:<name>; a ${actor.kind} actor cannot. It stays restricted. (This is a rule of Stemma's commands: an edit made to the file by hand is not prevented.)`);
  }
  if (release === "area" && actor.kind !== "person") {
    throw new InvalidInput(`Showing a broad area is the author's choice, so --actor is person:<name>. A ${actor.kind} actor can restrict the location with --release withhold.`);
  }
  const file = location(corpus, id, kind === "restricted");
  const data = file.data!;
  const previous = isObject(data.sensitivity) ? data.sensitivity : {};
  const isArea = releasedArea(data);
  // Whatever a record holds that is not a released area is the exact position.
  const moved = kind === "restricted" && data.geometry !== undefined && !isArea;
  const areaRemoved = kind === "restricted" && isArea && release === "withhold";
  const nothing: MarkPlan = { id, class: kind, release, files: [], moved: false, area_removed: false, notes_cleared: [], digest_in: [] };
  if (!moved && !areaRemoved && previous.class === kind && previous.release === release) return nothing;
  if (moved && !isObject(data.geometry)) {
    throw new InvalidInput(`The geometry in ${file.path} is not in the record format, so it cannot be moved. Take it out of the file by hand, then run \`restricted set\`. No output includes it meanwhile.`);
  }

  const stamp = { at: stampTime(request.now), by: { ...actor } as unknown as JsonObject };
  const next: JsonObject = {
    ...data, changed: stamp,
    sensitivity: {
      class: kind, release, decided: stamp,
      ...(request.reason === undefined ? (typeof previous.reason === "string" ? { reason: previous.reason } : {}) : { reason: request.reason }),
      ...(typeof previous.authority === "string" ? { authority: previous.authority } : {}),
    },
  };
  if (moved || areaRemoved) delete next.geometry;
  // A mark's old digest may be made from the position that is leaving, so it is never carried over.
  next.review = { state: "unreviewed" };
  if (actor.kind === "person" && isReviewed(file)) {
    next.review = { ...(data.review as JsonObject), content_sha256: itemOf({ ...file, data: next })!.content_sha256 };
  }
  const files: RecordWrite[] = [{ id, path: file.path, text: canonical(next) }];

  const cleared: string[] = [];
  let digestIn: string[] = [];
  if (moved) {
    // A note bound to this record holds a digest of it, which a guess of the position could be tested against.
    for (const note of corpus.records) {
      const item = note.data?.kind === "annotation" && note.formattable && isObject(note.data.item) ? note.data.item : undefined;
      if (item?.record !== id || item.content_sha256 === CLEARED || idOf(note) === undefined) continue;
      files.push({ id: idOf(note)!, path: note.path, text: canonical({ ...note.data!, item: { ...item, content_sha256: CLEARED } }) });
      cleared.push(idOf(note)!);
    }
    const old = [itemOf(file)!.content_sha256, isObject(data.review) ? data.review.content_sha256 : undefined]
      .filter((d): d is string => typeof d === "string");
    const written = new Set(files.map((f) => f.path));
    digestIn = [...corpus.records, ...corpus.sources, ...corpus.manuscript, ...corpus.research]
      .filter((f) => !written.has(f.path) && f.bytes !== undefined && old.some((d) => new TextDecoder().decode(f.bytes).includes(d)))
      .map((f) => f.path);
  }
  return {
    ...nothing, files, moved, area_removed: areaRemoved, notes_cleared: cleared, digest_in: digestIn,
    ...(moved ? { store: replaced(request.held, id, data.geometry as JsonObject, []) } : {}),
  };
}
