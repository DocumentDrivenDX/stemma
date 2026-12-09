// Batch editorial rulings (`ruling record` and `ruling list`; CONTRACT-002 B).
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { currentRulings, listRulings, planRulings } from "@stemma/core";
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
    // A (with cause) gets changelog + errata; M (no cause) gets changelog only; B and K get neither.
    expect(data.recorded[0].changelog_entry).toMatch(/^gve-/);
    expect(data.recorded[0].errata_entry).toMatch(/^gve-/);
    expect(data.recorded[1].changelog_entry).toMatch(/^gve-/);
    expect(data.recorded[1].errata_entry).toBeUndefined();
    expect(data.recorded[2].changelog_entry).toBeUndefined();
    expect(data.recorded[3].changelog_entry).toBeUndefined();

    // Stored records use CONTRACT-001 K namespaced `x["stemma.ruling"]` and `x["stemma.ruling_entry"]`.
    const corpus = loadCorpus(readProject(root));
    const entries = corpus.records.filter((r) => r.data?.kind === "governing_entry");
    const rulingEntry = entries.find((r) => r.data?.id === data.recorded[0].id)!;
    expect((rulingEntry.data!.x as Record<string, unknown>)["stemma.ruling"]).toBeDefined();
    expect((rulingEntry.data!.x as Record<string, unknown>).ruling).toBeUndefined();
    const changelogEntry = entries.find((r) => r.data?.id === data.recorded[0].changelog_entry)!;
    expect(String(changelogEntry.data!.text)).toContain("not yet applied to manuscript");
    expect((changelogEntry.data!.x as Record<string, unknown>)["stemma.ruling_entry"]).toBe(data.recorded[0].id);

    // `ruling list` filters cleanly by specialist, decision, and chapter, and rejects unknown chapter.
    const bethany = await runCli(["ruling", "list", "--specialist", "bethany walker", "--decision", "B", "--chapter", "chp-00000012", "--project", root, "--format", "json"]);
    expect(bethany.exit).toBe(0);
    const bData = JSON.parse(bethany.stdout);
    expect(bData.count).toBe(1);
    expect(bData.rulings[0]).toMatchObject({
      decision: "defer", code: "B", citation: "cit-00000003", chapter: "chp-00000012",
      specialist: "Bethany Walker", date: "2026-12-08", version: "v5.12", by: "person:oystein",
    });
    expect((await runCli(["ruling", "list", "--chapter", "chp-99999999", "--project", root])).exit).toBe(5);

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

  test("handles sheet edge cases: incomplete M, retired/repeated citations, unsafe proposed_fix, A->K->A, proposed_fix refresh, column ownership, reviewer mismatch, backfill, and safe Q output", async () => {
    const root = makeProject();
    const sheet = join(root, "ledger/edge.json");
    const cols = [
      { id: "citation_id", owner: "file", key: true },
      { id: "chapter", owner: "file" },
      { id: "proposed_fix", owner: "file" },
      { id: "status", owner: "file" },
      { id: "ruling", owner: "sheet" },
      { id: "fix", owner: "sheet" },
      { id: "specialist", owner: "sheet" },
      { id: "reviewer", owner: "sheet" },
      { id: "note", owner: "sheet" },
    ];

    // 1. Rejects file-owned ruling column (I1)
    write(root, "ledger/bad-owner.json", {
      schema: "docsync.sheet/1",
      columns: [{ id: "citation_id", owner: "file", key: true }, { id: "ruling", owner: "file" }],
      rows: [{ citation_id: "cit-00000001", ruling: "A" }],
    });
    expect((await runCli(["ruling", "record", "--from-sheet", join(root, "ledger/bad-owner.json"), "--actor", "person:oystein", "--project", root])).exit).toBe(5);

    // 2. Rejects unsafe local path in proposed_fix (B3)
    write(root, "ledger/unsafe-fix.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [{ citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "see /Users/alice/secret.pdf", status: "stale", ruling: "A", fix: "", specialist: "", reviewer: "", note: "ok" }],
    });
    expect((await runCli(["ruling", "record", "--from-sheet", join(root, "ledger/unsafe-fix.json"), "--actor", "person:oystein", "--project", root])).exit).toBe(5);

    // 3. Empty sheet with --log-changes creates zero governing records (M1)
    write(root, "ledger/empty.json", { schema: "docsync.sheet/1", columns: cols, rows: [] });
    const emptyRes = await runCli(["ruling", "record", "--from-sheet", join(root, "ledger/empty.json"), "--actor", "person:oystein", "--log-changes", "--project", root, "--format", "json"]);
    expect(emptyRes.exit).toBe(0);
    expect(JSON.parse(emptyRes.stdout).created_governing).toEqual([]);

    // 4. Incomplete M skipped (not "Defer to undefined"), B without note flagged needs_question,
    //    cit-...#2 accepted, other reviewer skipped, hostile Q ID never put in command hint (B1, B2, I1, I6, I7)
    write(root, "ledger/edge.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [
        { citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "Use 14 coins", status: "stale", ruling: "A", fix: "", specialist: "", reviewer: "oystein", note: "" },
        { citation_id: "cit-00000001#2", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "M", fix: "", specialist: "", reviewer: "", note: "" },
        { citation_id: "cit-00000002", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "B", fix: "", specialist: "Bethany", reviewer: "", note: "" },
        { citation_id: "cit-00000003", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "K", fix: "", specialist: "", reviewer: "someone-else", note: "Not oystein" },
        { citation_id: "cit-1; touch /tmp/pwn #", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "Q", fix: "", specialist: "", reviewer: "", note: "" },
      ],
    });
    const r1 = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--project", root, "--format", "json"]);
    expect([r1.exit, r1.stderr]).toEqual([0, ""]);
    const j1 = JSON.parse(r1.stdout);
    expect(j1.recorded).toHaveLength(2);
    expect(j1.recorded[1].needs_question).toBe(true);
    expect(j1.skipped.map((s: { reason: string }) => s.reason).sort()).toEqual(["incomplete_modify", "other_reviewer"]);

    // Verify hostile Q ID is NOT interpolated into a spot-check command in text output
    const r1Text = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--project", root]);
    expect(r1Text.exit).toBe(0);
    expect(r1Text.stdout).not.toContain("spot-check cit-1;");

    // 5. Refreshing proposed_fix on unchanged A does NOT duplicate it, AND adding --log-changes backfills changelog (B4, I4)
    write(root, "ledger/edge.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [
        { citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "Updated proposal wording", status: "stale", ruling: "A", fix: "", specialist: "", reviewer: "oystein", note: "" },
      ],
    });
    const rBackfill = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--log-changes", "--project", root, "--format", "json"]);
    expect(rBackfill.exit).toBe(0);
    const jBackfill = JSON.parse(rBackfill.stdout);
    expect(jBackfill.recorded).toHaveLength(0);
    expect(jBackfill.skipped_duplicates).toBe(1);
    expect(jBackfill.backfilled).toHaveLength(1);
    expect(jBackfill.backfilled[0].changelog_entry).toMatch(/^gve-/);

    // 6. Changing A -> K -> A records both K and the return to A (B4)
    write(root, "ledger/edge.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [{ citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "K", fix: "", specialist: "", reviewer: "oystein", note: "" }],
    });
    const rK = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--project", root, "--format", "json"]);
    expect(JSON.parse(rK.stdout).recorded).toHaveLength(1);

    write(root, "ledger/edge.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [{ citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "A", fix: "", specialist: "", reviewer: "oystein", note: "" }],
    });
    const rBackToA = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--project", root, "--format", "json"]);
    expect(JSON.parse(rBackToA.stdout).recorded).toHaveLength(1);

    // 7. Retiring cit-00000001 does NOT break importing a new ruling for cit-00000003 on the same sheet (B2)
    expect((await runCli(["retire", "cit-00000001", "--reason", "Superseded", "--actor", "person:oystein", "--project", root])).exit).toBe(0);
    write(root, "ledger/edge.json", {
      schema: "docsync.sheet/1",
      columns: cols,
      rows: [
        { citation_id: "cit-00000001", chapter: "chp-00000012", proposed_fix: "", status: "retired", ruling: "A", fix: "", specialist: "", reviewer: "oystein", note: "" },
        { citation_id: "cit-00000003", chapter: "chp-00000012", proposed_fix: "", status: "stale", ruling: "K", fix: "", specialist: "", reviewer: "oystein", note: "Keep line" },
      ],
    });
    const rRetired = await runCli(["ruling", "record", "--from-sheet", sheet, "--actor", "person:oystein", "--project", root, "--format", "json"]);
    expect(rRetired.exit).toBe(0);
    const jRetired = JSON.parse(rRetired.stdout);
    expect(jRetired.recorded).toHaveLength(1);
    expect(jRetired.recorded[0].citation).toBe("cit-00000003");
    expect(jRetired.skipped.some((s: { reason: string }) => s.reason === "retired_citation")).toBe(true);
  });

  test("preserves A -> K -> A order when rulings are recorded within the same UTC second with reverse-sorted IDs", () => {
    const root = makeProject();
    const sameMoment = new Date("2026-04-19T12:00:00.000Z");
    const actor = { kind: "person" as const, name: "oystein" };
    // Adversarial tokens sorted backwards alphabetically (z > m > a) for the 3 rulings.
    const tokens = ["gvr00001", "zzzz0001", "mmmm0002", "aaaa0003"];
    let cursor = 0;
    const nextToken = () => tokens[cursor++]!;

    const apply = (plan: ReturnType<typeof planRulings>) => {
      for (const file of plan.files) write(root, file.path, file.text);
    };

    const pA1 = planRulings({
      corpus: loadCorpus(readProject(root)),
      items: [{ decision: "accept", citation: "cit-00000001", chapter: "chp-00000012", text: "Accept 1", sheet_fingerprint: "fp-a" }],
      actor,
      now: sameMoment,
      token: nextToken,
      fromSheet: true,
    });
    expect(pA1.recorded).toHaveLength(1);
    apply(pA1);

    const pK = planRulings({
      corpus: loadCorpus(readProject(root)),
      items: [{ decision: "keep", citation: "cit-00000001", chapter: "chp-00000012", text: "Keep", sheet_fingerprint: "fp-k" }],
      actor,
      now: sameMoment,
      token: nextToken,
      fromSheet: true,
    });
    expect(pK.recorded).toHaveLength(1);
    expect(pK.recorded[0]!.supersedes).toBe(pA1.recorded[0]!.id);
    apply(pK);

    const pA2 = planRulings({
      corpus: loadCorpus(readProject(root)),
      items: [{ decision: "accept", citation: "cit-00000001", chapter: "chp-00000012", text: "Accept 2", sheet_fingerprint: "fp-a" }],
      actor,
      now: sameMoment,
      token: nextToken,
      fromSheet: true,
    });
    expect(pA2.recorded).toHaveLength(1);
    expect(pA2.recorded[0]!.supersedes).toBe(pK.recorded[0]!.id);
    apply(pA2);

    const corpus = loadCorpus(readProject(root));
    const ordered = listRulings(corpus);
    expect(ordered.map((r) => r.id)).toEqual([pA1.recorded[0]!.id, pK.recorded[0]!.id, pA2.recorded[0]!.id]);
    expect(ordered.map((r) => r.sequence)).toEqual([0, 1, 2]);
    const current = currentRulings(corpus);
    expect(current).toHaveLength(1);
    expect(current[0]!.id).toBe(pA2.recorded[0]!.id);
  });
});
