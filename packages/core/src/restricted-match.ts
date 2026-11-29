// Looking for stored restricted values in text (CONTRACT-001 H; CONTRACT-002 C,
// "Restricted values"). It answers only where a value is, never what it is: no
// result, message or error made here holds any part of a stored value.
import { canonical, isObject, type Json, type JsonObject, parseJson } from "@stemma/records";

export const RESTRICTED_SCHEMA = "stemma.restricted/0";

/** One entry of the restricted store. `earlier` keeps replaced values, so that they are still looked for. */
export interface RestrictedEntry {
  location_id: string;
  geometry: JsonObject;
  strings: string[];
  earlier: JsonObject[];
}

/** What was read of the store. It never leaves the program: only positions found with it do. */
export interface RestrictedRead {
  /** Whether the store's directory is there. */
  present: boolean;
  entries: RestrictedEntry[];
  /** Names of entry files that cannot be read as entries. */
  unreadable: string[];
}

export const NO_STORE: RestrictedRead = { present: false, entries: [], unreadable: [] };

/** An entry from a store file's text, or nothing. A parse error is dropped whole: it could quote the text. */
export function readEntry(text: string, id: string): RestrictedEntry | undefined {
  let value: Json;
  try {
    value = parseJson(text).value;
  } catch {
    return undefined;
  }
  if (!isObject(value) || value.schema !== RESTRICTED_SCHEMA || value.location_id !== id || !isObject(value.geometry)) return undefined;
  const strings = Array.isArray(value.strings) ? value.strings.filter((s): s is string => typeof s === "string") : [];
  const earlier = Array.isArray(value.earlier) ? value.earlier.filter(isObject) : [];
  return { location_id: id, geometry: value.geometry, strings, earlier };
}

export const entryText = (entry: RestrictedEntry): string => canonical({
  schema: RESTRICTED_SCHEMA, location_id: entry.location_id, geometry: entry.geometry,
  ...(entry.strings.length > 0 ? { strings: entry.strings } : {}),
  ...(entry.earlier.length > 0 ? { earlier: entry.earlier } : {}),
});

// ---------- matching ----------

/** How near, in characters, a latitude and a longitude must stand to count as one place. */
export const PAIR_WINDOW = 200;
/** A single number is enough when the stored value has this many decimals or more and all are there. */
export const SINGLE_DECIMALS = 5;
/** Decimals that must agree where two numbers stand together. */
export const PAIR_DECIMALS = 3;
const DMS_TOLERANCE = 0.001;

interface Component { whole: string; decimals: string; value: number }
interface Target { lat: Component; lon: Component }

function component(value: Json | undefined): Component | undefined {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  const parts = /^[-+−]?(\d{1,3})(?:\.(\d+))?$/.exec(text);
  if (!parts) return undefined;
  return { whole: String(Number(parts[1])), decimals: parts[2] ?? "", value: Number(text.replace("−", "-")) };
}

function targetsOf(entry: RestrictedEntry): Target[] {
  return [entry.geometry, ...entry.earlier].flatMap((geometry) => (Array.isArray(geometry.positions) ? geometry.positions : []).flatMap((p) => {
    if (!isObject(p)) return [];
    const [lat, lon] = [component(p.lat), component(p.lon)];
    return lat && lon ? [{ lat, lon }] : [];
  }));
}

interface Written { start: number; whole: string; decimals: string }

/** Every decimal number in the text, signs aside. A dotted version such as 1.4.5 is none. */
function numbersIn(text: string): Written[] {
  return [...text.matchAll(/(?<![\d.])(\d{1,3})\.(\d+)(?!\d|\.\d)/g)]
    .map((m) => ({ start: m.index, whole: String(Number(m[1])), decimals: m[2]! }));
}

/**
 * Whether a written number agrees with a stored one: it shares at least `least`
 * decimals with it (or all the stored value has), and differs by no more than
 * one unit of the last decimal they share. So a value cut off, rounded, or off
 * by one in that decimal is still found.
 */
function agrees(written: Written, stored: Component, least: number): boolean {
  const need = Math.min(least, stored.decimals.length);
  const shared = Math.min(written.decimals.length, stored.decimals.length);
  if (shared < need) return false;
  const unit = 10 ** -shared;
  // The allowance is for binary arithmetic only: exactly one unit apart still agrees.
  return Math.abs(Number(`${written.whole}.${written.decimals}`) - Math.abs(stored.value)) <= unit * (1 + 1e-6) + 1e-12;
}

const PART = String.raw`(\d{1,3}(?:\.\d+)?)\s*°\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:′|’|')\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:″|”|\\"|")\s*)?`;
const DEGREES = new RegExp(`${PART}([NSns])[\\s,;/]*${PART}([EWew])(?![A-Za-z])`, "g");

/** Degrees written with hemisphere letters, as decimals, with how closely they say it. */
function degreesIn(text: string): { start: number; lat: number; lon: number; within: number }[] {
  return [...text.matchAll(DEGREES)].flatMap((m) => {
    const read = (at: number) => {
      const [degrees, minutes, seconds, letter] = [m[at]!, m[at + 1], m[at + 2], m[at + 3]!];
      const value = Number(degrees) + Number(minutes ?? 0) / 60 + Number(seconds ?? 0) / 3600;
      // Whole degrees alone say too little to name a site.
      const said = seconds !== undefined || (degrees.split(".")[1]?.length ?? 0) >= PAIR_DECIMALS ? DMS_TOLERANCE
        : minutes !== undefined ? Math.max(DMS_TOLERANCE, 1 / 60 / 10 ** (minutes.split(".")[1]?.length ?? 0)) : undefined;
      return { value: /[SsWw]/.test(letter) ? -value : value, said };
    };
    const [lat, lon] = [read(1), read(5)];
    return lat.said === undefined || lon.said === undefined ? [] : [{ start: m.index, lat: lat.value, lon: lon.value, within: Math.max(lat.said, lon.said) }];
  });
}

/** Lower-cased with runs of white space made one space, with each unit's offset in the text as given. */
function foldedWithOffsets(text: string): { folded: string; offsets: number[] } {
  let folded = "";
  const offsets: number[] = [];
  let space = false;
  let at = 0;
  for (const point of text) {
    const out = /\s/u.test(point) ? (space ? "" : " ") : point.normalize("NFKC").toLowerCase();
    space = /\s/u.test(point);
    for (let i = 0; i < out.length; i++) offsets.push(at);
    folded += out;
    at += point.length;
  }
  return { folded, offsets };
}

const foldedText = (text: string): string => foldedWithOffsets(text).folded.trim();

export interface RestrictedMatcher {
  /** Whether there is anything to look for. */
  empty: boolean;
  /** Entries that hold no value that can be compared: no readable position and no string. */
  uncomparable: number;
  /** Where stored values stand in the text: offsets, in order. */
  find: (text: string) => number[];
  /**
   * Whether a field of a report may carry part of a value. It asks less than
   * `find`: one number is enough, since a field can hold one of a pair, and
   * withholding too much costs little.
   */
  touches: (text: string) => boolean;
}

export function restrictedMatcher(entries: RestrictedEntry[]): RestrictedMatcher {
  const targets = entries.flatMap(targetsOf);
  // A string of one or two characters would be found everywhere.
  const strings = [...new Set(entries.flatMap((e) => e.strings.map(foldedText)).filter((s) => s.length >= 3))];
  const stringsIn = (text: string): number[] => {
    if (strings.length === 0) return [];
    const { folded, offsets } = foldedWithOffsets(text);
    return strings.flatMap((wanted) => {
      const out: number[] = [];
      for (let i = folded.indexOf(wanted); i >= 0; i = folded.indexOf(wanted, i + 1)) out.push(offsets[i]!);
      return out;
    });
  };
  const degreeHits = (text: string): number[] => degreesIn(text)
    .filter((d) => targets.some((t) => Math.abs(d.lat - t.lat.value) <= d.within && Math.abs(d.lon - t.lon.value) <= d.within))
    .map((d) => d.start);
  const find = (text: string): number[] => {
    const found = new Set<number>([...stringsIn(text), ...degreeHits(text)]);
    if (targets.length > 0) {
      const byWhole = new Map<string, Written[]>();
      for (const n of numbersIn(text)) {
        const list = byWhole.get(n.whole);
        if (list) list.push(n);
        else byWhole.set(n.whole, [n]);
      }
      for (const { lat, lon } of targets) {
        const near = (stored: Component, least: number): Written[] => {
          // One unit can cross into the next whole number either way, so its neighbours are looked at too.
          const wholes = [-1, 0, 1].map((step) => String(Number(stored.whole) + step));
          return [...wholes].flatMap((w) => byWhole.get(w) ?? []).filter((n) => agrees(n, stored, least));
        };
        const lats = near(lat, PAIR_DECIMALS);
        const lons = near(lon, PAIR_DECIMALS);
        let from = 0;
        lons.sort((a, b) => a.start - b.start);
        for (const one of lats.sort((a, b) => a.start - b.start)) {
          while (from < lons.length && lons[from]!.start < one.start - PAIR_WINDOW) from++;
          for (let i = from; i < lons.length && lons[i]!.start <= one.start + PAIR_WINDOW; i++) {
            if (lons[i]!.start !== one.start) found.add(Math.min(one.start, lons[i]!.start));
          }
        }
        for (const stored of [lat, lon]) {
          if (stored.decimals.length < SINGLE_DECIMALS) continue;
          for (const n of near(stored, stored.decimals.length)) if (n.decimals.length >= stored.decimals.length) found.add(n.start);
        }
      }
    }
    // A pair and each of its numbers are one find.
    const out: number[] = [];
    for (const at of [...found].sort((a, b) => a - b)) if (out.length === 0 || at - out.at(-1)! > 40) out.push(at);
    return out;
  };
  const touches = (text: string): boolean => find(text).length > 0
    || (targets.length > 0 && numbersIn(text).some((n) => targets.some((t) => [t.lat, t.lon].some((stored) => agrees(n, stored, 4)))));
  return {
    empty: targets.length === 0 && strings.length === 0,
    uncomparable: entries.filter((e) => targetsOf(e).length === 0 && !e.strings.some((s) => foldedText(s).length >= 3)).length,
    find, touches,
  };
}

/** The line and column, from 1, of each offset. Offsets are in order. */
export function lineColumns(text: string, offsets: number[]): { line: number; column: number }[] {
  let line = 1;
  let start = 0;
  return offsets.map((at) => {
    for (let next = text.indexOf("\n", start); next >= 0 && next < at; next = text.indexOf("\n", start)) {
      line++;
      start = next + 1;
    }
    return { line, column: at - start + 1 };
  });
}
