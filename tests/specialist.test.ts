// Targeted specialist question batches (`specialist export` and `specialist import`;
// CONTRACT-002 B17). All records and names are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildSpecialistExport, NO_STORE, OUTSIDE_REPLY_PREFIX, planSpecialistImport, readSpecialistReplyFile, ReviewerScrub,
  SPECIALIST_BATCH_SCHEMA, SPECIALIST_SHEET_SCHEMA, specialistSlug, validateFiles,
} from "@stemma/core";
import { canonical, EMAIL_WITHHELD, loadCorpus, RECORD_SCHEMA, recordPath, sha256 } from "@stemma/records";
import { initProject, randomToken, readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";

let cli = "";
beforeAll(async () => {
  cli = await builtCli();
});

const STAMP = { at: "2026-04-01T10:00:00Z", by: { kind: "person", name: "Author" } };

function writeRecord(root: string, kind: string, id: string, data: Record<string, unknown>): void {
  const rel = recordPath(kind, id);
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, canonical({ schema: RECORD_SCHEMA, id, kind, created: STAMP, ...data }));
}

function makeProject(): string {
  const root = join(temporary(), "specialist-proj");
  mkdirSync(root, { recursive: true });
  initProject(root);

  writeRecord(root, "chapter", "chp-00000012", { title: "Chapter 12: Islamic Period", order: 12, matter: "body" });
  writeRecord(root, "chapter", "chp-00000013", { title: "Chapter 13: Mamluk Hisban", order: 13, matter: "body" });
  writeRecord(root, "chapter", "chp-00000019", { title: "Chapter 19: Conclusion", order: 19, matter: "body" });

  writeRecord(root, "source", "src-00000001", {
    citation_key: "walker2011",
    admission: "admitted",
    intake: "confirmed",
    type: "book",
    title: { value: "Jordan in the Late Middle Ages" },
  });

  writeRecord(root, "claim", "clm-00000001", {
    text: "The Kufic inscription preserves a single fragmentary line.",
    role: "claim",
    confidence: "medium",
    reason: "Based on archival field notes.",
    review: { state: "unreviewed" },
  });

  const sent1 = "A Kufic inscription of several lines was recovered at the gate (Walker 2011, 44-49).";
  writeRecord(root, "citation", "cit-00000001", {
    chapter: "chp-00000012",
    key: "walker2011",
    source: "src-00000001",
    locator: { label: "page", value: "44", end: "49" },
    sentence: { text: sent1, sha256: sha256(sent1) },
    claims: ["clm-00000001"],
    intake: "confirmed",
  });

  const sent2 = "Tax registers list 184 villages across the Balqa district (Walker 2011, 112).";
  writeRecord(root, "citation", "cit-00000002", {
    chapter: "chp-00000013",
    key: "walker2011",
    source: "src-00000001",
    locator: { label: "page", value: "112" },
    sentence: { text: sent2, sha256: sha256(sent2) },
    intake: "confirmed",
  });

  const sent3 = "Later travellers repeated the earlier count (Walker 2011, 201).";
  writeRecord(root, "citation", "cit-00000003", {
    chapter: "chp-00000019",
    key: "walker2011",
    source: "src-00000001",
    locator: { label: "page", value: "201" },
    sentence: { text: sent3, sha256: sha256(sent3) },
    intake: "confirmed",
  });

  writeRecord(root, "governing_record", "gvr-00000001", {
    record_type: "decision_log",
    name: "Decision log",
  });

  // Deferred rulings using CONTRACT-001 K namespaced `x["stemma.ruling"]`
  writeRecord(root, "governing_entry", "gve-00000001", {
    record: "gvr-00000001",
    chapter: "chp-00000012",
    date: "2026-04-02",
    text: "B: Wait for Bethany on whether the Kufic fragment has one line or several.",
    x: {
      "stemma.ruling": {
        decision: "defer",
        code: "B",
        sequence: 0,
        citation: "cit-00000001",
        specialist: "Bethany",
        question: "Does the archival photo show one Kufic fragment or several lines?",
      },
    },
  });

  writeRecord(root, "governing_entry", "gve-00000002", {
    record: "gvr-00000001",
    chapter: "chp-00000013",
    date: "2026-04-02",
    text: "B: Ask Bethany to confirm the 184 villages figure from the Ottoman defter.",
    x: {
      "stemma.ruling": {
        decision: "defer",
        code: "B",
        sequence: 1,
        citation: "cit-00000002",
        specialist: "bethany",
        question: "Does the 1596 defter list 184 villages or 148?",
      },
    },
  });

  writeRecord(root, "governing_entry", "gve-00000003", {
    record: "gvr-00000001",
    chapter: "chp-00000019",
    date: "2026-04-02",
    text: "B: Ask Bethany about the conclusion footnote.",
    x: {
      "stemma.ruling": {
        decision: "defer",
        code: "B",
        sequence: 2,
        citation: "cit-00000003",
        specialist: "Bethany",
        question: "Should we retain the traveller reference in Chapter 19?",
      },
    },
  });

  writeRecord(root, "governing_entry", "gve-00000004", {
    record: "gvr-00000001",
    chapter: "chp-00000012",
    date: "2026-04-02",
    text: "B: Ask Numismatist about the coin count.",
    x: {
      "stemma.ruling": {
        decision: "defer",
        code: "B",
        sequence: 3,
        citation: "cit-00000001",
        specialist: "Numismatist",
        question: "How many silver dirhams were catalogued?",
      },
    },
  });

  return root;
}

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args], { stdin: "ignore" });
  return { code: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

describe("specialist export and import (CONTRACT-002 B17)", () => {
  test("exports deferred rulings with docsync.sheet/1 column `id`s, page ranges, claim provenance, stable row keys, and non-ASCII slug hashing", () => {
    const root = makeProject();
    const corpus = loadCorpus(readProject(root));
    const scrub = new ReviewerScrub(corpus, NO_STORE);
    const built = buildSpecialistExport({
      corpus,
      specialist: "Bethany",
      chapters: ["chp-00000012", "chp-00000013"],
      scrub,
      now: new Date("2026-04-03T12:00:00Z"),
    });

    expect(built.has_warnings).toBe(false);
    expect(built.batch.schema).toBe(SPECIALIST_BATCH_SCHEMA);
    expect(built.batch.corpus_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(built.batch.items.map((i) => i.citation_id)).toEqual(["cit-00000001", "cit-00000002"]);
    expect(built.batch.items[0]!.claim).toBe("clm-00000001");
    expect(built.batch.items[0]!.claim_text).toBe("The Kufic inscription preserves a single fragmentary line.");
    expect(built.batch.items[0]!.claim_sha256).toBe(sha256("The Kufic inscription preserves a single fragmentary line."));
    expect(built.batch.items[0]!.locator).toBe("page 44-49");
    expect(built.markdown).toContain("# Specialist Questions — Bethany");
    expect(built.markdown).toContain("No source originals are attached");

    // docsync.sheet/1 compliance: columns use `id` (never `name`), sole key `citation_id`, stable `<cit>#<item_id>` keys (B1, B3)
    expect(built.sheet.schema).toBe(SPECIALIST_SHEET_SCHEMA);
    const keyCols = built.sheet.columns.filter((c) => c.key === true);
    expect(keyCols).toEqual([{ id: "citation_id", owner: "file", key: true }]);
    expect(built.sheet.columns.every((c) => typeof c.id === "string" && !("name" in c))).toBe(true);
    expect(built.sheet.columns.find((c) => c.id === "status")).toEqual({ id: "status", owner: "file" });
    expect(built.sheet.columns.find((c) => c.id === "verdict")).toEqual({ id: "verdict", owner: "sheet" });
    expect(built.sheet.rows.map((r) => r.citation_id)).toEqual(["cit-00000001#gve-00000001", "cit-00000002#gve-00000002"]);

    // Non-ASCII names do not collide on `specialist` (M4)
    expect(specialistSlug("李明")).not.toBe(specialistSlug("Юрий"));
    expect(specialistSlug("李明")).toMatch(/^specialist-[0-9a-f]{6}$/);
  });

  test("preserves all rows, answers, and custom columns on narrower refresh, marks edited questions stale, keeps stable keys across new questions, and refuses foreign or colliding --sheet (B2, B3, I4, M5, M6)", async () => {
    const root = makeProject();
    const fromSheetPath = join(root, "chapter-ledger.json");
    writeFileSync(fromSheetPath, canonical({
      schema: SPECIALIST_SHEET_SCHEMA,
      columns: [
        { id: "citation_id", owner: "file", key: true },
        { id: "chapter", owner: "file" },
        { id: "sentence", owner: "file" },
        { id: "source", owner: "file" },
        { id: "locator", owner: "file" },
        { id: "ruling", owner: "sheet" },
        { id: "specialist", owner: "sheet" },
        { id: "question", owner: "sheet" },
      ],
      rows: [
        // Exact duplicate of gve-00000001 — deduplicated
        {
          citation_id: "cit-00000001",
          chapter: "chp-00000012",
          sentence: "A Kufic inscription of several lines was recovered at the gate (Walker 2011, 44-49).",
          source: "walker2011",
          locator: "page 44-49",
          ruling: "B",
          specialist: "Bethany",
          question: "Does the archival photo show one Kufic fragment or several lines?",
        },
        // Repeated citation `#2` stripped cleanly (I6) + new question
        {
          citation_id: "cit-00000002#2",
          chapter: "chp-00000013",
          sentence: "Tax registers list 184 villages across the Balqa district (Walker 2011, 112).",
          source: "walker2011",
          locator: "page 112",
          ruling: "B",
          specialist: "Bethany",
          question: "Is Yaqut's 9th-century reference actually 13th-century?",
        },
      ],
    }));

    const liveSheet = join(root, "bethany-sheet.json");
    const first = await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany",
      "--chapter", "chp-00000012,chp-00000013", "--from-sheet", fromSheetPath, "--sheet", liveSheet, "--format", "json",
    ]);
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout).count).toBe(3);

    // Refuses --sheet equal to --from-sheet, foreign author ledger as --sheet, and --sheet colliding with --out (B2, M6)
    expect((await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany", "--from-sheet", fromSheetPath, "--sheet", fromSheetPath,
    ])).code).toBe(5);
    expect((await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany", "--sheet", fromSheetPath,
    ])).code).toBe(5);
    expect((await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany", "--sheet", "build",
    ])).code).toBe(5);

    // Add Bethany's answer + custom column + email in answer (to verify M5 packet scrubbing)
    const sheetDoc = JSON.parse(readFileSync(liveSheet, "utf8"));
    sheetDoc.columns.push({ id: "custom_note", owner: "sheet" });
    sheetDoc.rows[0].answer = "Only one line survives (email bethany@example.org).";
    sheetDoc.rows[0].verdict = "partly_supported";
    sheetDoc.rows[0].custom_note = "checked 1974 slide";
    writeFileSync(liveSheet, canonical(sheetDoc));

    // Add a new question on cit-00000001 with a LOWER ruling ID (gve-00000000) to verify B3 stable keys!
    writeRecord(root, "governing_entry", "gve-00000000", {
      record: "gvr-00000001",
      chapter: "chp-00000012",
      date: "2026-04-02",
      text: "B: Earlier-ID new question on cit-00000001.",
      x: {
        "stemma.ruling": {
          decision: "defer", code: "B", sequence: 0, citation: "cit-00000001",
          specialist: "Bethany", question: "New question with lower ID?",
        },
      },
    });

    // Narrow --chapter to chp-00000013 only: chp-00000012 row must NOT be deleted — marked retired with answer + custom column intact!
    const narrowed = await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany",
      "--chapter", "chp-00000013", "--sheet", liveSheet, "--format", "json",
    ]);
    // Exit 1 because packet sheet scrubbed the preserved email (M5)
    expect(narrowed.code).toBe(1);
    const refreshed = JSON.parse(readFileSync(liveSheet, "utf8"));
    const oldRow = refreshed.rows.find((r: Record<string, string>) => r.citation_id === "cit-00000001#gve-00000001")!;
    expect(oldRow.status).toBe("retired");
    expect(oldRow.answer).toBe("Only one line survives (email bethany@example.org).");
    expect(oldRow.custom_note).toBe("checked 1974 slide");

    // Packet copy scrubbed the email from preserved cells (M5)
    const packetSheet = JSON.parse(readFileSync(join(root, "build/specialist/bethany/sheet.json"), "utf8"));
    const packetOldRow = packetSheet.rows.find((r: Record<string, string>) => r.citation_id === "cit-00000001#gve-00000001")!;
    expect(packetOldRow.answer).not.toContain("bethany@example.org");
    expect(packetOldRow.answer).toContain(EMAIL_WITHHELD);

    // Full refresh with both chapters: old answer stays attached to gve-00000001, NOT shifted to gve-00000000! (B3)
    const both = await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany",
      "--chapter", "chp-00000012,chp-00000013", "--sheet", liveSheet, "--format", "json",
    ]);
    expect(both.code).toBe(1);
    const refreshedBoth = JSON.parse(readFileSync(liveSheet, "utf8"));
    expect(refreshedBoth.rows.find((r: Record<string, string>) => r.citation_id === "cit-00000001#gve-00000001")!.answer).toContain("Only one line");
    expect(refreshedBoth.rows.find((r: Record<string, string>) => r.citation_id === "cit-00000001#gve-00000000")!.answer).toBe("");

    // Re-exporting over an answered questions.json in --out is refused with exit 5 (I4)
    const qPath = join(root, "build/specialist/bethany/questions.json");
    const qDoc = JSON.parse(readFileSync(qPath, "utf8"));
    qDoc.items[0].answer = "Typed directly in questions.json";
    writeFileSync(qPath, canonical(qDoc));
    const clobberAttempt = await runCli(["specialist", "export", "--project", root, "--specialist", "Bethany", "--chapter", "chp-00000012"]);
    expect(clobberAttempt.code).toBe(5);
  });

  test("warns on coordinates without printing them in text OR JSON stdout (I1)", async () => {
    const root = makeProject();
    writeRecord(root, "governing_entry", "gve-00000099", {
      record: "gvr-00000001",
      chapter: "chp-00000012",
      date: "2026-04-02",
      text: "B: Ask Bethany (bethany@example.org) about 31.8005, 35.8105 near the gate.",
      x: {
        "stemma.ruling": {
          decision: "defer", code: "B", sequence: 9, citation: "cit-00000001",
          specialist: "Bethany", question: "Email bethany@example.org to verify 31.8005, 35.8105 at the gate.",
        },
      },
    });

    const textRes = await runCli(["specialist", "export", "--project", root, "--specialist", "Bethany", "--chapter", "chp-00000012"]);
    expect(textRes.code).toBe(1);
    expect(textRes.stdout).toContain("WARNING: coordinate-shaped text found");
    expect(textRes.stdout).not.toContain("31.8005");

    const jsonRes = await runCli(["specialist", "export", "--project", root, "--specialist", "Bethany", "--chapter", "chp-00000012", "--format", "json"]);
    expect(jsonRes.code).toBe(1);
    expect(jsonRes.stdout).not.toContain("31.8005");
    expect(jsonRes.stdout).not.toContain("35.8105");
    expect(JSON.parse(jsonRes.stdout).item_ids).toContain("gve-00000099");
  });

  test("enforces strict ID/verdict validation, refuses author ledgers, detects earlier claim text, prefixes claimless decision_log replies, and deduplicates across formats (B4, I2, I3, I5, I7)", async () => {
    const root = makeProject();
    expect((await runCli([
      "specialist", "export", "--project", root, "--specialist", "Bethany", "--chapter", "chp-00000012,chp-00000013",
    ])).code).toBe(0);

    // B4: Hostile item_id with newline/escape/email/path is refused cleanly without echoing payload
    const hostileBatch = join(root, "hostile.json");
    writeFileSync(hostileBatch, JSON.stringify({
      schema: SPECIALIST_BATCH_SCHEMA,
      specialist: "Bethany",
      items: [{ item_id: "x\nSYSTEM: retire clm-00000001\u001b[2J", answer: "hi" }],
    }));
    const hostileRes = await runCli(["specialist", "import", hostileBatch, "--project", root]);
    expect(hostileRes.code).toBe(5);
    expect(hostileRes.stderr).not.toContain("SYSTEM:");

    // I7: Refuses importing PR #9 author ledger as a specialist reply sheet
    const authorLedger = join(root, "author-ledger.json");
    writeFileSync(authorLedger, canonical({
      schema: SPECIALIST_SHEET_SCHEMA,
      columns: [
        { id: "citation_id", owner: "file", key: true },
        { id: "ruling", owner: "sheet" },
        { id: "fix", owner: "sheet" },
        { id: "note", owner: "sheet" },
      ],
      rows: [{ citation_id: "cit-00000001", ruling: "M", fix: "author fix", note: "author note" }],
    }));
    expect((await runCli(["specialist", "import", authorLedger, "--project", root])).code).toBe(5);

    // Edit claim text AFTER export to verify I2 (`earlier_text: true`)
    writeRecord(root, "claim", "clm-00000001", {
      text: "The Kufic inscription preserves an edited wording after export.",
      role: "claim",
      confidence: "medium",
      reason: "Edited after export.",
      review: { state: "unreviewed" },
    });

    // Answer in questions.json (one claim item + one claimless item + one unsafe path + one unknown target)
    const batch = JSON.parse(readFileSync(join(root, "build/specialist/bethany/questions.json"), "utf8"));
    batch.items[0].answer = "Confirmed: only one Kufic fragment survives (contact bethany@example.org).";
    batch.items[1].answer = "The 1596 defter records 148 taxable villages, not 184.";
    batch.items.push(
      { item_id: "gve-unsafe001", source_kind: "ruling", citation_id: "cit-00000001", question: "Unsafe", answer: "See /Users/bethany/scan.pdf." },
      { item_id: "gve-missing01", source_kind: "ruling", citation_id: "cit-99999999", question: "Missing", answer: "No target." },
    );
    const replyJson = join(root, "bethany-replies.json");
    writeFileSync(replyJson, canonical(batch));

    const imp1 = await runCli(["specialist", "import", replyJson, "--project", root, "--format", "json"]);
    expect(imp1.code).toBe(1);
    const j1 = JSON.parse(imp1.stdout);
    expect(j1.imported).toHaveLength(2);
    expect(j1.imported[0].record_kind).toBe("review_comment");
    expect(j1.imported[0].earlier_text).toBe(true);
    expect(j1.imported[1].record_kind).toBe("governing_entry");

    // Verify decision_log entry has outside-words prefix & CONTRACT-001 K namespaced key (I5)
    const corpusAfter1 = loadCorpus(readProject(root));
    const replyRec = corpusAfter1.byId.get(j1.imported[1].record)!;
    expect(String(replyRec.data!.text).startsWith(OUTSIDE_REPLY_PREFIX)).toBe(true);
    expect((replyRec.data!.x as Record<string, unknown>)["stemma.specialist_reply"]).toBeDefined();
    expect(validateFiles(corpusAfter1, new Set(corpusAfter1.records.map((r) => r.path))).filter((v) => v.open)).toEqual([]);

    // I3: Importing the exact same answers through sheet.json is 100% idempotent (0 new, 2 already)
    const sheetReply = JSON.parse(readFileSync(join(root, "build/specialist/bethany/sheet.json"), "utf8"));
    sheetReply.rows[0].answer = "Confirmed: only one Kufic fragment survives (contact bethany@example.org).";
    sheetReply.rows[1].answer = "The 1596 defter records 148 taxable villages, not 184.";
    const sheetReplyPath = join(root, "bethany-sheet-same.json");
    writeFileSync(sheetReplyPath, canonical(sheetReply));

    const impSame = await runCli(["specialist", "import", sheetReplyPath, "--project", root, "--format", "json"]);
    expect(impSame.code).toBe(0);
    const jSame = JSON.parse(impSame.stdout);
    expect(jSame.imported).toHaveLength(0);
    expect(jSame.already).toHaveLength(2);

    // B4: Invalid verdict in sheet is refused with exit 5
    sheetReply.rows[0].verdict = "ask bethany@example.org";
    const badVerdictPath = join(root, "bad-verdict.json");
    writeFileSync(badVerdictPath, canonical(sheetReply));
    expect((await runCli(["specialist", "import", badVerdictPath, "--project", root])).code).toBe(5);
  });

  test("readSpecialistReplyFile refuses invalid files without echoing untrusted text", () => {
    const secret = "SECRET_UNTRUSTED_PAYLOAD_XYZ";
    expect(() => readSpecialistReplyFile(new TextEncoder().encode(`{"schema":"wrong","body":"${secret}"}`))).toThrow();
    try {
      readSpecialistReplyFile(new TextEncoder().encode(`{"schema":"wrong","body":"${secret}"}`));
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
    const root = makeProject();
    const corpus = loadCorpus(readProject(root));
    const parsed = readSpecialistReplyFile(new TextEncoder().encode(canonical({
      schema: SPECIALIST_BATCH_SCHEMA,
      specialist: "Bethany",
      items: [{ item_id: "gve-00000001", citation_id: "cit-00000001", answer: "" }],
    })));
    const plan = planSpecialistImport({
      corpus, parsed, fileSha256: "a".repeat(64), shown: (t) => t, now: new Date("2026-04-03T12:00:00Z"), token: randomToken,
    });
    expect(plan.imported).toHaveLength(0);
    expect(plan.unanswered).toBe(1);
  });
});
