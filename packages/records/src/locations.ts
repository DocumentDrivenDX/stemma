import type { Json, JsonObject } from "./json.ts";

const LABEL = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'()-]{0,79}$/u;

export function isLocationLabel(value: string): boolean {
  return LABEL.test(value);
}

export function isLocationAddress(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

export function hasCredentials(value: string): boolean {
  try {
    const url = new URL(value);
    return url.username !== "" || url.password !== "";
  } catch {
    return false;
  }
}

export function badLocations(locations: Json[]): number[] {
  const seen = new Set<string>();
  return locations.flatMap((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
    const { kind, url, label } = entry as JsonObject;
    const kept = kind === "private";
    const name = kept ? label : url;
    const shaped = kept ? url === undefined && typeof label === "string" && isLocationLabel(label)
      : label === undefined && typeof url === "string" && isLocationAddress(url);
    const key = `${kept ? "label" : "url"} ${String(name)}`;
    const repeated = seen.has(key);
    seen.add(key);
    return shaped && !repeated ? [] : [i];
  });
}

export function addressesOf(upstream: JsonObject): { url: string; kind?: string }[] {
  const locations = (Array.isArray(upstream.locations) ? upstream.locations : []) as JsonObject[];
  const listed = locations.flatMap((l) => (typeof l.url === "string" ? [{ url: l.url, kind: String(l.kind) }] : []));
  const first = typeof upstream.url === "string" && upstream.url !== "" ? [{ url: upstream.url }] : [];
  return [...first, ...listed].filter((a, i, all) => all.findIndex((b) => b.url === a.url) === i);
}
