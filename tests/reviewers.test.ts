// review.listed and Project.reviewers (CONTRACT-001 G, "Reviewers"; CONTRACT-002
// B1 and C): a project's list of reviewers is reported against, never enforced.
// All names here are invented.
import { describe, expect, test } from "bun:test";
import { isReviewed, planAnnotation, planReviewed, renderReport, type Result, runChecks, unreviewedListing } from "@stemma/core";
import { canonical, type Corpus, digest, loadCorpus } from "@stemma/records";
import { AT, content, project, type Rec } from "./source-view-fixture.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const LISTED = { kind: "person" as const, name: "Ada Listed" };
const OFF = { kind: "person" as const, name: "Bo Unlisted" };
/** The fixture's source file names its writer `Author`. */
const LIST = ["Ada Listed", "Author"];
const MODEL = { kind: "model", name: "an invented model" };

const claim = (id: string, more: Rec = {}): Rec => ({
  schema: "stemma.record/0", id, kind: "claim", created: { at: AT, by: MODEL }, text: `An invented claim ${id}.`, role: "claim",
  review: { state: "unreviewed" }, ...more,
});
/** The claim marked reviewed by this person, on its current content. */
function marked(record: Rec, by: Rec): Rec {
  const { review: _r, created: _c, changed: _m, ...rest } = record;
  return { ...record, review: { state: "reviewed", content_sha256: digest(rest), decided: { at: AT, by } } };
}

function corpus(records: Rec[], reviewers?: unknown): Corpus {
  const made = content(project({ records }));
  made.settings = {
    path: "stemma.json",
    bytes: bytes(canonical({ schema: "stemma.project/0", format: 0, project_id: "reviewerstest", ...(reviewers === undefined ? {} : { reviewers }) })),
  };
  return loadCorpus(made);
}
const run = (c: Corpus) => runChecks(c, {}).body;
/** The results for claims: the fixture's sources are read too, and have their own test. */
const listed = (c: Corpus) => run(c).results.filter((r) => r.check === "review.listed" && r.subject.startsWith("records/claims/"));
const value = (r: Result, name: string) => r.evidence.find((e) => e.name === name)?.value;

describe("review.listed", () => {
  test("with no list, nothing is reported, whoever records name", () => {
    expect(listed(corpus([marked(claim("clm-aaaaaaaa"), OFF)]))).toEqual([]);
  });

  test("the list is a valid project setting, and an entry that is not a name breaks the record rules", () => {
    const valid = (c: Corpus) => run(c).results.filter((r) => r.check === "record.valid" && r.subject === "stemma.json" && r.open);
    expect(valid(corpus([], LIST))).toEqual([]);
    expect(valid(corpus([], [7])).map((r) => r.reason_code)).toEqual(["record_invalid"]);
  });

  test("a person off the list fails, once for each record and name, with the fields that name them; a listed one passes", () => {
    const records = [
      marked(claim("clm-aaaaaaaa", { created: { at: AT, by: OFF } }), OFF),
      marked(claim("clm-bbbbbbbb"), LISTED),
    ];
    const body = run(corpus(records, LIST));
    const found = body.results.filter((r) => r.check === "review.listed" && r.subject.startsWith("records/claims/"));
    expect(found.map((r) => [value(r, "record"), value(r, "person"), r.outcome, r.reason_code, r.open])).toEqual([
      ["clm-aaaaaaaa", "Bo Unlisted", "fail", "not_listed", true],
      ["clm-bbbbbbbb", "Ada Listed", "pass", undefined, false],
    ]);
    expect(value(found[0]!, "fields")).toBe("created.by, review.decided.by");
    expect(found[0]!.suggestions.join(" ")).toContain("an assistant never adds a name to it");
    expect(body.label).toBe("open_findings");
    expect(renderReport(body)).toContain("not on the project's list of reviewers");
  });

  test("source records and source files are read as any other record", () => {
    const sources = run(corpus([], ["Ada Listed"])).results.filter((r) => r.check === "review.listed");
    expect(sources.map((r) => [r.subject, value(r, "person"), value(r, "fields"), r.outcome])).toEqual([
      ["records/sources/src-letter000001.json", "Author", "created.by", "fail"],
      ["records/sources/src-other0000001.json", "Author", "created.by", "fail"],
      ["records/sources/src-volume000001.json", "Author", "created.by", "fail"],
      ["sources/volume1850/source.md", "Author", "created.by", "fail"],
    ]);
  });

  test("names are compared exactly, models and software are not read, and an empty list reports every person", () => {
    const records = [marked(claim("clm-aaaaaaaa"), { kind: "person", name: "ada listed" })];
    expect(listed(corpus(records, LIST)).map((r) => r.outcome)).toEqual(["fail"]);
    expect(listed(corpus([claim("clm-bbbbbbbb")], []))).toEqual([]);
    expect(listed(corpus(records, [])).map((r) => r.outcome)).toEqual(["fail"]);
  });

  test("only actors are read: preserved data that looks like one is not, nor is a retired record", () => {
    const legacy = claim("clm-aaaaaaaa", { legacy: { system: "invented", data: { kind: "person", name: "Bo Unlisted" } } });
    const retired = claim("clm-bbbbbbbb", { retired: { stamp: { at: AT, by: OFF }, reason: "no longer held" } });
    expect(listed(corpus([legacy, retired], LIST))).toEqual([]);
  });

  test("recording a review by a person off the list is never refused, and the mark applies as it would", () => {
    const before = corpus([claim("clm-aaaaaaaa")], LIST);
    const [item] = unreviewedListing(before).items;
    const plan = planReviewed(before, { targets: [`${item!.record}@${item!.content_sha256}`], actor: OFF, now: new Date(AT), token: () => "batch0001" });
    expect(plan.marked).toHaveLength(1);
    const after = corpus([JSON.parse(plan.writes[0]!.text) as Rec], LIST);
    expect(isReviewed(after.byId.get("clm-aaaaaaaa")!)).toBe(true);
    expect(unreviewedListing(after).items).toEqual([]);
    expect(listed(after).map((r) => [value(r, "person"), value(r, "fields"), r.open])).toEqual([["Bo Unlisted", "review.decided.by", true]]);
  });

  test("a listed person can dismiss the finding", () => {
    const records = [marked(claim("clm-aaaaaaaa"), OFF)];
    const before = corpus(records, LIST);
    const found = listed(before).find((r) => r.open)!;
    const note = planAnnotation(before, run(before).results, {
      finding: found.finding_key, effect: "dismiss", reason: "an invented reason", actor: LISTED, now: new Date(AT), token: () => "annotation0001",
    });
    const after = corpus([...records, JSON.parse(note.text) as Rec], LIST);
    expect(listed(after).filter((r) => r.open)).toEqual([]);
  });
});
