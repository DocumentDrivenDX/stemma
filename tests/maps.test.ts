// The argument map and the places map (CONTRACT-005 J; FR-66, FR-67; US-095 and
// US-096): their data, and where the explorer's drawings put things. Every
// claim, place and position here is invented (maps-fixture.ts).
import { describe, expect, test } from "bun:test";
import { InvalidInput, recordStates } from "@stemma/core";
import { argumentMap, branchOf, exportGraph, FILES, inspect, type LocationAssertion, type MapLink, type MapNode, type MapScope, mapsData, placesMap, servedData } from "@stemma/graph";
import { canonical, type Corpus } from "@stemma/records";
import { answersOf } from "@stemma/server";
import {
  BOX, fitView, gridOf, layoutArgument, LEAST_FITTED, letterOf, MOST_DRAWN_LINKS, MOST_DRAWN_NODES, project, shapesOf, SHEET,
} from "../packages/explorer/src/map-layout.ts";
import { mapHref, mapRouteOf } from "../packages/explorer/src/route.ts";
import {
  AGAINST, area, ARGUMENT, attestation, base, claim, inference, load, NOTE, ONE, PLACES, point, SECRET, SHELTER, SOURCE, TWO, unreviewed, type Value,
} from "./maps-fixture.ts";

const made = (corpus: Corpus) => inspect(corpus, { states: true });
const argued = (records: Value[], scope: MapScope = {}) => {
  const corpus = load(records);
  const { projection, states } = made(corpus);
  return argumentMap(corpus, projection, states, scope);
};
const records = ARGUMENT;

/** The fixture with more to walk: evidence as a premise, an undercut of an undercut, a circle, and related constructs. */
const tangled: Value[] = [
  ...records.filter((r) => r.kind !== "construct"),
  { ...base("con-invented00001", "construct"), label: { value: "invented construct" }, ownership: "author", definition: "Made up.", ...unreviewed },
  { ...base("con-invented00002", "construct"), label: { value: "second construct" }, ownership: "author", definition: "Made up too.", ...unreviewed, relations: [{ lid: "r1", type: "refines", target: "con-invented00001" }] },
  claim("clm-uses0000000001", "claim", { constructs: ["con-invented00002", "con-invented00001"], chapters: [TWO] }),
  claim("clm-doubt000000001", "objection"),
  attestation("att-premise0000001", "clm-elsewhere00001", NOTE, "supports"),
  inference("inf-evidence000001", ["att-premise0000001", "clm-doubt000000001"], "clm-uses0000000001", "supports"),
  inference("inf-deeper00000001", ["clm-doubt000000001"], "inf-undercut000001", "undercuts"),
  inference("inf-circle00000001", ["clm-main0000000001"], "clm-premise0000001", "supports"),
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

  test("the page's branch of the whole map, and each chapter's map by reference, are what the same scope gives", () => {
    const corpus = load(tangled);
    const { projection, states } = made(corpus);
    const data = mapsData(corpus, projection, states);
    const claims = data.argument.nodes.filter((n) => n.kind === "claim").map((n) => n.id);
    expect(claims.length).toBeGreaterThan(6);
    for (const id of claims) {
      const scoped = argumentMap(corpus, projection, states, { branch: id });
      expect([id, branchOf(data.argument, id)]).toEqual([id, { nodes: scoped.nodes, links: scoped.links }]);
    }
    expect(data.chapter_maps.map((c) => c.chapter)).toEqual([ONE, TWO]);
    for (const chapter of data.chapter_maps) {
      const scoped = argumentMap(corpus, projection, states, { chapter: chapter.chapter });
      expect(chapter.nodes).toEqual(scoped.nodes.map((n) => n.id));
      expect(new Set(chapter.links.map((i) => data.argument.links[i]!))).toEqual(new Set(scoped.links));
      expect([chapter.unconnected_thesis, chapter.not_drawn]).toEqual([scoped.unconnected_thesis, scoped.not_drawn]);
    }
    expect(branchOf(data.argument, NOTE)).toEqual({ nodes: [], links: [] });
  });
});

describe("places map", () => {
  const all: Value[] = [records.find((r) => r.id === SOURCE)!, ...PLACES];
  const corpus = load(all);
  const { projection, states } = made(corpus);
  const map = placesMap(corpus, projection, states);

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

  test("the export and its page hold both maps, filtered before they are written", () => {
    const template = Object.values(["BANNER", "MODULE", "GRAPH", "SOURCEVIEWS", "MANUSCRIPT", "MAPS"]).map((n) => `<i>__STEMMA_${n}_JSON__</i>`).join("");
    const out = exportGraph(corpus, { version: "t", template });
    const file = out.files.find((f) => f.name === FILES.maps)!;
    expect(JSON.parse(file.text).places).toEqual(JSON.parse(JSON.stringify(map)));
    expect(out.manifest.files[FILES.maps]).toBeDefined();
    expect(out.files.find((f) => f.name === "explorer.html")!.text).toContain(file.text);
    for (const f of out.files) expect([f.name, f.text.includes(SECRET)]).toEqual([f.name, false]);
  });

  test("the served data answers the same maps and says which there are, with no restricted position", async () => {
    const data = servedData(corpus, { version: "t" });
    const answer = await answersOf(data);
    const body = (await answer("maps", {})).body;
    expect(JSON.parse(body).result).toEqual(JSON.parse(exportGraph(corpus, { version: "t" }).files.find((f) => f.name === FILES.maps)!.text));
    expect(JSON.parse((await answer("boot", {})).body).result.maps).toEqual({ argument: false, places: true });
    for (const route of ["boot", "maps"]) expect((await answer(route, {})).body).not.toContain(SECRET);
    expect(JSON.stringify(data.maps)).not.toContain(SECRET);
  });

  test("the same records give the same maps", () => {
    const again = load([...all].reverse());
    const second = made(again);
    expect(placesMap(again, second.projection, second.states)).toEqual(map);
    expect(argumentMap(again, second.projection, recordStates(again))).toEqual(argumentMap(corpus, projection, states));
  });
});

describe("where the drawings put things", () => {
  const node = (i: number, role = "claim"): MapNode => ({ id: `clm-${String(i).padStart(14, "0")}`, kind: "claim", role, label: `Invented ${i}`, states: [] });
  const link = (from: MapNode, to: MapNode, relation = "supports"): MapLink => ({ from: from.id, to: to.id, record: from.id, relation, states: [], unverified: [] });

  test("an argument drawing is bounded, keeps what is joined together, and no two boxes overlap", () => {
    const nodes = Array.from({ length: 400 }, (_, i) => node(i, i === 399 ? "thesis" : "claim"));
    // A chain to the thesis, a circle, and many claims of nothing.
    const links = [...nodes.slice(0, 5).map((n, i) => link(n, i === 0 ? nodes[399]! : nodes[i - 1]!)), link(nodes[10]!, nodes[11]!), link(nodes[11]!, nodes[10]!)];
    const layout = layoutArgument(nodes, links);
    expect(layout.placed.length).toBe(MOST_DRAWN_NODES);
    const at = new Map(layout.placed.map((p) => [p.node.id, p]));
    // The thesis is at the left, and each premise one column further to the right.
    expect([399, 0, 1, 2].map((i) => at.get(nodes[i]!.id)!.x)).toEqual([0, 1, 2, 3].map((c) => BOX.margin + c * (BOX.width + BOX.across)));
    for (const a of layout.placed) {
      expect(a.x + BOX.width).toBeLessThanOrEqual(layout.width);
      for (const b of layout.placed) if (a !== b) expect(a.x === b.x && Math.abs(a.y - b.y) < BOX.height).toBe(false);
    }
    expect(layoutArgument(nodes, links)).toEqual(layout);
    const many = Array.from({ length: 500 }, () => link(nodes[1]!, nodes[0]!));
    expect(layoutArgument(nodes.slice(0, 2), many).drawn.length).toBe(MOST_DRAWN_LINKS);
  });

  test("a line that passes a column runs beside its boxes, and links that end at one item end apart", () => {
    const [thesis, middle, other, premise] = [node(0, "thesis"), node(1), node(2), node(3)];
    // The premise bears on the thesis both directly and through another claim.
    const layout = layoutArgument([thesis, middle, other, premise], [link(middle, thesis), link(other, thesis), link(premise, middle), link(premise, thesis)]);
    const long = layout.drawn.find((d) => d.link.from === premise.id && d.link.to === thesis.id)!;
    expect(long.by.length).toBe(1);
    for (const stop of long.by) for (const box of layout.placed) expect(box.x === stop.x && stop.y > box.y && stop.y < box.y + BOX.height).toBe(false);
    const ends = layout.drawn.filter((d) => d.link.to === thesis.id).map((d) => d.end);
    expect(new Set(ends).size).toBe(3);
  });

  const asserted = (geometry: unknown, uncertainty_m?: number): LocationAssertion => ({
    place: SHELTER, place_label: "Invented", location: "loc-x", geometry: geometry as never, certainty: "possible", method: "stated_by_source",
    sources: [], states: [], unverified: [], ...(uncertainty_m === undefined ? {} : { uncertainty_m }),
  });
  const inside = (points: [number, number][]) => points.every(([x, y]) => x >= 0 && x <= SHEET.width && y >= 0 && y <= SHEET.height);

  test("places on both sides of the 180th meridian stay beside each other, and the fitted view holds them", () => {
    const shapes = shapesOf([asserted(point("179.5", "-17")), asserted(point("-179.5", "-18"), 20_000)]);
    const [a, b] = shapes.map((s) => s.points[0]![0]);
    expect(Math.abs(a! - b!)).toBeCloseTo(1, 6);
    const view = fitView(shapes);
    expect(inside(shapes.map((s) => project(view, ...s.points[0]!)))).toBe(true);
    expect(view.span).toBeLessThan(5);
    expect(gridOf(view).lon.map((l) => l.label)).toContain("180°");
    expect(gridOf(view).lat.every((l) => l.label.endsWith("S"))).toBe(true);
  });

  test("one location is never fitted so close that it reads as a site plan, and letters go on past Z", () => {
    const shapes = shapesOf([asserted(point("11.500001", "22.500001"))]);
    expect(fitView(shapes).span).toBe(LEAST_FITTED);
    expect([0, 25, 26, 701, 702].map(letterOf)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
    // North is up and east is right.
    const view = fitView(shapesOf([asserted(area)]));
    const [low, high] = [project(view, 40, 10), project(view, 50, 20)];
    expect([high[0] > low[0], high[1] < low[1], inside([low, high])]).toEqual([true, true, true]);
  });

  test("a map's scope and chosen place are in the address, and no other view's address is a map's", () => {
    for (const route of [
      { map: "argument" }, { map: "argument", scope: { kind: "chapter", id: ONE } }, { map: "argument", scope: { kind: "branch", id: "clm-a/b #?" } },
      { map: "places" }, { map: "places", place: SHELTER },
    ] as const) expect(mapRouteOf(mapHref(route))).toEqual(route);
    expect(mapRouteOf("#/maps/argument/branch/%")).toEqual({ map: "argument" });
    for (const hash of ["#/explore/stemma", "#/maps", "#/maps/other", "#/manuscript", ""]) expect(mapRouteOf(hash)).toBeUndefined();
  });
});
