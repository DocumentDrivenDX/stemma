// The construct register, method records and relations between claims: their
// record rules, construct.complete, construct.credit, what a cited claim
// reaches, and the graph export (CONTRACT-001 F and G; CONTRACT-002 C). Each
// check has a seeded error and a clean input. Every name and text is invented.
import { describe, expect, test } from "bun:test";
import { claimReach, planAnnotation, recordStates, renderReport, type Result, runChecks } from "@stemma/core";
import { CREDIT_COVERAGE } from "../packages/core/src/checks/constructs.ts";
import { exportGraph } from "@stemma/graph";
import { type Corpus, loadCorpus, validateRecord } from "@stemma/records";
import { AT, content, LETTER, OTHER, project, type Rec, sources, VOLUME } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const BY = { kind: "model", name: "m" };
const bytes = (text: string) => new TextEncoder().encode(text);
const made = (kind: string, id: string, more: Rec): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: BY }, ...more });
const reviewable = (kind: string, id: string, more: Rec): Rec => made(kind, id, { review: { state: "unreviewed" }, ...more });
const retired = { retired: { stamp: { at: AT, by: { kind: "person", name: "Author" } }, reason: "no longer held" } };

const ELLERY = "agt-ellery000001";
const MAPP = "agt-mapp00000001";
const agent = (id: string, family: string, given: string): Rec => made("agent", id, { name: { family, given } });
const people = [agent(ELLERY, "Ellery", "Ada"), agent(MAPP, "Mapp", "Bo")];
const wrote = (id: string) => ({ contributions: [{ lid: "a", role: "author", agent: id }] });
/** The volume is Ellery's and the other book is Mapp's. */
const written = (): Rec[] => sources().map((s) => (s.id === VOLUME ? { ...s, ...wrote(ELLERY) } : s.id === OTHER ? { ...s, ...wrote(MAPP) } : s));

const CONSTRUCT = "con-charter00001";
const construct = (more: Rec = {}, id = CONSTRUCT): Rec => reviewable("construct", id, {
  label: { value: "charter community" }, ownership: "borrowed", definition: "An invented definition.", origin_source: LETTER,
  originators: [ELLERY], ...more,
});

function corpus(chapter: string | undefined, records: Rec[] = [], extra: { sources?: Rec[]; unreadable?: string } = {}): Corpus {
  const files = content(project({ sources: extra.sources ?? written(), records }));
  if (chapter !== undefined) files.manuscript = [{ path: PATH, bytes: bytes(`# A chapter\n\n${chapter}\n`) }];
  if (extra.unreadable) files.records.push({ path: extra.unreadable, bytes: bytes("{ not a record") });
  return loadCorpus(files);
}

const run = (c: Corpus) => runChecks(c, {}).body;
const of = (c: Corpus, check: string) => run(c).results.filter((r) => r.check === check);
const value = (result: Result, name: string) => result.evidence.find((e) => e.name === name)?.value;
const verdicts = (c: Corpus, check: string) => of(c, check).map((r) => [r.outcome, r.reason_code, r.open]);
const PASS = ["pass", undefined, false];
const UNREAD = ["unverifiable", "attribution_not_read", false];
/** A form that names another party: not judged, like any unread one, and told apart by its coverage line. */
const OTHER_PARTY = [...UNREAD, "other_party"];
const toldApart = (r: Result) => [r.outcome, r.reason_code, r.open, ...(value(r, "coverage") === CREDIT_COVERAGE.other_party ? ["other_party"] : [])];
const credit = (text: string, records: Rec[] = [construct()], extra = [...people]) =>
  of(corpus(text, [...extra, ...records]), "construct.credit");
const said = (text: string, records?: Rec[], extra?: Rec[]) => credit(text, records, extra).map(toldApart);

describe("record rules", () => {
  const codes = (record: Rec) => validateRecord(JSON.parse(JSON.stringify(record)), `records/${record.kind}s/${record.id}.json`).problems.map((p) => [p.code, p.field]);
  const inference = (more: Rec): Rec => reviewable("inference", "inf-relation0001", {
    premises: ["clm-premise00001"], conclusion: "clm-concluded001", relation: "supports", ...more,
  });

  test("sound records break none, and the register no longer leaves record.valid unrun", () => {
    const claims = ["clm-premise00001", "clm-concluded001"].map((id) => reviewable("claim", id, { text: "An invented claim.", role: "claim" }));
    const records = [...people, construct(), reviewable("method", "mth-method000001", { statement: "An invented method.", draws_on: [VOLUME] }),
      ...claims, inference({}), inference({ id: "inf-relation0002", conclusion: "inf-relation0001", relation: "undercuts" })];
    const body = run(corpus(undefined, records));
    expect(body.results.filter((r) => r.check === "record.valid" && r.open)).toEqual([]);
    expect(body.not_run.map((n) => n.check)).toEqual([]);
  });

  test("a relation concludes on the right kind, not on itself or a premise, and lists each premise once", () => {
    expect(codes(inference({}))).toEqual([]);
    expect(codes(inference({ relation: "undercuts" }))).toEqual([["wrong_conclusion_kind", "/conclusion"]]);
    expect(codes(inference({ conclusion: "inf-relation0002", relation: "attacks" }))).toEqual([["wrong_conclusion_kind", "/conclusion"]]);
    expect(codes(inference({ premises: [] }))).toEqual([["empty_value", "/premises"]]);
    expect(codes(inference({ premises: ["clm-premise00001", "clm-premise00001"] }))).toEqual([["repeated_entry", "/premises/1"]]);
    expect(codes(inference({ conclusion: "clm-premise00001" }))).toEqual([["concludes_on_premise", "/conclusion"]]);
    expect(codes(inference({ conclusion: "inf-relation0001", relation: "undercuts" }))).toEqual([["concludes_on_premise", "/conclusion"]]);
  });

  test("a construct needs a label; what it lacks beyond that breaks no rule", () => {
    expect(codes(construct({ ownership: undefined, definition: undefined, origin_source: undefined }))).toEqual([]);
    expect(codes(construct({ label: { value: " " } }))).toEqual([["empty_value", "/label/value"]]);
    expect(codes(construct({ originators: [ELLERY, ELLERY] }))).toEqual([["repeated_entry", "/originators/1"]]);
    expect(codes(construct({ relations: [{ lid: "a", type: "", target: CONSTRUCT }, { lid: "a", type: "narrows", target: "con-other0000001" }] })))
      .toEqual([["duplicate_name", "/relations/1/lid"], ["empty_value", "/relations/0/type"], ["relates_to_itself", "/relations/0/target"]]);
    expect(codes(reviewable("method", "mth-method000001", { statement: " " }))).toEqual([["empty_value", "/statement"]]);
  });

  test("a reference to a construct that is not in the register is reported (CON-06)", () => {
    const claim = reviewable("claim", "clm-premise00001", { text: "An invented claim.", role: "claim", constructs: ["con-missing00001"] });
    const found = run(corpus(undefined, [...people, claim])).results.filter((r) => r.check === "record.valid" && r.open);
    expect(found.map((r) => [r.reason_code, value(r, "points_at")])).toEqual([["reference_dangling", "con-missing00001"]]);
  });

  test("each relation keeps its kind, and the thesis and the rival reading are claim roles (FR-80)", () => {
    const claim = (id: string, role: string) => reviewable("claim", id, { text: `An invented ${role}.`, role });
    const c = corpus(undefined, [claim("clm-thesis000001", "thesis"), claim("clm-rival0000001", "rival_reading"), claim("clm-objection001", "objection"),
      inference({ id: "inf-rival0000001", premises: ["clm-rival0000001"], conclusion: "clm-thesis000001", relation: "attacks" }),
      inference({ id: "inf-objection001", premises: ["clm-objection001"], conclusion: "inf-rival0000001", relation: "undercuts" }), construct(), ...people]);
    const graph = exportGraph(c, { version: "0.0.0-test" });
    const kept = graph.projection.entities.filter((e) => e.type === "Inference").map((e) => [e.key, e.properties.relation]);
    expect(kept).toEqual([["inf-objection001", "undercuts"], ["inf-rival0000001", "attacks"]]);
    expect(graph.projection.entities.filter((e) => e.type === "Claim").map((e) => e.properties.role).sort()).toEqual(["objection", "rival_reading", "thesis"]);
    const entry = graph.projection.entities.find((e) => e.type === "Construct" && e.key === CONSTRUCT)!;
    expect([entry.properties.heading, entry.properties.ownership]).toEqual(["charter community", "borrowed"]);
    const linked = graph.projection.links.filter((l) => l.source === CONSTRUCT).map((l) => l.target).sort();
    expect(linked).toEqual([ELLERY, LETTER]);
  });
});

describe("construct.complete", () => {
  const complete = (...records: Rec[]) => of(corpus(undefined, [...people, ...records]), "construct.complete");

  test("the author's own construct with a definition, and a borrowed one with its source, pass and show whose they are", () => {
    const own = construct({ ownership: "author", origin_source: undefined, originators: undefined }, "con-own000000001");
    const results = complete(construct(), own);
    expect(results.map((r) => [r.outcome, value(r, "ownership")])).toEqual([["pass", "borrowed from a source"], ["pass", "the author's own construct"]]);
  });

  test.each([
    ["neither definition nor source", { definition: undefined, origin_source: undefined }, "definition, origin source"],
    ["a blank definition", { definition: "  " }, "definition"],
    ["no ownership", { ownership: undefined }, "ownership"],
    ["an own construct with no definition", { ownership: "author", definition: undefined }, "definition"],
    ["a source that no record is", { origin_source: "src-missing00001" }, "origin source"],
  ])("%s fails, naming what is missing", (_, more, missing) => {
    const [result] = complete(construct(more));
    expect([result!.outcome, result!.reason_code, result!.open, value(result!, "missing")]).toEqual(["fail", "construct_incomplete", true, missing]);
  });

  test("a retired source is not counted, an unreadable one cannot be checked, and a retired construct gives nothing", () => {
    const gone = written().map((s) => (s.id === LETTER ? { ...s, ...retired } : s));
    expect(verdicts(corpus(undefined, [...people, construct()], { sources: gone }), "construct.complete")).toEqual([["fail", "construct_incomplete", true]]);
    const without = written().filter((s) => s.id !== LETTER);
    expect(verdicts(corpus(undefined, [...people, construct()], { sources: without, unreadable: `records/sources/${LETTER}.json` }), "construct.complete"))
      .toEqual([["unverifiable", "record_unreadable", true]]);
    expect(complete(construct(retired))).toEqual([]);
  });

  test("a project with no construct has no result of either check", () => {
    const body = run(corpus(`Mapp's charter community grew.`, people));
    expect(body.results.filter((r) => r.check.startsWith("construct."))).toEqual([]);
    expect(body.not_run).toEqual([]);
  });
});

describe("construct.credit", () => {
  test("a possessive naming a recorded person who is no originator is not judged, and keeps both names", () => {
    const [result, ...rest] = credit("Here Mapp's charter community grew.");
    expect(rest).toEqual([]);
    expect(toldApart(result!)).toEqual(OTHER_PARTY);
    expect(["marked_text", "credited_to", "registered_originators", "construct", "form"].map((n) => value(result!, n)))
      .toEqual(["Here Mapp's charter community", "Here Mapp", "Ada Ellery", CONSTRUCT, "possessive"]);
    expect(result!.subject).toBe(PATH);
    expect(result!.sentence?.text).toBe("Here Mapp's charter community grew.");
  });

  test.each([
    "Ellery's charter community grew.",
    "Ada Ellery’s Charter Community grew.",
    "We follow Ellery’s “charter community” here.",
    "Ellery and Mapp's charter community grew.",
    "Mapp, Ellery and Roe's charter community grew.",
    "The charter community (Ellery 1850) grew.",
    "The charter community (Mapp and Ellery, 1850, p. 3), grew.",
  ])("naming the originator passes: %s", (text) => {
    expect(said(text)).toEqual([PASS]);
  });

  test("a parenthesis naming another recorded person is not judged where the sentence goes on", () => {
    expect(said("The charter community (Mapp 1901) grew.")).toEqual([OTHER_PARTY]);
    expect(said("The charter community (Mapp et al. 1901), as it was, grew.")).toEqual([OTHER_PARTY]);
  });

  // Each writes a person's own use of a concept, or cites the claim: no failure may rest on it.
  test.each([
    "Mapp's charter community met on Sundays.",
    "The charter community (Mapp 1901) shapes what a child expects.",
    "The charter community [@other1850] shapes what a child expects.",
  ])("never fails on a form that may not be credit, with an author the project records: %s", (text) => {
    const body = run(corpus(text, [...people, construct()]));
    const results = body.results.filter((r) => r.check === "construct.credit");
    expect(results.map(toldApart)).toEqual([OTHER_PARTY]);
    expect(value(results[0]!, "credited_to")).toContain("Mapp");
    expect(value(results[0]!, "registered_originators")).toBe("Ada Ellery");
    expect(renderReport(body)).toContain("may give that person's own use of the concept or cite the claim made");
  });

  test("a citation directly after the label is read by its work's authors, or its being the construct's source", () => {
    expect(said(`The charter community [@other1850] grew.`)).toEqual([OTHER_PARTY]);
    expect(said(`The charter community [@volume1850] grew.`)).toEqual([PASS]);
    expect(said(`The charter community [@letter1850] grew.`)).toEqual([PASS]);
    expect(said(`The charter community [@volume1850; @other1850] grew.`)).toEqual([PASS]);
  });

  test("a narrative citation leaves the name in the prose, where the possessive reads it", () => {
    expect(said(`Mapp [@other1850 mode="suppress-author"]'s charter community grew.`)).toEqual([OTHER_PARTY]);
  });

  test.each([
    ["a citation that ends the sentence", "They joined the charter community [@other1850]."],
    ["a parenthesis that ends the sentence", "They joined the charter community (Mapp 1901)."],
    ["a lead-in", "The charter community (See Mapp 1901) grew."],
    ["a prefixed citation", `The charter community [@other1850 prefix="as used in"] grew.`],
    ["a possessive of nobody recorded", "England's charter community grew."],
    ["a credit verb", "Mapp coined the charter community."],
    ["a name elsewhere in the sentence", "The charter community, as Mapp has it, grew."],
    ["a lower-case lead-in", "The charter community (see Mapp 1901) grew."],
  ])("%s is listed as not judged and is not open", (_, text) => {
    expect(said(text)).toEqual([UNREAD]);
  });

  test.each([
    "The charter community grew.",
    "It's charter community that matters.",
    "Mapp grew old. The charter community stayed.",
    "They joined the charter community.[@other1850]",
    "Mapp's charter community-building stalled.",
    `Mapp's early charter communities grew.`,
  ])("nothing is read as credit in: %s", (text) => {
    expect(said(text).filter(([, reason]) => reason !== "attribution_not_read")).toEqual([]);
  });

  test("quoted words credit nothing: they are the quoted writer's", () => {
    expect(said(`It calls this "Mapp's charter community" outright.[@volume1850]`)).toEqual([]);
    expect(said(`> Mapp's charter community grew.[@volume1850]`)).toEqual([]);
  });

  test("with no originator registered nothing is judged, and the report says so", () => {
    const body = run(corpus("Mapp's charter community grew.", [...people, construct({ originators: undefined })]));
    const results = body.results.filter((r) => r.check === "construct.credit");
    expect(results.map((r) => [r.outcome, r.reason_code, r.open])).toEqual([UNREAD]);
    expect(renderReport(body)).toContain("no registered originator was not judged");
  });

  test("an originator record that cannot be read leaves a name that is not another originator unjudged", () => {
    const c = corpus("Mapp's charter community grew.", [people[1]!, construct()], { unreadable: `records/agents/${ELLERY}.json` });
    expect(verdicts(c, "construct.credit")).toEqual([["unverifiable", "record_unreadable", true]]);
  });

  test("constructs that share a label share their originators, and the longest label is the one read", () => {
    const second = construct({ originators: [MAPP] }, "con-charter00002");
    expect(said("Mapp's charter community grew.", [construct(), second])).toEqual([PASS]);
    const short = construct({ label: { value: "community" }, originators: [MAPP] }, "con-short0000001");
    expect(said("Mapp's charter community grew.", [construct(), short])).toEqual([OTHER_PARTY]);
    expect(said("Mapp's community grew.", [construct(), short])).toEqual([PASS]);
  });

  test("a name the sources only print is a recorded person", () => {
    const printed = written().map((s) => (s.id === OTHER ? { ...s, contributions: [{ lid: "a", role: "author", as_printed: { family: "Roe" } }] } : s));
    expect(of(corpus("Roe's charter community grew.", [...people, construct()], { sources: printed }), "construct.credit").map(toldApart)).toEqual([OTHER_PARTY]);
  });

  test("without a manuscript, the citation records' sentences are read", () => {
    const citing = made("citation", "cit-credit000001", { intake: "parsed", key: "volume1850", sentence: { text: "Mapp's charter community grew.", sha256: "0".repeat(64) } });
    const [result] = of(corpus(undefined, [...people, construct(), citing]), "construct.credit");
    expect([...toldApart(result!), result!.subject]).toEqual([...OTHER_PARTY, "cit-credit000001"]);
  });

  test("a person's dismissal holds until the words change, and the finding marks the chapter", () => {
    // The one open result of this check: an originator's record that cannot be read.
    const lost = { unreadable: `records/agents/${ELLERY}.json` };
    const before = corpus("Mapp's charter community grew.", [people[1]!, construct()], lost);
    const found = of(before, "construct.credit")[0]!;
    const note = planAnnotation(before, run(before).results, {
      finding: found.finding_key, effect: "dismiss", reason: "an invented reason", actor: { kind: "person", name: "Author" },
      now: new Date(AT), token: () => "annotation0001",
    });
    const kept = [people[1]!, construct(), JSON.parse(note.text) as Rec];
    const open = (text: string) => of(corpus(text, kept, lost), "construct.credit").map((r) => r.open);
    expect(open("Another line first.\n\nMapp's charter community grew.")).toEqual([false]);
    expect(open("Mapp's charter community shrank.")).toEqual([true]);
    const chapter = made("chapter", CHAPTER, { manuscript_path: PATH, title: { value: "A chapter" }, order: 1 });
    expect(recordStates(corpus("Mapp's charter community grew.", [...people, construct({ definition: undefined }), chapter])).records.get(CONSTRUCT))
      .toContain("open_finding");
  });
});

describe("what a cited claim reaches", () => {
  const claim = (id: string, more: Rec = {}) => reviewable("claim", id, { text: "An invented claim.", role: "claim", ...more });
  const relation = (id: string, premises: string[], conclusion: string, how = "supports", more: Rec = {}) =>
    reviewable("inference", id, { premises, conclusion, relation: how, ...more });
  const CITED = "clm-cited0000001";
  const records = [
    ...people, construct(), reviewable("method", "mth-method000001", { statement: "An invented method." }),
    claim(CITED, { constructs: [CONSTRUCT], methods: ["mth-method000001"] }),
    claim("clm-rival0000001", { role: "rival_reading" }), claim("clm-undercut0001"), claim("clm-conclusion01"), claim("clm-further00001"),
    claim("clm-unrelated001"),
    relation("inf-rival0000001", ["clm-rival0000001"], CITED, "attacks"),
    relation("inf-undercut0001", ["clm-undercut0001"], "inf-rival0000001", "undercuts"),
    relation("inf-onward000001", [CITED], "clm-conclusion01"),
    relation("inf-further00001", ["clm-further00001"], "clm-rival0000001"),
    relation("inf-retired00001", ["clm-unrelated001"], CITED, "supports", retired),
  ];

  test("its relations and what bears on it, its constructs and its methods, and no further", () => {
    const c = corpus(`[The reef was old.[@volume1850 page="2"]]{.claim ids="${CITED}"}`, records);
    const reached = claimReach(c, c.byId.get(CITED)!).map((f) => f.data!.id).sort();
    expect(reached).toEqual(["clm-cited0000001", "clm-rival0000001", "clm-undercut0001", CONSTRUCT,
      "inf-onward000001", "inf-rival0000001", "inf-undercut0001", "mth-method000001"].sort() as never);
    const listed = run(c).unreviewed.filter((u) => u.reason === "unreviewed").map((u) => u.record).sort();
    expect(listed).toEqual(reached as never);
  });
});
