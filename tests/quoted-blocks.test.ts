// Quotations of preformatted text and tables: what the quotation checks take as
// a difference (FR-107; CONTRACT-002 D, `quote-preformatted/0`), and how a built
// report prints them (FR-108; CONTRACT-006 I, "Quotations as blocks"). Every
// source here is invented.
import { describe, expect, test } from "bun:test";
import { capturePassage, citationFromPassage, quoteResults, sourceBinding } from "@stemma/core";
import { buildReport } from "@stemma/publish";
import { markdownBlock } from "../packages/publish/src/blocks.ts";
import { type Block, type Corpus, encodeText, loadCorpus } from "@stemma/records";
import { AT, content, type Page, project, type Rec, source, TEXT, VOLUME } from "./source-view-fixture.ts";

const CODE = "func main() {\n\tif ok {\n\t\tname  := \"a-b\" // \"x\" <y> `z` \\\n    four\n\n\t}\n}";
const SPLIT = "retry-\nlimit = 3";
const TABLE = "| Setting | Default | Unit |\n| --- | --- | --- |\n| work_mem | 4 | MB |\n| pool_size | 20 | *each* |";

const pre = (content: string): Block => ({ role: "preformatted", basis: "markup", content: encodeText(content) });
const pages: Page[] = [{ label: "1", blocks: [
  { role: "paragraph", content: "The program reads as follows." }, pre(CODE),
  { role: "paragraph", content: "The setting file says so too." }, pre(SPLIT),
  { role: "table", basis: "markup", content: TABLE },
] }];

const web = source(VOLUME, "volume1850", { type: "webpage" });
const manifest = (version = "3", repository?: Rec) => ({
  conversion: { method: "markup", level: "unassessed", tools: [{ name: "stemma-convert", version }] },
  original: {
    form: "file", files: [{ sha256: "a".repeat(64), size: 10, media_type: "text/html" }], obtained_from: "https://example.org/docs", acquired_at: AT,
    ...(repository ? { repository_file: repository } : {}),
  },
});
const files = (records: Rec[], more: Rec = manifest()) => content({ ...project({ pages, records, manifest: more }), sources: [web] });
const load = (records: Rec[] = [], more?: Rec) => loadCorpus(files(records, more));
/** The same project with no part files: the text is not held, and the manifest says nothing is damaged. */
const unheld = (records: Rec[], more?: Rec) => {
  const made = files(records, more);
  return loadCorpus({ ...made, sources: made.sources.filter((f) => f.path.endsWith("source.md")) });
};

/** The address of the words from the first `from` to the end of the `to` that follows it. */
function addressOf(corpus: Corpus, from: string, to = from): string {
  const text = corpus.texts.get(TEXT)!;
  const stream = text.parts[0]!.blocks.map((b) => (b.role === "table"
    ? "Setting Default Unit\nwork_mem 4 MB\npool_size 20 *each*" : b.content.replaceAll("&lt;", "<").replaceAll("&amp;", "&"))).join("\n");
  const start = stream.indexOf(from);
  const end = stream.indexOf(to, start) + to.length;
  if (start < 0 || end < start) throw new Error(`no ${from}`);
  return `${TEXT}/0:main:${start}-${end}`;
}

let serial = 0;
function captured(from: string, to?: string, more?: Rec) {
  const corpus = load([], more);
  const made = capturePassage(corpus, { address: addressOf(corpus, from, to), actor: { kind: "person", name: "Author" }, now: new Date(AT), token: () => `block${String(++serial).padStart(7, "0")}` });
  return { made, record: JSON.parse(made.record.text) as Rec };
}

/** What `quote.present` says of a typed quotation of the source, in a citation record that names no passage. */
function judged(quotation: string) {
  const record = {
    schema: "stemma.record/0", id: "cit-typed0000001", kind: "citation", created: { at: AT, by: { kind: "person", name: "Author" } },
    intake: "parsed", key: "volume1850", quotation, locator: { label: "page", value: "1" },
  };
  const found = quoteResults(load([record])).filter((r) => r.check === "quote.present");
  expect(found).toHaveLength(1);
  const value = (name: string) => found[0]!.evidence.find((e) => e.name === name)?.value;
  return { outcome: found[0]!.outcome, reason: found[0]!.reason_code, match: value("match"), profile: value("profile") };
}

describe("a quotation of preformatted text keeps its layout", () => {
  const lines = "if ok {\n\t\tname  := \"a-b\"";

  test("the lines as they stand pass, with the preformatted profile, in either style of line ending", () => {
    for (const quotation of [`\t${lines}`, `\t${lines}`.replaceAll("\n", "\r\n")]) {
      expect(judged(quotation)).toMatchObject({ outcome: "pass", profile: "quote-preformatted/0" });
    }
  });

  test.each([
    ["the indent of a later line changed", "\tif ok {\n    name  := \"a-b\""],
    ["the first line's indent left off", lines],
    ["two lines run together", "\tif ok { name  := \"a-b\""],
    ["two spaces made one", "name := \"a-b\""],
    ["a blank line left out", "four\n\t}"],
    ["a line broken in two", "func main()\n{"],
  ])("%s is a difference", (_, quotation) => {
    expect(judged(quotation)).toEqual({ outcome: "fail", reason: "layout_differs", match: "near", profile: "quote-preformatted/0" });
  });

  test("words of one line quoted within a sentence pass", () => {
    expect(judged("func main() {").outcome).toBe("pass");
  });

  test("a word is not joined across a line break of preformatted text", () => {
    expect(judged(SPLIT)).toMatchObject({ outcome: "pass", match: "exact" });
    expect(judged("retrylimit = 3").outcome).toBe("fail");
    expect(judged("retry- limit = 3")).toMatchObject({ reason: "layout_differs" });
  });

  test("ordinary text keeps the ordinary differences", () => {
    expect(judged("The program\nreads   as follows.")).toMatchObject({ outcome: "pass", match: "normalized", profile: "quote-fold/0" });
  });

  test("prose that runs into code keeps the line break between them and the code's own layout", () => {
    expect(judged("as follows.\nfunc main() {\n\tif ok {").outcome).toBe("pass");
    expect(judged("as follows. func main() {\n\tif ok {")).toMatchObject({ reason: "layout_differs" });
  });
});

describe("a passage of preformatted text or a table", () => {
  test("captured from its first word, several lines take in the first line's indent, and the record keeps the layout", () => {
    const { made, record } = captured("if ok {", "four");
    expect(made.exact.startsWith("\tif ok {\n\t\tname  :=")).toBe(true);
    expect(made.quotation).toBe(made.exact);
    expect(record.layout).toEqual([{ role: "preformatted", start: 0, end: [...made.exact].length }]);
    const citation: Rec = { passage: record.id };
    citationFromPassage(load([record]), citation as never);
    expect(citation.quotation).toBe(made.exact);
  });

  test("a citation with the lines run together is reported as a difference of layout, and a changed layout in the record as the passage differing", () => {
    const { record } = captured("if ok {", "four");
    const citation = {
      schema: "stemma.record/0", id: "cit-joined000001", kind: "citation", created: record.created, intake: "parsed", key: "volume1850", passage: record.id,
      quotation: record.quote.exact.replace(/\s+/g, " ").trim(), locator: record.locator,
    };
    const reasons = (records: Rec[]) => quoteResults(load(records)).filter((r) => r.outcome === "fail").map((r) => r.reason_code);
    expect(reasons([record, citation])).toEqual(["layout_differs"]);
    expect(reasons([{ ...record, layout: [] }, { ...citation, quotation: record.quote.exact }])).toEqual(["passage_differs"]);
  });

  test("whole rows of a table are kept as rows and cells, with the heading row only where it is quoted", () => {
    expect(captured("Setting", "pool_size 20 *each*").record.layout).toEqual([expect.objectContaining({ role: "table", table: TABLE })]);
    expect(captured("work_mem", "MB").record.layout).toEqual([expect.objectContaining({ table: "| work_mem | 4 | MB |" })]);
    // Words within one cell are not a table, and part of a row keeps no cells.
    expect(captured("pool_size").record.layout).toEqual([]);
    expect(captured("4 MB").record.layout[0]).toEqual({ role: "table", start: 0, end: 4 });
  });

  test("a source of an earlier converter keeps no layout field where there is none to keep", () => {
    expect(captured("The program", "follows.", manifest("2")).record).not.toHaveProperty("layout");
  });
});

describe("a built report prints them as blocks", () => {
  const code = captured("func main()", "// \"x\" <y> `z` \\\n    four\n\n\t}\n}").record;
  const table = captured("Setting", "pool_size 20 *each*").record;
  const records = [code, table].map((r): Rec => ({ ...r, source_record_sha256: sourceBinding(web as never) }));
  const spec = { manuscript: "r.src", quotations: [
    { id: "code", cites: "volume1850", passages: [{ passage: code.id }] },
    { id: "table", cites: "volume1850", passages: [{ passage: table.id }] },
  ] };
  const template = "# A report\n\nIt reads:{{q:code}}.[^code]\n\nThe defaults are these.[^table|An invented comment: {{q:table}}]\n\n{{bibliography}}\n";
  const built = buildReport(load(records), spec, template);
  const md = built.files["report.md"]!;
  const typ = built.files["report.typ"]!;

  test("Markdown keeps every line and indent in a fence longer than any in the code, in the body and in the note", () => {
    expect(md).toContain(`It reads:[^1]\n\n\`\`\`\n${CODE}\n\`\`\`\n\n`);
    expect(md).toContain(`[^1]:\n\n    \`\`\`\n    ${CODE.replaceAll("\n", "\n    ")}\n    \`\`\`\n\n    `);
    expect(md).not.toContain(`“func`);
    const ticks = buildReport(unheld([{ ...records[0]!, quote: { exact: "```\ncode" }, layout: [{ role: "preformatted", start: 0, end: 8 }] }]),
      { manuscript: "r.src", quotations: [spec.quotations[0]!] }, "{{q:code}}\n");
    expect(ticks.files["report.md"]).toContain("````\n```\ncode\n````");
  });

  test("Markdown keeps the table's rows and cells, with characters that would format escaped", () => {
    expect(md).toContain("| Setting | Default | Unit |\n    | --- | --- | --- |\n    | work\\_mem | 4 | MB |\n    | pool\\_size | 20 | \\*each\\* |");
  });

  test("Typst gets the code as a string, shown as it stands in a fixed-width face, and the table as a table", () => {
    expect(typ).toContain('set text(font: "DejaVu Sans Mono", size: ');
    // A tab is set as spaces to its stop of eight.
    const [one, two] = [" ".repeat(8), " ".repeat(16)];
    expect(typ).toContain(`#raw(block: true, "func main() {\\n${one}if ok {\\n${two}name  := \\"a-b\\" // \\"x\\" <y> \`z\` \\\\\\n    four\\n\\n${one}}\\n}")`);
    expect(typ).toContain('table.header([#"Setting"], [#"Default"], [#"Unit"]),');
    expect(typ).toContain('[#"pool_size"], [#"20"], [#"*each*"],');
  });

  test("body rows alone are printed under the table's column headings, set apart and said not to be quoted", () => {
    const rows = captured("work_mem", "MB").record;
    expect(rows.layout).toEqual([expect.objectContaining({ table: "| work_mem | 4 | MB |", columns: "| Setting | Default | Unit |\n| --- | --- | --- |" })]);
    const build = (template: string) => buildReport(load([{ ...rows, source_record_sha256: sourceBinding(web as never) }]),
      { manuscript: "r.src", quotations: [{ id: "rows", cites: "volume1850", passages: [{ passage: rows.id }] }] }, template);
    const body = build("It is set so:{{q:rows}}\n");
    expect(body.files["report.md"]).toContain("| Setting | Default | Unit |\n| --- | --- | --- |\n| work\\_mem | 4 | MB |\n\n*Column headings from the source table, shown for context; they are not quoted.*");
    expect(body.files["report.typ"]).toContain('table.header([#emph[#"Setting"]], [#emph[#"Default"]], [#emph[#"Unit"]]),');
    expect(body.files["report.typ"]).toContain('#text(size: 0.85em, style: "italic")[#"Column headings from the source table, shown for context; they are not quoted."]');
    // The headings are not words of the quotation, and nothing is lost.
    expect([...body.quotations.values()][0]!.text).toBe("work_mem 4 MB");
    expect(body.layout).toEqual([]);
    const noted = build("It is set so.[^rows|{{q:rows}}]\n").files["verification.md"]!;
    expect(noted).toContain("the table's column headings, which are not quoted, printed above its rows for context");
    expect(noted).not.toContain("empty heading row");
  });

  test("nothing is lost, and the verification table says they are blocks", () => {
    expect(built.layout).toEqual([]);
    expect(built.files["verification.md"]).toContain("printed as a block, with the lines, indents, rows and cells of the passage");
  });

  test("a copy without the text prints the same blocks from the passage records", () => {
    const without = buildReport(unheld(records), spec, template);
    expect(without.files["report.md"]).toBe(md);
    expect(without.files["report.typ"]).toBe(typ);
    expect(without.layout).toEqual([]);
    expect([...without.quotations.values()].every((q) => q.uncompared)).toBe(true);
  });

  test("without the text or a recorded layout, the build says it cannot tell; a file of a repository is code throughout", () => {
    const old = records.map(({ layout: _, ...rest }) => rest);
    const without = buildReport(unheld(old), spec, template);
    expect(without.layout).toHaveLength(2);
    expect(without.layout[0]).toContain("does not say whether the words are preformatted text or a table");
    const file = manifest("3", { repository: "https://example.org/r", commit: "0".repeat(40), path: "main.go", blob: "0".repeat(40) });
    const repository = buildReport(unheld([old[0]!], file), { manuscript: "r.src", quotations: [spec.quotations[0]!] }, "{{q:code}}\n");
    expect(repository.files["report.md"]).toContain(`\`\`\`\n${CODE}\n\`\`\``);
    expect(repository.layout).toEqual([]);
  });

  test("what an output cannot keep is said, and the block is still printed", () => {
    const part = captured("4 MB").record;
    const one = (passage: Rec) => buildReport(load([{ ...passage, source_record_sha256: sourceBinding(web as never) }]),
      { manuscript: "r.src", quotations: [{ id: "q", cites: "volume1850", passages: [{ passage: passage.id }] }] }, "Here: {{q:q}}\n");
    const rows = one(part);
    expect(rows.layout).toEqual([expect.stringContaining("only part of a row of a table is quoted")]);
    expect(rows.files["report.md"]).toContain("```\n4 MB\n```");
    const long = "x".repeat(200);
    const wide = buildReport(unheld([{ ...records[0]!, quote: { exact: long }, layout: [{ role: "preformatted", start: 0, end: 200 }] }]),
      { manuscript: "r.src", quotations: [spec.quotations[0]!] }, "{{q:code}}\n");
    expect(wide.layout).toEqual([expect.stringContaining("report.pdf wraps it")]);
    expect(wide.files["report.md"]).toContain(long);
  });

  test("running text after a block stays running text in report.md, whatever opens its line", () => {
    const code = "x = 1";
    const openers: [string, string][] = [
      ["# not a heading", "\\# not a heading"], ["## nor this", "\\## nor this"], ["- not a list", "\\- not a list"], ["+ nor this", "\\+ nor this"],
      ["* nor this", "\\* nor this"], ["1. step", "1\\. step"], ["12) step", "12\\) step"], ["> not a quotation", "\\> not a quotation"],
      [">nor this", "\\>nor this"], ["---", "\\---"], ["===", "\\==="], ["- - -", "\\- - -"], ["***", "\\***"], ["___", "\\___"],
      ["```sh", "\\```sh"], ["~~~ nor a fence", "\\~~~ nor a fence"], ["| not a table", "\\| not a table"], ["<!-- not hidden -->", "\\<!-- not hidden -->"],
      // What opens nothing is left as it is, italics among it.
      ["*set* in italics, # 1. - > within", "*set* in italics, # 1. - > within"], ["***both*** kinds", "***both*** kinds"],
      ["#hashtag", "#hashtag"], ["-1 degrees", "-1 degrees"], ["3.5 times", "3.5 times"], ["1901. was the year", "1901\\. was the year"],
    ];
    for (const [words, written] of openers) {
      const exact = `${code}\n${words}`;
      const made = buildReport(unheld([{ ...records[0]!, quote: { exact }, layout: [{ role: "preformatted", start: 0, end: code.length }] }]),
        { manuscript: "r.src", quotations: [spec.quotations[0]!] }, "{{q:code}}\n");
      expect(made.files["report.md"]).toContain(`\`\`\`\n${code}\n\`\`\`\n\n> ${written}\n`);
    }
    // Every line of the prose, not the first alone.
    expect(markdownBlock({ kind: "prose", text: "first\n# second\n---" })).toBe("> first\n> \\# second\n> \\---");
  });

  test("a correction that runs across table cells stops the build, even where the new words hold the old", () => {
    const build = (was: string, now: string) => buildReport(load(records),
      { manuscript: "r.src", quotations: [{ ...spec.quotations[1]!, corrections: [{ was, now, by: "person:Author", basis: "page image" }] }] }, "{{q:table}}\n");
    for (const now of ["work_mem 4 [sic]", "work_mem 5"]) expect(() => build("work_mem 4", now)).toThrow("runs across table cells or blocks");
    expect(build("work_mem", "work_mem [sic]").files["report.md"]).toContain("work\\_mem \\[sic\\]");
    // `$` is a character of the correction, not a pattern of the replacement.
    expect(build("pool_size", "$$ $&").files["report.md"]).toContain("\\$\\$ \\$\\&");
  });

  test("a recorded version that looks like a path on someone's machine is in no output, and the build says so", () => {
    const local = "/Users/someone/drafts/engine";
    for (const tie of [{ version: local, version_basis: "plan" }, { version: local }]) {
      const original = { ...manifest().original as Rec, ...tie };
      const made = buildReport(load(records, { ...manifest(), original }), spec, template);
      for (const output of Object.values(made.files)) expect(output).not.toContain("someone");
      expect(made.problems.filter((p) => p.includes("looks like a path on someone's machine"))).toHaveLength(2);
      expect(made.problems.join(" ")).not.toContain("someone/drafts");
    }
  });

  test("a quotation of running text is printed as before", () => {
    const prose = captured("The program", "follows.").record;
    const made = buildReport(load([{ ...prose, source_record_sha256: sourceBinding(web as never) }]),
      { manuscript: "r.src", quotations: [{ id: "q", cites: "volume1850", passages: [{ passage: prose.id }] }] }, "It says {{q:q}}.\n");
    expect(made.files["report.md"]).toContain("It says “The program reads as follows.”.");
    expect(made.quotations.get("q")).not.toHaveProperty("blocks");
  });
});
