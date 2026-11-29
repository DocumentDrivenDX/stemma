// How the scripted checks read technical writing and web pages (FR-107; TCH-01
// and TCH-03; CONTRACT-002 C, "Numbers left out" and "Web pages"). All sources
// and pages here are invented.
import { describe, expect, test } from "bun:test";
import { planSourceText, readNumbers, renderReport, type Result, runChecks } from "@stemma/core";
import { convertHtml } from "@stemma/extract";
import { canonical, type Corpus, loadCorpus, type ProjectContent, recordPath, sha256 } from "@stemma/records";

type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const person = { kind: "person", name: "An Author" } as const;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const base = (id: string, kind: string): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: person } });

const source = (id: string, key: string, title: string, more: Value = {}): Value =>
  ({ ...base(id, "source"), citation_key: key, type: "webpage", intake: "raw", admission: "candidate", title: { value: title }, ...more });
const citation = (id: string, key: string, text: string): Value =>
  ({ ...base(id, "citation"), key, intake: "parsed", sentence: { text, sha256: sha256(text) } });

const project = (records: Value[]): ProjectContent => ({
  settings: { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", project_id: "technicalchecks", format: 0 })) },
  records: records.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r)) })),
  sources: [], manuscript: [], research: [],
});

/** A project holding these records and, for each page, the text converted from it for that source. */
function corpus(records: Value[], pages: { source: string; html: string }[] = []): Corpus {
  const content = project(records);
  pages.forEach(({ source: of, html }, n) => {
    let tokens = 0;
    const made = planSourceText(loadCorpus(content), {
      source: of, converted: convertHtml(html),
      original: { form: "file", files: [{ sha256: sha256(html), size: html.length, media_type: "text/html" }], acquired_at: AT },
      actor: person, now: new Date(AT), token: () => `technical${n}${String(++tokens).padStart(6, "0")}`,
    });
    content.sources.push(...made.files.map((f) => ({ path: f.path, bytes: bytes(f.text) })));
  });
  return loadCorpus(content);
}

const run = (c: Corpus) => runChecks(c, {}).body;
const of = (c: Corpus, check: string): Result[] => run(c).results.filter((r) => r.check === check);
const values = (r: Result, name: string) => r.evidence.filter((e) => e.name === name).map((e) => e.value);
const read = (sentence: string, sources: { names: string[]; versions: string[] }[] = []) => {
  const { figures, leftOut } = readNumbers(sentence, undefined, [], sources);
  return [figures, leftOut.map((l) => `${l.figure} ${l.rule}`)];
};

describe("numbers that are not figures (TCH-01)", () => {
  test("a number marked as a version, a section or a standard is left out, with its rule", () => {
    expect(read("Version 16 and release 9.6 and v. 3 differ.")).toEqual([[], ["16 version_word", "9.6 version_word", "3 version_word"]]);
    expect(read("See section 13.2, § 4, chapter 7 and issue #4512.")).toEqual([[], ["13.2 section_word", "4 section_word", "7 section_word", "4512 section_word"]]);
    expect(read("It follows RFC 9110, ISO/IEC 27001 and FIPS 140-3.")).toEqual([[], ["9110 standard_number", "27001 standard_number", "140 standard_number", "3 standard_number"]]);
    expect(read("The fix is in 8.4.12.")).toEqual([[], ["8.4.12 dotted_number"]]);
  });

  test("a word in the plural governs its list, and no more than the list", () => {
    expect(read("Versions 14, 15 and 16 are affected.")[0]).toEqual([]);
    expect(read("Sections 3–5 and versions 12 to 14 say so.")[0]).toEqual([]);
    // Commas alone do not show that a list went on, and a singular word governs one number.
    expect(read("In versions 9, 40 clients failed.")).toEqual([["40"], ["9 version_word"]]);
    expect(read("Version 3 and 40 clients failed.")[0]).toEqual(["40"]);
  });

  test("a list ends before a number that may count what follows it", () => {
    expect(read("Versions 12, 40 and 300 users were tested.")[0]).toEqual(["40", "300"]);
    expect(read("Read the sections 3 and 400 pages long.")).toEqual([["400"], ["3 section_word"]]);
    expect(read("In versions 9 and 400-node clusters, releases 2 and 3x more failed.")[0]).toEqual(["400", "3"]);
    expect(read("Versions 14 and 15 and 300 users did.")).toEqual([["300"], ["14 version_word", "15 version_word"]]);
    expect(read("§§ 4 and 5 apply, as do RFCs 9110 and 9112, and sections 6 and 7.")[0]).toEqual([]);
  });

  test("an ambiguous number and every percentage are still looked for", () => {
    expect(read("It was 3.5 times faster in 16 trials.")[0]).toEqual(["3.5", "16"]);
    expect(read("In release 40% of requests failed, and versions 15 and 20 percent of them.")[0]).toEqual(["40%", "20"]);
    expect(read("The log held 1.250.000 rows, an iso 9 sample.")[0]).toEqual(["1.250.000", "9"]);
    // Written once as a version and once on its own, it is looked for, and not listed as left out.
    expect(read("Version 16 ran on 16 machines.")).toEqual([["16"], []]);
  });

  test("a name the cited source gives with the number marks it; the same number elsewhere is looked for", () => {
    const names = [{ names: ["Locks", "Invented Engine 16 Documentation"], versions: ["Invented Engine 9.6.0 release notes", "v2.7"] }];
    expect(read("Invented Engine 16 and Engine 9.6 changed this.", names)).toEqual([[], ["16 named_version", "9.6 named_version"]]);
    expect(read("Other Engine, the engine 16 and 9.5 did not.", names)[0]).toEqual(["16", "9.5"]);
  });

  test("a number that only equals a captured version is looked for, as is one with a multiplier or unit", () => {
    const captured = [{ names: ["Invented Engine 9.6"], versions: ["9.6", "v2.7", "7"] }];
    for (const sentence of ["Throughput rose 9.6 times under load.", "It was 2.7 s slower.", "It lost 7 rows.", "Version aside, it is 9.6."]) {
      expect(read(sentence, captured)[1], sentence).toEqual([]);
    }
    for (const after of [" times faster", "x faster", "× faster", "%", " ms", " seconds", "-fold", " GB"]) {
      expect(read(`Invented Engine 9.6${after}.`, captured)[1], after).toEqual([]);
    }
    expect(read("Invented Engine 9.6 shows it.", captured)[1]).toEqual(["9.6 named_version"]);
  });

  test("beside a wrong statistic, only the statistic is reported, and the report lists what was left out", () => {
    const made = corpus([
      source("src-engine000001", "engine16", "Locks", { bib: [{ name: "container-title", value: { value: "Invented Engine 16 Documentation" } }] }),
      citation("cit-engine000001", "engine16", "Invented Engine 16 and section 13.2 of RFC 9110 report 37 deadlocks."),
      citation("cit-engine000002", "engine16", "Version 15 is described in § 4.1."),
    ], [{ source: "src-engine000001", html: "<main><h1>Locks</h1><p>The test saw 38 deadlocks.</p></main>" }]);
    const body = run(made);
    const found = of(made, "number.present");
    // The second sentence has no figure to look for, so it has no result, and what it holds is listed.
    expect(found.map((r) => [r.outcome, r.reason_code, values(r, "figures"), values(r, "not_found")])).toEqual([["fail", "figure_absent", ["37"], ["37"]]]);
    expect(values(found[0]!, "left_out")[0]).toContain("13.2: it follows a word or sign for a section or chapter");
    expect(body.numbers_left_out!.map((n) => [n.subject, n.number, n.rule])).toEqual([
      ["cit-engine000001", "16", "named_version"], ["cit-engine000001", "13.2", "section_word"], ["cit-engine000001", "9110", "standard_number"],
      ["cit-engine000002", "15", "version_word"], ["cit-engine000002", "4.1", "section_word"],
    ]);
    const text = renderReport(body);
    expect(text).toContain("number.present did not look for 5 number(s)");
    expect(text).toContain("- 9110  (records/citations/cit-engine000001.json)");
  });
});

describe("web pages (TCH-03)", () => {
  const SITE = "Invented Project: Documentation";
  const page = (title: string, content: string, furniture = "") =>
    `<html><head><title>${title}</title></head><body><nav><p>Invented Locks Home 1999</p>${furniture}</nav><main>${content}</main></body></html>`;
  const checked = (record: Value, html: string, others: { source: Value; html: string }[] = []) => {
    const made = corpus([record, ...others.map((o) => o.source)], [{ source: String(record.id), html }, ...others.map((o) => ({ source: String(o.source.id), html: o.html }))]);
    return of(made, "meta.source").find((r) => r.source === record.id)!;
  };
  const record = (title: string, more: Value = {}) => source("src-webpage00001", "locks", title, more);
  const verdict = (r: Result) => [r.outcome, r.reason_code ?? "", r.open];

  test("the page's own heading, byline and date corroborate, past the site's title", () => {
    const found = checked(record("Invented Locks", { issued: { edtf: "1850" }, contributions: [{ lid: "a", role: "author", as_printed: { family: "Author" } }] }),
      page(SITE, "<h1>13.2. Invented Locks</h1><p>By A. N. Author, 3 May 1850</p>"));
    expect(verdict(found)).toEqual(["pass", "", false]);
    expect(values(found, "title_result")).toEqual(["found in the page's own heading"]);
    expect(values(found, "authors_result")).toEqual(["found in the page's own text"]);
  });

  test("a section heading below level 1 shows a title only when it is that title", () => {
    expect(verdict(checked(record("Invented Locks"), page(SITE, "<h2>13.2. Invented Locks #</h2><p>Text.</p>")))).toEqual(["pass", "", false]);
    expect(verdict(checked(record("Locks"), page(SITE, "<h2>Invented Locks</h2><p>Text.</p>")))).toEqual(["unverifiable", "not_found_in_copy", false]);
  });

  test("the site's title and the navigation corroborate nothing where the page has a heading of its own", () => {
    // The record gives the site's name, which the HTML title and the menu both hold.
    const sitewide = checked(record("Invented Project"), page(SITE, "<h1>Release 9.6</h1><p>Text.</p>", "<p>Invented Project</p>"));
    expect(verdict(sitewide)).toEqual(["unverifiable", "not_found_in_copy", false]);
    expect([values(sitewide, "page_heading"), values(sitewide, "html_title")]).toEqual([["Release 9.6"], [SITE]]);
    expect(values(sitewide, "title_result")[0]).toContain("often the whole site's");
  });

  test("another title in the page's own level-1 heading contradicts the record", () => {
    const found = checked(record("Invented Locks"), page(SITE, "<h1>Invented Latches</h1><p>Text about Invented Locks.</p>"));
    expect(verdict(found)).toEqual(["fail", "mismatch", true]);
    expect(values(found, "title_the_page_heads")).toEqual(["Invented Latches"]);
  });

  test("without a level-1 heading, the HTML title corroborates when it is the whole title and this page's alone", () => {
    expect(verdict(checked(record("Invented Locks"), page("Invented Locks", "<p>Text.</p>")))).toEqual(["pass", "", false]);
    // Another title, or the part of it before a colon, contradicts nothing and settles nothing.
    expect(verdict(checked(record("Invented Locks"), page(SITE, "<p>Text.</p>")))).toEqual(["unverifiable", "not_found_in_copy", false]);
    expect(verdict(checked(record("Invented Project"), page(SITE, "<p>Text.</p>")))).toEqual(["unverifiable", "not_found_in_copy", false]);
    const shared = checked(record("Invented Docs"), page("Invented Docs", "<p>One page.</p>"),
      [{ source: source("src-webpage00002", "other", "Another page"), html: page("Invented Docs", "<p>Another page.</p>") }]);
    expect(verdict(shared)).toEqual(["unverifiable", "not_found_in_copy", false]);
    expect(values(shared, "title_result")[0]).toContain("another captured page states the same HTML title");
  });

  test("a year only the navigation or a line of text gives is neither found nor a contradiction", () => {
    const found = checked(record("Invented Locks", { issued: { edtf: "1999" } }), page(SITE, "<h1>Invented Locks</h1><p>First printed, 1850.</p>"));
    expect(verdict(found)).toEqual(["unverifiable", "not_found_in_copy", false]);
    // A date the page states about itself still contradicts the record.
    const dated = page(SITE, "<h1>Invented Locks</h1><p>Text.</p>").replace("<head>", '<head><meta name="citation_publication_date" content="1850-05-03">');
    expect(verdict(checked(record("Invented Locks", { issued: { edtf: "1999" } }), dated))).toEqual(["fail", "mismatch", true]);
  });
});
