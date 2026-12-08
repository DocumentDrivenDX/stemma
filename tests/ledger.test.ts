// Citation-checking ledger projection and `docsync.sheet/1` export/refresh
// (CONTRACT-002 B; ADR-011).
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildLedger, DOCSYNC_SHEET_SCHEMA, parseDocsyncLedger, planSupportRecord, prepareSupport, sheetSafeText, sourceBinding, SourceTexts,
} from "@stemma/core";
import { canonical, loadCorpus, normalizeSentence, sha256 } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { anchorOf, AT, content, type Page, passage, project, source, TEXT, VOLUME } from "./source-view-fixture.ts";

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

function makeChapterProject(): string {
  const root = join(temporary(), "project");
  const pages: Page[] = [
    {
      label: "42",
      blocks: [
        { role: "paragraph", content: "The excavation uncovered 14 silver coins in the southern cistern. Only one Kufic fragment survived on the lintel." },
      ],
    },
  ];
  const src = source(VOLUME, "walker2011", { title: { value: "Jordan in the Late Middle Ages" }, admission: "admitted" });
  const quote = "Only one Kufic fragment survived on the lintel.";
  const psg = passage("psg-00000001", [anchorOf(pages, 0, "main", quote)], quote, {
    locator: { label: "page", value: "42" },
    source_record_sha256: sourceBinding(src as never),
  });
  const claimCleanText = "Only one Kufic fragment survived on the lintel.";
  const s1 = normalizeSentence('Walker notes "Only one Kufic fragment survived on the lintel."');
  const s2 = normalizeSentence("The excavation uncovered 24 silver coins in the southern cistern.");
  const review = { state: "unreviewed" };

  const made = content(project({
    sources: [src],
    pages,
    records: [
      psg,
      { schema: "stemma.record/0", id: "nte-00000001", kind: "note", type: "paraphrase", source: VOLUME, passages: ["psg-00000001"], body: quote, review, created: CREATED },
      {
        schema: "stemma.record/0", id: "clm-00000001", kind: "claim", role: "claim",
        text: claimCleanText, confidence: "high", reason: "Directly stated on page 42.",
        chapters: ["chp-00000001"], review, created: CREATED,
      },
      { schema: "stemma.record/0", id: "att-00000001", kind: "attestation", claim: "clm-00000001", evidence: "nte-00000001", stance: "supports", review, created: CREATED },
      {
        schema: "stemma.record/0", id: "clm-00000002", kind: "claim", role: "claim",
        text: "The excavation uncovered 24 silver coins in the southern cistern.",
        confidence: "medium", reason: "From excavation report.",
        chapters: ["chp-00000001"], review, created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "aud-00000001", kind: "audit_finding",
        chapter: "chp-00000001", stage: "citation_repair", status: "suspected",
        claim: "clm-00000002", text: "Change 24 silver coins to 14 silver coins per Walker 2011, p. 42.",
        created: { at: AT, by: { kind: "model", name: "test-auditor" } },
      },
      {
        schema: "stemma.record/0", id: "cit-00000001", kind: "citation", intake: "parsed",
        key: "walker2011", passage: "psg-00000001", locator: { label: "page", value: "42" },
        quotation: quote, sentence: { text: s1, sha256: sha256(s1) }, claims: ["clm-00000001"], created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "cit-00000002", kind: "citation", intake: "parsed",
        key: "walker2011", locator: { label: "page", value: "42" },
        sentence: { text: s2, sha256: sha256(s2) }, claims: ["clm-00000002"], created: CREATED,
      },
      {
        schema: "stemma.record/0", id: "chp-00000001", kind: "chapter",
        title: "Chapter 12: Hesban in the Mamluk Period", order: 1, matter: "body",
        manuscript_path: "manuscript/chp-00000001.md", created: CREATED,
      },
    ],
  }));

  write(root, "stemma.json", made.settings.bytes!);
  write(root, "rules.md", "# Standing rules\n");
  for (const f of [...made.records, ...made.sources]) write(root, f.path, f.bytes!);
  write(root, "manuscript/chp-00000001.md", [
    "# Chapter 12: Hesban in the Mamluk Period",
    "",
    '[Walker notes "Only one Kufic fragment survived on the lintel." [@walker2011 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
    "",
    '[The excavation uncovered 24 silver coins in the southern cistern. [@walker2011 id="cit-00000002" page="42"]]{.claim ids="clm-00000002"}',
    "",
  ].join("\n"));

  // Record a genuine support judgment for clm-00000001 / psg-00000001.
  const preCorpus = loadCorpus(readProject(root));
  const bundleData = prepareSupport(preCorpus, new SourceTexts(preCorpus), "clm-00000001", "psg-00000001");
  const supportWrite = planSupportRecord(preCorpus, {
    input: JSON.stringify({ ...bundleData, model: "test-judge", separate_context: true, verdict: "supported", quoted: quote, explanation: "Matches verbatim." }),
    now: new Date(AT),
    token: () => "00000001aaaa",
  });
  write(root, supportWrite.path, supportWrite.text);

  return root;
}

describe("citation ledger projection (CONTRACT-002 B)", () => {
  test("projects quoted and unlinked factual citations with page hints, findings, model verdict, and audit repairs", () => {
    const root = makeChapterProject();
    const corpus = loadCorpus(readProject(root));
    const full = buildLedger(corpus, { stemmaVersion: "0.0.28" });
    expect(full.total).toBe(2);
    expect(full.actionable_count).toBe(1);

    const [clean, bad] = full.rows;
    expect(clean!.citation_id).toBe("cit-00000001");
    expect(clean!.chapter).toBe("chp-00000001");
    expect(clean!.source_title).toBe("Jordan in the Late Middle Ages");
    expect(clean!.passage_id).toBe("psg-00000001");
    expect(clean!.extract).toBe("Only one Kufic fragment survived on the lintel.");
    expect(clean!.model_verdict).toBe("supported");
    expect(clean!.status).toBe("current");
    expect(clean!.actionable).toBe(false);

    expect(bad!.citation_id).toBe("cit-00000002");
    expect(bad!.passage_id).toBeNull();
    expect(bad!.cited_pages).toEqual([{ text: TEXT, parts: [{ index: 0, label: "42" }] }]);
    expect(bad!.findings.some((f) => f.check === "number.present")).toBe(true);
    expect(bad!.proposed_fix).toContain("14 silver coins");
    expect(bad!.status).toBe("stale");
    expect(bad!.actionable).toBe(true);

    // --actionable returns only rows needing attention.
    const actionable = buildLedger(corpus, { chapter: "chp-00000001", actionable: true, stemmaVersion: "0.0.28" });
    expect(actionable.rows.map((r) => r.citation_id)).toEqual(["cit-00000002"]);
    expect(actionable.rows[0]!.number).toBe(1);
  });

  test("escapes XML-illegal control characters in spreadsheet cells", () => {
    expect(sheetSafeText("a\u0007b\u0000c\nd")).toBe("a[U+0007]b[U+0000]c\nd");
  });
});

describe("ledger CLI and docsync.sheet/1 export/refresh (CONTRACT-002 B; ADR-011)", () => {
  test("ledger CLI prints text and JSON and refuses an unknown chapter with exit 5", async () => {
    const root = makeChapterProject();
    const res = await runCli(["ledger", "--chapter", "chp-00000001", "--actionable", "--project", root]);
    expect(res.exit).toBe(0);
    expect(res.stdout).toContain("showing 1 actionable of 2 citation(s)");
    expect(res.stdout).toContain("cit-00000002");
    expect(res.stdout).toContain(`${TEXT} (part 0, p. 42)`);
    expect(res.stdout).toContain("Proposed repair (audit advice)");

    const badChapter = await runCli(["ledger", "--chapter", "chp-99999999", "--project", root]);
    expect(badChapter.exit).toBe(5);
  });

  test("ledger sheet creates a docsync.sheet/1 file, preserves sheet-owned answers on refresh, and retires removed citations", async () => {
    const root = makeChapterProject();
    const outPath = "ledger/citations.json";
    const first = await runCli(["ledger", "sheet", outPath, "--project", root, "--format", "json"]);
    expect(first.exit).toBe(0);
    const meta1 = JSON.parse(first.stdout);
    expect(meta1).toMatchObject({ path: outPath, schema: DOCSYNC_SHEET_SCHEMA, created: true, rows: 2, added: 2, updated: 0, retired: 0 });

    // Must parse cleanly under docsync's rules.
    const parsed = parseDocsyncLedger(readFileSync(join(root, outPath), "utf8"));
    expect(parsed.columns[0]).toEqual({ id: "citation_id", owner: "file", key: true });
    expect(parsed.columns.find((c) => c.id === "verdict")).toEqual({ id: "verdict", owner: "sheet" });
    expect(parsed.columns.find((c) => c.id === "status")).toEqual({ id: "status", owner: "file" });
    expect(parsed.rows.map((r) => [r.citation_id, r.status, r.verdict, r.model_verdict])).toEqual([
      ["cit-00000001", "current", "", "supported"],
      ["cit-00000002", "stale", "", "not_judged"],
    ]);

    // Simulate docsync sheet pull bringing back author rulings and a custom sheet-owned column.
    parsed.columns.push({ id: "page_checked", owner: "sheet" });
    parsed.rows[1]!.ruling = "A";
    parsed.rows[1]!.verdict = "unsupported";
    parsed.rows[1]!.fix = "Change 24 to 14";
    parsed.rows[1]!.specialist = "Bethany Walker";
    parsed.rows[1]!.reviewer = "oystein";
    parsed.rows[1]!.note = "Spot-checked on p. 42";
    parsed.rows[1]!.page_checked = "yes";
    writeFileSync(join(root, outPath), `${JSON.stringify(parsed, null, 2)}\n`);

    // Remove the second citation from the chapter and refresh the sheet.
    write(root, "manuscript/chp-00000001.md", [
      "# Chapter 12: Hesban in the Mamluk Period",
      "",
      '[Walker notes "Only one Kufic fragment survived on the lintel." [@walker2011 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
      "",
    ].join("\n"));

    const second = await runCli(["ledger", "sheet", outPath, "--project", root, "--format", "json"]);
    expect(second.exit).toBe(0);
    expect(JSON.parse(second.stdout)).toMatchObject({ created: false, rows: 2, added: 0, updated: 0, retired: 1, unchanged: 1 });

    const refreshed = parseDocsyncLedger(readFileSync(join(root, outPath), "utf8"));
    expect(refreshed.columns.some((c) => c.id === "page_checked")).toBe(true);
    const retiredRow = refreshed.rows.find((r) => r.citation_id === "cit-00000002")!;
    expect(retiredRow.status).toBe("retired");
    // Every sheet-owned answer stayed intact.
    expect(retiredRow.ruling).toBe("A");
    expect(retiredRow.verdict).toBe("unsupported");
    expect(retiredRow.fix).toBe("Change 24 to 14");
    expect(retiredRow.specialist).toBe("Bethany Walker");
    expect(retiredRow.reviewer).toBe("oystein");
    expect(retiredRow.note).toBe("Spot-checked on p. 42");
    expect(retiredRow.page_checked).toBe("yes");

    // Committing ledger/citations.json causes no findings on `record.valid` or `project.binary`.
    const checked = await runCli(["check", "--project", root, "--format", "json"]);
    const report = JSON.parse(checked.stdout);
    const results = (report.results ?? report.body?.results ?? []) as { subject: string; open: boolean }[];
    const ledgerFindings = results.filter((r) => r.open && r.subject.includes("ledger/citations.json"));
    expect(ledgerFindings).toEqual([]);
  });

  test("ledger sheet refuses unsafe, reserved, or non-ledger existing files with exit 5", async () => {
    const root = makeChapterProject();
    expect((await runCli(["ledger", "sheet", "../outside.json", "--project", root])).exit).toBe(5);
    expect((await runCli(["ledger", "sheet", "records/citations.json", "--project", root])).exit).toBe(5);
    expect((await runCli(["ledger", "sheet", "stemma.json", "--project", root])).exit).toBe(5);

    write(root, "other.json", { hello: "world" });
    const refused = await runCli(["ledger", "sheet", "other.json", "--project", root]);
    expect(refused.exit).toBe(5);
    expect(readFileSync(join(root, "other.json"), "utf8")).toContain("hello");
  });
});
