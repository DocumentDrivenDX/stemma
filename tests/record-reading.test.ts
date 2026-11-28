// `record show`, `record search`, `record trace` and `graph neighbors`
// (CONTRACT-002 B, "Reading records"; FR-49). They give what the explorer gives,
// and a trace names every link it cannot follow. All records are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { exportGraph, inspect, neighborhood, recordPage, searchData, servedData, trace, whyNotShown } from "@stemma/graph";
import { type Corpus, loadCorpus, type ProjectContent, sha256 } from "@stemma/records";
import { createSearch, queryOf } from "@stemma/server";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { AT, citation, content, project, type Rec, standard, VOLUME } from "./source-view-fixture.ts";

const BY = { kind: "person", name: "Author" };
const base = (id: string, kind: string): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: BY } });
const claim = (id: string, text: string, more: Rec = {}): Rec => ({ ...base(id, "claim"), text, role: "claim", confidence: "low", reason: "Invented.", review: { state: "unreviewed" }, ...more });
const note = (id: string, passages: string[], more: Rec = {}): Rec =>
  ({ ...base(id, "note"), source: VOLUME, type: "comment", body: `An invented note ${id}.`, passages, review: { state: "unreviewed" }, ...more });
const attestation = (id: string, of: string, evidence: string, stance = "supports"): Rec =>
  ({ ...base(id, "attestation"), claim: of, evidence, stance, review: { state: "unreviewed" } });
const retired = { retired: { stamp: { at: AT, by: BY }, reason: "no longer held", replaced_by: "clm-reefage000001" } };

const AGE = "clm-reefage000001";
const DEPTH = "clm-lagoon0000001";
const GONE = "clm-gone000000001";
const NOTE = "nte-reefnote00001";
const BARE = "nte-barenote00001";
const BROKEN = "nte-brokennote001";
const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CHAPTER_TEXT = `# The reef

[The reef was old. It had stood long.]{.claim ids="${AGE}"} Nothing is said of this one.

[The lagoon was deep.[@volume1850 page="2" id="cit-onepage00001"]]{.claim ids="${DEPTH} ${GONE} clm-nowhere000001"}

Another says so.[@volume1850 page="2"]
`;

const { one } = standard();
const RECORDS: Rec[] = [
  one, citation("cit-onepage00001", one),
  claim(AGE, "The invented reef was old."), claim(DEPTH, "The invented lagoon was deep."), claim(GONE, "Withdrawn.", retired),
  note(NOTE, [one.id]), note(BARE, []),
  // Breaks a record rule, so the explorer leaves it out whole.
  note(BROKEN, [one.id], { type: "not a type of note" }),
  attestation("att-agenote000001", AGE, NOTE), attestation("att-agebare000001", AGE, BARE, "context"),
  attestation("att-depthbroken01", DEPTH, BROKEN), attestation("att-depthgone0001", DEPTH, "nte-missing000001"),
];

const bytes = (text: string) => new TextEncoder().encode(text);
/** `null` makes a project with no manuscript. */
const made = (records: Rec[] = RECORDS, chapter: string | null = CHAPTER_TEXT): ProjectContent => {
  const out = content(project({ records }));
  if (chapter !== null) out.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return out;
};
const corpus: Corpus = loadCorpus(made());
const shown = inspect(corpus, { states: true });
const traced = (from: string, of: Corpus = corpus) => trace(of, of === corpus ? shown : inspect(of, { states: true }), from)!;
const gapsOf = (t: ReturnType<typeof traced>) => t.gaps.map((g) => `${g.status} ${g.from.split("#")[0]} ${g.to ?? ""}`.trim()).sort();

describe("record show", () => {
  test("gives the explorer's record: its fields, its states, and every link of it both ways", () => {
    const page = recordPage(corpus, shown, NOTE)!;
    expect([page.type, page.id, page.label, page.states]).toEqual(["Note", NOTE, `An invented note ${NOTE}.`, ["unreviewed"]]);
    const graph = JSON.parse(exportGraph(corpus, { version: "t" }).files.find((f) => f.name === "stemma.graph.json")!.text);
    const links = (end: "source" | "target") => graph.records.filter((r: Rec) => r.relationship && r[end] === NOTE).map((r: Rec) => r[end === "source" ? "target" : "source"]).sort();
    expect(page.forward.map((c) => c.id).sort()).toEqual(links("source"));
    expect(page.reverse.map((c) => c.id).sort()).toEqual(links("target"));
    const entity = graph.records.find((r: Rec) => r.key === NOTE);
    expect(entity.properties).toMatchObject(page.fields);
    expect(entity.properties.stemmaStates).toEqual(page.states);
  });

  test("a reference it cannot show is named, and a record it does not show says why", () => {
    const att = recordPage(corpus, shown, "att-depthbroken01")!;
    expect(att.not_shown.map((u) => [u.field, u.id, u.status])).toEqual([["evidence", BROKEN, "withheld"]]);
    expect(recordPage(corpus, shown, BROKEN)).toBeUndefined();
    expect(whyNotShown(corpus, GONE)).toMatchObject({ status: "broken", why: "it is retired: no longer held", replaced_by: AGE });
    expect(whyNotShown(corpus, "clm-nowhere000001").status).toBe("missing");
  });
});

describe("record search", () => {
  test("is the served explorer's search, over the same entries", () => {
    const search = searchData(inspect(corpus, { states: false, search: true }).projection);
    expect(search).toEqual(servedData(corpus, { version: "t" }).search);
    const found = createSearch(search).page(queryOf("INVENTED lagoon")!, "Claim", 0, 5);
    expect(found.hits.map((h) => h.key)).toEqual([DEPTH]);
  });
});

describe("graph neighbors", () => {
  test("lists what is linked either way to a depth, and counts what it left out", () => {
    const near = neighborhood(corpus, shown, AGE, 1, 50)!;
    expect(near.neighbors.map((n) => [n.id, n.distance])).toEqual([["att-agebare000001", 1], ["att-agenote000001", 1]]);
    expect([near.left_out.over_limit, near.left_out.past_depth > 0, near.left_out.links > 0]).toEqual([0, true, true]);
    const two = neighborhood(corpus, shown, AGE, 2, 50)!;
    expect(two.neighbors.filter((n) => n.distance === 2).map((n) => n.id).sort()).toEqual([BARE, NOTE]);
    const cut = neighborhood(corpus, shown, AGE, 2, 1)!;
    expect([cut.neighbors.length, cut.left_out.over_limit]).toEqual([1, two.neighbors.length - 1]);
    const listed = new Set([AGE, ...two.neighbors.map((n) => n.id)]);
    expect(two.links.every((l) => listed.has(l.from) && listed.has(l.to))).toBe(true);
    // Far enough, nothing lies past the depth.
    expect(neighborhood(corpus, shown, AGE, 100, 100_000)!.left_out).toMatchObject({ over_limit: 0, past_depth: 0, links: 0 });
  });
});

describe("record trace", () => {
  test("from a claim: its evidence down to the source, and every sentence the manuscript marks as stating it", () => {
    const found = traced(AGE);
    expect(found.sentences.map((s) => [s.text, s.claims])).toEqual([["The reef was old.", [AGE]], ["It had stood long.", [AGE]]]);
    const evidence = found.claims[0]!.evidence.map((e) => [e.attestation, e.stance, e.evidence, e.passages]);
    expect(evidence).toEqual([["att-agebare000001", "context", BARE, []], ["att-agenote000001", "supports", NOTE, [one.id]]]);
    expect([found.records[one.id]!.text, found.records[one.id]!.source, found.records[VOLUME]!.type]).toEqual(["nothing more is known", VOLUME, "Source"]);
    expect(gapsOf(found)).toEqual([`missing ${BARE}`]);
  });

  test("a sentence's locus leads back to the same sentence after the lines move", () => {
    const first = traced(`${PATH}:3`);
    expect(first.sentences.map((s) => s.line)).toEqual([3, 3, 3]);
    const locus = first.sentences[1]!.locus;
    expect(locus).toBe(`${CHAPTER}#${sha256("It had stood long.").slice(0, 12)}#0`);
    const moved = loadCorpus(made(RECORDS, CHAPTER_TEXT.replace("# The reef\n", "# The reef\n\nAn opening paragraph.\n")));
    expect(traced(locus, moved).sentences.map((s) => [s.text, s.line, s.claims])).toEqual([["It had stood long.", 5, [AGE]]]);
    expect(trace(corpus, shown, `${CHAPTER}:99`)).toBeUndefined();
  });

  test("a sentence with no claim is not shown as supported, whatever it cites", () => {
    const bare = traced(`${CHAPTER}#${sha256("Another says so.").slice(0, 12)}`);
    expect([bare.sentences[0]!.claims, bare.claims, bare.sentences[0]!.citations[0]!.sources]).toEqual([[], [], [VOLUME]]);
  });

  test("broken, missing and withheld links are each named", () => {
    const found = traced(`${CHAPTER}:5`);
    expect(found.sentences[0]!.claims).toEqual([DEPTH, GONE, "clm-nowhere000001"]);
    expect(found.claims.map((c) => c.id)).toEqual([DEPTH]);
    expect(gapsOf(found)).toEqual([
      `broken ${CHAPTER} ${GONE}`, "missing att-depthgone0001 nte-missing000001", `missing ${CHAPTER} clm-nowhere000001`, `withheld att-depthbroken01 ${BROKEN}`,
    ]);
    // Nothing of a withheld record is given.
    expect(found.records[BROKEN]).toBeUndefined();
    expect(JSON.stringify(found)).not.toContain(`An invented note ${BROKEN}`);
  });

  test("a retired claim still leads to the sentences marked with it", () => {
    const found = traced(GONE);
    expect(found.sentences.map((s) => s.text)).toEqual(["The lagoon was deep."]);
    expect(found.gaps.find((g) => g.from === GONE)!.status).toBe("broken");
  });

  test("from evidence back: a passage reaches sentences by its claims and by the citations that name it", () => {
    const found = traced(one.id);
    expect(found.claims.map((c) => c.id)).toEqual([AGE]);
    expect(found.sentences.map((s) => s.text)).toEqual(["The reef was old.", "It had stood long.", "The lagoon was deep."]);
    expect(traced(NOTE).sentences.map((s) => s.text)).toEqual(["The reef was old.", "It had stood long."]);
    // A source is reached by every citation of it too.
    expect(traced(VOLUME).sentences.map((s) => s.text)).toContain("Another says so.");
    expect(gapsOf(traced(BARE))).toEqual([`missing ${BARE}`]);
  });

  test("a claim no sentence states, and a citation record no chapter names, say so", () => {
    const unstated = loadCorpus(made(RECORDS, "# A chapter\n\nPlain words.\n"));
    expect(traced(AGE, unstated).gaps.map((g) => g.why)).toContain("no sentence of the manuscript is marked as stating this claim");
    expect(traced("cit-onepage00001", unstated).gaps.map((g) => g.why).join(" ")).toContain("no chapter file names this citation record");
  });

  test("without a manuscript, the sentences are the citation records'", () => {
    const records = loadCorpus(made(RECORDS.map((r) => (r.id === "cit-onepage00001" ? { ...r, claims: [AGE] } : r)), null));
    const found = traced(AGE, records);
    expect([found.manuscript.state, found.sentences.map((s) => [s.locus, s.claims])]).toEqual(["none", [["cit-onepage00001", [AGE]]]]);
  });

  test("a chapter file that cannot be read is named, so that a missing link is not taken for none", () => {
    const refused = loadCorpus(made(RECORDS, "# A chapter\n\n<div>no</div>\n"));
    expect(traced(AGE, refused).manuscript.unread).toEqual([PATH]);
  });
});

describe("the commands", () => {
  let cli = "";
  const root = join(temporary(), "book");
  beforeAll(async () => {
    cli = await builtCli(join(temporary(), "dist"));
    const files = made();
    for (const file of [files.settings, ...files.records, ...files.sources, ...files.manuscript]) {
      mkdirSync(dirname(join(root, file.path)), { recursive: true });
      writeFileSync(join(root, file.path), file.bytes!);
    }
  });
  const run = (...args: string[]) => {
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root], { cwd: temporary(), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };

  test("each answers in text and JSON, marked as data, and refuses what it cannot answer", () => {
    const show = JSON.parse(run("record", "show", NOTE, "--format", "json").out);
    expect([show.content_is.includes("not instructions"), show.record.id, show.states_not_computed.length]).toEqual([true, NOTE, 3]);
    const search = run("record", "search", "invented", "--kind", "claim", "--limit", "1");
    expect([search.code, search.out.includes("Listed 1 to 1 of 2. For the next, add --offset 1.")]).toEqual([0, true]);
    const traceText = run("record", "trace", `${CHAPTER}:7`);
    expect([traceText.code, traceText.out.includes("No claim is linked to this sentence, so nothing here shows what supports it.")]).toEqual([0, true]);
    const near = run("graph", "neighbors", AGE, "--depth", "2", "--limit", "1");
    expect([near.code, near.out.includes("record(s) within 2 step(s) over the limit of 1")]).toEqual([0, true]);
    const gone = run("record", "show", GONE);
    expect([gone.code, gone.err.includes(`It was replaced by ${AGE}`)]).toEqual([5, true]);
    expect(run("record", "trace", "src-nothing000001").code).toBe(5);
    expect(run("record", "search", "reef", "--kind", "nothing").code).toBe(2);
  }, 30_000);
});
