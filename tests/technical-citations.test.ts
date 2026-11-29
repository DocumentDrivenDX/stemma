// The citation forms of technical sources with the version that was read
// (FR-99, FR-106; CONTRACT-006 G, "Technical citation forms"). The strings are
// what citeproc-js gives with the pinned style. Nobody has compared them with a
// style manual: they pin the behaviour, and say nothing about whether a form is
// right. Every source here is invented.
import { describe, expect, test } from "bun:test";
import { type Captured, formatCitations, versionOfText } from "@stemma/cite";
import { sourceBinding } from "@stemma/core";
import { buildReport, manuscriptView } from "@stemma/publish";
import { type Corpus, loadCorpus } from "@stemma/records";
import { anchorOf, AT, content, passage, project, type Rec, source, TEXT, VOLUME } from "./source-view-fixture.ts";

const org = (literal: string) => ({ role: "author", as_printed: { literal } });
const person = (family: string, given: string) => ({ role: "author", as_printed: { family, given } });
const bib = (of: Record<string, string>) => Object.entries(of).map(([name, value]) => ({ name, value: { value } }));
const record = (key: string, type: string, title: string, more: Rec = {}) => ({ kind: "source", id: `src-${key}`, citation_key: key, type, title: { value: title }, ...more });
const corpusOf = (records: Rec[]) => ({
  byId: new Map(records.map((r) => [r.id, { data: r }])), records: records.map((data) => ({ data })),
}) as unknown as Corpus;

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const URL = "https://example.org/x";

/** Each form: its record, the version that was read, the form's name, and the first note, the next note, and the entry. */
const FORMS: [string, Rec, Captured | undefined, string, string, string, string][] = [
  ["software", record("quarry", "software", "Quarry", { contributions: [person("Adair", "Jo")], issued: { edtf: "2025-03-04" }, bib: bib({ publisher: "Example Labs", version: "3.2.1", URL }) }),
    undefined, "software",
    "Jo Adair, *Quarry*, v. 3.2.1, Example Labs, released March 4, 2025, https://example.org/x.", "Adair, *Quarry*.",
    "Adair, Jo. *Quarry*. V. 3.2.1. Example Labs, released March 4, 2025. https://example.org/x."],
  ["source code at a commit", record("planner", "software", "planner.c", { contributions: [org("Quarry Project")], bib: bib({ URL }) }),
    { version: COMMIT, basis: "author", commit: COMMIT, path: "src/planner.c" }, "source code at a commit",
    `Quarry Project, *planner.c*, commit ${COMMIT}, n.d., https://example.org/x.`, "Quarry Project, *planner.c*.",
    `Quarry Project. *planner.c*. Commit ${COMMIT}. n.d. https://example.org/x.`],
  ["dataset", record("gauges", "dataset", "River Gauge Readings", { contributions: [person("Berg", "Ana")], issued: { edtf: "2024" }, bib: bib({ publisher: "Example Archive", version: "2.0", DOI: "10.5555/abc" }) }),
    undefined, "dataset",
    "Ana Berg, “River Gauge Readings,” version 2.0, Example Archive, 2024, https://doi.org/10.5555/abc.", "Berg, “River Gauge Readings.”",
    "Berg, Ana. “River Gauge Readings.” Version 2.0. Example Archive, 2024. https://doi.org/10.5555/abc."],
  ["standard", record("wire", "standard", "Timestamps on the Wire", { issued: { edtf: "2022-05" }, bib: bib({ authority: "Example Standards Body", number: "EX 1234:2022", URL }) }),
    undefined, "specification or standard",
    "*Timestamps on the Wire*, EX 1234:2022, May 2022, https://example.org/x.", "Example Standards Body, *Timestamps on the Wire*.",
    "Example Standards Body. *Timestamps on the Wire*. EX 1234:2022. May 2022. https://example.org/x."],
  ["request for comments, numbered from the address it was read at", record("rfc", "standard", "Timestamps on the Wire", { contributions: [person("Klyne", "G.")], issued: { edtf: "2002-07" }, bib: bib({ publisher: "RFC Editor", URL }) }),
    { version: "RFC 3339", basis: "rfc_address" }, "request for comments",
    "G. Klyne, *Timestamps on the Wire*, RFC 3339, RFC Editor, July 2002, https://example.org/x.", "Klyne, *Timestamps on the Wire*.",
    "Klyne, G. *Timestamps on the Wire*. RFC 3339. RFC Editor, July 2002. https://example.org/x."],
  ["preprint at a version", record("joins", "article", "Fast Joins", { contributions: [person("Chen", "Li")], issued: { edtf: "2024-01-09" }, bib: bib({ publisher: "arXiv", genre: "Preprint", number: "arXiv:2401.00001", URL }) }),
    { version: "v3", basis: "arxiv_address" }, "preprint",
    "Li Chen, “Fast Joins,” Preprint arXiv:2401.00001, version v3 (arXiv, January 9, 2024), https://example.org/x.", "Chen, “Fast Joins.”",
    "Chen, Li. “Fast Joins.” Preprint arXiv:2401.00001. Version v3. arXiv, January 9, 2024. https://example.org/x."],
  ["documentation for a release", record("docs", "webpage", "Transaction Isolation", { contributions: [org("Quarry Project")], bib: bib({ "container-title": "Quarry Documentation", URL }) }),
    { version: "17", basis: "postgresql_docs_address" }, "documentation for a release",
    "Quarry Project, “Transaction Isolation,” version 17, Quarry Documentation, https://example.org/x.", "Quarry Project, “Transaction Isolation.”",
    "Quarry Project. “Transaction Isolation.” Version 17. Quarry Documentation. https://example.org/x."],
  ["web page of an organization", record("shard", "webpage", "How We Shard", { contributions: [org("Example Labs")], issued: { edtf: "2023-02-01" }, bib: bib({ URL }) }),
    undefined, "web page of an organization",
    "Example Labs, “How We Shard,” February 1, 2023, https://example.org/x.", "Example Labs, “How We Shard.”",
    "Example Labs. “How We Shard.” February 1, 2023. https://example.org/x."],
];

describe("the technical citation forms", () => {
  for (const [kind, source, captured, form, first, short, entry] of FORMS) {
    test(`${kind}: first note, next note and bibliography entry`, () => {
      const item = { key: String(source.citation_key), ...(captured ? { captured } : {}) };
      const made = formatCitations(corpusOf([source]), [{ note: 1, items: [item] }, { note: 2, items: [item] }]);
      expect(made.citations).toEqual([first, short]);
      expect(made.bibliography).toEqual([entry]);
      expect(made.technical).toEqual({ [String(source.id)]: { form, added: [] } });
      expect(made.problems).toEqual([]);
    });
  }

  const docs = record("docs", "webpage", "Isolation", { contributions: [org("Quarry Project")], bib: bib({ "container-title": "Quarry Documentation", URL }) });
  const at = (version: string): Captured => ({ version, basis: "author" });

  test("two versions of one source are two works to the style: both listed, and a later note says which", () => {
    const made = formatCitations(corpusOf([docs]), [
      { note: 1, items: [{ key: "docs", captured: at("17") }] }, { note: 2, items: [{ key: "docs", captured: at("18") }] },
      { note: 3, items: [{ key: "docs", label: "page", locator: "3", captured: at("17") }] },
    ], ["src-docs"]);
    expect(made.citations[1]).toContain("version 18");
    expect(made.citations[2]).toContain("version 17");
    // Listed in `bibliography_include` too, it is not listed again without a version.
    expect(made.bibliography).toHaveLength(2);
    expect(made.bibliographyIds).toEqual([["src-docs"], ["src-docs"]]);
    expect(Object.keys(made.items)).toEqual(["src-docs"]);
    expect(made.cited.map((c) => c[0])).toEqual([1, 2, 3].map(() => ({ source: "src-docs", listed: "src-docs" })));
  });

  test("a record that states another version: the note shows the version that was read, and says so once a note", () => {
    const stated = { ...docs, bib: bib({ "container-title": "Quarry Documentation", version: "16" }) };
    const made = formatCitations(corpusOf([stated]), [{ note: 1, items: [{ key: "docs", captured: at("17") }] }]);
    expect(made.citations[0]).toContain("version 17");
    expect(made.citations[0]).not.toContain("16");
    expect(made.problems).toEqual([{ note: 1, key: "docs", problem: "version_differs", record: "16", read: "17" }]);
  });

  test("the record's own way of writing the same version is kept", () => {
    const stated = { ...docs, bib: bib({ "container-title": "Quarry Documentation", version: "3" }) };
    const made = formatCitations(corpusOf([stated]), [{ note: 1, items: [{ key: "docs", captured: { version: "v3", basis: "author" } }] }]);
    expect(made.citations[0]).toContain("version 3,");
    expect(made.problems).toEqual([]);
  });

  test("where the style prints no version for a type, the note adds it in parentheses", () => {
    const article = record("log", "article-journal", "On Logs", { contributions: [person("Dee", "Al")], issued: { edtf: "2020" }, bib: bib({ "container-title": "Journal of Logs" }) });
    const item = { key: "log", label: "page", locator: "4", captured: at("2.1") };
    const made = formatCitations(corpusOf([article]), [{ note: 1, items: [item] }, { note: 2, items: [item] }]);
    expect(made.citations).toEqual(["Al Dee, “On Logs,” *Journal of Logs*, 2020, 4 (version 2.1).", "Dee, “On Logs,” 4 (version 2.1)."]);
    expect(made.bibliography[0]).not.toContain("2.1");
    expect(made.technical["src-log"]).toEqual({ form: "work cited at a version", added: ["version 2.1"] });
  });

  test("a record whose number is taken keeps it, and the commit is still shown", () => {
    const numbered = record("tool", "software", "Tool", { bib: bib({ number: "T-1" }) });
    const [note] = formatCitations(corpusOf([numbered]), [{ note: 1, items: [{ key: "tool", captured: { version: COMMIT, basis: "commit_address", commit: COMMIT } }] }]).citations;
    expect(note).toContain("T-1");
    expect(note).toContain(`(commit ${COMMIT})`);
  });

  test("an ordinary book gets no technical label", () => {
    const book = record("old", "book", "Old Reefs", { issued: { edtf: "1890" } });
    expect(formatCitations(corpusOf([book]), [{ note: 1, items: [{ key: "old" }] }]).technical).toEqual({});
  });
});

describe("the version of the text quoted, in a built report", () => {
  const web = source(VOLUME, "volume1850", { type: "webpage", title: { value: "Isolation" }, contributions: [{ ...org("Quarry Project"), lid: "a1" }] });
  const made = (original: Rec = {}) => {
    const base = project({});
    const record = passage("psg-onepage00001", [anchorOf(base.pages, 2, "main", "The islets were few.")], "The islets were few.", { locator: { label: "page", value: "3" }, source_record_sha256: sourceBinding(web as never) });
    const files = content({ ...base, sources: [web], records: [record], manifest: {
      original: { form: "file", files: [{ sha256: "a".repeat(64), size: 10, media_type: "text/html" }], obtained_from: "https://example.org/docs", acquired_at: AT, ...original },
    } });
    return loadCorpus(files);
  };
  const spec = { manuscript: "r.src", quotations: [{ id: "one", cites: "volume1850", passages: [{ passage: "psg-onepage00001" }] }] };
  const template = "# A report\n\nIt says {{q:one}}.[^one]\n\n{{bibliography}}\n";

  test("a version recorded with how it was learned is in the note and the entry, and verification says how", () => {
    const corpus = made({ version: "17", version_basis: "author" });
    expect(versionOfText(corpus, TEXT)).toEqual({ captured: { version: "17", basis: "author" } });
    const built = buildReport(corpus, spec, template);
    expect(built.files["report.md"]).toContain("[^1]: “The islets were few.” Quarry Project, “Isolation,” version 17, 3.");
    expect(built.files["report.md"]).toContain("Quarry Project. “Isolation.” Version 17.");
    expect(built.files["verification.md"]).toContain("## Technical citation forms (unverified)");
    expect(built.files["verification.md"]).toContain("| volume1850 | documentation for a release | 17 (stated by the author) |  |");
    expect(built.technical).toBe(1);
    expect(built.problems).toEqual([]);
    // The manuscript view is made from the same assembly, so its citation says the same.
    const view = manuscriptView(corpus_with_report(corpus, spec, template), [], () => true);
    expect(view.quotations.one!.view).toMatchObject({ state: "highlighted" });
    expect(JSON.stringify(view.notes)).toContain("version 17");
  });

  test("a version with no record of how it was learned is shown by no citation, and verification says so", () => {
    const built = buildReport(made({ version: "Archive item abc" }), spec, template);
    expect(built.files["report.md"]).not.toContain("Archive item");
    expect(built.files["verification.md"]).toContain("records “Archive item abc” with no record of how that was learned");
  });

  test("no version recorded: none is shown or guessed from the address", () => {
    const built = buildReport(made(), spec, template);
    expect(built.files["report.md"]).not.toContain("version");
    expect(built.files["verification.md"]).toContain("none recorded");
  });
});

/** The corpus with the report in it, as an export reads one. */
function corpus_with_report(corpus: Corpus, spec: object, template: string): Corpus {
  const bytes = (text: string) => new TextEncoder().encode(text);
  return { ...corpus, report: { spec: { path: "report/report.json", bytes: bytes(JSON.stringify(spec)) }, template: { path: "report/r.src", bytes: bytes(template) } } };
}
