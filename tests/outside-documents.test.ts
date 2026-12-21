// Documents outside the manuscript (ADR-013, CONTRACT-001 G, CONTRACT-002 C
// `document.sentence`, FR-111). A project kept in a subfolder of a host
// repository names the host's own Markdown documents; Stemma reads them only,
// checks the sentences recorded for them, and reports one that changed as
// stale. All text is invented.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { documentBlocks, planReportRecords, type Result, runChecks } from "@stemma/core";
import { inspect, trace } from "@stemma/graph";
import { canonical, isDocumentPath, isDocumentPattern, loadCorpus, patternMatches, validateProject, validateRecord } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { removeTemporaries, temporary } from "./helpers.ts";
import { content, project, standard } from "./source-view-fixture.ts";

afterAll(removeTemporaries);

const { one, two, note } = standard();
const DOCUMENT = "../docs/guide.md";
const GUIDE = `---
title: Guide
seal: 3f1c
---

# The *reef*

<!-- governed by another tool
over two lines -->
Of the reef, “nothing more is known” today. The **lagoon** was
deep.

- It was said that "the reef was shallow".
- A [linked](https://example.invalid/x) \`word\` in a_snake_name.

| Depth | Note |
|---|---|
| ten | The table row holds a sentence. |
`;

/** A host folder holding `docs/` and the Stemma project in `evidence/`, written to disk. */
function host(): { root: string; document: string } {
  const top = temporary();
  const root = join(top, "evidence");
  const made = content(project({ records: [one, two, note] }));
  const settings = { ...JSON.parse(new TextDecoder().decode(made.settings.bytes!)), documents: ["../docs/**/*.md", "../missing/*.md"] };
  for (const file of [{ path: "stemma.json", bytes: new TextEncoder().encode(canonical(settings)) }, ...made.records, ...made.sources]) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes!);
  }
  const document = join(top, "docs", "guide.md");
  mkdirSync(dirname(document), { recursive: true });
  writeFileSync(document, GUIDE);
  return { root, document };
}

/** Records the sentences as `report record` does, and writes them. */
let made = 0;
function record(root: string, sentences: unknown[]): string[] {
  const plan = planReportRecords({
    content: readProject(root), input: JSON.stringify({ sentences }), actor: { kind: "model", name: "invented-model" },
    now: new Date("2026-03-01T10:00:00Z"), token: () => `made${String(++made).padStart(8, "0")}`,
  });
  expect(plan.not_written).toEqual([]);
  for (const file of plan.files) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.text);
  }
  return plan.written.map((w) => w.id);
}

const checked = (root: string): Result[] => runChecks(loadCorpus(readProject(root)), { stemma: "test" }).body.results;
const outcomes = (results: Result[]) => results.filter((r) => r.check === "document.sentence")
  .map((r) => `${r.subject} ${r.outcome}${r.reason_code ? ` ${r.reason_code}` : ""}`).sort();

describe("before any citation names a document", () => {
  test("a pattern that matches nothing says there was nothing yet to check", () => {
    const { root } = host();
    const found = checked(root).filter((r) => r.check === "document.sentence");
    expect(outcomes(found)).toEqual(["stemma.json unverifiable root_matches_nothing_yet"]);
    expect(found[0]!.message).toContain("no citation names a document");
    expect(found[0]!.why).toContain("Nothing is unchecked yet");
  });
});

describe("a project names documents outside it, and reads them only", () => {
  const { root, document } = host();
  const before = { bytes: readFileSync(document), mtime: statSync(document).mtimeMs };
  const [reef, lagoon, misquoted] = record(root, [
    { text: 'Of the reef, "nothing more is known" today.', cites: [one.id], document: DOCUMENT },
    { text: "The lagoon was deep.", cites: [two.id], document: DOCUMENT },
    { text: 'It was said that "the reef was shallow".', cites: [one.id], document: DOCUMENT },
  ]);
  const results = checked(root);

  test("FR-111 recorded sentences are found, quotations are compared, and a pattern that matches nothing is reported", () => {
    expect(outcomes(results)).toEqual([
      `${lagoon} pass`, `${misquoted} fail quotation_not_cited`, `${misquoted} pass`, `${reef} pass`, `${reef} pass`,
      "stemma.json unverifiable root_matches_nothing",
    ].sort());
    const found = results.find((r) => r.check === "document.sentence" && r.subject === lagoon)!;
    expect(found.evidence[0]).toEqual({ name: "document_position", class: "location", value: `${DOCUMENT}, line 10` });
    const wrong = results.find((r) => r.reason_code === "quotation_not_cited")!;
    expect(wrong.evidence.find((e) => e.name === "cited_text")!.value).toBe("the reef was shallow");
    expect(wrong.suggestions.join(" ")).toContain("never changes the document");
  });

  test("the citations are checked as recorded, so their quotations are compared with the source", () => {
    expect(results.filter((r) => r.check === "quote.present" && [reef, lagoon].includes(r.subject)).map((r) => r.outcome)).toEqual(["pass", "pass"]);
  });

  test("no check or record run writes, moves, or touches the document", () => {
    expect(readFileSync(document).equals(before.bytes)).toBe(true);
    expect(statSync(document).mtimeMs).toBe(before.mtime);
  });

  test("a sentence the document no longer holds is reported stale, and a trace shows the broken link", () => {
    // Another tool edits the document; Stemma never does.
    writeFileSync(document, GUIDE.replace("was\ndeep.", "was\nshallow."));
    const after = checked(root);
    expect(outcomes(after)).toContain(`${lagoon} fail sentence_stale`);
    expect(outcomes(after)).toContain(`${reef} pass`);
    const corpus = loadCorpus(readProject(root));
    const traced = trace(corpus, inspect(corpus, { states: true }), lagoon!)!;
    expect(traced.sentences.map((s) => [s.path, s.text])).toEqual([[DOCUMENT, "The lagoon was deep."]]);
    expect(traced.gaps.map((g) => `${g.status} ${g.to}`)).toContain(`broken ${DOCUMENT}`);
    const fine = trace(corpus, inspect(corpus, { states: true }), reef!)!;
    expect(fine.sentences.map((s) => [s.path, s.line])).toEqual([[DOCUMENT, 10]]);
  });

  test("a citation naming a document under no root, or one that cannot be read, is not checked and says so", () => {
    const [elsewhere] = record(root, [{ text: "Elsewhere.", cites: [one.id], document: "../other/notes.md" }]);
    expect(outcomes(checked(root))).toContain(`${elsewhere} unverifiable document_not_in_roots`);
  });
});

describe("with chapter files as well", () => {
  test("a document's citations are still checked as recorded and traced, beside the manuscript", () => {
    const { root } = host();
    mkdirSync(join(root, "manuscript"), { recursive: true });
    writeFileSync(join(root, "manuscript", "chp-abcdefgh.md"), "# The reef\n\nA sentence of the book.\n");
    const [lagoon] = record(root, [{ text: "The lagoon was deep.", cites: [two.id], document: DOCUMENT }]);
    const results = checked(root);
    expect(outcomes(results)).toContain(`${lagoon} pass`);
    expect(results.filter((r) => r.check === "quote.present" && r.subject === lagoon).map((r) => r.outcome)).toEqual(["pass"]);
    const corpus = loadCorpus(readProject(root));
    const traced = trace(corpus, inspect(corpus, { states: true }), lagoon!)!;
    expect(traced.sentences.map((s) => [s.path, s.line])).toEqual([[DOCUMENT, 10]]);
    expect(traced.gaps.filter((g) => g.from === lagoon && g.status === "broken")).toEqual([]);
  });
});

describe("reading a document's text", () => {
  test("front matter, comments, code, and marks are set aside; each paragraph, item, heading, and row is a block", () => {
    const blocks = documentBlocks(`${GUIDE}\n\`\`\`\nnot "read"\n\`\`\`\n`);
    expect(blocks).toEqual([
      { line: 6, text: "The reef" },
      { line: 10, text: 'Of the reef, "nothing more is known" today. The lagoon was deep.' },
      { line: 13, text: 'It was said that "the reef was shallow".' },
      { line: 14, text: "A linked word in a_snake_name." },
      { line: 16, text: "Depth Note" },
      { line: 18, text: "ten The table row holds a sentence." },
    ]);
  });
});

describe("the forms of a root and a document's path", () => {
  test("relative to the project, leading ../ only, with * ** ?", () => {
    expect(["../docs/**/*.md", "notes/*.md", "../../a/b?.md", "**/*.md"].map(isDocumentPattern)).toEqual([true, true, true, true]);
    expect(["/docs/*.md", "C:/x.md", "..\\docs\\a.md", "docs/../x.md", "./x.md", "docs//x.md", "a/**b/*.md", "[ab].md"].map(isDocumentPattern))
      .toEqual([false, false, false, false, false, false, false, false]);
    expect([isDocumentPath("../docs/a.md"), isDocumentPath("../docs/*.md"), isDocumentPath("docs/../a.md")]).toEqual([true, false, false]);
    expect(patternMatches("../docs/**/*.md", "../docs/a.md")).toBe(true);
    expect(patternMatches("../docs/**/*.md", "../docs/x/y/a.md")).toBe(true);
    expect(patternMatches("../docs/**/*.md", "../docs/.hidden/a.md")).toBe(false);
    expect(patternMatches("../docs/*.md", "../docs/x/a.md")).toBe(false);
  });

  test("a pattern or path in another form breaks a record rule", () => {
    const settings = { schema: "stemma.project/0", format: 0, project_id: "x", documents: ["../docs/*.md", "/abs/*.md"] };
    expect(validateProject(settings).problems.map((p) => [p.code, p.field])).toEqual([["bad_address", "/documents/1"]]);
    const citation = {
      schema: "stemma.record/0", id: "cit-abcdefgh", kind: "citation", created: { at: "2026-03-01T10:00:00Z", by: { kind: "person", name: "a" } },
      intake: "authored", sentence: { text: "A.", sha256: "559aead08264d5795d3909718cdd05abd49572e84fe55590eef31a88a08fdffd" }, document: "C:/docs/a.md",
    };
    expect(validateRecord(citation, "records/citations/cit-abcdefgh.json").problems.map((p) => p.field)).toContain("/document");
  });
});
