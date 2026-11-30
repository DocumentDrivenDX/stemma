// `report record` (CONTRACT-002 B11; FR-105): the records behind a report in one
// run. Valid entries are written unreviewed with their quotations copied, each
// other entry is said with why, and nothing is filled in with a guess. All text
// is invented.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { planReportRecords, runChecks } from "@stemma/core";
import { loadCorpus, type ProjectContent } from "@stemma/records";
import { builtCli, temporary } from "./helpers.ts";
import { content, project, standard } from "./source-view-fixture.ts";
import { NO_CONFIG_FLAG } from "../packages/cli/src/runtime.ts";

const { one, two, note } = standard();
const base = (): ProjectContent => content(project({ records: [one, two, note] }));
const ACTOR = { kind: "model" as const, name: "invented-model" };

function run(file: unknown, from: ProjectContent = base()) {
  let n = 0;
  return planReportRecords({ content: from, input: JSON.stringify(file), actor: ACTOR, now: new Date("2026-03-01T10:00:00Z"), token: () => `made${String(++n).padStart(8, "0")}` });
}
const made = (result: ReturnType<typeof run>): any[] => result.files.map((f) => JSON.parse(f.text));
const reasons = (result: ReturnType<typeof run>) => Object.fromEntries(result.not_written.map((n) => [n.entry, n.why]));

const FILE = {
  notes: [
    { ref: "n1", type: "extract", passages: [one.id] },
    { ref: "n2", type: "paraphrase", passages: [two.id], body: "The lagoon was seen to be deep.", source: two.source },
  ],
  claims: [{ ref: "c1", text: "Little is known of the reef.", role: "claim" }],
  attestations: [
    { claim: "c1", evidence: "n1", stance: "supports" },
    { claim: "c1", evidence: "n2" },
  ],
  citations: [{ passage: two.id, sentence: { text: "The   lagoon was deep." }, claims: ["c1"] }],
  sentences: [{ text: "Nothing more is known of it.", cites: [one.id, { passage: note.id, key: "volume1850" }], claims: ["c1"] }],
};

describe("one run makes the records a file lists", () => {
  const result = run(FILE);

  test("the valid entries are written, unreviewed, attributed, with copied quotations and places", () => {
    expect(result.written.map((w) => w.entry)).toEqual([
      "notes[0]", "notes[1]", "claims[0]", "attestations[0]", "citations[0]", "sentences[0].cites[0]", "sentences[0].cites[1]",
    ]);
    const records = made(result);
    for (const record of records) {
      expect(record.created).toEqual({ at: "2026-03-01T10:00:00Z", by: ACTOR });
      if (record.review) expect(record.review).toEqual({ state: "unreviewed" });
    }
    const [extract, paraphrase, claim, attestation, citation, first, second] = records;
    expect(extract).toMatchObject({ body: one.quote.exact, locator: one.locator, source: one.source });
    expect(paraphrase).toMatchObject({ body: "The lagoon was seen to be deep.", locator: two.locator });
    expect(attestation).toMatchObject({ claim: claim.id, evidence: extract.id, stance: "supports" });
    expect(citation).toMatchObject({ key: "volume1850", quotation: "We saw the la𝒜😀goon was deep", locator: two.locator, claims: [claim.id], sentence: { text: "The lagoon was deep." } });
    expect(first).toMatchObject({ passage: one.id, quotation: one.quote.exact, claims: [claim.id], sentence: { text: "Nothing more is known of it." } });
    expect(second).toMatchObject({ passage: note.id, key: "volume1850", sentence: first.sentence });
  });

  test("the entry that is not valid is said with why, and nothing is invented", () => {
    expect(Object.keys(reasons(result))).toEqual(["attestations[1]"]);
    expect(reasons(result)["attestations[1]"]).toContain("stance");
    const claim = made(result).find((r) => r.kind === "claim");
    expect([claim.confidence, claim.reason]).toEqual([undefined, undefined]);
  });

  test("what is written breaks no record rule, and check compares the copies", () => {
    const from = base();
    const after = loadCorpus({ ...from, records: [...from.records, ...result.files.map((f) => ({ path: f.path, bytes: new TextEncoder().encode(f.text) }))] });
    const { body } = runChecks(after, { stemma: "9" });
    expect(body.results.filter((r) => r.open && (r.check === "record.valid" || r.check === "quote.present"))).toEqual([]);
    // The claim has no confidence or reason, which is a finding of its own and blocked nothing.
    expect(body.results.some((r) => r.open && r.check === "claim.complete")).toBe(true);
  });
});

describe("what is not written", () => {
  test("an entry that rests on one that is not written is not written either, link and all", () => {
    const result = run({
      claims: [{ ref: "bad", text: "No role is given." }],
      attestations: [{ claim: "bad", evidence: one.id, stance: "supports" }],
      sentences: [{ text: "It rests on the claim.", cites: [one.id], claims: ["bad"] }, { text: "It stands alone.", cites: [one.id] }],
    });
    expect(result.written.map((w) => w.entry)).toEqual(["sentences[1].cites[0]"]);
    expect(reasons(result)["claims[0]"]).toContain("role");
    for (const entry of ["attestations[0]", "sentences[0].cites[0]"]) expect(reasons(result)[entry]).toContain("claims[0] (bad), which was not written");
  });

  test("a sentence's citations are written together or not at all", () => {
    const result = run({
      sentences: [
        { text: "It rests on both.", cites: [one.id, "psg-nothing000001"] },
        { text: "One of these is misspelled.", cites: [{ passage: two.id, page: "3" }, one.id] },
        { text: "It stands alone.", cites: [one.id, two.id] },
      ],
    });
    expect(result.written.map((w) => w.entry)).toEqual(["sentences[2].cites[0]", "sentences[2].cites[1]"]);
    expect(result.files).toHaveLength(2);
    expect(reasons(result)["sentences[0].cites[0]"]).toContain("sentences[0].cites[1], a citation of the same sentence");
    expect(reasons(result)["sentences[1].cites[1]"]).toContain("sentences[1].cites[0], a citation of the same sentence");
  });

  test("typed quotations, places, IDs, authorship, and review are refused", () => {
    const result = run({
      notes: [
        { type: "extract", passages: [one.id], body: "typed words" },
        { type: "extract", passages: [one.id, two.id] },
        { type: "paraphrase", passages: [one.id], body: "x", locator: { label: "page", value: "9" } },
        { type: "paraphrase", passages: [one.id], body: "x", source: "src-other0000001" },
        { type: "extract", passages: ["psg-nothing000001"] },
      ],
      claims: [
        { text: "a", role: "claim", review: { state: "reviewed" } }, { text: "b", role: "claim", id: "clm-chosen000001" },
        { text: "c", role: "claim", created: { at: "2026-01-01T00:00:00Z", by: { kind: "person", name: "x" } } },
      ],
      citations: [
        { passage: one.id, quotation: "typed", sentence: { text: "s." } }, { key: "volume1850", locator: { label: "page", value: "2" }, sentence: { text: "s." } },
        { passage: "psg-nothing000001", sentence: { text: "s." } }, { passage: one.id },
      ],
      sentences: [{ text: "No passage is cited.", cites: [] }, { cites: [one.id] }, { text: "s.", cites: [{ key: "volume1850" }] }],
    });
    expect(result.written).toEqual([]);
    expect(result.files).toEqual([]);
    expect(result.not_written.length).toBe(15);
    expect(reasons(result)["sentences[0]"]).toContain("none is made up");
  });

  test("a ref given twice names nothing, and a reference to no entry or record is said", () => {
    const result = run({
      claims: [{ ref: "c", text: "a", role: "claim" }, { ref: "c", text: "b", role: "claim" }, { ref: "clm-looks000001", text: "c", role: "claim" }],
      attestations: [{ claim: "c", evidence: one.id, stance: "supports" }, { claim: "nowhere", evidence: one.id, stance: "supports" }],
    });
    expect(result.written).toEqual([]);
    expect(reasons(result)["attestations[0]"]).toContain("which was not written");
    expect(reasons(result)["attestations[1]"]).toContain("claim");
  });

  test("a passage whose source text has changed copies nothing", () => {
    const changed = content(project({ records: [{ ...one, quote: { exact: "words that are not there" } }] }));
    const result = run({ sentences: [{ text: "s.", cites: [one.id] }] }, changed);
    expect(reasons(result)["sentences[0].cites[0]"]).toContain("Capture it again");
  });

  test("a file that is not usable writes nothing", () => {
    for (const bad of ["[]", "{", JSON.stringify({ constructs: [] }), JSON.stringify({ claims: {} }), "{}"]) {
      expect(() => planReportRecords({ content: base(), input: bad, actor: ACTOR, now: new Date(), token: () => "x".repeat(12) }), bad).toThrow();
    }
  });
});

test("the command writes the valid records, says the rest, and exits 1; run on a good file it exits 0", async () => {
  const cli = await builtCli();
  const root = temporary();
  const from = base();
  for (const file of [from.settings, ...from.records, ...from.sources]) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes!);
  }
  const command = (input: unknown, ...more: string[]) => spawnSync(process.execPath,
    ["--no-install", "--no-env-file", NO_CONFIG_FLAG, cli, "report", "record", "--input", "-", ...more, "--project", root],
    { encoding: "utf8", input: JSON.stringify(input) });
  const claims = () => { try { return readdirSync(join(root, "records/claims")); } catch { return []; } };

  expect(command(FILE).status).toBe(2);
  expect(claims()).toEqual([]);
  const first = command(FILE, "--actor", "model:invented-model", "--format", "json");
  expect([first.status, first.stderr]).toEqual([1, ""]);
  const said = JSON.parse(first.stdout);
  expect(said.written.length).toBe(7);
  expect(said.not_written.map((n: any) => n.entry)).toEqual(["attestations[1]"]);
  const kept = JSON.parse(readFileSync(join(root, said.written.find((w: any) => w.ref === "c1").path), "utf8"));
  expect(kept.review).toEqual({ state: "unreviewed" });
  const second = command({ claims: [{ text: "Another claim.", role: "claim" }] }, "--actor", "person:Author");
  expect(second.status).toBe(0);
  expect(second.stdout).toContain("Wrote 1 record(s), each unreviewed");
  expect(claims().length).toBe(2);
}, 60_000);
