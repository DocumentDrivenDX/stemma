// The argument map and the places map (CONTRACT-005 J; FR-66, FR-67; US-095 and
// US-096). Every claim, place and position here is invented.
import { describe, expect, test } from "bun:test";
import { InvalidInput, recordStates } from "@stemma/core";
import { argumentMap, exportGraph, FILES, inspect, type MapScope, placesMap } from "@stemma/graph";
import { canonical, type Corpus, loadCorpus, type ProjectContent, recordPath } from "@stemma/records";

type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const by = { kind: "person", name: "An Author" };
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const base = (id: string, kind: string): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by } });
const unreviewed = { review: { state: "unreviewed" } };
const claim = (id: string, role: string, more: Value = {}): Value => ({ ...base(id, "claim"), text: `Invented ${id}`, role, ...unreviewed, ...more });
const inference = (id: string, premises: string[], conclusion: string, relation: string): Value =>
  ({ ...base(id, "inference"), premises, conclusion, relation, ...unreviewed });
const attestation = (id: string, of: string, evidence: string, stance: string): Value =>
  ({ ...base(id, "attestation"), claim: of, evidence, stance, ...unreviewed });

const load = (records: Value[]): Corpus => loadCorpus({
  settings: { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", project_id: "maptests", format: 0 })) },
  records: records.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r)) })),
  sources: [], manuscript: [], research: [],
} satisfies ProjectContent);

const argued = (records: Value[], scope: MapScope = {}) => {
  const corpus = load(records);
  const made = inspect(corpus, { states: true });
  return argumentMap(corpus, made.projection, made.states, scope);
};

const ONE = "chp-invented00001";
const TWO = "chp-invented00002";
const SOURCE = "src-invented00001";
const NOTE = "nte-invented00001";
const AGAINST = "nte-invented00002";
const records: Value[] = [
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

describe("argument map", () => {
  const ids = (map: ReturnType<typeof argued>) => map.nodes.map((n) => n.id);

  test("a chapter's map holds its claims and what is stated to bear on them, and nothing of another chapter", () => {
    const map = argued(records, { chapter: ONE });
    expect(ids(map)).toContain("clm-main0000000001");
    for (const id of ["clm-premise0000001", "clm-rival000000001", "inf-first000000001", "inf-rival000000001", "inf-undercut000001", "con-invented00001", NOTE, AGAINST]) {
      expect(ids(map)).toContain(id);
    }
    for (const id of ["clm-elsewhere00001", "clm-further0000001", "inf-second00000001", "clm-thesis00000001"]) expect(ids(map)).not.toContain(id);
    expect(map.unconnected_thesis.map((t) => t.id)).toEqual(["clm-thesis00000001"]);
    expect(map.nodes.find((n) => n.id === "clm-rival000000001")!.role).toBe("rival_reading");
  });

  test("a branch follows premises as far as they go", () => {
    expect(ids(argued(records, { branch: "clm-main0000000001" }))).toContain("clm-further0000001");
    expect(() => argued(records, { branch: "clm-nothing0000001" })).toThrow(InvalidInput);
  });

  test("only stated relations are links: an undercut points at the relation it undercuts, and unrelated claims have none", () => {
    const map = argued(records);
    expect(map.links.filter((l) => l.relation === "undercuts").map((l) => [l.from, l.to])).toEqual([["inf-undercut000001", "inf-rival000000001"]]);
    expect(map.links.filter((l) => [l.from, l.to].includes("clm-elsewhere00001"))).toEqual([]);
    expect(map.links.filter((l) => l.stance !== undefined).map((l) => [l.from, l.stance])).toEqual([[NOTE, "supports"], [AGAINST, "contradicts"]]);
  });

  test("a link says why it is unverified: unreviewed, and for evidence what its support lacks", () => {
    const map = argued(records);
    const reasons = (record: string) => map.links.find((l) => l.record === record)!.unverified;
    expect(reasons("att-for00000000001")).toEqual(["unreviewed", "no_passage"]);
    expect(reasons("att-against0000001")).toEqual(["unreviewed", "no_support_judgment_for_this_stance"]);
    expect(reasons("inf-first000000001")).toEqual(["unreviewed"]);
  });

  test("an empty scope says why", () => {
    expect(argued(records.filter((r) => r.kind !== "claim"), { chapter: ONE }).empty).toContain("No claim");
  });
});

describe("places map", () => {
  const SHELTER = "plc-invented00001";
  const place = { ...base(SHELTER, "place"), label: "The Invented Shelter" };
  const location = (id: string, more: Value = {}): Value =>
    ({ ...base(id, "place_location"), place: SHELTER, certainty: "possible", method: "stated_by_source", evidence: [SOURCE], ...unreviewed, ...more });
  const point = (lon: string, lat: string) => ({ type: "Point", positions: [{ lon, lat }] });
  const area = { type: "Polygon", positions: [["40", "10"], ["50", "10"], ["50", "20"], ["40", "10"]].map(([lon, lat]) => ({ lon, lat })) };
  const mark = (release: string) => ({ class: "restricted", release, decided: { at: AT, by } });
  const SECRET = "77.123456";
  const SECRET_HERE = SECRET;
  const all: Value[] = [
    records[2]!, place, { ...base("plc-nameonly000001", "place"), label: "A name only" },
    location("loc-one00000000001", { geometry: point("11.5", "22.5"), uncertainty_m: 10_000 }),
    location("loc-two00000000001", { geometry: point("12.5", "23.5") }),
    location("loc-untraced000001", { geometry: point("13.5", "24.5"), evidence: [] }),
    location("loc-nothing0000001", {}),
    location("loc-hidden00000001", { sensitivity: mark("withhold") }),
    // Fields the format does not have, beside a released area's corners, are copied nowhere.
    location("loc-area0000000001", {
      sensitivity: mark("area"), geometry: { ...area, exact: SECRET_HERE, positions: area.positions.map((p) => ({ ...p, exact: SECRET_HERE })) },
    }),
    location("loc-noarea00000001", { sensitivity: mark("area") }),
    // Wrongly held on restricted records, one of them also broken: neither may reach a map.
    location("loc-excess00000001", { sensitivity: mark("withhold"), geometry: point(SECRET, SECRET) }),
    location("loc-broken00000001", { sensitivity: { class: "Restricted", release: "withhold", decided: { at: AT, by } }, geometry: point(SECRET, SECRET) }),
  ];
  const corpus = load(all);
  const made = inspect(corpus, { states: true });
  const map = placesMap(corpus, made.projection, made.states);

  test("two sources' positions stay apart, each with its source and uncertainty, unstated where none is", () => {
    const drawn = map.assertions.filter((a) => !a.restricted);
    expect(drawn.map((a) => [a.location, a.uncertainty_m, a.sources.map((s) => s.id), a.unverified])).toEqual([
      ["loc-one00000000001", 10_000, [SOURCE], ["unreviewed"]], ["loc-two00000000001", undefined, [SOURCE], ["unreviewed"]],
    ]);
  });

  test("what cannot be drawn is listed with the reason, and no name is placed", () => {
    expect(map.not_drawn.map((n) => [n.record.replace(/^records\/place-locations\/|\.json$/g, ""), n.reason]).sort()).toEqual([
      ["loc-broken00000001", "record_left_out"], ["loc-excess00000001", "restricted_not_shown"], ["loc-hidden00000001", "restricted_not_shown"],
      ["loc-noarea00000001", "restricted_no_area"], ["loc-nothing0000001", "no_geometry"], ["loc-untraced000001", "untraced"], ["plc-nameonly000001", "no_location"],
    ]);
  });

  test("a restricted site shows its released area or nothing, and a public location beside it is warned about", () => {
    const areas = map.assertions.filter((a) => a.restricted);
    expect(areas.map((a) => [a.location, a.restricted])).toEqual([["loc-area0000000001", "broad_area"]]);
    expect(canonical(areas[0]!.geometry)).toBe(canonical(area as never));
    expect(map.public_beside_restricted).toEqual([SHELTER]);
    expect(JSON.stringify(map)).not.toContain(SECRET);
  });

  test("the export holds both maps, filtered before they are written", () => {
    const out = exportGraph(corpus, { version: "t" });
    const file = out.files.find((f) => f.name === FILES.maps)!;
    expect(JSON.parse(file.text).places).toEqual(JSON.parse(JSON.stringify(map)));
    expect(out.manifest.files[FILES.maps]).toBeDefined();
    for (const f of out.files) expect([f.name, f.text.includes(SECRET)]).toEqual([f.name, false]);
  });

  test("the same records give the same maps", () => {
    const again = load([...all].reverse());
    const second = inspect(again, { states: true });
    expect(placesMap(again, second.projection, second.states)).toEqual(map);
    expect(argumentMap(again, second.projection, recordStates(again))).toEqual(argumentMap(corpus, made.projection, made.states));
  });
});
