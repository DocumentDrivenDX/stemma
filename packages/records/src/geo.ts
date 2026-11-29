// Place geometry and the restriction mark (CONTRACT-001 H). One rule says what
// of a location's geometry may leave its record file, and every output asks it.
import type { Json, JsonObject } from "./json.ts";

const object = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** The record kinds that say something about places. */
export const PLACE_KINDS: ReadonlySet<string> = new Set(["place", "place_name", "place_location", "place_assertion"]);

const COORDINATE = /^-?\d{1,3}(\.\d+)?$/;

/** A longitude then a latitude, as decimal strings inside their ranges. */
function isPosition(value: unknown): boolean {
  if (!object(value)) return false;
  const within = (text: Json | undefined, most: number) => typeof text === "string" && COORDINATE.test(text) && Math.abs(Number(text)) <= most;
  return within(value.lon, 180) && within(value.lat, 90);
}

export type GeometryProblem = "bad_position" | "bad_geometry";

/**
 * What is wrong with a geometry, and where inside it: a position out of form or
 * range, a point that is not one position, or a polygon that is not one closed
 * ring of at least three different corners. It never gives a value.
 */
export function geometryProblems(geometry: Json): { code: GeometryProblem; field: string }[] {
  if (!object(geometry) || !Array.isArray(geometry.positions)) return [];
  const { positions, type } = geometry;
  const out: { code: GeometryProblem; field: string }[] = positions.flatMap((p, i) =>
    (isPosition(p) ? [] : [{ code: "bad_position" as const, field: `/positions/${i}` }]));
  if (out.length > 0) return out;
  const key = (p: Json) => (object(p) ? `${Number(p.lon)} ${Number(p.lat)}` : "");
  const shaped = type === "Point" ? positions.length === 1
    : type === "Polygon" ? positions.length >= 4 && key(positions[0]!) === key(positions.at(-1)!) && new Set(positions.map(key)).size >= 3
    : true;
  return shaped ? [] : [{ code: "bad_geometry", field: "/positions" }];
}

const madeByPerson = (stamp: unknown): boolean => object(stamp) && object(stamp.by) && stamp.by.kind === "person";

/**
 * Whether the geometry a restricted record holds is a broad area a person chose
 * to release: the one thing a restricted location may hold. Stemma does not
 * judge how broad it is.
 */
export function releasedArea(data: JsonObject): boolean {
  const { sensitivity, geometry } = data;
  return object(sensitivity) && sensitivity.class === "restricted" && sensitivity.release === "area" && madeByPerson(sensitivity.decided)
    && object(geometry) && geometry.type === "Polygon";
}

/**
 * CONTRACT-001 H and CONTRACT-005 E: a location marked restricted that holds
 * more than a released broad area. The geometry never reaches an output, nor
 * does a digest made from it.
 */
export function restrictedExcess(data: JsonObject): boolean {
  if (data.kind !== "place_location" || !object(data.sensitivity) || data.sensitivity.class !== "restricted" || data.geometry === undefined) return false;
  return !releasedArea(data);
}

/**
 * A location with no mark is public. Anything else in `sensitivity` is taken as
 * restricted, a misspelled or malformed mark included, so that a mistake hides a
 * position and never shows one.
 */
export function maybeRestricted(data: JsonObject): boolean {
  if (data.kind !== "place_location" || data.sensitivity === undefined) return false;
  return !(object(data.sensitivity) && data.sensitivity.class === "public" && data.sensitivity.release === "exact");
}

/**
 * Whether the record holds geometry that no output may hold, however its mark
 * is spelled. A digest of such a record is derived from that geometry, so it is
 * neither shown nor written.
 */
export const hidesGeometry = (data: JsonObject): boolean => maybeRestricted(data) && data.geometry !== undefined && !releasedArea(data);

export type PlaceProblem = GeometryProblem | "public_not_by_person" | "public_release_not_exact" | "restricted_release_exact" | "release_not_by_person";

/** The rules a place location's mark and geometry keep, beside the schema's. */
export function locationProblems(record: JsonObject): { code: PlaceProblem; field: string }[] {
  const out: { code: PlaceProblem; field: string }[] = [];
  if (record.geometry !== undefined) out.push(...geometryProblems(record.geometry).map((p) => ({ code: p.code, field: `/geometry${p.field}` })));
  const { sensitivity } = record;
  if (!object(sensitivity)) return out;
  const { class: kind, release, decided } = sensitivity;
  const by = object(decided) && object(decided.by) ? decided.by.kind : undefined;
  if (kind === "public") {
    // Absent sensitivity is public too, so a model or script never needs to say "public": saying it is how a mark is lifted.
    if (by === "model" || by === "software") out.push({ code: "public_not_by_person", field: "/sensitivity/decided/by/kind" });
    if (release === "area" || release === "withhold") out.push({ code: "public_release_not_exact", field: "/sensitivity/release" });
  }
  if (kind === "restricted") {
    if (release === "exact") out.push({ code: "restricted_release_exact", field: "/sensitivity/release" });
    if (release === "area" && (by === "model" || by === "software")) out.push({ code: "release_not_by_person", field: "/sensitivity/decided/by/kind" });
  }
  return out;
}
