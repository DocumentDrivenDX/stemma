// Place records and restricted sites (CONTRACT-001 H; CONTRACT-002 B12 and C;
// FR-68 and FR-81; US-097, US-098 and US-105). Every place and position here is
// invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  annotationListing, buildBody, emptyChapters, emptyManuscript, InvalidInput, planAnnotation, planEdit, planRestrictedMark, planRestrictedSet,
  planReviewed, prepareRecord, readEntry, restrictedMatcher, restrictedResults, type RestrictedEntry, runChecks, unconvertedResults,
  unreviewedListing, WITHHELD_VALUE, withholdFindings, withholdRestricted,
} from "@stemma/core";
import { exportGraph } from "@stemma/graph";
import { configHome } from "@stemma/workspace";
import { manuscriptFile } from "../packages/graph/src/manuscript.ts";
import { canonical, type Corpus, digest, loadCorpus, type ProjectContent, recordPath } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";
import { makePdf } from "./pdf.ts";

type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const NOW = new Date("2026-02-01T10:00:00Z");
const person = { kind: "person", name: "An Author" } as const;
const model = { kind: "model", name: "a-model" } as const;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The invented exact position, and every part of it that no output may hold. */
const LAT = "-12.345678";
const LON = "98.765432";
const SECRETS = ["12.345678", "98.765432", "12.3456", "98.7654"];
const POINT = { type: "Point", positions: [{ lon: LON, lat: LAT }] };
const ring = (corners: [string, string][]) => ({ type: "Polygon", positions: [...corners, corners[0]!].map(([lon, lat]) => ({ lon, lat })) });
const AREA = ring([["90", "-20"], ["110", "-20"], ["110", "-5"]]);

const clean = (what: string, text: string): void => {
  for (const secret of SECRETS) expect([what, secret, text.includes(secret)]).toEqual([what, secret, false]);
};

const base = (id: string, kind: string, by: object = person): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by } });
const PLACE = "plc-invented00001";
const SOURCE = "src-invented00001";
const SITE = "loc-invented00001";
const place = { ...base(PLACE, "place"), label: "The Invented Shelter" };
const source = { ...base(SOURCE, "source"), citation_key: "invented", type: "book", intake: "raw", admission: "candidate", title: { value: "An invented survey" } };
const location = (more: Value = {}, id = SITE): Value =>
  ({ ...base(id, "place_location"), place: PLACE, certainty: "probable", method: "surveyed", evidence: [SOURCE], review: { state: "unreviewed" }, ...more });
const mark = (release: string, by: object = person) => ({ class: "restricted", release, decided: { at: AT, by } });
const restricted = (more: Value = {}) => location({ sensitivity: mark("withhold"), ...more });

const project = (records: Value[], more: Partial<ProjectContent> = {}): ProjectContent => ({
  settings: { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", project_id: "restrictedtests", format: 0 })) },
  records: records.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r)) })),
  sources: [], manuscript: [], research: [], ...more,
});
const load = (records: Value[], more: Partial<ProjectContent> = {}): Corpus => loadCorpus(project(records, more));
const note = (text: string) => ({ path: "research/2026-01-05-survey.md", bytes: bytes(`# Survey\n\n${text}\n`) });
const entry = (more: Partial<RestrictedEntry> = {}): RestrictedEntry => ({ location_id: SITE, geometry: POINT, strings: [], earlier: [], ...more });
const stored = (entries = [entry()]) => ({ present: true, entries, unreadable: [] });

describe("place record rules", () => {
  const problems = (record: Value) => load([place, source, record]).records.flatMap((f) => f.problems.map((p) => p.code));

  test("sound places are fully checked", () => {
    const corpus = load([place, source, location({ geometry: POINT }), restricted({ id: "loc-invented00002" }), location({ sensitivity: mark("area"), geometry: AREA }, "loc-invented00003")]);
    expect(corpus.records.flatMap((f) => f.problems)).toEqual([]);
    expect(runChecks(corpus, {}).body.not_run).toEqual([]);
  });

  test.each<[string, Value, string]>([
    ["a latitude out of range", { geometry: { type: "Point", positions: [{ lon: "10", lat: "91" }] } }, "bad_position"],
    ["a polygon that is not closed", { geometry: { type: "Polygon", positions: ring([["1", "1"], ["2", "1"], ["2", "2"]]).positions.slice(0, 3) } }, "bad_geometry"],
    ["a polygon of one corner", { geometry: { type: "Polygon", positions: Array(4).fill({ lon: "1", lat: "1" }) } }, "bad_geometry"],
    ["a mark lifted by a model", { sensitivity: { class: "public", release: "exact", decided: { at: AT, by: model } } }, "public_not_by_person"],
    ["a public location asked to be withheld", { sensitivity: { class: "public", release: "withhold", decided: { at: AT, by: person } } }, "public_release_not_exact"],
    ["a restricted location released exactly", { sensitivity: mark("exact") }, "restricted_release_exact"],
    ["an area released by a model", { sensitivity: mark("area", model) }, "release_not_by_person"],
  ])("%s breaks a rule, and the finding gives no value", (_what, more, code) => {
    expect(problems(location(more)).map(String)).toContain(code);
  });

  test("an area a model released is never shown", () => {
    const out = exportGraph(load([place, source, location({ sensitivity: mark("area", model), geometry: ring([["98.765432", "-12.345678"], ["99", "-12"], ["99", "-13"]]) })]), { version: "t" });
    for (const f of out.files) clean(f.name, f.text);
  });
});

describe("what no command writes or shows", () => {
  const add = (input: Value) => prepareRecord({ kind: "place_location", input: JSON.stringify(input), actor: model, now: NOW, token: () => "added000000000001" });
  const input = (more: Value) => ({ place: PLACE, certainty: "probable", method: "surveyed", evidence: [SOURCE], ...more });
  const refused = (work: () => unknown): string => {
    try {
      work();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidInput);
      return (error as Error).message;
    }
    throw new Error("it was not refused");
  };

  test.each<[string, Value]>([
    ["an exact point", { sensitivity: { class: "restricted", release: "withhold" }, geometry: POINT }],
    ["a mark in the wrong letter case", { sensitivity: { class: "Restricted", release: "withhold" }, geometry: POINT }],
    ["a point offered as an area", { sensitivity: { class: "restricted", release: "area", decided: { at: AT, by: person } }, geometry: POINT }],
    ["a field of its own", { sensitivity: { class: "restricted", release: "withhold" }, exact_position: `${LAT}, ${LON}` }],
    ["an extension", { sensitivity: { class: "restricted", release: "withhold" }, x: { "me.at": `${LAT}, ${LON}` } }],
  ])("record add refuses %s on a restricted location, without repeating it", (_what, more) => {
    clean("message", refused(() => add(input(more))));
  });

  test("record add takes a restricted location with no geometry, and stamps who marked it", () => {
    const made = JSON.parse(add(input({ sensitivity: { class: "restricted", release: "withhold" } })).text);
    expect(made.sensitivity.decided.by).toEqual(model);
  });

  test("record edit cannot lift the mark, and only a person sets a broad area", () => {
    const corpus = load([place, source, location({ sensitivity: mark("area") })]);
    const edit = (change: object, actor: typeof person | typeof model = person) => planEdit({ corpus, id: SITE, input: JSON.stringify(change), actor, now: NOW });
    refused(() => edit({ unset: ["sensitivity"] }));
    refused(() => edit({ set: { sensitivity: { class: "public" } } }));
    refused(() => edit({ set: { geometry: AREA } }, model));
    clean("message", refused(() => edit({ set: { geometry: POINT } })));
    expect(JSON.parse(edit({ set: { geometry: AREA } }).record!.text).geometry).toEqual(AREA);
  });

  const excess = restricted({ geometry: POINT });

  test("no digest of a record that wrongly holds a position is printed, marked, noted, or edited", () => {
    const corpus = load([place, source, excess]);
    const listed = unreviewedListing(corpus).items.find((i) => i.record === SITE)!;
    expect(listed.content_sha256).toBeUndefined();
    clean("unreviewed list", JSON.stringify(listed));
    const { review: _r, created: _c, ...content } = excess;
    refused(() => planReviewed(corpus, { targets: [`${SITE}@${digest(content)}`], actor: person, now: NOW, token: () => "batch00000000001" }));
    refused(() => planEdit({ corpus, id: SITE, input: '{"set":{"certainty":"certain"}}', actor: person, now: NOW }));
    const found = { finding_key: "k", check: "record.valid", outcome: "fail", item: { record: SITE, content_sha256: digest(content) } };
    refused(() => planAnnotation(corpus, [found as never], { finding: "k", effect: "explain", reason: "r", actor: person, now: NOW, token: () => "note000000000001" }));
  });

  test("the check reports a record that holds its position, with or without the store", () => {
    const corpus = load([place, source, excess]);
    const results = restrictedResults(corpus, { present: false, entries: [], unreadable: [] });
    expect(results.map((r) => r.reason_code).sort()).toEqual(["record_holds_value", "store_absent"]);
    clean("results", JSON.stringify(results));
    clean("report", JSON.stringify(runChecks(corpus, {}).body));
  });
});

describe("restricted mark", () => {
  const open = location({ geometry: POINT });
  const { review: _r, created: _c, ...content } = open;
  const old = digest(content);
  const reviewed = { ...open, review: { state: "reviewed", content_sha256: old, decided: { at: AT, by: person } } };
  const annotation = {
    ...base("ann-invented00001", "annotation"), effect: "explain", check: "record.valid", finding_key: "k", reason: "r", written: { at: AT, by: person },
    item: { record: SITE, content_sha256: old },
  };
  const ask = (records: Value[], to: string, release: string, actor: typeof person | typeof model = person, held?: RestrictedEntry) =>
    planRestrictedMark({ corpus: load(records), id: SITE, class: to, release, actor, now: NOW, held });

  test.each([model, person])("restricting a public location moves its position out, with every digest made from it ($kind)", (actor) => {
    const plan = ask([place, source, reviewed, annotation], "restricted", "withhold", actor);
    expect(plan.moved).toBe(true);
    expect(plan.store!.geometry).toEqual(POINT);
    for (const f of plan.files) {
      clean(f.path, f.text);
      expect(f.text).not.toContain(old);
    }
    expect(plan.notes_cleared).toEqual(["ann-invented00001"]);
    expect(JSON.parse(plan.files[0]!.text).review.state).toBe(actor.kind === "person" ? "reviewed" : "unreviewed");
  });

  test("a public polygon is the exact position, so it never stays as the broad area", () => {
    const plan = ask([place, source, location({ geometry: AREA })], "restricted", "area");
    expect(plan.moved).toBe(true);
    expect(JSON.parse(plan.files[0]!.text).geometry).toBeUndefined();
  });

  test("only a person makes a location public or releases an area", () => {
    for (const [to, release] of [["public", "exact"], ["restricted", "area"]] as const) {
      expect(() => ask([place, source, restricted()], to, release, model)).toThrow(InvalidInput);
    }
    const out = JSON.parse(ask([place, source, restricted()], "public", "exact").files[0]!.text);
    // The stored value is never put back by a command.
    expect([out.sensitivity.class, out.geometry]).toEqual(["public", undefined]);
  });

  test("withholding a released area removes it, and stores nothing in its place", () => {
    const plan = ask([place, source, location({ sensitivity: mark("area"), geometry: AREA })], "restricted", "withhold", model);
    expect([plan.area_removed, plan.moved, plan.store]).toEqual([true, false, undefined]);
  });

  test("a value that is replaced is still looked for", () => {
    const corpus = load([place, source, restricted()]);
    const next = planRestrictedSet(corpus, SITE, JSON.stringify({ geometry: { type: "Point", positions: [{ lon: "10.111111", lat: "20.222222" }] } }), entry());
    expect(next.earlier).toEqual([POINT]);
  });

  test("restricted set takes only a restricted location, and no error repeats what was typed", () => {
    expect(() => planRestrictedSet(load([place, source, location()]), SITE, JSON.stringify({ geometry: POINT }), undefined)).toThrow(InvalidInput);
    const corpus = load([place, source, restricted()]);
    for (const input of [`{"geometry": ${LAT}, ${LON}`, JSON.stringify({ geometry: { type: "Point", positions: [{ lon: Number(LON), lat: LAT }] } }), JSON.stringify({ geometry: { ...POINT, [LAT]: 1 } })]) {
      try {
        planRestrictedSet(corpus, SITE, input, undefined);
        throw new Error("it was not refused");
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidInput);
        clean("message", (error as Error).message);
      }
    }
  });
});

describe("looking for stored values", () => {
  const matcher = restrictedMatcher([entry({ strings: ["Third ledge above the invented ford"] })]);

  test.each<[string, string]>([
    ["latitude then longitude", `The shelter is at ${LAT}, ${LON}.`],
    ["longitude then latitude in a list", `[${LON}, ${LAT}]`],
    ["a record's two lines", `"lat": "${LAT}",\n "lon": "${LON}"`],
    ["cut to four decimals", "12.3456 S, 98.7654 E"],
    ["rounded to three decimals", "at 12.346 and 98.765"],
    ["one number in full", `latitude ${LAT.slice(1)}`],
    ["degrees, minutes and seconds", "12°20′44.4″S 98°45′55.6″E"],
    ["a listed string, in other letters and spacing", "the THIRD LEDGE above\n the invented ford"],
  ])("finds %s", (_what, text) => {
    expect(matcher.find(text).length).toBeGreaterThan(0);
  });

  test.each<[string, string]>([
    ["one number cut short", "a ratio of 12.3456 was measured"],
    ["two numbers far apart", `12.345 ${"words ".repeat(60)} 98.765`],
    ["other numbers", "pages 12, 98 and version 1.12.345"],
    ["another site", "13°20′44″S 98°45′55″E"],
  ])("does not take %s for the site", (_what, text) => {
    expect(matcher.find(text)).toEqual([]);
  });

  test.each<[string, string]>([
    ["cut in one number and rounded in the other", "lat 12.345 lon 98.766"],
    ["one up in the last of three decimals", "12.346, 98.766"],
    ["one up in the last of four decimals", "12.3457 and 98.7655"],
    ["one off in the last of all six, alone", "latitude 12.345679"],
  ])("finds a value %s", (_what, text) => {
    expect(matcher.find(text).length).toBeGreaterThan(0);
  });

  test("one unit is found across a whole number, whichever side was stored", () => {
    const at = (lat: string, lon: string) => restrictedMatcher([entry({ geometry: { type: "Point", positions: [{ lat, lon }] } })]);
    expect(at("10.0000", "20.0000").find("9.999 by 19.999")).toHaveLength(1);
    expect(at("9.9998", "19.9998").find("10.000 by 20.000")).toHaveLength(1);
    // More than one unit of the last decimal both give is another place.
    expect(at("10.0001", "20.0001").find("9.999 by 19.999")).toEqual([]);
    expect(at("10.0001", "20.0001").find("9.9999 by 19.9999")).toEqual([]);
  });

  test.each<[string, string]>([
    ["two numbers more than one unit away", "12.344 and 98.767"],
    ["only two decimals", "12.35, 98.77"],
    ["decimal commas", "12,345678 98,765432"],
    ["scientific notation", "1.2345678e1 and 9.8765432e1"],
  ])("still does not match %s", (_what, text) => {
    expect(matcher.find(text)).toEqual([]);
  });

  test("a withheld finding's key comes from its check, subject and place among them, never from the hidden text", () => {
    const corpus = load([place, source, restricted()]);
    const block = (text: string) => ({ path: "manuscript/chp-invented00001.md", line: 3, chapter: "chp-invented00001", text });
    const hidden = [`<div>${LAT}, ${LON}</div>`, "<div>12.3456, 98.7654</div>"].map((text) => unconvertedResults([block(text)]));
    // The finding quotes none of the block, so only what its key was made from shows that it must go.
    const [one, two] = hidden.map((made) => withholdFindings(made, corpus, stored())[0]!);
    expect([one!.withheld, one!.finding_key === hidden[0]![0]!.finding_key]).toEqual([true, false]);
    expect(two!.finding_key).toBe(one!.finding_key);
    // Done again, as a build does over the report of `check`, the keys stay as they are.
    expect(withholdFindings([one!], corpus, stored())[0]!.finding_key).toBe(one!.finding_key);
    // Two of one check and subject keep keys of their own, whichever order they came in.
    const both = [...unconvertedResults([block(`${LAT}, ${LON}`)]), ...unconvertedResults([{ ...block(`${LON} ${LAT}`), line: 9 }])];
    const keys = (made: typeof both) => withholdFindings(made, corpus, stored()).map((r) => [r.evidence[0]!.value, r.finding_key]).sort();
    expect(new Set(keys(both).map(([, key]) => key)).size).toBe(2);
    expect(keys([...both].reverse())).toEqual(keys(both));
    // One that holds nothing of a value keeps the key notes were written on.
    const plain = unconvertedResults([block("<div>nothing here</div>")]);
    expect(withholdFindings(plain, corpus, stored())[0]!.finding_key).toBe(plain[0]!.finding_key);
    expect(JSON.stringify(withholdFindings(hidden[0]!, corpus, stored()))).not.toContain(hidden[0]![0]!.finding_key);
  });

  test("a note written before the value was stored is listed without the old key", () => {
    const files = { research: [note(`We stood at ${LAT}, ${LON} at dawn.`)] };
    const before = runChecks(load([place, source, restricted()], files), {}).body.results;
    const found = before.find((r) => r.check === "coordinate.stray" && r.open)!;
    const made = planAnnotation(load([place, source, restricted()], files), before, { finding: found.finding_key, effect: "explain", reason: "r", actor: person, now: NOW, token: () => "note000000000003" });
    const corpus = load([place, source, restricted(), JSON.parse(made.text)], files);
    // A finding whose key is made from hidden text, with the note already on it.
    const noted = unconvertedResults([{ path: "manuscript/chp-invented00001.md", line: 3, chapter: "chp-invented00001", text: `${LAT}, ${LON}` }])
      .map((r) => ({ ...r, annotations: [{ id: made.id, effect: "explain", by: "person An Author", reason: "r" }] }));
    const old = noted[0]!.finding_key;
    const record = { ...JSON.parse(made.text), check: "build.unconverted", finding_key: old };
    const now = withholdFindings(noted, corpus, stored());
    const listed = annotationListing(load([place, source, restricted(), record], files), now).items[0]!;
    expect([listed.applies, listed.finding_key]).toEqual([true, now[0]!.finding_key]);
    expect(listed.finding_key).not.toBe(old);
  });

  test("a build's notes and the names of the files compared are withheld too", () => {
    const corpus = load([place, source, restricted()], { research: [{ path: `research/${LAT}.md`, bytes: bytes("# A\n") }] });
    const checked = runChecks(corpus, {}, stored()).body;
    const built = buildBody(corpus, checked, "draft", [], { citation_style: { id: "s", placement: "notes" }, style_status: "unverified", notes: [`Index: ${LAT}`, "A plain note."] });
    const out = withholdRestricted(built, corpus, stored());
    clean("report", JSON.stringify(out));
    expect(out.build!.notes).toEqual([WITHHELD_VALUE, "A plain note."]);
  });

  test("a folder on Windows that is not named in full is not where the store goes", () => {
    for (const APPDATA of ["appdata", ".\\appdata", "\\appdata", "C:appdata", ""]) {
      expect(configHome({ APPDATA }, "win32")).toBe(join(homedir(), "AppData", "Roaming"));
    }
    for (const APPDATA of ["C:\\Users\\invented\\AppData\\Roaming", "\\\\host\\share\\roaming"]) expect(configHome({ APPDATA }, "win32")).toBe(APPDATA);
  });

  test("the chapters' keys, places and takeover's own words are searched for coordinates", () => {
    const view = { state: "not_exported", why: "" } as never;
    for (const field of [{ locator: `${LAT}, ${LON}` }, { key: `${LAT}, ${LON}` }, { original: { sentence: `At ${LAT}, ${LON}.` } }]) {
      const chapters = {
        ...emptyChapters(""), state: "read" as const,
        notes: [{ number: 1, label: "1", endnote: false, written: true, body: [], citations: [{ key: "invented", quoted: [], view, ...field }] }],
      };
      const made = manuscriptFile({ ...emptyManuscript("none"), chapters }, {});
      expect(made.warnings.find((w) => w.code === "coordinates_in_manuscript")?.records).toEqual(["chapter note 1"]);
    }
  });

  test("the check gives the file and position and never the value, for prose in a note", () => {
    const corpus = load([place, source, restricted()], { research: [note(`We stood at ${LAT}, ${LON} at dawn.`)] });
    const report = runChecks(corpus, {}, stored()).body;
    const leak = report.results.filter((r) => r.check === "restricted.leak" && r.open);
    expect(leak.map((r) => [r.subject, r.evidence.find((e) => e.name === "position")?.value])).toEqual([["research/2026-01-05-survey.md", "line 3, column 14"]]);
    clean("report", JSON.stringify(report));
  });

  test("a public location is not looked for once a person made it public", () => {
    const corpus = load([place, source, location({ geometry: POINT })]);
    expect(runChecks(corpus, {}, stored()).body.results.filter((r) => r.check === "restricted.leak")).toEqual([]);
  });

  test("without the store the comparison is reported as not made", () => {
    const results = runChecks(load([place, source, restricted()]), {}).body.results.filter((r) => r.check === "restricted.leak");
    expect(results.map((r) => [r.outcome, r.reason_code, r.open])).toEqual([["unverifiable", "store_absent", true]]);
  });

  test("no field of any other finding keeps a stored value, nor a digest of the text that held it", () => {
    const corpus = load([place, source, restricted()]);
    const body = runChecks(corpus, {}, stored()).body;
    const found = {
      ...body.results[0]!, evidence: [{ name: "figure", class: "manuscript" as const, value: LAT }],
      sentence: { text: `It lies at ${LAT}, ${LON}.`, sha256: "a".repeat(64) }, item: { record: SITE, content_sha256: "b".repeat(64) },
    };
    const out = withholdRestricted({ ...body, results: [found], numbers_left_out: [{ subject: "s", where: "w", number: "98.765432", rule: "version" as never }] }, corpus, stored());
    clean("report", JSON.stringify(out));
    expect(JSON.stringify(out)).toContain(WITHHELD_VALUE);
    expect([out.results[0]!.sentence, out.results[0]!.item, out.results[0]!.withheld]).toEqual([undefined, undefined, true]);
    expect(() => planAnnotation(corpus, out.results, { finding: found.finding_key, effect: "explain", reason: "r", actor: person, now: NOW, token: () => "note000000000002" })).toThrow(InvalidInput);
  });

  test("an export never reads the store, and holds nothing of a restricted position", () => {
    const out = exportGraph(load([place, source, restricted()]), { version: "t" });
    for (const f of out.files) clean(f.name, f.text);
    expect(out.manifest.states.checks).not.toContain("restricted.leak");
  });

  test("an entry that is not an entry of that location is unreadable", () => {
    expect(readEntry(canonical({ schema: "stemma.restricted/0", location_id: "loc-other00000001", geometry: POINT }), SITE)).toBeUndefined();
    expect(readEntry(`{"geometry": ${LAT}`, SITE)).toBeUndefined();
  });
});

describe("the commands", () => {
  let built = "";
  let dir = "";
  let home = "";
  let store = "";
  beforeAll(async () => {
    built = await builtCli(temporary());
    home = temporary();
    dir = join(temporary(), "book");
    store = join(temporary(), "sites");
  }, 60_000);

  /** git with no configuration from the caller, and a home that is not the caller's. */
  const env = () => ({ PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: join(home, ".config"), APPDATA: join(home, "appdata"), GIT_CONFIG_NOSYSTEM: "1" });
  const said: string[] = [];
  const cli = (args: string[], input?: string) => {
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, built, ...args, "--project", dir], { cwd: ROOT, env: env(), ...(input === undefined ? {} : { stdin: bytes(input) }) });
    const out = `${done.stdout.toString()}${done.stderr.toString()}`;
    if (args[1] !== "get") said.push(out);
    return { code: done.exitCode, out };
  };
  const tree = (directory: string): string[] => (existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(directory, e.name)) : [join(directory, e.name)]))
    : []);

  test("from marking to the release scan, only `restricted get` prints the position", () => {
    expect(cli(["init"]).code).toBe(0);
    expect(Bun.spawnSync(["git", "init", "--quiet"], { cwd: dir, env: env() }).exitCode).toBe(0);
    const put = (record: Value) => {
      const path = join(dir, recordPath(String(record.kind), String(record.id)));
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, canonical(record));
    };
    put(place);
    put(source);

    const add = cli(["record", "add", "place_location", "--input", "-", "--actor", "model:a-model"],
      JSON.stringify({ id: SITE, place: PLACE, certainty: "probable", method: "surveyed", evidence: [SOURCE], sensitivity: { class: "restricted", release: "withhold" } }));
    expect(add.out).toContain("restricted set");
    const open = cli(["record", "add", "place_location", "--input", "-", "--actor", "model:a-model"],
      JSON.stringify({ id: "loc-invented00009", place: PLACE, certainty: "possible", method: "inferred", evidence: [SOURCE] }));
    expect(open.out).toContain("will be shown on maps and written into exports");

    const value = JSON.stringify({ geometry: POINT });
    // Not from a file in the project, and not into a store in it, by any spelling.
    writeFileSync(join(dir, "value.json"), value);
    expect(cli(["restricted", "set", SITE, "--input", "value.json", "--restricted-dir", store]).code).toBe(5);
    Bun.spawnSync(["rm", join(dir, "value.json")]);
    expect(cli(["restricted", "set", SITE, "--input", "-", "--restricted-dir", "private"], value).code).toBe(5);
    symlinkSync(dir, join(home, "link"));
    expect(cli(["restricted", "set", SITE, "--input", "-", "--restricted-dir", join(home, "link", "private")], value).code).toBe(5);
    expect(existsSync(join(dir, "private"))).toBe(false);

    // With no directory named, the store is under the user's configuration, keyed by the project.
    const set = cli(["restricted", "set", SITE, "--input", "-"], value);
    expect(set.code).toBe(0);
    const held = tree(home).filter((p) => p.endsWith(`${SITE}.json`));
    expect(held).toHaveLength(1);
    const projectId = JSON.parse(readFileSync(join(dir, "stemma.json"), "utf8")).project_id;
    expect(held[0]).toContain(join("stemma", "restricted", projectId));
    if (process.platform !== "win32") expect(statSync(held[0]!).mode & 0o077).toBe(0);

    expect(cli(["restricted", "get", SITE]).out).toContain(LAT);

    for (const args of [
      ["check"], ["check", "--format", "json"], ["record", "show", SITE], ["record", "search", "shelter"], ["record", "search", "invented", "--format", "json"],
      ["record", "trace", "clm-nothing000001"], ["graph", "neighbors", PLACE, "--depth", "3"], ["unreviewed", "list"], ["graph", "export", "--audience", "author"],
      ["map", "places"], ["map", "places", "--format", "json"], ["map", "argument"],
    ]) cli(args);
    const places = cli(["map", "places"]);
    expect(places.out).toContain("Restricted: not shown");
    expect(cli(["map", "places", "--audience", "reviewer"]).code).toBe(2);

    // Typed into prose, it is reported with its place.
    mkdirSync(join(dir, "research"), { recursive: true });
    writeFileSync(join(dir, "research/2026-01-05-survey.md"), `# Survey\n\nSeen at ${LAT}, ${LON}.\n`);
    const check = cli(["check"]);
    expect(check.out).toContain("[restricted.leak]");
    expect(check.out).toContain("research/2026-01-05-survey.md");
    expect(check.out).toContain("can disclose a restricted site's position");

    // The scan reads what git would take in, and outputs that are named, ignored ones too.
    mkdirSync(join(dir, "build/handout"), { recursive: true });
    writeFileSync(join(dir, "build/handout/map.txt"), `\n${LON} ${LAT}\n`);
    writeFileSync(join(dir, "build/handout/site.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(dir, "build/handout/guide.pdf"), makePdf({ pages: [["An invented guide."], [`The shelter, ${LAT}, ${LON}.`]] }));
    // A file named after the position is reported without its name.
    writeFileSync(join(dir, `build/handout/${LAT}, ${LON}.txt`), "empty of positions\n");
    writeFileSync(join(dir, `build/handout/${LAT}, ${LON}.jpg`), "x");
    const scan = cli(["scan", "release", "build/handout"]);
    expect(scan.code).toBe(1);
    expect(scan.out).toContain("PDF page 2, line 1");
    expect(scan.out).toContain("whose name holds a coordinate");
    expect(scan.out).toContain("build/handout/map.txt");
    expect(scan.out).toContain("line 2, column 1");
    expect(scan.out).toContain("research/2026-01-05-survey.md");
    expect(scan.out).toContain("build/handout/site.png: a picture");
    expect(scan.out).toContain("Not checked:");
    expect(scan.out).toContain("Git history");
    cli(["scan", "release", "build/graph/author", "--format", "json"]);

    // Where the store is not, the comparison is reported as not made, and nothing stops.
    const without = cli(["scan", "release", "--restricted-dir", join(home, "nowhere")]);
    expect(without.out).toContain("the restricted store is not here");
    expect(without.code).toBe(1);

    for (const out of said) clean("output", out);
    for (const path of tree(dir)) {
      // Those the test itself wrote the position into are left out.
      if (path.includes(join(dir, ".git")) || ["2026-01-05-survey.md", "map.txt", "guide.pdf"].some((name) => path.endsWith(name))) continue;
      clean(path, readFileSync(path, "utf8"));
    }
  }, 60_000);

  test("a value is never lost where two commands store one at once", async () => {
    const shared = join(temporary(), "shared");
    // While another command holds the entry, nothing is read or written.
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, `${SITE}.lock`), `${process.pid}\n`);
    const point = (n: number) => JSON.stringify({ geometry: { type: "Point", positions: [{ lat: `40.${100000 + n}`, lon: `50.${100000 + n}` }] } });
    const busy = cli(["restricted", "set", SITE, "--input", "-", "--restricted-dir", shared], point(0));
    expect([busy.code, existsSync(join(shared, `${SITE}.json`))]).toEqual([3, false]);
    rmSync(join(shared, `${SITE}.lock`));

    const runs = await Promise.all([1, 2, 3, 4, 5, 6].map(async (n) => {
      const child = Bun.spawn([process.execPath, ...ISOLATION_FLAGS, built, "restricted", "set", SITE, "--input", "-", "--restricted-dir", shared, "--project", dir],
        { cwd: ROOT, env: env(), stdin: bytes(point(n)), stdout: "ignore", stderr: "ignore" });
      return { n, code: await child.exited };
    }));
    // Each either stored its value or said it was busy; none that stored one has lost it.
    expect(runs.filter((r) => r.code !== 3 && r.code !== 0 && r.code !== 1)).toEqual([]);
    const done = runs.filter((r) => r.code !== 3);
    expect(done.length).toBeGreaterThan(0);
    const held = readFileSync(join(shared, `${SITE}.json`), "utf8");
    for (const { n } of done) expect(held).toContain(`40.${100000 + n}`);
    expect(readdirSync(shared)).toEqual([`${SITE}.json`]);
  }, 60_000);

  test("a file named after a stored value is reported without its name by set, mark and scan", () => {
    const other = join(temporary(), "named");
    const value = JSON.stringify({ geometry: POINT });
    mkdirSync(join(dir, "research"), { recursive: true });
    const path = join(dir, `research/${LAT}.md`);
    writeFileSync(path, `# Survey\n\nSeen at ${LAT}, ${LON}.\n`);
    for (const args of [["restricted", "set", SITE, "--input", "-"], ["restricted", "set", SITE, "--input", "-", "--format", "json"]]) {
      const set = cli([...args, "--restricted-dir", other], value);
      expect(set.out).toContain("whose name holds a coordinate or a stored value");
      clean("set", set.out);
    }
    const marked = cli(["restricted", "mark", SITE, "--class", "restricted", "--release", "area", "--actor", "person:An Author", "--restricted-dir", other]);
    expect(marked.out).toContain("whose name holds a coordinate or a stored value");
    clean("mark", marked.out);
    for (const args of [["scan", "release"], ["check"], ["check", "--format", "json"], ["annotate", "list"]]) clean(args.join(" "), cli([...args, "--restricted-dir", other]).out);
    rmSync(path);
  }, 60_000);

  test("marking a public location restricted moves its position to the store", () => {
    said.length = 0;
    Bun.spawnSync(["rm", join(dir, "research/2026-01-05-survey.md")]);
    Bun.spawnSync(["rm", "-r", join(dir, "build")]);
    const other = { type: "Point", positions: [{ lon: "55.123456", lat: "33.654321" }] };
    const added = cli(["record", "add", "place_location", "--input", "-", "--actor", "person:An Author"],
      JSON.stringify({ id: "loc-invented00010", place: PLACE, certainty: "certain", method: "surveyed", evidence: [SOURCE], geometry: other }));
    expect(added.out).toContain("A location not marked restricted is public");
    const refused = cli(["restricted", "mark", "loc-invented00010", "--class", "public", "--release", "exact", "--actor", "model:a-model"]);
    expect(refused.code).toBe(5);
    const marked = cli(["restricted", "mark", "loc-invented00010", "--class", "restricted", "--release", "withhold", "--actor", "model:a-model", "--restricted-dir", store]);
    expect(marked.out).toContain("Git history");
    for (const out of said) expect(out).not.toMatch(/55\.123|33\.654/);
    expect(readFileSync(join(dir, "records/place-locations/loc-invented00010.json"), "utf8")).not.toMatch(/55\.123|33\.654/);
    expect(readFileSync(join(store, "loc-invented00010.json"), "utf8")).toContain("55.123456");
  }, 60_000);
});
