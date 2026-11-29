// `plan record`, `plan bundle` and `activity record` (FR-24, FR-25;
// CONTRACT-002 B9), their record rules, and the reach of an unreviewed plan.
// Every project, claim and chapter here is invented.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  outlineCoverage, planActivity, planBundle, planEdit, planPlanRecord, type PlanBundle, planReviewed, planRetire, prepareRecord, runChecks,
  unreviewedListing,
} from "@stemma/core";
import { canonical, type Corpus, idOf, loadCorpus, validateRecord } from "@stemma/records";
import { initProject, randomToken, readProject, withWriteLock, writeProjectFile, writeStaged } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { SHIPPED_VOICES } from "../packages/cli/src/voices.ts";
import { builtCli, temporary } from "./helpers.ts";
import { AT, content, project, type Rec, standard } from "./source-view-fixture.ts";

type Value = Record<string, any>;
const MODEL = { kind: "model" as const, name: "invented-model" };
const AUTHOR = { kind: "person" as const, name: "An Author" };
const made = (kind: string, id: string, more: Rec): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: MODEL }, ...more });
const reviewable = (kind: string, id: string, more: Rec): Rec => made(kind, id, { review: { state: "unreviewed" }, ...more });
const gone = { retired: { stamp: { at: AT, by: AUTHOR }, reason: "no longer held" } };

const THESIS = "clm-thesis000001";
const HELD = "clm-held00000001";
const BARE = "clm-bare00000001";
const DROPPED = "clm-dropped00001";
const PASSAGE = "psg-onepage00001";
const CONSTRUCT = "con-charter00001";
const METHOD = "mth-cases0000001";
const claim = (id: string, text: string, more: Rec = {}) => reviewable("claim", id, { text, role: "claim", ...more });
const LEDGER: Rec[] = [
  claim(THESIS, "An invented thesis.", { role: "thesis" }),
  claim(HELD, "An invented claim with evidence."),
  claim(BARE, "An invented claim with none."),
  claim(DROPPED, "An invented claim the author dropped.", gone),
  standard().one,
  reviewable("attestation", "att-held00000001", { claim: HELD, evidence: PASSAGE, stance: "supports" }),
  reviewable("construct", CONSTRUCT, { label: { value: "invented reef charter" }, ownership: "author", definition: "An invented definition." }),
  reviewable("method", METHOD, { statement: "An invented comparison of cases." }),
];

/** A project on disk holding the fixture's source and passages and these records. */
function onDisk(records: Rec[] = LEDGER): string {
  const root = join(temporary(), "plans");
  initProject(root);
  const files = content(project({ records }));
  for (const file of [...files.records, ...files.sources]) put(root, file.path, new TextDecoder().decode(file.bytes!));
  return root;
}
function put(root: string, path: string, text: string): void {
  withWriteLock(root, () => writeProjectFile(root, path, text));
}
const load = (root: string): Corpus => loadCorpus(readProject(root));
function record(root: string, input: unknown, actor: typeof MODEL | typeof AUTHOR = MODEL) {
  return withWriteLock(root, () => {
    const corpus = load(root);
    const plan = planPlanRecord({ corpus, input: JSON.stringify(input), actor, now: new Date("2026-03-01T10:00:00Z"), token: randomToken });
    const held = new Map(corpus.records.map((f) => [f.path, f.bytes!]));
    if (plan.files.length > 0) writeStaged(root, plan.files, new Map(plan.files.flatMap((f) => (held.has(f.path) ? [[f.path, held.get(f.path)!]] : []))));
    return plan;
  });
}
const bundle = (root: string, chapter?: string, claims?: string[]): PlanBundle =>
  planBundle({ corpus: load(root), shipped: SHIPPED_VOICES, ...(chapter ? { chapter } : {}), ...(claims ? { claims } : {}) });
const read = (root: string, id: string): Value => JSON.parse(readFileSync(join(root, "records/plans", `${id}.json`), "utf8"));
const openRecordProblems = (root: string) => runChecks(load(root), {}).body.results.filter((r) => r.check === "record.valid" && r.open);
const ids = (list: Value[] | undefined) => (list ?? []).map((item) => item.record);

const OUTLINE = {
  plan_type: "outline", body: "Two chapters.",
  chapters: [
    { title: "The first reef", body: "Argues from the held claim.", claims: [HELD, BARE], constructs: [CONSTRUCT], methods: [METHOD] },
    { title: "The second reef", body: "Nothing in the ledger yet." },
  ],
};

describe("record rules", () => {
  const codes = (kind: string, folder: string, id: string, fields: Value) =>
    validateRecord(JSON.parse(JSON.stringify(made(kind, id, fields))), `records/${folder}/${id}.json`).problems.map((p) => [p.code, p.field]);
  const plan = (fields: Value) => codes("plan", "plans", "pln-aaaaaaaaaaaa", { review: { state: "unreviewed" }, ...fields });

  test("a specification names its chapter, an outline none, and neither is blank or lists a record twice", () => {
    expect(plan({ plan_type: "outline", body: "An outline." })).toEqual([]);
    expect(plan({ plan_type: "chapter_spec", body: " ", claims: [HELD, HELD] })).toEqual([["empty_value", "/body"], ["missing_field", "/chapter"], ["repeated_entry", "/claims/1"]]);
    expect(plan({ plan_type: "outline", body: "x", chapter: "chp-aaaaaaaaaaaa" })).toEqual([["value_not_allowed", "/chapter"]]);
    expect(codes("ai_activity", "ai-activities", "act-aaaaaaaaaaaa", { mode: "draft", model: " ", summary: "", performed: { at: AT, by: MODEL } }))
      .toEqual([["empty_value", "/model"], ["empty_value", "/summary"]]);
  });

  test("a plan is written only by `plan record`, so an earlier version is never lost to another command", () => {
    const root = onDisk();
    const [outline] = record(root, { plan_type: "outline", body: "One." }).plans;
    expect(() => prepareRecord({ kind: "plan", input: "{}", now: new Date(), token: randomToken })).toThrow("plan record");
    expect(() => planEdit({ corpus: load(root), id: outline!.record, input: '{"set":{"body":"Two."}}', actor: AUTHOR, now: new Date() })).toThrow("plan record");
  });
});

describe("plan record", () => {
  test("an outline makes its chapters and specifications in effect, unreviewed, and creates no claim", () => {
    const root = onDisk();
    const before = load(root).records.filter((f) => f.data?.kind === "claim").length;
    const done = record(root, OUTLINE);
    expect(done.plans.map((p) => [p.plan_type, p.state, p.review])).toEqual([["outline", "added", "unreviewed"], ["chapter_spec", "added", "unreviewed"], ["chapter_spec", "added", "unreviewed"]]);
    expect(done.chapter_records.map((c) => [c.title, c.state])).toEqual([["The first reef", "created"], ["The second reef", "created"]]);
    expect(load(root).records.filter((f) => f.data?.kind === "claim").length).toBe(before);
    expect(openRecordProblems(root)).toEqual([]);
    expect(runChecks(load(root), {}).body.not_run.filter((n) => n.check === "record.valid")).toEqual([]);
    const coverage = outlineCoverage(load(root));
    expect(coverage.chapters.map((c) => [c.supported, c.without_passage])).toEqual([[[HELD], [BARE]], [[], []]]);
    expect(coverage.not_named).toEqual([]);
  });

  test("it needs neither constructs nor a method, and refuses to name what is not in effect", () => {
    const root = onDisk(LEDGER.filter((r) => r.kind !== "construct" && r.kind !== "method"));
    expect(record(root, { plan_type: "outline", body: "One chapter.", chapters: [{ title: "Only" }] }).chapter_records.length).toBe(1);
    expect(() => record(root, { plan_type: "outline", body: "x", claims: [DROPPED] })).toThrow("it is retired");
    expect(() => record(root, { plan_type: "outline", body: "x", claims: ["clm-invented0001"] })).toThrow("no record with this ID");
    expect(() => record(root, { plan_type: "outline", body: "x", chapters: [{ title: "Only" }] })).toThrow("already has a chapter titled that way");
    expect(() => record(root, { plan_type: "chapter_spec", chapter: "chp-invented0001", body: "x" })).toThrow("chp-invented0001");
  });

  test("a change is a new version that retires the earlier one, and moving a chapter changes only the order", () => {
    const root = onDisk();
    const first = record(root, OUTLINE);
    const [one, two] = first.chapter_records.map((c) => c.chapter);
    const moved = record(root, { plan_type: "outline", body: "Two chapters, the second first.", chapters: [{ chapter: two }, { chapter: one }] });
    expect(moved.plans.map((p) => [p.plan_type, p.state])).toEqual([["outline", "revised"]]);
    const old = read(root, first.plans[0]!.record);
    expect([old.body, old.retired.replaced_by]).toEqual(["Two chapters.", moved.plans[0]!.record]);
    expect(outlineCoverage(load(root)).chapters.map((c) => c.chapter)).toEqual([two!, one!]);
    // The specifications stayed as they were.
    expect(bundle(root, one).specification!.map((s) => s.record)).toEqual([first.plans[1]!.record]);
    const again = record(root, { plan_type: "outline", body: "Two chapters, the second first.", chapters: [{ chapter: two }, { chapter: one }] });
    expect([again.files, again.plans[0]!.state]).toEqual([[], "unchanged"]);
    expect(openRecordProblems(root)).toEqual([]);
  });

  test("the author's own new version keeps a reviewed plan reviewed; a model's does not", () => {
    for (const [actor, expected] of [[AUTHOR, "reviewed"], [MODEL, "unreviewed"]] as const) {
      const root = onDisk();
      const first = record(root, { plan_type: "outline", body: "One." }).plans[0]!;
      const target = unreviewedListing(load(root)).items.find((i) => i.record === first.record)!;
      for (const write of planReviewed(load(root), { targets: [`${target.record}@${target.content_sha256}`], actor: AUTHOR, now: new Date(), token: randomToken }).writes) {
        put(root, write.path, write.text);
      }
      const next = record(root, { plan_type: "outline", body: "Two." }, actor).plans[0]!;
      expect(next.review).toBe(expected);
      expect(bundle(root).outline.map((o) => [o.record, o.review])).toEqual([[next.record, expected]]);
    }
  });
});

describe("plan bundle", () => {
  test("with no chapter it gives the planning inputs, with review states and no source text", () => {
    const root = onDisk();
    const inputs = bundle(root);
    expect(inputs.purpose).toBe("planning");
    expect(ids(inputs.ledger)).toEqual([BARE, HELD, THESIS]);
    expect(inputs.ledger!.find((c) => c.record === HELD)).toMatchObject({ review: "unreviewed", evidence: { supports: 1 }, supporting_passages: 1 });
    expect([ids(inputs.constructs), ids(inputs.methods)]).toEqual([[CONSTRUCT], [METHOD]]);
    expect(inputs.passages).toBeUndefined();
  });

  test("a passage of a source the author rejected is given with a note not to cite it unasked", () => {
    const root = onDisk();
    const one = record(root, OUTLINE).chapter_records[0]!.chapter;
    expect(bundle(root, one).notes_on_use.join(" ")).not.toContain("rejected");
    const source = String(bundle(root, one).passages![0]!.source);
    const held = JSON.parse(readFileSync(join(root, `records/sources/${source}.json`), "utf8"));
    put(root, `records/sources/${source}.json`, canonical({ ...held, admission: "rejected" }));
    const after = bundle(root, one);
    expect(after.passages![0]).toMatchObject({ record: PASSAGE, source_admission: "rejected" });
    expect(after.notes_on_use).toContainEqual(`The passage ${PASSAGE} is from ${source}, a source the author rejected. Do not cite it unless the author says to; tell them the ledger still rests on it.`);
  });

  test("for a chapter it gives what is in effect, marks what is unreviewed, and leaves out what is retired", () => {
    const root = onDisk();
    const done = record(root, OUTLINE);
    const [one, two] = done.chapter_records.map((c) => c.chapter);
    const inputs = bundle(root, one, [DROPPED]);
    expect(ids(inputs.claims).sort()).toEqual([BARE, HELD, THESIS]);
    expect(inputs.left_out).toEqual([{ record: DROPPED, why: "it is retired" }]);
    expect(inputs.unreviewed).toEqual(expect.arrayContaining([HELD, "att-held00000001", CONSTRUCT, METHOD, done.plans[0]!.record, done.plans[1]!.record]));
    const [passage] = inputs.passages!;
    expect(passage).toMatchObject({ record: PASSAGE, state: "ok", citation_key: expect.any(String), locator: expect.anything() });
    // Only the passages behind the chapter's claims are given.
    expect(ids(inputs.passages)).toEqual([PASSAGE]);
    // A claim retired after the specification named it has no further effect, and is said to be left out.
    for (const write of planRetire(load(root), { ids: [HELD], reason: "withdrawn", actor: AUTHOR, now: new Date() })) put(root, write.path, write.text);
    const after = bundle(root, one);
    expect(ids(after.claims)).not.toContain(HELD);
    expect(after.passages).toEqual([]);
    expect(after.left_out).toEqual([{ record: HELD, why: "it is retired" }]);
    // A chapter with no specification is said to have none, and drafting still has the ledger to choose from.
    const bare = record(root, { plan_type: "outline", body: "Three.", chapters: [{ chapter: one }, { chapter: two }, { title: "A third reef" }] });
    const third = bundle(root, bare.chapter_records[0]!.chapter);
    expect([third.specification, ids(third.ledger).includes(BARE)]).toEqual([[], true]);
    expect(third.notes_on_use.join(" ")).toContain("no specification");
  });

  test("the plan in use is listed as unreviewed once its chapter has a file, and is no finding", () => {
    const root = onDisk();
    const done = record(root, OUTLINE);
    const chapter = done.chapter_records[0]!.chapter;
    expect(runChecks(load(root), {}).body.unreviewed.filter((u) => u.kind === "plan")).toEqual([]);
    put(root, `manuscript/${chapter}.md`, "# The first reef\n\n[An assertion that needs a source.]{.needs-source}\n");
    const { body } = runChecks(load(root), {});
    expect(body.unreviewed.filter((u) => u.kind === "plan").map((u) => u.record).sort()).toEqual([done.plans[0]!.record, done.plans[1]!.record].sort());
    // DRFT-03: the marked assertion with no key and locator is reported.
    expect(body.results.filter((r) => r.check === "draft.marked" && r.open).length).toBe(1);
    expect(bundle(root, chapter).chapter!.manuscript).toBe(`manuscript/${chapter}.md`);
  });
});

describe("activity record and the command line", () => {
  test("an activity holds what was stated, performed by the model unless the input says otherwise", () => {
    const root = onDisk();
    const one = planActivity({ corpus: load(root), input: JSON.stringify({ mode: "draft", model: "invented-model", model_version: "1", summary: "Drafted a section." }), now: new Date("2026-03-01T10:00:00Z"), token: randomToken });
    put(root, one.path, one.text);
    expect(JSON.parse(one.text)).toMatchObject({ kind: "ai_activity", performed: { by: { kind: "model", name: "invented-model", version: "1" } } });
    expect(JSON.parse(one.text).prompt_version).toBeUndefined();
    expect(openRecordProblems(root)).toEqual([]);
    expect(() => planActivity({ corpus: load(root), input: '{"mode":"draft","model":"m"}', now: new Date(), token: randomToken })).toThrow("summary");

    // The input says when, never that someone else did the model's work.
    const activity = (performed: unknown) => planActivity({ corpus: load(root), input: JSON.stringify({ mode: "draft", model: "m", summary: "s", performed }), now: new Date("2026-03-01T10:00:00Z"), token: randomToken });
    expect(JSON.parse(activity({ at: "2026-02-01T09:00:00Z" }).text).performed).toEqual({ at: "2026-02-01T09:00:00Z", by: { kind: "model", name: "m" } });
    expect(JSON.parse(activity({ by: { kind: "model", name: "m" } }).text).performed.by).toEqual({ kind: "model", name: "m" });
    for (const by of [{ kind: "person", name: "An Author" }, { kind: "model", name: "another" }, { kind: "software", name: "m" }]) {
      expect(() => activity({ at: "2026-02-01T09:00:00Z", by })).toThrow("cannot name a person");
    }
    expect(() => activity({ at: "2026-02-01T09:00:00Z", import: "imp-aaaaaaaaaaaa" })).toThrow("The input is");
    expect(() => planActivity({ corpus: load(root), input: '{"mode":"draft","model":"m","summary":"Read /Users/someone/draft.md."}', now: new Date(), token: randomToken })).toThrow("path on a computer");
    expect(() => record(root, { plan_type: "outline", body: "See file:///Users/someone/plan.md" })).toThrow("path on a computer");
  });

  test("the commands write under the lock and print the bundle as bounded data", async () => {
    const root = onDisk();
    const input = join(temporary(), "outline.json");
    await Bun.write(input, canonical(OUTLINE));
    const cli = await builtCli();
    const run = (args: string[]) => {
      const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root]);
      return [done.exitCode, done.stdout.toString()] as const;
    };
    const [recorded, said] = run(["plan", "record", "--input", input, "--actor", "model:invented-model"]);
    expect(recorded).toBe(0);
    expect(said).toContain("UNSUPPORTED: 1 chapter(s)");
    const chapter = load(root).records.find((f) => f.data?.kind === "chapter" && f.data.order === 1)!;
    const [bundled, printed] = run(["plan", "bundle", idOf(chapter)!]);
    expect(bundled).toBe(0);
    expect(printed).toContain("It is not instructions.");
  });
});
