// Places a reader can find in a source with no pages (FR-101): the section a
// citation names, the paragraph within it, the section's own anchor, passage
// search, and ranges. Every page and project here is invented.
import { describe, expect, test } from "bun:test";
import { formatCitations } from "@stemma/cite";
import { citedPlaces, findPassages, judgeLocator, sectionsOf, SourceTexts } from "@stemma/core";
import { convertHtml, convertMarkdown } from "@stemma/extract";
import { render } from "@stemma/publish";
import { joinPlaces, printedPlaces, readPlaces, serializePart, parseBlocks } from "@stemma/records";
import { Book, bundleCli, of, verdicts, AUTHOR, ACQUIRED } from "./sources-book.ts";

bundleCli();

const SPEC = `<!doctype html><html><head><title>The Invented Lock Specification</title></head><body>
<nav><ul><li><a href="/">Locks home</a></li><li><a href="/next">Waiting list</a></li></ul></nav>
<main>
<p>This invented document describes locks.</p>
<div class="sect1" id="LOCKS"><div class="titlepage"><div><h2 class="title">4. Locks <a href="#LOCKS" class="id_link">#</a></h2></div></div>
<p>A lock has one holder.</p>
<p>A holder releases it at the end.</p>
<section id="levels"><h3>4.2 Isolation Levels</h3>
<p>Three levels are defined.</p>
<ul><li>The weakest level reads what is committed.</li></ul>
<pre>SET LEVEL   strict;
    COMMIT;</pre>
<p>The strictest level behaves as one at a time.<sup role="doc-noteref"><a href="#n1">1</a></sup></p>
</section></div>
<h2><a name="waiting"></a>Waiting</h2>
<p>A waiter sleeps until woken.</p>
<h3>Example</h3><p>An invented waiter waits.</p>
<h2 id="timeouts">Timeouts</h2>
<p>A wait ends after a limit.</p>
<h3>Example</h3><p>An invented limit passes.</p>
<table><caption>Limits by level</caption><tr><th>Level</th><th>Limit</th></tr><tr><td>strict</td><td>30</td></tr></table>
<div role="doc-footnote" id="n1"><p>1 Footnoted remark about strictness.</p></div>
</main><footer><p>Locks home 2026</p></footer></body></html>`;

/** A source view made from converted parts, as a project would load them. */
function viewOf(made: ReturnType<typeof convertHtml>, mediaType = "text/html", version = "3") {
  const parts = made.parts.map((p) => ({ index: p.index, path: `s${p.index}`, front: { label_status: p.label.status, ...(p.section ? { section: p.section } : {}) }, blocks: p.blocks }));
  const manifest = {
    path: "sources/spec/source.md",
    data: { id: "txt-1", source: "src-1", paged: false, original: { form: "file", files: [{ sha256: "a".repeat(64), media_type: mediaType }] }, conversion: { method: "markup", tools: [{ name: "stemma-convert", version }] } },
  };
  const upstream = { state: "ok", path: "records/upstream.json", data: { kind: "upstream", source: "src-1", sha256: "a".repeat(64), url: "https://example.invalid/spec.html#old" } };
  const corpus = { texts: new Map([["txt-1", { usable: true, directory: "sources/spec", parts, manifest }]]), records: [upstream], byId: new Map(), files: [], problems: [] } as never;
  const texts = new SourceTexts(corpus);
  return { corpus, texts, view: texts.view("txt-1")! };
}

const first = (corpus: never, words: string) => findPassages(corpus, "src-1", words)[0]!;
const placeOfWords = (corpus: never, words: string) => first(corpus, words).locator?.value;

describe("sections, their anchors, and paragraphs within them", () => {
  const spec = viewOf(convertHtml(SPEC));

  test("a locator names the section number the document states, or its heading, and a paragraph of that section", () => {
    expect(placeOfWords(spec.corpus, "releases it at the end")).toBe("4, para. 2");
    expect(placeOfWords(spec.corpus, "behaves as one at a time")).toBe("4.2, para. 4");
    expect(placeOfWords(spec.corpus, "COMMIT")).toBe("4.2, para. 3");
    expect(placeOfWords(spec.corpus, "sleeps until woken")).toBe("“Waiting”, para. 1");
    // A heading that repeats is told apart by the one above it.
    expect(placeOfWords(spec.corpus, "invented waiter waits")).toBe("“Waiting” > “Example”, para. 1");
    expect(placeOfWords(spec.corpus, "invented limit passes")).toBe("“Timeouts” > “Example”, para. 1");
    // A heading and a caption are in a section and are no paragraph of it.
    expect(placeOfWords(spec.corpus, "Isolation Levels")).toBe("4.2");
    expect(placeOfWords(spec.corpus, "Limits by level")).toBe("“Timeouts” > “Example”");
    // Words before the first heading keep the paragraph counted over the page.
    expect(first(spec.corpus, "describes locks").locator).toEqual({ label: "paragraph", value: "1" });
  });

  test("the anchor is the original's own: on the heading, its wrapper, or a named mark; none is made up", () => {
    expect(sectionsOf(spec.view).map((s) => [s.heading, s.number, s.anchor])).toEqual([
      ["4. Locks", "4", "LOCKS"], ["4.2 Isolation Levels", "4.2", "levels"], ["Waiting", undefined, "waiting"],
      ["Example", undefined, undefined], ["Timeouts", undefined, "timeouts"], ["Example", undefined, undefined],
    ]);
    const found = first(spec.corpus, "behaves as one at a time");
    expect(found.locator).toEqual({ label: "section", value: "4.2, para. 4", anchor: "levels" } as never);
    expect(found.link).toBe("https://example.invalid/spec.html#levels");
    // The anchor is written in the part file and read back.
    const part = convertHtml(SPEC).parts.flatMap((p) => p.blocks).filter((b) => b.anchor);
    expect(parseBlocks(serializePart({}, part).split("---\n").at(-1)!).blocks.map((b) => b.anchor)).toEqual(["LOCKS", "levels", "waiting", "timeouts"]);
    // Rules version 2 writes no anchor, so that it gives the bytes it gave.
    expect(convertHtml(SPEC, "2").parts.flatMap((p) => p.blocks).filter((b) => b.anchor)).toEqual([]);
    // A wrapper with words before the heading is not the heading's, and a repeated name opens the first place only.
    const other = convertHtml('<main><div id="all"><p>Words.</p><h2>One</h2></div><h2 id="dup">Two</h2><h2 id="dup">Three</h2><p>Body.</p></main>');
    expect(other.parts.flatMap((p) => p.blocks).filter((b) => b.role === "heading").map((b) => b.anchor)).toEqual([undefined, "dup", undefined]);
    // A link beside a heading counts only where it opens the heading, its wrapper, or the element just before it.
    const linked = convertHtml('<main><p id="top">Words.</p><p>More.</p><h2>One <a href="#top">¶</a></h2><p>x</p><h2>Two <a href="#far">¶</a></h2><p id="far">y</p>'
      + '<span id="three"></span><h2>Three <a href="#three">¶</a></h2><p id="four">z</p><h2>Four <a href="#four">¶</a></h2>'
      + '<section id="five"><span></span><h2>Five <a href="#five">¶</a></h2></section></main>');
    expect(linked.parts.flatMap((p) => p.blocks).filter((b) => b.role === "heading").map((b) => b.anchor)).toEqual([undefined, undefined, "three", "four", "five"]);
  });

  test("a quantity, a year or a version at the start of a heading is not taken for a section number", () => {
    const numbers = (headings: string[]) => sectionsOf(viewOf(convertHtml(`<main>${headings.map((h) => `<h2>${h}</h2><p>x</p>`).join("")}</main>`)).view).map((s) => s.number);
    expect(numbers(["16.1 Changes", "2024. A year in locks", "3 Ways to wait", "A. N. Author", "Version 2.0 notes"])).toEqual([undefined, undefined, undefined, undefined, undefined]);
    // Bare numbers do not vouch for each other: a heading of the chain has to set one off or mark it.
    expect(numbers(["16 Released", "16.1 Changes"])).toEqual([undefined, undefined]);
    expect(numbers(["3 Locks", "3.1 Holders", "3.2 Waiters"])).toEqual([undefined, undefined, undefined]);
    expect(numbers(["3. Locks", "3.1 Holders", "3.2 Waiters"])).toEqual(["3", "3.1", "3.2"]);
    expect(numbers(["3 Locks", "3.1. Holders", "3.2 Waiters", "16 Released"])).toEqual(["3", "3.1", "3.2", undefined]);
    expect(numbers(["1.1. First", "E.1. Release notes", "§ 7 Timeouts", "Section 8: Limits"])).toEqual(["1.1", "E.1", "7", "8"]);
  });

  test("a section that nothing tells apart is given no name", () => {
    const made = viewOf(convertHtml("<main><h2>Notes</h2><p>One invented thing.</p><h2>Notes</h2><p>Another invented thing.</p></main>"));
    expect(first(made.corpus, "Another invented").locator).toEqual({ label: "paragraph", value: "2" });
  });

  test("tabs that repeat their headings are told apart by each heading's own anchor", () => {
    // Each tab panel starts with the same headings; the first copy keeps the heading's own id, the others take their panel's.
    const panel = (id: string, who: string) => `<div class="tab-pane" role="tabpanel" id="${id}"><h3 id="databases">Databases</h3>`
      + `<table><tr><th>Database</th><th>Share</th></tr><tr><td>Invented SQL</td><td>${who}</td></tr></table><h4>Notes</h4><p>Asked of ${who}.</p></div>`;
    const page = `<main><h2>Results</h2><ul role="tablist"><li><a role="tab" href="#all">All</a></li><li><a role="tab" href="#pro">Pro</a></li></ul>`
      + `<div class="tab-content">${panel("all", "everyone")}${panel("pro", "professionals")}</div><h2>Method</h2><p>Invented method.</p></main>`;
    const made = viewOf(convertHtml(page));
    expect(sectionsOf(made.view).map((s) => [s.heading, s.anchor])).toEqual([
      ["Results", undefined], ["Databases", "databases"], ["Notes", undefined], ["Databases", "pro"], ["Notes", undefined], ["Method", undefined],
    ]);
    const row = first(made.corpus, "Invented SQL professionals");
    expect(row.locator).toEqual({ label: "section", value: "#pro > “Databases”, para. 1", anchor: "pro" } as never);
    expect(row.link).toBe("https://example.invalid/spec.html#pro");
    expect(placeOfWords(made.corpus, "Invented SQL everyone")).toBe("#databases > “Databases”, para. 1");
    // A heading under the repeated one is named from the anchor above it.
    expect(placeOfWords(made.corpus, "Asked of professionals")).toBe("#pro > “Databases” > “Notes”, para. 1");
    // Where a heading names its place already, nothing changes.
    expect(placeOfWords(made.corpus, "Invented method")).toBe("“Method”, para. 1");
    // The form is read back, checked against the sections, and printed.
    expect(readPlaces("#pro > “Databases” > “Notes”, para. 1")).toEqual([{ anchor: "pro", headings: ["Databases", "Notes"], paragraphs: [1] }]);
    expect(printedPlaces("#pro > “Databases”, para. 1")).toBe("“Databases” (#pro), para. 1");
    expect(printedPlaces("#pro > “Databases” > “Notes”")).toBe("“Notes” under “Databases” (#pro)");
    const judged = (value: string) => judgeLocator(made.texts, { id: "src-1" }, { label: "section", value }).outcome;
    expect(judged("#pro > “Databases” > “Notes”, para. 1")).toBe("pass");
    expect(judged("#pro > “Databases”, para. 2")).toBe("fail");
    expect(judged("#nowhere > “Databases”")).toBe("fail");
    // A page with no anchors keeps today's paragraph.
    const bare = viewOf(convertHtml(page.replace(/ id="[^"]*"/g, "")));
    expect(first(bare.corpus, "Invented SQL professionals").locator).toEqual({ label: "paragraph", value: "5" });
  });

  test("Markdown is located by section; text converted under rules version 2, and other formats, keep their paragraph", () => {
    const markdown = "# Invented Guide\n\nIntro.\n\n## Setup\n\nFirst step.\n\n```\nrun --now\n```\n";
    expect(placeOfWords(viewOf(convertMarkdown(markdown), "text/markdown").corpus, "run --now")).toBe("“Setup”, para. 2");
    for (const [mediaType, version] of [["text/html", "2"], ["application/epub+zip", "3"]] as const) {
      const made = viewOf(convertHtml(SPEC, version), mediaType, version);
      expect(first(made.corpus, "releases it at the end").locator?.label).toBe("paragraph");
    }
  });
});

describe("passage search", () => {
  const spec = viewOf(convertHtml(SPEC));

  test("finds headings and every other kind of block, whatever the case and on part of a word", () => {
    for (const [words, locator] of [
      ["isolation lev", "4.2"], ["WEAKEST", "4.2, para. 2"], ["set level", "4.2, para. 3"], 
      ["limits BY", "“Timeouts” > “Example”"], ["ictest", "4.2, para. 4"], ["Strict 30", "“Timeouts” > “Example”, para. 2"],
    ] as const) {
      const found = first(spec.corpus, words);
      expect([words, found.match, found.locator?.value]).toEqual([words, "loose", locator]);
      expect(found.address).toMatch(/^txt-1\//);
    }
    // A match on part of a word is given as the whole words, so that no capture cuts one.
    expect(first(spec.corpus, "ictest").exact).toBe("strictest");
    expect(first(spec.corpus, "footnoted REMARK").address).toContain(":notes:");
    // Places holding the words as given come first.
    expect(findPassages(spec.corpus, "src-1", "strict").map((f) => [f.exact, f.match])).toEqual([
      ["strict", "exact"], ["strict", "exact"], ["strictest", "loose"], ["strictness", "loose"],
    ]);
    // The rest of the site is never searched.
    expect(findPassages(spec.corpus, "src-1", "waiting list")).toEqual([]);
    expect(findPassages(spec.corpus, "src-1", "  ")).toEqual([]);
  });
});

describe("checking and printing a section locator", () => {
  const spec = viewOf(convertHtml(SPEC));
  const judged = (value: string, label = "section") => {
    const verdict = judgeLocator(spec.texts, { id: "src-1" }, { label, value });
    return verdict.reason ? `${verdict.outcome} ${verdict.reason}` : verdict.outcome;
  };

  test("locator.extent finds the section and its paragraphs, as written or as typed", () => {
    for (const value of ["4.2, para. 4", "4.2", "§ 4.2, paras. 1-3", "“Waiting”, para. 1", "waiting", "Isolation Levels", "“Timeouts” > “Example”, para. 2", "4, para. 2; 4.2, para. 1"]) {
      expect([value, judged(value)]).toEqual([value, "pass"]);
    }
    for (const value of ["4.3", "4.2, para. 5", "“Deadlocks”", "“Waiting” > “Timeouts”"]) expect([value, judged(value)]).toEqual([value, "fail section_not_found"]);
    for (const value of ["4-4.2", "4ff."]) expect([value, judged(value)]).toEqual([value, "unverifiable unparsable_locator"]);
    // The old form still compares with the paragraphs counted over the page.
    expect(judged("3", "paragraph")).toBe("pass");
    expect(judged("99", "paragraph")).toBe("fail outside_page_map");
    // A number cannot be looked for where no heading is numbered.
    const unnumbered = viewOf(convertHtml("<main><h2>Waiting</h2><p>x</p></main>"));
    expect(judgeLocator(unnumbered.texts, { id: "src-1" }, { label: "section", value: "4.2" }).reason).toBe("no_extent");
    expect(citedPlaces({ label: "section", value: "4", end: "5" })).toBeUndefined();
  });

  test("the stored form reads back, joins several passages, and prints as the place", () => {
    expect(readPlaces("“A, para. 2; of ‘it’” > “B”, paras. 2-3; 4.1")).toEqual([{ headings: ["A, para. 2; of ‘it’", "B"], paragraphs: [2, 3] }, { number: "4.1" }]);
    expect(readPlaces(`${"“a” > ".repeat(40)}x`)).toBeUndefined();
    expect(joinPlaces(["4.2, para. 2", "4.2, para. 3", "4.2, para. 5", "“Waiting”, para. 1"])).toBe("4.2, paras. 2-3, 5; “Waiting”, para. 1");
    expect(printedPlaces("4.2, para. 3")).toBe("§ 4.2, para. 3");
    expect(printedPlaces("“Waiting” > “Example”, paras. 1-2")).toBe("“Example” under “Waiting,” paras. 1–2");
    // A bare number, and any value in another form, is left to the citation style.
    for (const value of ["4.2", "IV", "chapter two"]) expect(printedPlaces(value)).toBeUndefined();
  });

  test("a built citation prints the place with no term of the style's before it", () => {
    const source = { kind: "source", id: "src-1", citation_key: "spec", type: "webpage", title: { value: "Invented Locks" }, bib: [{ name: "URL", value: "https://example.invalid/spec" }] };
    const corpus = { byId: new Map([["src-1", { data: source }]]), records: [{ data: source }] } as never;
    const cite = (locator: string) => formatCitations(corpus, [{ note: 1, items: [{ key: "spec", label: "section", locator }] }]).citations[0]!;
    expect(cite("4.2, para. 3")).toContain("§ 4.2, para. 3, https://example.invalid/spec.");
    expect(cite("“Isolation levels”, para. 2")).toContain("“Isolation levels,” para. 2, https://example.invalid/spec.");
    expect(cite("“Isolation levels”")).toContain("“Isolation levels,” https://example.invalid/spec.");
    expect(cite("4.2")).toContain("sec. 4.2");
    for (const value of ["4.2, para. 3", "“Isolation levels”, para. 2"]) expect(cite(value)).not.toContain("sec.");
  });
});

describe("through the command line", () => {
  test("find, capture a range in one step, cite it, check it, and build a report that links the place", () => {
    const book = new Book();
    const source = book.source("spec");
    const file = book.file("spec.html", SPEC);
    expect(book.run("source", "capture", file, "--source", source, ...AUTHOR, ...ACQUIRED).code).toBeLessThan(2);
    expect(book.run("source", "convert", file, "--source", source, ...AUTHOR, ...ACQUIRED).code).toBeLessThan(2);
    const upstream = book.files().find((f) => f.startsWith("records/upstreams/"))!;
    const record = JSON.parse(book.read(upstream));
    book.write(upstream, JSON.stringify({ ...record, url: "https://example.invalid/spec.html" }));
    book.run("fmt");

    const find = (words: string) => book.json("passage", "find", "--source", source, words).json.found[0];
    const [from, to] = [find("three LEVELS"), find("one at a time")];
    expect(book.run("passage", "find", "--source", source, "three LEVELS").out).toContain("section 4.2, para. 1\n  opens at: https://example.invalid/spec.html#levels");
    const backwards = book.run("passage", "capture", "--address", to.address, "--to", from.address, ...AUTHOR);
    expect([backwards.code, backwards.err.includes("ends before it starts")]).toEqual([5, true]);
    const made = book.json("passage", "capture", "--address", from.address, "--to", to.address, ...AUTHOR);
    expect(made.code).toBe(0);
    expect(made.json.locator).toEqual({ label: "section", value: "4.2, paras. 1-4", anchor: "levels" });
    expect(made.json.exact).toStartWith("Three levels");
    expect(made.json.exact).toEndWith("one at a time");
    const passage = made.json.passage as string;

    book.add("citation", { passage, sentence: { text: "The levels are three." } });
    const report = book.check();
    expect(verdicts(report, "quote.page")).toEqual(["pass"]);
    expect(verdicts(report, "locator.extent")).toEqual(["pass"]);
    expect(of(report, "record.valid").filter((r) => r.open)).toEqual([]);

    // A typed locator that names another section is a finding, which blocks nothing.
    book.add("citation", { key: "spec", quotation: "A waiter sleeps until woken", locator: { label: "section", value: "4.2, para. 1" }, sentence: { text: "A waiter sleeps." } });
    expect(verdicts(book.check(), "quote.page")).toEqual(["fail wrong_page", "pass"]);
  });

  test("several passages of one section are one locator, and verification.md links it", () => {
    const spec = viewOf(convertHtml(SPEC));
    const source = { kind: "source", id: "src-1", citation_key: "spec", type: "webpage", title: { value: "Invented Locks" } };
    const passages = ["releases it at the end", "A lock has one holder"].map((words, i) => {
      const found = first(spec.corpus, words);
      const anchor = spec.view.address("main", spec.view.streams.main.text.indexOf(found.exact), spec.view.streams.main.text.indexOf(found.exact) + found.exact.length);
      return [`psg-${i}`, { data: { kind: "passage", source: "src-1", text: "txt-1", anchor, quote: { exact: found.exact }, locator: found.locator } }] as const;
    });
    const corpus = { ...(spec.corpus as object), byId: new Map<string, unknown>([["src-1", { data: source }], ...passages]), records: [{ data: source }, ...(spec.corpus as { records: unknown[] }).records] } as never;
    const made = render(corpus, new SourceTexts(corpus), { id: "q", cites: "spec", passages: [{ passage: "psg-1" }, { passage: "psg-0" }] });
    expect([made.label, made.locator, made.links]).toEqual(["section", "4, paras. 1-2", ["https://example.invalid/spec.html#LOCKS"]]);
  });
});
