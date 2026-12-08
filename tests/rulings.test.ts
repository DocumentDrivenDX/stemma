// Batch editorial rulings (`ruling record` and `ruling list`; CONTRACT-002 B).
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listRulings } from "@stemma/core";
import { canonical, loadCorpus, normalizeSentence, sha256 } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { AT, content, project, source, VOLUME } from "./source-view-fixture.ts";

let bundle: Promise<string> | undefined;
async function runCli(args: string[]): Promise<{ exit: number; stdout: string; stderr: string }> {
  const path = await (bundle ??= builtCli());
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, path, ...args], {
    env: { PATH: process.env.PATH ?? "" },
  });
  return { exit: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

const write = (root: string, path: string, body: Uint8Array | string | object) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body instanceof Uint8Array || typeof body === "string" ? body : canonical(body));
};

const CREATED = { at: AT, by: { kind: "person", name: "oystein" } };

function makeProject(): string {
  const root = join(temporary(), "project");
  const s1 = normalizeSentence("The excavation uncovered 24 silver coins.");
  const s2 = normalizeSentence("Yaqut mentions no ninth-century settlement here.");
  const s3 = normalizeSentence("Several lines of Kufic inscription survived.");
  const made = content(project({
    sources: [source(VOLUME, "walker2011", { title: { value: "Jordan in the Late Middle Ages" }, admission: "admitted" })],
    records: [
      {
        schema: "stemma.record/0", id: "chp-00000012", kind: "chapter",
        title: "Chapter 12", order: 12, matter: "body", manuscript_path: "manuscript/chp-00000012.md", created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "cit-00000001", kind: "citation", intake: "parsed",
        key: "walker2011", locator: { label: "page", value: "42" }, sentence: { text: s1, sha256: sha256(s1) }, created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "cit-00000002", kind: "citation", intake: "parsed",
        key: "walker2011", locator: { label: "page", value: "58" }, sentence: { text: s2, sha256: sha256(s2) }, created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "cit-00000003", kind: "citation", intake: "parsed",
        key: "walker2011", locator: { label: "page", value: "61" }, sentence: { text: s3, sha256: sha256(s3) }, created: CREATED,
      },
    ],
  }));
  write(root, "stemma.json", made.settings.bytes!);
  write(root, "rules.md", "# Standing rules\n");
  for (const f of [...made.records, ...made.sources]) write(root, f.path, f.bytes!);
  return root;
}

describe("ruling record and ruling list (CONTRACT-002 B)", () => {
  test("records batch A/M/K/B rulings with dated decision_log entries and linked changelog + errata entries", async () => {
    const root = makeProject();
    const input = join(temporary(), "rulings.json");
    writeFileSync(input, JSON.stringify([
      { citation: "cit-00000001", chapter: "chp-00000012", decision: "A", text: "A — change 24 coins to 14 coins per Walker p. 42.", fix: "14 silver coins", cause: "Transcription drift in draft v5.11" },
      { citation: "cit-00000002", chapter: "chp-00000012", decision: "M", text: "M — reword to note Yaqut's 9th-century reference.", fix: "Yaqut records a ninth-century reference to Hesban." },
      { citation: "cit-00000003", chapter: "chp-00000012", decision: "B", text: "B — ask Bethany whether the Kufic fragment has one line or several.", specialist: "Bethany Walker", question: "Does the lintel preserve one Kufic fragment or several lines?" },
      { decision: "K", chapter: "chp-00000012", text: "K — keep the introductory framing unchanged." },
    ]));

    // Refuses non-person actor with exit 5.
    const modelAttempt = await runCli(["ruling", "record", "--input", input, "--actor", "model:claude", "--project", root]);
    expect(modelAttempt.exit).toBe(5);

    const res = await runCli([
      "ruling", "record", "--input", input, "--actor", "person:oystein",
      "--version", "v5.12", "--date", "2026-12-08", "--log-changes",
      "--project", root, "--format", "json",
    ]);
    expect([res.exit, res.stderr]).toEqual([0, ""]);
    const data = JSON.parse(res.stdout);
    expect(data.recorded).toHaveLength(4);
    expect(data.created_governing.map((g: { record_type: string }) => g.record_type).sort()).toEqual(["changelog", "decision_log", "errata"]);
    // A and M get linked changelog + errata entries; B and K do not.
    expect(data.recorded[0].changelog_entry).toMatch(/^gve-/);
    expect(data.recorded[0].errata_entry).toMatch(/^gve-/);
    expect(data.recorded[1].changelog_entry).toMatch(/^gve-/);
    expect(data.recorded[1].errata_entry).toMatch(/^gve-/);
    expect(data.recorded[2].changelog_entry).toBeUndefined();
    expect(data.recorded[3].changelog_entry).toBeUndefined();

    // `ruling list` filters cleanly by specialist and decision.
    const bethany = await runCli(["ruling", "list", "--specialist", "bethany walker", "--decision", "B", "--project", root, "--format", "json"]);
    expect(bethany.exit).toBe(0);
    const bData = JSON.parse(bethany.stdout);
    expect(bData.count).toBe(1);
    expect(bData.rulings[0]).toMatchObject({
      decision: "defer", code: "B", citation: "cit-00000003", chapter: "chp-00000012",
      specialist: "Bethany Walker", date: "2026-12-08", version: "v5.12", by: "person:oystein",
    });

    // All written records pass `record.valid`.
    const corpus = loadCorpus(readProject(root));
    expect(listRulings(corpus)).toHaveLength(4);
  });

  test("refuses Q in --input and defer without specialist", async () => {
    const root = makeProject();
    const qFile = join(temporary(), "q.json");
    writeFileSync(qFile, JSON.stringify({ citation: "cit-00000001", decision: "Q", text: "Show me the page" }));
    expect((await runCli(["ruling", "record", "--input", qFile, "--actor", "person:oystein", "--project", root])).exit).toBe(5);

    const bFile = join(temporary(), "b.json");
    writeFileSync(bFile, JSON.stringify({ citation: "cit-00000001", decision: "B", text: "Wait for specialist" }));
    expect((await runCli(["ruling", "record", "--input", bFile, "--actor", "person:oystein", "--project", root])).exit).toBe(5);
  });

  test("imports rulings from a docsync.sheet/1 file idempotently and lists Q rows for spot-check", async () => {
    const root = makeProject();
    const sheet = join(root, "ledger/chp-12.json");
    write(root, "ledger/chp-12.json", {
      schema: "docsync.sheet/1",
      columns: [
        { id: "citation_id", owner: "file", key: true },
        { id: "chapter", owner: "file" },
        { id: "proposed_fix", owner: "file" },
        { id: "ruling", owner: "sheet" },
        { id: "fix", owner: "sheet" },
        { id: "specialist", owner: "sheet" },
        { id: "note", owner: "sheet" },
      ],
      rows: [
        { citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "Use 14 coins", ruling: "A", fix: "", specialist: "", note: "Confirmed on page 42." },
        { citation_id: "cit-00000002", chapter: "chp-00000012", proposed_fix: "", ruling: "Q", fix: "", specialist: "", note: "Need to see Yaqut page." },
        { citation_id: "cit-00000003", chapter: "chp-00000012", proposed_fix: "", ruling: "", fix: "", specialist: "", note: "" },
      ],
    });

    const first = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--log-changes", "--project", root, "--format", "json"]);
    expect([first.exit, first.stderr]).toEqual([0, ""]);
    const d1 = JSON.parse(first.stdout);
    expect(d1.recorded).toHaveLength(1);
    expect(d1.spot_check).toEqual([{ citation_id: "cit-00000002", chapter: "chp-00000012", note: "Need to see Yaqut page." }]);

    // Re-running on the same sheet skips the duplicate ruling.
    const second = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--log-changes", "--project", root, "--format", "json"]);
    expect(second.exit).toBe(0);
    const d2 = JSON.parse(second.stdout);
    expect(d2.recorded).toHaveLength(0);
    expect(d2.skipped_duplicates).toBe(1);
  });
});
