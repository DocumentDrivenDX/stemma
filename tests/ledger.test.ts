// Citation-checking ledger projection and `docsync.sheet/1` export/refresh
// (CONTRACT-002 B; ADR-011).
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildDocsyncSheet,
  buildLedger,
  cited,
  DOCSYNC_SHEET_SCHEMA,
  ledgerFactsForUse,
  parseDocsyncLedger,
  planSupportRecord,
  prepareSupport,
  renderLedger,
  sheetSafeText,
  sourceBinding,
  SourceTexts,
  WITHHELD_VALUE,
} from "@stemma/core";
import {
  canonical,
  idOf,
  loadCorpus,
  normalizeSentence,
  sha256,
} from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary, WINDOWS } from "./helpers.ts";
import {
  anchorOf,
  AT,
  content,
  type Page,
  passage,
  project,
  source,
  TEXT,
  VOLUME,
} from "./source-view-fixture.ts";

let bundle: Promise<string> | undefined;
async function runCli(
  args: string[],
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const path = await (bundle ??= builtCli());
  const done = Bun.spawnSync(
    [process.execPath, ...ISOLATION_FLAGS, path, ...args],
    {
      env: { PATH: process.env.PATH ?? "" },
    },
  );
  return {
    exit: done.exitCode,
    stdout: done.stdout.toString(),
    stderr: done.stderr.toString(),
  };
}

const write = (
  root: string,
  path: string,
  body: Uint8Array | string | object,
) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(
    full,
    body instanceof Uint8Array || typeof body === "string"
      ? body
      : canonical(body),
  );
};

const CREATED = { at: AT, by: { kind: "person", name: "oystein" } };

function makeChapterProject(): string {
  const root = join(temporary(), "project");
  const pages: Page[] = [
    {
      label: "42",
      blocks: [
        {
          role: "paragraph",
          content:
            "The excavation uncovered 14 silver coins in the southern cistern. Only one Kufic fragment survived on the lintel.",
        },
      ],
    },
  ];
  const src = source(VOLUME, "walker2011", {
    title: { value: "Jordan in the Late Middle Ages" },
    admission: "admitted",
  });
  const quote = "Only one Kufic fragment survived on the lintel.";
  const psg = passage(
    "psg-00000001",
    [anchorOf(pages, 0, "main", quote)],
    quote,
    {
      locator: { label: "page", value: "42" },
      source_record_sha256: sourceBinding(src as never),
    },
  );
  const claimCleanText = "Only one Kufic fragment survived on the lintel.";
  const s1 = normalizeSentence(
    'Walker notes "Only one Kufic fragment survived on the lintel."',
  );
  const s2 = normalizeSentence(
    "The excavation uncovered 24 silver coins in the southern cistern.",
  );
  const review = { state: "unreviewed" };

  const made = content(
    project({
      sources: [src],
      pages,
      records: [
        psg,
        {
          schema: "stemma.record/0",
          id: "nte-00000001",
          kind: "note",
          type: "paraphrase",
          source: VOLUME,
          passages: ["psg-00000001"],
          body: quote,
          review,
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "clm-00000001",
          kind: "claim",
          role: "claim",
          text: claimCleanText,
          confidence: "high",
          reason: "Directly stated on page 42.",
          chapters: ["chp-00000001"],
          review,
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "att-00000001",
          kind: "attestation",
          claim: "clm-00000001",
          evidence: "nte-00000001",
          stance: "supports",
          review,
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "clm-00000002",
          kind: "claim",
          role: "claim",
          text: "The excavation uncovered 24 silver coins in the southern cistern.",
          confidence: "medium",
          reason: "From excavation report.",
          chapters: ["chp-00000001"],
          review,
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "aud-00000001",
          kind: "audit_finding",
          chapter: "chp-00000001",
          stage: "citation_repair",
          status: "suspected",
          claim: "clm-00000002",
          text: "Change 24 silver coins to 14 silver coins per Walker 2011, p. 42.",
          created: { at: AT, by: { kind: "model", name: "test-auditor" } },
        },
        {
          schema: "stemma.record/0",
          id: "cit-00000001",
          kind: "citation",
          intake: "parsed",
          key: "walker2011",
          passage: "psg-00000001",
          locator: { label: "page", value: "42" },
          quotation: quote,
          sentence: { text: s1, sha256: sha256(s1) },
          claims: ["clm-00000001"],
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "cit-00000002",
          kind: "citation",
          intake: "parsed",
          key: "walker2011",
          locator: { label: "page", value: "42" },
          sentence: { text: s2, sha256: sha256(s2) },
          claims: ["clm-00000002"],
          created: CREATED,
        },
        {
          schema: "stemma.record/0",
          id: "chp-00000001",
          kind: "chapter",
          title: "Chapter 12: Hesban in the Mamluk Period",
          order: 1,
          matter: "body",
          manuscript_path: "manuscript/chp-00000001.md",
          created: CREATED,
        },
      ],
    }),
  );

  write(root, "stemma.json", made.settings.bytes!);
  write(root, "rules.md", "# Standing rules\n");
  for (const f of [...made.records, ...made.sources])
    write(root, f.path, f.bytes!);
  write(
    root,
    "manuscript/chp-00000001.md",
    [
      "# Chapter 12: Hesban in the Mamluk Period",
      "",
      '[Walker notes "Only one Kufic fragment survived on the lintel." [@walker2011 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
      "",
      '[The excavation uncovered 24 silver coins in the southern cistern. [@walker2011 id="cit-00000002" page="42"]]{.claim ids="clm-00000002"}',
      "",
    ].join("\n"),
  );

  // Record a genuine support judgment for clm-00000001 / psg-00000001.
  const preCorpus = loadCorpus(readProject(root));
  const bundleData = prepareSupport(
    preCorpus,
    new SourceTexts(preCorpus),
    "clm-00000001",
    "psg-00000001",
  );
  const supportWrite = planSupportRecord(preCorpus, {
    input: JSON.stringify({
      ...bundleData,
      model: "test-judge",
      separate_context: true,
      verdict: "supported",
      quoted: quote,
      explanation: "Matches verbatim.",
    }),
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
    expect(clean!.extract).toBe(
      "Only one Kufic fragment survived on the lintel.",
    );
    expect(clean!.model_verdict).toBe("supported");
    expect(clean!.status).toBe("current");
    expect(clean!.actionable).toBe(false);

    expect(bad!.citation_id).toBe("cit-00000002");
    expect(bad!.passage_id).toBeNull();
    expect(bad!.cited_pages).toEqual([
      { text: TEXT, parts: [{ index: 0, label: "42" }] },
    ]);
    expect(bad!.findings.some((f) => f.check === "number.present")).toBe(true);
    expect(bad!.proposed_fix).toContain("14 silver coins");
    expect(bad!.status).toBe("stale");
    expect(bad!.actionable).toBe(true);

    // --actionable returns only rows needing attention.
    const actionable = buildLedger(corpus, {
      chapter: "chp-00000001",
      actionable: true,
      stemmaVersion: "0.0.28",
    });
    expect(actionable.rows.map((r) => r.citation_id)).toEqual(["cit-00000002"]);
    expect(actionable.rows[0]!.number).toBe(1);
  });

  test("when no row holds the use's sentence, the facts come from the first row sharing the citation's base id (slice 2)", () => {
    // A citation record of a sentence held outside the manuscript stands beside the place in the chapter that
    // names it, so two rows number from its id. The places answer differently — the chapter's sentence is not
    // row stays current — so which row a use lands on shows.
    const root = makeChapterProject();
    // The record's sentence stands in a document outside the manuscript, named by the project's settings.
    const settingsPath = join(root, "stemma.json");
    const settingsDoc = JSON.parse(
      readFileSync(settingsPath, "utf8"),
    ) as Record<string, unknown>;
    write(
      root,
      "stemma.json",
      `${JSON.stringify({ ...settingsDoc, documents: ["docs/*.md"] }, null, 2)}\n`,
    );
    write(
      root,
      "docs/field-notes.md",
      [
        "# Field notes",
        "",
        `${normalizeSentence('Walker notes "Only one Kufic fragment survived on the lintel."')}`,
        "",
      ].join("\n"),
    );
    write(
      root,
      "manuscript/chp-00000001.md",
      [
        "# Chapter 12: Hesban in the Mamluk Period",
        "",
        '[Walker notes that one fragment survived the lintel [@walker2011 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
        "",
      ].join("\n"),
    );
    // The record now says its sentence stands in a document outside the manuscript, so it is checked as recorded
    // wherever the chapter does not name it — and here the chapter does name it, at a sentence of its own.
    const recorded = JSON.parse(
      readFileSync(join(root, "records/citations/cit-00000001.json"), "utf8"),
    ) as object;
    write(root, "records/citations/cit-00000001.json", {
      ...recorded,
      document: "docs/field-notes.md",
    });

    const corpus = loadCorpus(readProject(root));
    const report = buildLedger(corpus, { stemmaVersion: "support-context" });
    const mine = report.rows.filter(
      (r) =>
        r.citation_id === "cit-00000001" ||
        r.citation_id.startsWith("cit-00000001#"),
    );
    expect(mine.map((r) => r.citation_id)).toEqual([
      "cit-00000001",
      "cit-00000001#2",
    ]);
    expect(mine[0]!.status).toBe("stale");
    expect(
      mine[0]!.findings.some((f) => f.check === "support.sentence_wording"),
    ).toBe(true);
    expect(mine[1]!.status).toBe("current");

    const uses = cited(corpus).uses.filter(
      (u) => u.record && idOf(u.record) === "cit-00000001",
    );
    expect(uses.length).toBe(2);
    const own = ledgerFactsForUse(corpus, uses[1]!, "support-context");
    expect(own!.status).toBe("current");

    const drifted = {
      ...uses[0]!,
      sentence: {
        text: "A sentence no row holds.",
        sha256: sha256("A sentence no row holds."),
      },
    };
    const facts = ledgerFactsForUse(corpus, drifted, "support-context");
    expect(facts).not.toBeNull();
    expect(facts!.status).toBe(mine[0]!.status);
    expect(facts!.findings.map((f) => f.code)).toEqual(
      mine[0]!.findings.map((f) =>
        f.reason_code
          ? `${f.check}:${f.outcome}:${f.reason_code}`
          : `${f.check}:${f.outcome}`,
      ),
    );
  });

  test("escapes XML-illegal control characters in spreadsheet cells and rejects them when parsing existing ledgers", () => {
    expect(sheetSafeText("a\u0007b\u0000c\nd")).toBe("a[U+0007]b[U+0000]c\nd");
    expect(() =>
      parseDocsyncLedger(
        JSON.stringify({
          schema: DOCSYNC_SHEET_SCHEMA,
          columns: [
            { id: "citation_id", owner: "file", key: true },
            { id: "note", owner: "sheet" },
          ],
          rows: [{ citation_id: "cit-1", note: "bad\u0007bell" }],
        }),
      ),
    ).toThrow(/XML-illegal/);
  });

  test("does not attach old source extract or verdict when a citation is re-keyed, isolates findings per citation, scopes repairs by chapter, and redacts restricted values", () => {
    const root = makeChapterProject();
    const otherSource = source("src-00000002", "other1850", {
      title: { value: "Another Book" },
      admission: "admitted",
    });
    write(root, "records/sources/src-00000002.json", otherSource);
    write(root, "records/chapters/chp-00000002.json", {
      schema: "stemma.record/0",
      id: "chp-00000002",
      kind: "chapter",
      title: "Chapter 2",
      order: 2,
      matter: "body",
      manuscript_path: "manuscript/chp-00000002.md",
      created: CREATED,
    });
    // Passage-only repair in chapter 1 must not spread to chapter 2
    write(root, "records/audit_findings/aud-00000002.json", {
      schema: "stemma.record/0",
      id: "aud-00000002",
      kind: "audit_finding",
      chapter: "chp-00000001",
      stage: "citation_repair",
      status: "suspected",
      passages: ["psg-00000001"],
      text: "Chapter 1 only repair\u001b[31m.",
      created: { at: AT, by: { kind: "model", name: "test-auditor" } },
    });
    // Re-key cit-00000001 from @walker2011 to @other1850; add a sentence with two un-ID'd citations (one valid, one unknown key)
    write(
      root,
      "manuscript/chp-00000001.md",
      [
        "# Chapter 12: Hesban in the Mamluk Period",
        "",
        '[A plain paraphrase without quotation [@other1850 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
        "",
        'Near Hidden Shelter Gully, Walker notes one fragment [@walker2011 page="42"] while another is missing [@nosuchkey page="3"].',
        "",
      ].join("\n"),
    );
    // Chapter 2 cites Walker with psg-00000001
    write(root, "records/citations/cit-00000003.json", {
      schema: "stemma.record/0",
      id: "cit-00000003",
      kind: "citation",
      intake: "parsed",
      key: "walker2011",
      passage: "psg-00000001",
      locator: { label: "page", value: "42" },
      quotation: "Only one Kufic fragment survived on the lintel.",
      sentence: {
        text: "Chapter 2 cites Walker.",
        sha256: sha256("Chapter 2 cites Walker."),
      },
      created: CREATED,
    });
    write(
      root,
      "manuscript/chp-00000002.md",
      [
        "# Chapter 2",
        "",
        'Chapter 2 cites Walker [@walker2011 id="cit-00000003" page="42"].',
        "",
      ].join("\n"),
    );

    // Restricted location in project + restricted store entry
    write(root, "records/locations/loc-00000001.json", {
      schema: "stemma.record/0",
      id: "loc-00000001",
      kind: "location",
      name: "Site A",
      mark: { class: "restricted", release: "withhold", decided: CREATED },
      review: { state: "unreviewed" },
      created: CREATED,
    });
    const store = {
      present: true,
      unreadable: [],
      entries: [
        {
          location_id: "loc-00000001",
          geometry: {
            type: "point",
            positions: [{ lat: 31.8005, lon: 35.8105 }],
          },
          strings: ["Hidden Shelter Gully"],
          earlier: [],
        },
      ],
    };

    const corpus = loadCorpus(readProject(root));
    const report = buildLedger(corpus, { stemmaVersion: "0.0.28", store });

    // B1: Re-keyed cit-00000001 must NOT inherit Walker's passage, quotation, or supported verdict
    const rekeyed = report.rows.find((r) => r.citation_id === "cit-00000001")!;
    expect(rekeyed.source_key).toBe("other1850");
    expect(rekeyed.passage_id).toBeNull();
    expect(rekeyed.extract).toBe("");
    expect(rekeyed.quotation).toBe("");
    expect(rekeyed.model_verdict).toBe("not_judged");
    expect(rekeyed.status).not.toBe("current");

    const validSibling = report.rows.find(
      (r) => r.chapter === "chp-00000001" && r.source_key === "walker2011",
    )!;
    const badSibling = report.rows.find((r) => r.source_key === "nosuchkey")!;
    expect(badSibling.findings.some((f) => f.check === "cite.key")).toBe(true);
    expect(validSibling.findings.some((f) => f.check === "cite.key")).toBe(
      false,
    );

    // B2: Restricted string withheld from sentence and rendered output
    expect(report.restricted_withheld).toBe(true);
    expect(validSibling.sentence).toBe(WITHHELD_VALUE);
    const rendered = renderLedger(report);
    expect(rendered).not.toContain("Hidden Shelter Gully");
    expect(rendered).not.toContain("\u001b[31m");

    const ch2Row = report.rows.find((r) => r.citation_id === "cit-00000003")!;
    expect(ch2Row.proposed_fix).toBe("");
  });

  test("does not retire sheet rows when a manuscript chapter cannot be read", () => {
    const root = makeChapterProject();
    const initialCorpus = loadCorpus(readProject(root));
    const initialReport = buildLedger(initialCorpus, {
      stemmaVersion: "0.0.28",
    });
    const initialSheet = buildDocsyncSheet(
      initialReport,
      initialReport.rows,
    ).ledger;

    // Break chapter 1 so it becomes unreadable
    write(root, "manuscript/chp-00000001.md", "<div>raw html</div>\n");
    const brokenCorpus = loadCorpus(readProject(root));
    const brokenReport = buildLedger(brokenCorpus, { stemmaVersion: "0.0.28" });
    expect(brokenReport.unread_manuscript).toEqual([
      "manuscript/chp-00000001.md",
    ]);

    const refreshed = buildDocsyncSheet(
      brokenReport,
      brokenReport.rows,
      initialSheet,
    );
    expect(refreshed.retired).toBe(0);
    expect(refreshed.ledger.rows.every((r) => r.status !== "retired")).toBe(
      true,
    );
  });
});

describe("ledger CLI and docsync.sheet/1 export/refresh (CONTRACT-002 B; ADR-011)", () => {
  test("ledger CLI prints text and JSON and refuses an unknown chapter with exit 5", async () => {
    const root = makeChapterProject();
    const res = await runCli([
      "ledger",
      "--chapter",
      "chp-00000001",
      "--actionable",
      "--project",
      root,
    ]);
    expect(res.exit).toBe(0);
    expect(res.stdout).toContain("showing 1 actionable of 2 citation(s)");
    expect(res.stdout).toContain("cit-00000002");
    expect(res.stdout).toContain(`${TEXT} (part 0, p. 42)`);
    expect(res.stdout).toContain("Proposed repair (audit advice)");

    const badChapter = await runCli([
      "ledger",
      "--chapter",
      "chp-99999999",
      "--project",
      root,
    ]);
    expect(badChapter.exit).toBe(5);
  });

  test("ledger sheet creates a docsync.sheet/1 file, preserves sheet-owned answers on refresh, and retires removed citations", async () => {
    const root = makeChapterProject();
    const outPath = "ledger/citations.json";
    const first = await runCli([
      "ledger",
      "sheet",
      outPath,
      "--project",
      root,
      "--format",
      "json",
    ]);
    expect(first.exit).toBe(0);
    const meta1 = JSON.parse(first.stdout);
    expect(meta1).toMatchObject({
      path: outPath,
      schema: DOCSYNC_SHEET_SCHEMA,
      created: true,
      rows: 2,
      added: 2,
      updated: 0,
      retired: 0,
    });

    // Must parse cleanly under docsync's rules.
    const parsed = parseDocsyncLedger(
      readFileSync(join(root, outPath), "utf8"),
    );
    expect(parsed.columns[0]).toEqual({
      id: "citation_id",
      owner: "file",
      key: true,
    });
    expect(parsed.columns.find((c) => c.id === "verdict")).toEqual({
      id: "verdict",
      owner: "sheet",
    });
    expect(parsed.columns.find((c) => c.id === "status")).toEqual({
      id: "status",
      owner: "file",
    });
    expect(
      parsed.rows.map((r) => [
        r.citation_id,
        r.status,
        r.verdict,
        r.model_verdict,
      ]),
    ).toEqual([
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
    write(
      root,
      "manuscript/chp-00000001.md",
      [
        "# Chapter 12: Hesban in the Mamluk Period",
        "",
        '[Walker notes "Only one Kufic fragment survived on the lintel." [@walker2011 id="cit-00000001" page="42"]]{.claim ids="clm-00000001"}',
        "",
      ].join("\n"),
    );

    const second = await runCli([
      "ledger",
      "sheet",
      outPath,
      "--project",
      root,
      "--format",
      "json",
    ]);
    expect(second.exit).toBe(0);
    expect(JSON.parse(second.stdout)).toMatchObject({
      created: false,
      rows: 2,
      added: 0,
      updated: 0,
      retired: 1,
      unchanged: 1,
    });

    const refreshed = parseDocsyncLedger(
      readFileSync(join(root, outPath), "utf8"),
    );
    expect(refreshed.columns.some((c) => c.id === "page_checked")).toBe(true);
    const retiredRow = refreshed.rows.find(
      (r) => r.citation_id === "cit-00000002",
    )!;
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
    const checked = await runCli([
      "check",
      "--project",
      root,
      "--format",
      "json",
    ]);
    const report = JSON.parse(checked.stdout);
    const results = (report.results ?? report.body?.results ?? []) as {
      subject: string;
      open: boolean;
    }[];
    const ledgerFindings = results.filter(
      (r) => r.open && r.subject.includes("ledger/citations.json"),
    );
    expect(ledgerFindings).toEqual([]);
  });

  test("ledger sheet refuses unsafe, reserved (case-insensitive, research/, .git/, symlinks), or non-ledger existing files with exit 5", async () => {
    const root = makeChapterProject();
    expect(
      (await runCli(["ledger", "sheet", "../outside.json", "--project", root]))
        .exit,
    ).toBe(5);
    expect(
      (
        await runCli([
          "ledger",
          "sheet",
          "records/citations.json",
          "--project",
          root,
        ])
      ).exit,
    ).toBe(5);
    expect(
      (
        await runCli([
          "ledger",
          "sheet",
          "Records/citations.json",
          "--project",
          root,
        ])
      ).exit,
    ).toBe(5);
    expect(
      (
        await runCli([
          "ledger",
          "sheet",
          "research/citations.json",
          "--project",
          root,
        ])
      ).exit,
    ).toBe(5);
    expect(
      (
        await runCli([
          "ledger",
          "sheet",
          ".GIT/citations.json",
          "--project",
          root,
        ])
      ).exit,
    ).toBe(5);
    expect(
      (await runCli(["ledger", "sheet", "stemma.json", "--project", root]))
        .exit,
    ).toBe(5);
    expect(
      (await runCli(["ledger", "sheet", "Stemma.JSON", "--project", root]))
        .exit,
    ).toBe(5);

    if (!WINDOWS) {
      symlinkSync(join(root, "records"), join(root, "rec-alias"));
      expect(
        (
          await runCli([
            "ledger",
            "sheet",
            "rec-alias/citations.json",
            "--project",
            root,
          ])
        ).exit,
      ).toBe(5);
    }

    write(root, "other.json", { hello: "world" });
    const refused = await runCli([
      "ledger",
      "sheet",
      "other.json",
      "--project",
      root,
    ]);
    expect(refused.exit).toBe(5);
    expect(readFileSync(join(root, "other.json"), "utf8")).toContain("hello");
  });
});
