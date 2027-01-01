import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { catalogueTitleMatches, chapterListAddress, type CheckReport, figuresIn, foldName, headingMatches, planResolution, readChapterList, readLookup, renderReport, type Result, titlesMatch } from "@stemma/core";
import { canonical, sha256 } from "@stemma/records";
import { makePdf } from "./pdf.ts";
import { AUTHOR, Book, bundleCli, evidence, of, reef, reefPdf, verdicts } from "./sources-book.ts";

bundleCli();

describe("metadata and identifiers (FR-86)", () => {
  test("a note mark set against a name does not hide the name, and another name still differs", () => {
    expect(foldName("Smith1, Reyes\u00b2")).toBe("smith 1 reyes 2");
    expect(` ${foldName("A. Smith1, B. Reyes2")} `).toContain(" smith ");
    expect(` ${foldName("A. Smithson1")} `).not.toContain(" smith ");
    expect(foldName("The 3rd edition")).toBe("the 3rd edition");
  });

  test("meta.source agrees with the title page, and a year the imprint contradicts is a problem", () => {
    const good = reef();
    expect(verdicts(good.book.check(), "meta.source")).toEqual(["pass"]);
    const wrong = reef({ issued: { edtf: "1851" } });
    const finding = of(wrong.book.check(), "meta.source")[0]!;
    expect([finding.outcome, finding.reason_code, finding.open, evidence(finding, "year_the_copy_states")]).toEqual(["fail", "mismatch", true, ["1850"]]);
    saveLookup(wrong.book, wrong.source, "internet_archive", "invented00reef", { result: { title: "The Invented Reef", date: "1851" } });
    expect(verdicts(wrong.book.check(), "meta.source")).toEqual(["fail mismatch"]);
  });

  test("a web page's own heading shows its title and date, past the menus it opens with", () => {
    const page = (heading: string) => '<html><head><title>Invented Project: Release Notes</title></head><body><h2>Menu</h2><p>Home</p><h2>Links</h2><p>Manuals</p>' +
      `<h1>${heading}</h1><p>Release date: 1850-09-29</p></body></html>`;
    const checked = (heading: string) => {
      const book = new Book();
      const source = book.source("notes1850", { title: { value: "Release 9.6" }, issued: { edtf: "1850" }, contributions: [] });
      book.convert(book.file("notes.html", page(heading)), source);
      return of(book.check(), "meta.source")[0]!;
    };
    const found = checked("E.25. Release 9.6");
    expect([found.outcome, evidence(found, "title_page_parts")]).toEqual(["pass", ["index 0, 1, 2"]]);
    const other = checked("E.25. Release 9.5");
    expect([other.outcome, other.reason_code, evidence(other, "title_the_page_heads")]).toEqual(["fail", "mismatch", ["E.25. Release 9.5"]]);
  });

  function undated(year: string) {
    const book = new Book();
    const source = book.source("author1850", { contributions: [{ lid: "a", role: "author", as_printed: { family: "Author" } }], issued: { edtf: year } });
    const made = book.convert(book.file("undated.pdf", makePdf({ pages: [["THE INVENTED REEF", "by A. N. Author"], ["The reef was old."]] })), source);
    return { book, source, text: made.text };
  }
  const dated = (year: string) => ({ result: { title: "The Invented Reef", creator: "Author, A. N.", date: year } });

  test("a detail the copy does not show is borne out by a catalogue, is coverage without one, and is a problem when contradicted", () => {
    const alone = undated("1850").book.check();
    const uncovered = of(alone, "meta.source")[0]!;
    expect([uncovered.outcome, uncovered.reason_code, uncovered.open, uncovered.coverage_only]).toEqual(["unverifiable", "not_found_in_copy", false, true]);
    expect(verdicts(alone, "meta.resolver")).toEqual(["unverifiable no_lookup"]);
    expect(alone.body.label).toBe("checked_clean");
    expect(renderReport(alone.body)).toContain("not corroborated: neither the title page text nor a saved catalogue record shows the year: author1850");

    const borne = undated("1850");
    saveLookup(borne.book, borne.source, "internet_archive", "invented00reef", dated("1850"));
    const agreed = borne.book.check();
    expect([verdicts(agreed, "meta.source"), verdicts(agreed, "meta.resolver")]).toEqual([["pass"], ["pass"]]);
    expect(evidence(of(agreed, "meta.source")[0]!, "year_corroborated_by")[0]).toContain("internet_archive record of ia:invented00reef");
    expect(renderReport(agreed.body)).toContain("a saved catalogue record bears it out");

    const contradicted = undated("1851");
    saveLookup(contradicted.book, contradicted.source, "internet_archive", "invented00reef", dated("1850"));
    const report = contradicted.book.check();
    expect([verdicts(report, "meta.resolver"), of(report, "meta.source")[0]!.outcome, report.body.label]).toEqual([["fail mismatch"], "unverifiable", "open_findings"]);
    saveLookup(contradicted.book, contradicted.source, "crossref", "10.1234/x", { message: { title: ["The Invented Reef"], author: [{ family: "Author" }], issued: { "date-parts": [[1851]] } } });
    expect(of(contradicted.book.check(), "meta.source")[0]!.outcome).toBe("unverifiable");
  });

  test("a person may record what a title page shows; it adds to coverage and ends when the record changes", () => {
    const made = undated("1850");
    expect(made.book.run("review", "add", made.text, "--scope", "source_details", "--pages", "0", "--fields", "year", "--against", "the printed title page", "--outcome", "agrees", ...AUTHOR).code).toBe(0);
    const confirmed = of(made.book.check(), "meta.source")[0]!;
    expect([confirmed.open, confirmed.confirmed_by?.startsWith("rvw-")]).toEqual([false, true]);
    const path = `records/sources/${made.source}.json`;
    made.book.write(path, canonical({ ...JSON.parse(made.book.read(path)), issued: { edtf: "1852" } }));
    const after = of(made.book.check(), "meta.source")[0]!;
    expect([after.open, after.confirmed_by]).toEqual([false, undefined]);
  });

  test("a source with nothing captured about it yet is no finding", () => {
    const book = new Book();
    const source = book.add("source", { citation_key: "bare", identifiers: [{ scheme: "isbn", value: "9780000000000" }] });
    book.convert(book.file("a.md", "Text.\n"), source);
    const report = book.check();
    expect(report.body.results.filter((r) => r.open)).toEqual([]);
    expect(report.body.label).toBe("checked_clean");
  });

  test("meta.source fails when the copy states otherwise", () => {
    const book = new Book();
    const source = book.source("a1999", { issued: { edtf: "1999" } });
    book.convert(book.file("a.md", "---\ntitle: A Different Work\ndate: 2001\n---\n\nText.\n"), source);
    const finding = of(book.check(), "meta.source")[0]!;
    expect([finding.outcome, finding.reason_code]).toEqual(["fail", "mismatch"]);
    expect(evidence(finding, "title_the_copy_states")).toEqual(["A Different Work"]);
  });

  function saveLookup(book: Book, source: string, resolver: "crossref" | "internet_archive", value: string, body: unknown, status = 200) {
    const record = planResolution({
      source, resolver, scheme: resolver === "crossref" ? "doi" : "ia", value, url: "https://catalogue.invalid/x",
      lookup: readLookup(resolver, status, new TextEncoder().encode(JSON.stringify(body))),
      actor: { kind: "software", name: "test" }, now: new Date("2026-02-01T00:00:00Z"), token: () => `${sha256(value + resolver).slice(0, 20)}`,
    });
    const directory = join(book.project, "records/resolutions");
    if (!existsSync(directory)) Bun.spawnSync(["mkdir", "-p", directory]);
    book.write(record.path, record.text);
    return record;
  }

  function saveChapters(book: Book, source: string, body: unknown, isbn = "9789004123456") {
    const record = planResolution({
      source, resolver: "crossref", scheme: "crossref-chapters", value: isbn, query: `chapters:${isbn}`, url: chapterListAddress(isbn),
      lookup: readChapterList(200, new TextEncoder().encode(JSON.stringify(body))),
      actor: { kind: "software", name: "test" }, now: new Date("2026-02-01T00:00:00Z"), token: () => sha256(`chapters${isbn}${source}`).slice(0, 20),
    });
    const directory = join(book.project, "records/resolutions");
    if (!existsSync(directory)) Bun.spawnSync(["mkdir", "-p", directory]);
    book.write(record.path, record.text);
    return record;
  }

  const citePage = (book: Book, key: string, page: string) => book.add("citation", {
    key, locator: { label: "page", value: page }, sentence: { text: `An invented sentence cites ${key} at ${page}.` },
  });
  const located = (report: CheckReport, id: string) => of(report, "locator.extent").find((result) => result.subject === id)!;
  const asVerdict = (report: CheckReport, id: string) => {
    const result = located(report, id);
    return `${result.outcome}${result.reason_code ? ` ${result.reason_code}` : ""}`;
  };
  const chapterOf = (book: Book, key: string, parent: string, first: string, last: string) => book.source(key, {
    relations: [{ lid: "p", type: "part_of", target: parent }], extents: [{ label: "page", first, last }],
  });

  test("meta.resolver and id.resolves compare saved Crossref and Internet Archive responses offline", () => {
    const { book, source } = reef({ identifiers: [{ scheme: "doi", value: "10.1234/reef" }, { scheme: "ia", value: "invented00reef" }] });
    expect(verdicts(book.check(), "meta.resolver")).toEqual(["unverifiable no_lookup"]);
    expect(book.check().body.results.filter((r) => r.open)).toEqual([]);
    expect(verdicts(book.check(), "id.resolves")).toEqual(["unverifiable no_lookup", "unverifiable no_lookup"]);
    saveLookup(book, source, "internet_archive", "invented00reef", { result: { title: "The invented reef : being a narrative", creator: "Author, A. N., 1800-1870", date: "1850", description: null, size: 1.5 } });
    saveLookup(book, source, "crossref", "10.1234/reef", { message: { title: ["The Invented Reef"], author: [{ given: "A. N.", family: "Author" }], issued: { "date-parts": [[1850, 2]] }, reference: [{ x: 1 }], score: 1.2 } });
    const report = book.check();
    expect(verdicts(report, "meta.resolver")).toEqual(["pass"]);
    expect(verdicts(report, "id.resolves")).toEqual(["pass", "pass"]);
    expect(verdicts(report, "record.valid")).not.toContain("fail record_invalid");
    expect(report.body.not_run).toEqual([]);
    const saved = readdirSync(join(book.project, "records/resolutions")).map((f) => book.read(`records/resolutions/${f}`)).join("");
    expect(saved).not.toContain("reference");
  });

  test("a lookup that disagrees fails; one that finds nothing fails the identifier", () => {
    const { book, source } = reef({ identifiers: [{ scheme: "doi", value: "10.1234/other" }, { scheme: "ia", value: "missing-item" }] });
    saveLookup(book, source, "crossref", "10.1234/other", { message: { title: ["Another Work Entirely"], author: [{ family: "Else" }], issued: { "date-parts": [[1901]] } } });
    saveLookup(book, source, "internet_archive", "missing-item", { error: "no such item" });
    const report = book.check();
    expect(verdicts(report, "meta.resolver")).toEqual(["fail mismatch"]);
    expect(verdicts(report, "id.resolves")).toEqual(["fail not_found", "fail other_work"]);
  });

  test("titles match whole or as a main title, and nothing looser", () => {
    expect(titlesMatch("The Invented Reef", "THE INVENTED REEF.")).toBe(true);
    expect(titlesMatch("The Invented Reef", "The invented reef : being a narrative")).toBe(true);
    expect(titlesMatch("The Invented Reef", "The Invented Reefs")).toBe(false);
  });

  test("a body's name matches its library heading, and no other body's", () => {
    const name = "Reef Committee of the Learned Society";
    expect(headingMatches(name, "Learned Society (Invented Land). Reef committee")).toBe(true);
    expect(headingMatches("Reef Committee of Learned Society", "Learned Society. Reef Committee.")).toBe(true);
    for (const other of ["Other Society (Invented Land). Reef committee", "Learned Society (Invented Land). Lagoon committee",
      "Learned Society (Invented Land)", "Learned Society of Arts (Invented Land). Reef committee",
      "Learned Society. Reef committee. Lagoon panel", "Reef committee (Invented Land). Learned Society", "Learned, Society. Reef committee"]) {
      expect(headingMatches(name, other), other).toBe(false);
    }
  });

  test("a heading stands only for a name the record writes whole", () => {
    const heading = { result: { title: "The Invented Reef", creator: "Learned Society (Invented Land). Reef committee", date: "1850" } };
    const verdict = (name: Record<string, string>) => {
      const { book, source } = reef({ contributions: [{ lid: "a", role: "author", as_printed: name }] });
      saveLookup(book, source, "internet_archive", "invented00reef", heading);
      return verdicts(book.check(), "meta.resolver");
    };
    expect(verdict({ literal: "Reef Committee of the Learned Society" })).toEqual(["pass"]);
    expect(verdict({ literal: "Lagoon Committee of the Learned Society" })).toEqual(["fail mismatch"]);
    expect(verdict({ family: "Reef Committee of the Learned Society" })).toEqual(["fail mismatch"]);
  });

  test("a catalogue may give a collective title and then the part's own, and both must be the record's", () => {
    const record = { title: "Drilling the Invented Reef", collection: "Atolls of the Invented Sea" };
    expect(catalogueTitleMatches(record, "Atolls of the invented sea; drilling the Invented Reef")).toBe(true);
    for (const other of ["Atolls of another sea; drilling the Invented Reef", "Atolls of the invented sea; sounding the Invented Reef",
      "Atolls of the invented sea", "Atolls of the invented sea drilling", "Atolls of the invented sea; drilling the Invented Reef, part 2"]) {
      expect(catalogueTitleMatches(record, other), other).toBe(false);
    }
    expect(catalogueTitleMatches({ title: record.title }, "Atolls of the invented sea; drilling the Invented Reef")).toBe(false);

    const { book, source } = reef({ bib: [{ name: "collection-title", value: { value: "Atolls of the Invented Sea" } }], identifiers: [{ scheme: "doi", value: "10.1234/part" }] });
    saveLookup(book, source, "crossref", "10.1234/part", { message: { title: ["Atolls of the invented sea; the Invented Reef"], author: [{ family: "Author" }], issued: { "date-parts": [[1850]] } } });
    const report = book.check();
    expect([verdicts(report, "meta.resolver"), verdicts(report, "id.resolves")]).toEqual([["pass"], ["pass"]]);
  });

  test("a volume of a set: the catalogue's earlier date is the set's, and a wrong year still differs", () => {
    const book = new Book();
    const pdf = book.file("reef.pdf", reefPdf());
    const contributions = [{ lid: "a", role: "author", as_printed: { family: "Author", given: "A. N." } }];
    const settled = (results: Result[]) => results.map((r) => `${r.outcome}${r.reason_code ? ` ${r.reason_code}` : ""}`).sort();
    let step = 0;
    const against = (year: string, fields: Record<string, unknown>, resolver: "crossref" | "internet_archive" = "internet_archive") => {
      step += 1;
      const source = book.add("source", { citation_key: `author-${step}`, title: { value: "The Invented Reef" }, contributions, issued: { edtf: year } });
      const made = book.convert(pdf, source, "--auto-pages", "--origin", "my own scan");
      expect(made.code).toBeLessThan(2);
      const { text } = made;
      const body = resolver === "crossref"
        ? { message: { title: ["The Invented Reef"], author: [{ family: "Author" }], issued: { "date-parts": [[1840]] }, ...fields } }
        : { result: { title: "The Invented Reef", creator: "Author, A. N.", date: "1840", ...fields } };
      saveLookup(book, source, resolver, resolver === "crossref" ? "10.1234/set" : "invented00reef", body);
      const results = of(book.check(), "meta.resolver").filter((r) => r.source === source);
      return { source, text, results };
    };
    const verdict = (year: string, fields: Record<string, unknown>, resolver?: "crossref") => settled(against(year, fields, resolver).results);
    expect(verdict("1850", { volume: "v.10 (1848-1850)" })).toEqual(["pass"]);
    expect(verdict("1850", { volume: "v.2 (1843:Nov.-1850:June)" })).toEqual(["pass"]);
    expect(verdict("1850", { volume: "v.10 (1848-1849)" })).toEqual(["fail mismatch"]);
    expect(verdict("1849", { volume: "v.10 (1848-1850)" })).toEqual(["fail mismatch"]);
    expect(verdict("1850", { volume: "v.10 (1838-1850)" })).toEqual(["fail mismatch"]);
    expect(verdict("1850", { volume: "v. 2" })).toEqual(["pass"]);
    expect(verdict("1850", {})).toEqual(["fail mismatch"]);
    expect(verdict("1830", { volume: "v. 2" })).toEqual(["fail mismatch"]);
    expect(verdict("1850", { volume: "10" }, "crossref")).toEqual(["fail mismatch"]);

    const open = against("1862", { volume: "v. 2" });
    expect(settled(open.results)).toEqual(["unverifiable set_date"]);
    expect(open.results[0]!.open).toBe(false);
    expect(book.run("review", "add", open.text, "--scope", "source_details", "--pages", "0", "--fields", "year", "--against", "the printed title page", "--outcome", "agrees", ...AUTHOR).code).toBe(0);
    expect(of(book.check(), "meta.resolver").find((r) => r.source === open.source)!.confirmed_by).toStartWith("rvw-");
  }, 30_000);

  test("a review's flag lies on a page the review covers", () => {
    const { book, text } = reef();
    const done = book.run("review", "add", text, "--scope", "page_number", "--pages", "3", "--flag", "2|1", "--against", "the page", "--outcome", "flagged", "--actor", "model:some-model");
    expect([done.code, done.err.includes("not among the reviewed pages")]).toEqual([5, true]);
  });

  test("number.present looks for a cited sentence's figures in the source, and applies only where there are figures", () => {
    const { book } = reef();
    book.add("citation", { key: "author1850", sentence: { text: "The rim had no figure in this sentence." } });
    expect(verdicts(book.check(), "number.present")).toEqual([]);
    book.add("citation", { key: "author1850", sentence: { text: "The rim held 37 islets in 1850, the 2nd survey says." } });
    book.add("citation", { key: "author1850", sentence: { text: "The rim held 38 islets." } });
    expect(verdicts(book.check(), "number.present")).toEqual(["fail figure_absent", "pass"]);
    expect(figuresIn("In 1850 “about 12 were seen” on 3 May, 4.5% of 1,200.")).toEqual(["4.5%", "1,200"]);
  });

  test("dates are not figures, and a number that counts what follows a month name is", () => {
    for (const [sentence, figures] of [
      ["On May 3 the survey began.", []], ["on June 14 boats sank.", []], ["It began May 3.", []], ["By May 3 the survey was done.", []],
      ["May 3, 1850, saw 12.", ["12"]], ["In June 14 boats sank.", ["14"]], ["May 3.5% rose.", ["3.5%"]], ["On May 3.5% rose.", ["3.5%"]],
      ["In May 45, or more, sank.", ["45"]],
      ["From 3\u20135 May.", []], ["From 3-5 May.", []], ["From May 3\u20135.", []], ["From May 3-5, it rained.", []],
      ["From May 3-June 5.", []], ["It began May 3 1850.", []], ["In May 3 1850,000 sank.", ["3", "1850,000"]],
      ["In May 3\u20135 boats sank.", ["3", "5"]], ["On May 3-5% sank.", ["3", "5%"]],
      ["On 03/05/1850 it began.", []], ["On 25/12/1850 it began.", []], ["On 1850-05-03 it began.", []], ["On 1850-05-03, 12 sank.", ["12"]],
      ["Part 13/14/1850 failed.", ["13", "14"]], ["Part 1850-13-03 failed.", ["13", "03"]], ["Part 1850-05-03-07 failed.", ["05", "03", "07"]],
      ["Part 7/03/05/1850 failed.", ["7", "03", "05"]],
      ["Part 1850-05-03\u201307 failed.", ["05", "03", "07"]], ["Part 7\u20131850-05-03 failed.", ["7", "05", "03"]],
      ["Part 03/05/1850\u201307 failed.", ["03", "05", "07"]], ["Part 7\u201303/05/1850 failed.", ["7", "03", "05"]],
      ["From 1850-05-03\u20131850-05-07.", []], ["From 03/05/1850\u201307/05/1850.", []],
      ["Part 1850-05-03\u20131850-05-07-09 failed.", ["05", "03", "07", "09"]], ["Part 09-1850-05-03\u20131850-05-07 failed.", ["09", "05", "03", "07"]],
      ["Part 03/05/1850\u201307/05/1850/9 failed.", ["03", "05", "07", "9"]], ["Part 7/03/05/1850\u201307/05/1850 failed.", ["7", "03", "05", "07"]],
      ["It began May 3 ; then stopped.", []], ["It began May 3 - then stopped.", []], ["It began May 3\u2026", []], ["In May 3 'tall' boats sank.", ["3"]],
      ["On May 3 \u2013 40 boats sank.", ["40"]], ["On May 3 - 40 boats sank.", ["40"]], ["It began May 3 \u2013 12 boats sank.", ["12"]],
      ["From May 3 \u2013 5, it rained.", []], ["On May 3 \u2013 5% sank.", ["5%"]], ["In May 3\u2013\u20135 boats sank.", ["3", "5"]],
      ["It began May 3 -", []], ["It began May 3 -- 40 boats sank.", ["40"]], ["In May 3- and 5-foot boats sank.", ["3", "5"]],
      ["Part 1850-05-03\u2013\u20131850-05-07 failed.", ["05", "03", "07"]], ["Part 03/05/1850\u2013-07/05/1850 failed.", ["03", "05", "07"]],
    ] as const) expect([sentence, figuresIn(sentence)]).toEqual([sentence, [...figures]]);
  });

  test("a citation's own page pin is not a figure, and the same number elsewhere is", () => {
    expect(figuresIn("The rim held 37 islets (Author 2024b, 236).", undefined, "236")).toEqual(["37"]);
    expect(figuresIn("The rim held 236 islets (Author 2024b, 236).", undefined, "236")).toEqual(["236"]);
    expect(figuresIn("Days and nights differ by 15-20 (Ferguson 1986, 18-25).", undefined, "18-25")).toEqual(["15", "20"]);
    expect(figuresIn("Days and nights differ by 15–20 (Ferguson 1986, 18–25).", undefined, "18-25")).toEqual(["15", "20"]);
    expect(figuresIn("Walker gives the chapter (Walker 2013, 143-75).", undefined, "143-175")).toEqual([]);
    expect(figuresIn("Ray puts the town at its peak (Ray 2001, 213–89 [VERIFY]).", undefined, "213-289")).toEqual([]);
    expect(figuresIn("See p. 12.", undefined, "12")).toEqual([]);
    expect(figuresIn("It held 99 islets on page 12.", undefined, "1")).toEqual(["99", "12"]);
    expect(figuresIn("See pp. 18–25.", undefined, "18-25")).toEqual([]);
    expect(figuresIn("In 1850, 37 houses stood (Author 2024, 12).", undefined, "12")).toEqual(["37"]);

    const { book } = reef();
    book.add("citation", {
      key: "author1850", locator: { label: "page", value: "236" },
      sentence: { text: "The rim held 37 islets (Author 2024b, 236)." },
    });
    book.add("citation", {
      key: "author1850", locator: { label: "page", value: "4" },
      sentence: { text: "The report gives 236 vessels (Author 2024b, 4)." },
    });
    const report = book.check();
    expect(verdicts(report, "number.present")).toEqual(["fail figure_absent", "pass"]);
    const failed = of(report, "number.present").find((r) => r.outcome === "fail")!;
    expect(evidence(failed, "not_found")).toEqual(["236"]);
    expect(evidence(failed, "figures")).toEqual(["236"]);
  });

  test("a page inside one chapter of a book passes, a range across two chapters fails, and a chapter's pages in another chapter fail", () => {
    const book = new Book();
    const volume = book.source("brill2010");
    chapterOf(book, "chapter-a", volume, "45", "67");
    chapterOf(book, "chapter-b", volume, "68", "90");
    const inside = citePage(book, "brill2010", "50");
    const across = citePage(book, "brill2010", "60-80");
    const wrong = citePage(book, "chapter-a", "80-90");
    const right = citePage(book, "chapter-a", "50-60");
    const beyond = citePage(book, "brill2010", "200");
    const report = book.check();
    expect(asVerdict(report, inside)).toBe("pass");
    expect(evidence(located(report, inside), "chapter")).toEqual(["chapter-a, pages 45-67"]);
    expect(asVerdict(report, across)).toBe("fail crosses_chapter");
    expect(evidence(located(report, across), "chapter").join(" ")).toContain("chapter-a, pages 45-67");
    expect(evidence(located(report, across), "chapter").join(" ")).toContain("chapter-b, pages 68-90");
    expect(asVerdict(report, wrong)).toBe("fail wrong_chapter");
    expect(evidence(located(report, wrong), "chapter")).toEqual(["chapter-b, pages 68-90"]);
    expect(asVerdict(report, right)).toBe("pass");
    expect(asVerdict(report, beyond)).toBe("unverifiable no_extent");
  });

  test("a whole-book extent does not excuse a range that meets two chapters, and a page in no known chapter still passes", () => {
    const book = new Book();
    const volume = book.source("brill2010", { extents: [{ label: "page", first: "1", last: "400" }] });
    chapterOf(book, "chapter-a", volume, "45", "67");
    chapterOf(book, "chapter-b", volume, "68", "90");
    const across = citePage(book, "brill2010", "60-80");
    const inside = citePage(book, "brill2010", "50");
    const later = citePage(book, "brill2010", "200");
    const report = book.check();
    expect(asVerdict(report, across)).toBe("fail crosses_chapter");
    expect(asVerdict(report, inside)).toBe("pass");
    expect(evidence(located(report, inside), "chapter")).toEqual(["chapter-a, pages 45-67"]);
    expect(asVerdict(report, later)).toBe("pass");
    expect(evidence(located(report, later), "chapter")).toEqual([]);
  });

  test("two records of the same chapter span are one chapter", () => {
    const book = new Book();
    const volume = book.source("brill2010");
    chapterOf(book, "chapter-a", volume, "45", "67");
    chapterOf(book, "chapter-a-again", volume, "45", "67");
    const inside = citePage(book, "brill2010", "50");
    const past = citePage(book, "brill2010", "70-80");
    const report = book.check();
    expect(asVerdict(report, inside)).toBe("pass");
    expect(asVerdict(report, past)).toBe("unverifiable no_extent");
  });

  test("a saved Crossref page range is the extent, an abbreviated end is expanded, and a count is not", () => {
    const ranged = new Book();
    const volume = ranged.source("brill2010");
    const chapter = ranged.source("chapter-a", { relations: [{ lid: "p", type: "part_of", target: volume }] });
    saveLookup(ranged, chapter, "crossref", "10.1234/chapter-a", { message: { title: ["Chapter A"], page: "45–67", author: [{ family: "Author" }] } });
    const inside = citePage(ranged, "chapter-a", "50");
    const outside = citePage(ranged, "chapter-a", "90");
    let report = ranged.check();
    expect(asVerdict(report, inside)).toBe("pass");
    expect(evidence(located(report, inside), "extent")).toEqual(["page 45-67 (in a saved Crossref record)"]);
    expect(asVerdict(report, outside)).toBe("fail outside_extent");
    chapterOf(ranged, "chapter-b", volume, "80", "100");
    report = ranged.check();
    expect(asVerdict(report, outside)).toBe("fail wrong_chapter");
    expect(evidence(located(report, outside), "chapter")).toEqual(["chapter-b, pages 80-100"]);

    const abbreviated = new Book();
    const walker = abbreviated.source("walker2013");
    saveLookup(abbreviated, walker, "crossref", "10.1234/walker", { message: { title: ["The Invented Reef"], page: "143-75", author: [{ family: "Author" }] } });
    const rollover = abbreviated.source("ray2001");
    saveLookup(abbreviated, rollover, "crossref", "10.1234/ray", { message: { title: ["Another Invented Work"], page: "199-05", author: [{ family: "Ray" }] } });
    const near = citePage(abbreviated, "walker2013", "150");
    const far = citePage(abbreviated, "walker2013", "180");
    const rolled = citePage(abbreviated, "ray2001", "200");
    const pastRoll = citePage(abbreviated, "ray2001", "210");
    const abbreviatedReport = abbreviated.check();
    expect(asVerdict(abbreviatedReport, near)).toBe("pass");
    expect(evidence(located(abbreviatedReport, near), "extent")).toEqual(["page 143-175 (in a saved Crossref record)"]);
    expect(asVerdict(abbreviatedReport, far)).toBe("fail outside_extent");
    expect(asVerdict(abbreviatedReport, rolled)).toBe("pass");
    expect(evidence(located(abbreviatedReport, rolled), "extent")).toEqual(["page 199-205 (in a saved Crossref record)"]);
    expect(asVerdict(abbreviatedReport, pastRoll)).toBe("fail outside_extent");

    const counted = new Book();
    const ray = counted.source("ray2000");
    saveLookup(counted, ray, "crossref", "10.1234/count", { message: { title: ["The Invented Reef"], page: "372", type: "book", author: [{ family: "Author" }] } });
    const early = citePage(counted, "ray2000", "100");
    const atCount = citePage(counted, "ray2000", "372");
    const countedReport = counted.check();
    expect(asVerdict(countedReport, early)).toBe("unverifiable no_extent");
    expect(asVerdict(countedReport, atCount)).toBe("unverifiable no_extent");
  });

  test("a saved chapter list places a page inside one chapter and fails a range across two", () => {
    const book = new Book();
    const volume = book.source("brill2010", { identifiers: [{ scheme: "isbn", value: "978-90-04-12345-6" }] });
    const saved = saveChapters(book, volume, {
      message: {
        items: [
          { DOI: "10.1163/a", title: ["First chapter"], page: "45-67" },
          { title: ["No pages here"], DOI: "10.1163/none" },
          { DOI: "10.1163/b", title: ["Second <i>chapter</i>"], page: "68-90" },
        ],
        "total-results": 5,
      },
    });
    const kept = JSON.parse(JSON.parse(book.read(saved.path)).response);
    expect(kept).toEqual({
      chapters: [
        { title: "First chapter", page: "45-67", DOI: "10.1163/a" },
        { title: "Second chapter", page: "68-90", DOI: "10.1163/b" },
      ],
      total: 5,
    });
    const inside = citePage(book, "brill2010", "50-60");
    const across = citePage(book, "brill2010", "60-80");
    const report = book.check();
    expect(asVerdict(report, inside)).toBe("pass");
    expect(evidence(located(report, inside), "chapter")).toEqual(["First chapter, pages 45-67"]);
    expect(asVerdict(report, across)).toBe("fail crosses_chapter");
    expect(verdicts(report, "id.resolves")).toEqual(["unverifiable no_lookup"]);
    expect(verdicts(report, "meta.resolver")).toEqual(["unverifiable no_lookup"]);
  });

  test("a chapter list keeps titled pages and drops the rest", () => {
    const body = (items: unknown[], total?: number) => new TextEncoder().encode(JSON.stringify({ message: { items, ...(total === undefined ? {} : { "total-results": total }) } }));
    const kept = readChapterList(200, body([
      { DOI: "10.1/a", title: ["Kept"], page: "45-67" },
      { title: ["No page"] },
      { DOI: "10.1/b", title: ["The <i>second</i>"], page: " 68-90 " },
    ], 4));
    expect(kept.outcome).toBe("found");
    expect(kept.found).toBeUndefined();
    expect(JSON.parse(kept.response!)).toEqual({
      chapters: [
        { title: "Kept", page: "45-67", DOI: "10.1/a" },
        { title: "The second", page: "68-90", DOI: "10.1/b" },
      ],
      total: 4,
    });
    expect(readChapterList(200, body([{ title: "Kept", page: "1-2" }], 1)).response).not.toContain("total");
    expect(readChapterList(404, new Uint8Array()).outcome).toBe("not_found");
    expect(readChapterList(200, new TextEncoder().encode("not json")).outcome).toBe("error");
    expect(readChapterList(200, body([{ title: "No page" }])).outcome).toBe("not_found");
    expect(chapterListAddress("978-90-04-12345-6")).toBe("https://api.crossref.org/works?filter=isbn:9789004123456,type:book-chapter&rows=1000&select=DOI,title,page");
  });

  test("resolve --chapters refuses a source with no ISBN and does not take --via", () => {
    const book = new Book();
    const source = book.source("bare");
    const missing = book.run("resolve", source, "--chapters", ...AUTHOR);
    expect(missing.code).not.toBe(0);
    expect(`${missing.out}\n${missing.err}`).toContain("ISBN");
    expect(book.files().filter((path) => path.startsWith("records/resolutions"))).toEqual([]);
    const flags = book.run("resolve", source, "--chapters", "--via", "crossref", "--identifier", "10.1234/x", ...AUTHOR);
    expect(flags.code).toBe(2);
    expect(flags.err).toContain("--chapters");
  });

  test("a scanned file's page map still fails a page it does not hold, and a range across two chapters fails when both pages are in the file", () => {
    const { book, source } = reef();
    chapterOf(book, "early", source, "1", "2");
    chapterOf(book, "late", source, "3", "4");
    const across = citePage(book, "author1850", "2-3");
    const missing = citePage(book, "author1850", "9");
    const report = book.check();
    expect(asVerdict(report, across)).toBe("fail crosses_chapter");
    expect(asVerdict(report, missing)).toBe("fail outside_page_map");
  });
});
