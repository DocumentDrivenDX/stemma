// An invented argument and invented places, for the maps' tests: in memory, and
// written to disk for a served run. Every claim, place and position is made up.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonical, type Corpus, loadCorpus, type ProjectContent, recordPath } from "@stemma/records";

export type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const by = { kind: "person", name: "An Author" };
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
export const base = (id: string, kind: string): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by } });
export const unreviewed = { review: { state: "unreviewed" } };
export const claim = (id: string, role: string, more: Value = {}): Value => ({ ...base(id, "claim"), text: `Invented ${id}`, role, ...unreviewed, ...more });
export const inference = (id: string, premises: string[], conclusion: string, relation: string): Value =>
  ({ ...base(id, "inference"), premises, conclusion, relation, ...unreviewed });
export const attestation = (id: string, of: string, evidence: string, stance: string): Value =>
  ({ ...base(id, "attestation"), claim: of, evidence, stance, ...unreviewed });

export const content = (records: Value[]): ProjectContent => ({
  settings: { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", project_id: "maptests", format: 0 })) },
  records: records.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r as never)) })),
  sources: [], manuscript: [], research: [],
});

export const load = (records: Value[]): Corpus => loadCorpus(content(records));

/** Writes the records into a new project at `dir`. */
export function writeProject(dir: string, records: Value[]): string {
  const made = content(records);
  for (const file of [made.settings, ...made.records]) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.bytes!);
  }
  return dir;
}

export const ONE = "chp-invented00001";
export const TWO = "chp-invented00002";
export const SOURCE = "src-invented00001";
export const NOTE = "nte-invented00001";
export const AGAINST = "nte-invented00002";

export const ARGUMENT: Value[] = [
  { ...base(ONE, "chapter"), order: 1, title: "One", matter: "body" },
  { ...base(TWO, "chapter"), order: 2, title: "Two", matter: "body" },
  { ...base(SOURCE, "source"), citation_key: "invented", type: "book", intake: "raw", admission: "candidate", title: { value: "An invented book" } },
  { ...base(NOTE, "note"), type: "comment", source: SOURCE, body: "An invented note for.", ...unreviewed },
  { ...base(AGAINST, "note"), type: "comment", source: SOURCE, body: "An invented note against.", ...unreviewed },
  { ...base("con-invented00001", "construct"), label: { value: "invented construct" }, ownership: "author", definition: "Made up.", ...unreviewed },
  claim("clm-thesis00000001", "thesis"),
  claim("clm-main0000000001", "claim", { chapters: [ONE], constructs: ["con-invented00001"] }),
  claim("clm-premise0000001", "claim"),
  claim("clm-further0000001", "claim"),
  claim("clm-rival000000001", "rival_reading"),
  claim("clm-elsewhere00001", "claim", { chapters: [TWO] }),
  attestation("att-for00000000001", "clm-main0000000001", NOTE, "supports"),
  attestation("att-against0000001", "clm-main0000000001", AGAINST, "contradicts"),
  inference("inf-first000000001", ["clm-premise0000001"], "clm-main0000000001", "supports"),
  inference("inf-second00000001", ["clm-further0000001"], "clm-premise0000001", "supports"),
  inference("inf-rival000000001", ["clm-rival000000001"], "clm-main0000000001", "attacks"),
  inference("inf-undercut000001", ["clm-premise0000001"], "inf-rival000000001", "undercuts"),
];

export const SHELTER = "plc-invented00001";
export const FORD = "plc-invented00002";
const location = (id: string, place: string, more: Value = {}): Value =>
  ({ ...base(id, "place_location"), place, certainty: "possible", method: "stated_by_source", evidence: [SOURCE], ...unreviewed, ...more });
export const point = (lon: string, lat: string) => ({ type: "Point", positions: [{ lon, lat }] });
export const area = { type: "Polygon", positions: [["40", "10"], ["50", "10"], ["50", "20"], ["40", "10"]].map(([lon, lat]) => ({ lon, lat })) };
export const mark = (release: string) => ({ class: "restricted", release, decided: { at: AT, by } });
/** A position held, wrongly or in a field the format lacks, by restricted records. No output may hold it. */
export const SECRET = "77.123456";

/** Without the source, which `ARGUMENT` holds. */
export const PLACES: Value[] = [
  { ...base(SHELTER, "place"), label: "The Invented Shelter" },
  { ...base(FORD, "place"), label: "The Invented Ford" },
  { ...base("plc-nameonly000001", "place"), label: "A name only" },
  location("loc-one00000000001", SHELTER, { geometry: point("11.5", "22.5"), uncertainty_m: 10_000 }),
  location("loc-two00000000001", SHELTER, { geometry: point("12.5", "23.5") }),
  location("loc-untraced000001", SHELTER, { geometry: point("13.5", "24.5"), evidence: [] }),
  location("loc-nothing0000001", SHELTER, {}),
  location("loc-hidden00000001", FORD, { sensitivity: mark("withhold") }),
  // Fields the format does not have, beside a released area's corners, are copied nowhere.
  location("loc-area0000000001", SHELTER, {
    sensitivity: mark("area"), geometry: { ...area, exact: SECRET, positions: area.positions.map((p) => ({ ...p, exact: SECRET })) },
  }),
  location("loc-noarea00000001", FORD, { sensitivity: mark("area") }),
  // Wrongly held on restricted records, one of them also broken: neither may reach a map.
  location("loc-excess00000001", FORD, { sensitivity: mark("withhold"), geometry: point(SECRET, SECRET) }),
  location("loc-broken00000001", FORD, { sensitivity: { class: "Restricted", release: "withhold", decided: { at: AT, by } }, geometry: point(SECRET, SECRET) }),
];
