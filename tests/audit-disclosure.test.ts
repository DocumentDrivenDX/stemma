// `audit record` and `disclosure` (FR-43, FR-45; US-064, US-066; CONTRACT-002
// B14). Every project, claim, chapter and model here is invented.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  annotationListing, type Disclosure, disclosureOf, NO_AI_RECORDED, planActivity, planAnnotation, planAuditRecord, planEdit, prepareRecord,
  renderDisclosure, type Result, runChecks, unreviewedListing,
} from "@stemma/core";
import { canonical, type Corpus, idOf, loadCorpus, validateRecord } from "@stemma/records";
import { initProject, randomToken, readProject, withWriteLock, writeProjectFile, writeStaged } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { AT, content, project, type Rec, standard } from "./source-view-fixture.ts";

type Value = Record<string, any>;
const MODEL = { kind: "model" as const, name: "invented-model" };
const AUTHOR = { kind: "person" as const, name: "An Author" };
const made = (kind: string, id: string, more: Rec, by: Rec = AUTHOR): Rec => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by }, ...more });
const reviewable = (kind: string, id: string, more: Rec, by?: Rec): Rec => made(kind, id, { review: { state: "unreviewed" }, ...more }, by);

const HELD = "clm-held00000001";
const PASSAGE = "psg-onepage00001";
const CHAPTER = "chp-first0000001";
const RECORDS: Rec[] = [
  made("chapter", CHAPTER, { title: "The first reef", order: 1, matter: "body", manuscript_path: `manuscript/${CHAPTER}.md` }),
  reviewable("claim", HELD, { text: "A claim a passage is offered for.", role: "claim", chapters: [CHAPTER] }),
];

const RULES = "# Rules\n\n## RULE-001 Cite the page\n\nText.\n\n## RULE-003 Say what is unsure\n\nText.\n";

function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  withWriteLock(root, () => writeProjectFile(root, path, text));
}
const load = (root: string): Corpus => loadCorpus(readProject(root));

function onDisk(records: Rec[] = RECORDS): string {
  const root = join(temporary(), "reef");
  mkdirSync(root, { recursive: true });
  initProject(root);
  const files = content(project({ records: [standard().one, ...records] }));
  for (const file of [...files.records, ...files.sources]) put(root, file.path, new TextDecoder().decode(file.bytes!));
  return root;
}

const fileOfRecord = (root: string, id: string) => load(root).byId.get(id)!;
const checksNow = (root: string): Result[] => runChecks(load(root), {}).body.results;

function audit(root: string, input: Value, actor: { kind: "model" | "person" | "software"; name: string } = MODEL) {
  const plan = planAuditRecord({
    corpus: load(root), input: JSON.stringify(input), actor, results: () => checksNow(root), now: new Date("2026-02-01T10:00:00Z"), token: randomToken,
  });
  if (plan.files.length > 0) withWriteLock(root, () => writeStaged(root, plan.files, new Map()));
  return plan;
}

function disclose(root: string): Disclosure {
  const corpus = load(root);
  const { body } = runChecks(corpus, {});
  return disclosureOf({ corpus, checks: body, annotations: annotationListing(corpus, body.results), stemma: "0.0.0-test" });
}

const invalid = (root: string) => load(root).records.flatMap((f) => f.problems.filter((p) => p.reason === "record_invalid").map((p) => `${f.path} ${p.code}`));
const RIVAL = { chapter: CHAPTER, stage: "rival_reading", findings: [{ text: "The reef may have grown for another reason.", answers: HELD, reading: "The growth followed a change of water." }] };

describe("audit record", () => {
  test("US-064-AC1 citation repair is not saved before the rival stage of that chapter", () => {
    const root = onDisk();
    const repair = { chapter: CHAPTER, stage: "citation_repair", findings: [{ text: "The page looks wrong." }] };
    expect(() => audit(root, repair)).toThrow("rival readings before citation repair");
    // A stage that found no rival reading still counts as run, and makes no claim.
    const none = audit(root, { chapter: CHAPTER, stage: "rival_reading", findings: [{ text: "Examined the one claim; found no rival reading." }] });
    expect([none.files.length, none.findings[0]!.rival]).toEqual([1, undefined]);
    expect(audit(root, repair).findings[0]).toMatchObject({ status: "suspected", basis: "none" });
    expect(invalid(root)).toEqual([]);
  });

  test("US-064-AC5 a rival reading is an unreviewed claim that attacks the claim it answers", () => {
    const root = onDisk();
    const [entry] = audit(root, { ...RIVAL, model_version: "7", prompt_version: "invented audit 1" }).findings;
    const claim = fileOfRecord(root, entry!.rival!).data!;
    expect(claim).toMatchObject({ role: "rival_reading", chapters: [CHAPTER], review: { state: "unreviewed" }, created: { by: { ...MODEL, version: "7", prompt_version: "invented audit 1" } } });
    expect([claim.confidence, claim.reason]).toEqual([undefined, undefined]);
    expect(fileOfRecord(root, entry!.relation!).data).toMatchObject({ premises: [entry!.rival], conclusion: HELD, relation: "attacks", review: { state: "unreviewed" } });
    expect(unreviewedListing(load(root)).items.map((i) => i.record)).toEqual(expect.arrayContaining([entry!.rival!, entry!.relation!]));
    expect(fileOfRecord(root, entry!.record).data).toMatchObject({ status: "suspected", claim: HELD, rival: entry!.rival });
    expect(invalid(root)).toEqual([]);
  });

  test("only a failing scripted result confirms; a passage the model chose is evidence for a suspicion", () => {
    const root = onDisk();
    audit(root, RIVAL);
    const before = checksNow(root);
    const failing = before.find((r) => r.outcome === "fail" && r.open && r.subject === HELD)!;
    const passing = before.find((r) => r.outcome === "pass")!;
    const manuscript = load(root).manuscript.length;
    const done = audit(root, {
      chapter: CHAPTER, stage: "citation_repair", unexamined_sources: ["src-other0000001"],
      findings: [
        { text: "The check fails here.", finding_key: failing.finding_key },
        { text: "This passage shows the problem.", passages: [PASSAGE], claim: HELD },
        { text: "A passing result is no confirmation.", finding_key: passing.finding_key },
        { text: "Doubtful." },
      ],
    });
    expect(done.findings.map((f) => [f.status, f.basis])).toEqual([["confirmed", "failed_check"], ["suspected", "evidence"], ["suspected", "evidence"], ["suspected", "none"]]);
    expect(done.findings[0]!.result).toMatchObject({ check: failing.check, outcome: "fail", message: failing.message });
    expect(done.unexamined_sources).toEqual(["src-other0000001"]);
    // US-064-AC3 and AC4: no result, note or manuscript file changed.
    const after = checksNow(root);
    expect(after.find((r) => r.finding_key === failing.finding_key)).toMatchObject({ outcome: "fail", open: true });
    expect(load(root).records.filter((f) => f.data?.kind === "annotation").length).toBe(0);
    expect(load(root).manuscript.length).toBe(manuscript);
    expect(invalid(root)).toEqual([]);
    expect(disclose(root).audit).toMatchObject({ rival_readings: 1, confirmed: 1, confirmed_still_reported: 1, suspected_with_evidence: 2, suspected: 1, unexamined_sources: ["src-other0000001"] });
  });

  test("a failure confirms only where it is about this chapter, and about the claim the finding names", () => {
    const OTHER = "chp-other0000001";
    const SECOND = "clm-second000001";
    const ELSEWHERE = "clm-elsewhere001";
    const root = onDisk([
      ...RECORDS,
      made("chapter", OTHER, { title: "Another chapter", order: 2, matter: "body", manuscript_path: `manuscript/${OTHER}.md` }),
      reviewable("claim", SECOND, { text: "A second claim of the chapter.", role: "claim", chapters: [CHAPTER] }),
      reviewable("claim", ELSEWHERE, { text: "A claim of another chapter.", role: "claim", chapters: [OTHER] }),
    ]);
    put(root, `manuscript/${CHAPTER}.md`, `# The first reef\n\n[The reef was old.[@volume1850 page="2" id="cit-marked000001"]]{.claim ids="${HELD}"} It grew.[@volume1850 page="3" id="cit-loose0000001"]\n`);
    put(root, `manuscript/${OTHER}.md`, `# Another\n\nIt sank.[@volume1850 page="2" id="cit-other0000001"]\n`);
    audit(root, RIVAL);
    const claimFile = fileOfRecord(root, HELD).path;
    const real = checksNow(root)[0]!;
    // Each of these is a failure, about what its name says.
    const about = [`manuscript/${CHAPTER}.md`, "cit-marked000001", "cit-loose0000001", HELD, claimFile, SECOND,
      `manuscript/${OTHER}.md`, "cit-other0000001", ELSEWHERE, "project", "src-volume1850aa"];
    const results = () => about.map((subject, i): Result => ({ ...real, outcome: "fail", subject, finding_key: String(i).padStart(64, "0") }));
    const recorded = (subject: string, claim?: string) => planAuditRecord({
      corpus: load(root), actor: MODEL, now: new Date("2026-02-01T10:00:00Z"), token: randomToken, results,
      input: JSON.stringify({ chapter: CHAPTER, stage: "citation_repair", findings: [{ text: "x", finding_key: results()[about.indexOf(subject)]!.finding_key, ...(claim ? { claim } : {}) }] }),
    }).findings[0]!;
    const judged = (claim?: string) => about.map((subject) => {
      const e = recorded(subject, claim);
      return e.status === "confirmed" ? "confirmed" : `${e.basis}: ${e.unrelated}`;
    });
    const no = "evidence: chapter";
    expect(judged()).toEqual([...Array(6).fill("confirmed"), no, no, no, no, no]);
    const not = "evidence: claim";
    expect(judged(HELD)).toEqual([not, "confirmed", not, "confirmed", "confirmed", not, no, no, no, no, no]);
    expect(recorded(HELD).confirms).toBe("the script's result, not the finding's words");
    expect(recorded("project").confirms).toBeUndefined();
  });

  test("a status is never given, a person is never the auditor, and a refusal writes nothing", () => {
    const root = onDisk();
    const count = load(root).records.length;
    expect(() => audit(root, { ...RIVAL, findings: [{ text: "x", status: "confirmed" }] })).toThrow("worked out and never given");
    expect(() => audit(root, RIVAL, AUTHOR)).toThrow("model:<name>");
    expect(() => audit(root, { ...RIVAL, findings: [RIVAL.findings[0], { text: "x", answers: "clm-invented0001", reading: "y" }] })).toThrow("no claim record in effect");
    expect(() => audit(root, { ...RIVAL, findings: [{ text: "x", reading: "y" }] })).toThrow("answers");
    expect(() => audit(root, { ...RIVAL, findings: [] })).toThrow("at least one");
    expect(load(root).records.length).toBe(count);
    audit(root, RIVAL);
    expect(() => audit(root, { chapter: CHAPTER, stage: "citation_repair", findings: [{ text: "x", finding_key: "f".repeat(64) }] })).toThrow("no result of the checks");
    expect(audit(root, { chapter: CHAPTER, stage: "citation_repair", findings: [] }).files).toEqual([]);
  });

  test("only `audit record` makes or changes a finding, and a hand-written confirmation breaks a rule", () => {
    const root = onDisk();
    const [entry] = audit(root, RIVAL).findings;
    expect(() => prepareRecord({ kind: "audit_finding", input: "{}", now: new Date(), token: randomToken })).toThrow("audit record");
    expect(() => planEdit({ corpus: load(root), id: entry!.record, input: '{"set":{"status":"confirmed"}}', actor: MODEL, now: new Date() })).toThrow("audit record");
    const forged = { ...fileOfRecord(root, entry!.record).data, status: "confirmed" };
    const codes = (record: Value) => validateRecord(record as never, `records/audit-findings/${entry!.record}.json`).problems.map((p) => p.code);
    expect(codes(forged)).toContain("confirmed_without_result");
    expect(codes({ ...forged, stage: "citation_repair", passages: [PASSAGE] })).toContain("confirmed_without_result");
    expect(codes({ ...forged, status: "suspected", found: { at: AT, by: AUTHOR } })).toEqual(["finding_not_by_model"]);
    // A forged record is left out of the disclosure's counts and named.
    put(root, `records/audit-findings/${entry!.record}.json`, canonical(forged as never));
    expect(disclose(root).audit).toMatchObject({ confirmed: 0, rival_readings: 0, not_counted: [`records/audit-findings/${entry!.record}.json`] });
  });
});

describe("disclosure", () => {
  test("with nothing recorded it says none is recorded, never that none occurred or that a person wrote anything", () => {
    const root = onDisk();
    put(root, `manuscript/${CHAPTER}.md`, "# The first reef\n\nA sentence.\n");
    const d = disclose(root);
    expect([d.ai_use_recorded, d.no_ai_use, d.models, d.activities, d.authorship_marks]).toEqual([false, NO_AI_RECORDED, [], [], []]);
    const words = renderDisclosure(d);
    expect(words).toContain("This does not show that none occurred.");
    expect(words).toContain("no record of AI work names this chapter, which does not show that none was done on it");
    expect(words).toContain("No authorship mark applies, so no record says who wrote any passage.");
    expect(words).toContain("rules.md holds no rule with an ID.");
    expect(words).not.toMatch(/no AI was used\.|human[- ]written|written by (a person|the author)\b|was reviewed by/i);
    expect(d.not_recorded.join(" ")).toContain("Text with no mark has no recorded writer, and nothing here says that a person wrote it.");
    expect(d.not_recorded.join(" ")).toContain("That does not show that no AI helped make them.");
  });

  test("US-066 it lists models, rules, AI work, unreviewed and open counts, the annotation, both limits and the gaps", () => {
    const root = onDisk();
    put(root, "rules.md", RULES);
    const activity = planActivity({ corpus: load(root), input: JSON.stringify({ mode: "draft", model: "invented-model", chapter: CHAPTER, summary: "Drafted the opening." }), now: new Date("2026-02-01T09:00:00Z"), token: randomToken });
    put(root, activity.path, activity.text);
    audit(root, { ...RIVAL, model_version: "7" });
    const open = checksNow(root).find((r) => r.open && r.check === "claim.complete")!;
    const note = planAnnotation(load(root), checksNow(root), { finding: open.finding_key, effect: "dismiss", reason: "An invented reason.", actor: AUTHOR, now: new Date(), token: randomToken });
    put(root, note.path, note.text);
    const mark = prepareRecord({ kind: "authorship_mark", input: JSON.stringify({ text: "A sentence.", authorship: "human_written", version: "one" }), actor: MODEL, now: new Date(), token: randomToken });
    put(root, mark.path, mark.text);

    const d = disclose(root);
    expect(d.ai_use_recorded).toBe(true);
    expect(d.models).toMatchObject([{ name: "invented-model", versions: ["7"] }]);
    expect(d.models[0]!.records_without_version).toBeGreaterThan(0);
    expect(d.rules.standing_rules.map((r) => r.id)).toEqual(["RULE-001", "RULE-003"]);
    expect(d.activities).toMatchObject([{ mode: "draft", model_version: null, prompt_version: null, summary: "Drafted the opening." }]);
    expect(d.review.unreviewed.map((r) => r.kind)).toEqual(expect.arrayContaining(["claim", "inference"]));
    const body = runChecks(load(root), {}).body;
    expect([d.findings.open, d.findings.dismissed]).toEqual([body.summary.open, 1]);
    expect(d.annotations.applying).toMatchObject([{ id: note.id, effect: "dismiss", reason: "An invented reason.", finding_open: false }]);
    // A model declared the mark, and the statement says who declared it.
    expect(d.authorship_marks).toEqual([{ version: "one", authorship: "human_written", declared_by: "model invented-model", marks: 1 }]);
    const words = renderDisclosure(d);
    expect(words).toContain("were not rerun at a build");
    expect(words).toContain("not forgery-proof");
    expect(words).toContain("not the work's research methodology");
    expect(words).toContain("Model version unknown");
    expect(words).toContain("prompt version unknown");
    expect(words).toContain("1 mark(s) declare human_written, declared by model invented-model.");
    expect(d.not_recorded).toContain("Prompt version unknown for 1 of 1 record(s) of AI work.");
    // The same records give the same statement.
    expect(canonical(disclose(root) as never)).toBe(canonical(d as never));

    // US-066 edge: an annotation that has ended is not said to apply.
    const claim = fileOfRecord(root, open.item!.record);
    put(root, claim.path, canonical({ ...claim.data!, text: "A claim worded again." }));
    expect(disclose(root).annotations.applying).toEqual([]);
  });

  test("US-066-AC4 a research method is not repeated in it", () => {
    const root = onDisk([...RECORDS, reviewable("method", "mth-cases0000001", { statement: "AN INVENTED METHOD STATEMENT." })]);
    expect(renderDisclosure(disclose(root))).not.toContain("AN INVENTED METHOD STATEMENT");
  });
});

describe("the command line", () => {
  test("audit record writes and reports, disclosure writes nothing, and both say what they are", async () => {
    const cli = await builtCli();
    const root = onDisk();
    const run = (...args: string[]) => {
      const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root], { stdin: "ignore" });
      return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
    };
    const input = join(temporary(), "audit.json");
    await Bun.write(input, JSON.stringify(RIVAL));
    const recorded = run("audit", "record", "--input", input, "--actor", "model:invented-model");
    expect(recorded.out).toContain("suspected, a rival reading");
    expect(recorded.out).toContain("not check results");
    const files = () => load(root).records.map((f) => `${f.path} ${idOf(f)}`).join("\n") + readFileSync(join(root, "stemma.json"), "utf8");
    const before = files();
    const said = run("disclosure");
    expect([said.code, said.err]).toEqual([1, ""]);
    expect(said.out).toContain("# AI use: what this project's records show");
    expect(said.out).toContain("No record of AI work (`activity record`) is held. This does not show that no such work was done.");
    expect(JSON.parse(run("disclosure", "--format", "json").out)).toMatchObject({ schema: "stemma.disclosure/0", ai_use_recorded: true });
    expect(files()).toBe(before);
  });
});
