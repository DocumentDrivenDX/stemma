import type { Json, JsonObject } from "./json.ts";

const object = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

export const PLACE_KINDS: ReadonlySet<string> = new Set(["place", "place_name", "place_location", "place_assertion"]);

const COORDINATE = /^-?\d{1,3}(\.\d+)?$/;

function isPosition(value: unknown): boolean {
  if (!object(value)) return false;
  const within = (text: Json | undefined, most: number) => typeof text === "string" && COORDINATE.test(text) && Math.abs(Number(text)) <= most;
  return within(value.lon, 180) && within(value.lat, 90);
}

export type GeometryProblem = "bad_position" | "bad_geometry";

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

export function releasedArea(data: JsonObject): boolean {
  const { sensitivity, geometry } = data;
  return object(sensitivity) && sensitivity.class === "restricted" && sensitivity.release === "area" && madeByPerson(sensitivity.decided)
    && object(geometry) && geometry.type === "Polygon";
}

export function restrictedExcess(data: JsonObject): boolean {
  if (data.kind !== "place_location" || !object(data.sensitivity) || data.sensitivity.class !== "restricted" || data.geometry === undefined) return false;
  return !releasedArea(data);
}

export function maybeRestricted(data: JsonObject): boolean {
  if (data.kind !== "place_location" || data.sensitivity === undefined) return false;
  return !(object(data.sensitivity) && data.sensitivity.class === "public" && data.sensitivity.release === "exact");
}

export const hidesGeometry = (data: JsonObject): boolean => maybeRestricted(data) && data.geometry !== undefined && !releasedArea(data);

export type PlaceProblem = GeometryProblem | "public_not_by_person" | "public_release_not_exact" | "restricted_release_exact" | "release_not_by_person";

export function locationProblems(record: JsonObject): { code: PlaceProblem; field: string }[] {
  const out: { code: PlaceProblem; field: string }[] = [];
  if (record.geometry !== undefined) out.push(...geometryProblems(record.geometry).map((p) => ({ code: p.code, field: `/geometry${p.field}` })));
  const { sensitivity } = record;
  if (!object(sensitivity)) return out;
  const { class: kind, release, decided } = sensitivity;
  const by = object(decided) && object(decided.by) ? decided.by.kind : undefined;
  if (kind === "public") {
    if (by === "model" || by === "software") out.push({ code: "public_not_by_person", field: "/sensitivity/decided/by/kind" });
    if (release === "area" || release === "withhold") out.push({ code: "public_release_not_exact", field: "/sensitivity/release" });
  }
  if (kind === "restricted") {
    if (release === "exact") out.push({ code: "restricted_release_exact", field: "/sensitivity/release" });
    if (release === "area" && (by === "model" || by === "software")) out.push({ code: "release_not_by_person", field: "/sensitivity/decided/by/kind" });
  }
  return out;
}
