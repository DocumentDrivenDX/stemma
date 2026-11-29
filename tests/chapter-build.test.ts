// `build draft` and `build camera-ready` as far as the Typst source and the
// build's own checks (CONTRACT-002 F, CONTRACT-006 G, "Building chapter
// files"). Nothing is typeset here: chapter-build-cli.test.ts runs Typst. All
// text is invented.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  annotate, buildBody, citeFormatResults, leftOutResults, manuscriptOf,placementResults, planAnnotation, renderReport, runChecks, uncommittedResults,
  unconvertedResults, NO_STORE, WITHHELD_VALUE, figuresOf, SourceViews,
} from "@stemma/core";
import { type Book, buildBook, citationStyle, TypesettingFailed, TypstUnavailable, WATERMARK } from "@stemma/publish";
import { typstFailure } from "../packages/cli/src/chapter-build.ts";
import { treeState } from "@stemma/workspace";
import { bookCorpus, CHAPTER_ONE, chapterRecord, FIRST, SECOND } from "./chapter-book.ts";
import { temporary } from "./helpers.ts";
import { AT, source } from "./source-view-fixture.ts";

/** The figures as a build places them where no image record names a file. */
const unrecorded = (corpus: Parameters<typeof figuresOf>[0]) => figuresOf(corpus).map((figure) => ({ figure, reason: "no_image_record" as const, why: "no record" }));
const LITERAL = /"(?:[^"\\\n]|\\.)*"/g;
/** The Typst source with every string literal emptied: what Typst reads as markup and code. */
const code = (typ: string): string => typ.split("\n").filter((line) => !line.startsWith("//")).join("\n").replace(LITERAL, '""');
/** The string literals, as the words Typst shows or is given. */
const words = (typ: string): string => [...typ.matchAll(LITERAL)].map((m) => m[0].slice(1, -1).replace(/\\(.)/g, "$1")).join("");

const one = (chapter: string, change: Parameters<typeof bookCorpus>[0] = {}): Book => buildBook(bookCorpus({ chapters: { [FIRST]: chapter }, ...change }), "camera-ready");
const body = (book: Book): string => book.typ.slice(book.typ.indexOf("\n\n"));
/** Where the footnotes stand and the words they hold, in the order set. */
const footnotes = (book: Book): { n: number; words: string }[] => [...body(book).matchAll(/#stemma-footnote\((\d+), \[(.*?)\]\);(?=#|$|\n)/gm)]
  .map((m) => ({ n: Number(m[1]), words: words(m[2]!) }));

describe("what the book holds", () => {
  const corpus = bookCorpus();
  const book = buildBook(corpus, "draft");

  test("every word of both chapters reaches the PDF source, in order", () => {
    const shown = words(body(book));
    const wanted = ["The Reef", "old", "very ", "old", "indeed", "A second line follows the break", "A footnote stands here.", "See ", "which disagrees",
      "An endnote stands there.", "Two works agree", "A quoted paragraph.", "שלום", "A greeting.", "First item", "Second item", "A bullet",
      "with a second paragraph", "A map of the invented reef", "The reef from above.", "Place", "Depth", "North", "3", "Depths at two places.",
      "See Figure ", " and Table ", " on page ", "Notes", "The endnote cites ", "The Lagoon", "| a table | takeover kept |", "Another reading is possible.",
      "Possibly.", "Bibliography"];
    let from = 0;
    for (const piece of wanted) {
      const at = shown.indexOf(piece, from);
      expect([piece, at >= 0]).toEqual([piece, true]);
      from = at;
    }
  });

  test("emphasis, lists, quotations, tables, spans and breaks keep their form", () => {
    for (const made of [
      '#emph[#"old";];', "#strong[", "#linebreak();", "#stemma-quote[\n#set text(lang: \"ar\", dir: rtl)", '#text(lang: "he", dir: rtl)[#"שלום";];#"\u200e";',
      "#enum(tight: true, start: 1, numbering: \"1.\", ", "#list(", "#table(columns: 2, align: (left, right,),", "table.header(repeat: false, ",
      '#stemma-unconverted("| a table | takeover kept |");',
    ]) expect([made, book.typ.includes(made)]).toEqual([made, true]);
  });

  test("footnotes and endnotes are each numbered through the book, and where both stand an endnote's number is bracketed", () => {
    expect(footnotes(book).map((f) => f.n)).toEqual([1, 2, 3, 4]);
    expect(body(book).match(/#super\[#"\[\d\]";\];/g)).toEqual(['#super[#"[1]";];', '#super[#"[2]";];']);
    // Each chapter's endnotes follow it.
    expect(body(book).indexOf('#stemma-endnote("[1]")')).toBeLessThan(body(book).indexOf('#"The Lagoon"'));
    expect(body(book).indexOf('#stemma-endnote("[2]")')).toBeGreaterThan(body(book).indexOf('#"The Lagoon"'));
    expect(book.counts).toMatchObject({ chapters: 2, footnotes: 4, endnotes: 2, converted_citations: 3, bibliography_entries: 2 });
    expect(book.notes.join("\n")).toContain("An endnote's number stands in square brackets");
  });

  test("endnotes alone are numbered plainly", () => {
    const made = one("# A\n\nText.[^en-a]\n\n[^en-a]: Said.\n");
    expect(made.typ).toContain('#stemma-endnote("1.")');
    expect(made.typ).toContain('#super[#"1";];');
  });

  test("cross-references name the figure's and table's numbers and a heading's page", () => {
    expect(body(book)).toMatch(/#link\(label\("anchor-\d"\)\)\[#"1";\];/);
    expect(body(book)).toContain('stemma-page(locate(label("anchor-1")))');
    expect(body(book)).toContain('#heading(level: 1)[#"The Reef";] #label("anchor-1");');
  });

  test("a figure is a labelled box with its caption, and is reported", () => {
    expect(words(book.typ)).toContain("Figure 1 is not in this PDF: its image was not placed.");
    expect(book.figures).toEqual([expect.objectContaining({ chapter: FIRST, id: "fig-map" })]);
    expect(placementResults(unrecorded(corpus))[0]).toMatchObject({ check: "image.placement", outcome: "fail", reason_code: "no_image_record", open: true });
  });

  test("what it cannot do is said: index entries, unconverted content, the citation style", () => {
    const notes = book.notes.join("\n");
    expect(notes).toContain("made from the 1 index entry marked in the chapters");
    expect(notes).toContain("no contents or running heads");
    expect(notes).toContain(`manuscript/${SECOND}.md, line 3`);
    expect(notes).toContain("3 citations stand in the running text, where an author-date manuscript gives author and year. This PDF has no author-date form");
    expect(notes).toContain("It is unverified");
  });

  test("only a draft carries the watermark, and the same files give the same bytes", () => {
    expect(book.typ).toContain(WATERMARK);
    expect(buildBook(corpus, "camera-ready").typ).not.toContain(WATERMARK);
    expect(buildBook(bookCorpus(), "draft").typ).toBe(book.typ);
  });

  test("chapters follow matter and order, and a chapter file with no record comes last and is said", () => {
    const made = buildBook(bookCorpus({
      chapters: { [FIRST]: "# Later\n", [SECOND]: "# Preface\n" },
      records: [],
    }), "draft");
    expect(words(made.typ).indexOf("Later")).toBeLessThan(words(made.typ).indexOf("Preface"));
    const loose = bookCorpus({ chapters: { [FIRST]: "# One\n" }, records: [chapterRecord("chp-cccccccccccc", 0, { matter: "front" })] });
    loose.manuscript.push({ path: "manuscript/chp-cccccccccccc.md", bytes: new TextEncoder().encode("# Front\n") }, { path: "manuscript/chp-dddddddddddd.md", bytes: new TextEncoder().encode("# Loose\n") });
    const ordered = buildBook(loose, "draft");
    const at = ["Front", "One", "Loose"].map((t) => words(ordered.typ).indexOf(t));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(ordered.notes.join("\n")).toContain("chp-dddddddddddd.md has no chapter record");
  });
});

describe("nothing from a chapter or a record is read as Typst", () => {
  // Each would run or change the layout if it reached Typst as markup.
  const hostile = '#panic("zzz") $zzz$ @zzz <zzz> /* zzz */ // zzz = zzz - zzz *zzz* _zzz_ `zzz ]; #read("zzz")';
  const escaped = hostile.replace(/[\\`*_[\]<>{}@]/g, "\\$&").replace(/<(?=\/)/g, "\\<");
  const attribute = hostile.replace(/[\\"]/g, "\\$&");
  const chapter = [
    `# ${escaped}`, "",
    `${escaped}[@volume1850 page="${attribute}" prefix="${attribute}" suffix="${attribute}"] and [@nobody page="${attribute}"].[^a]`, "",
    `[^a]: ${escaped}`, "",
    `> ${escaped}`, "",
    `- [${escaped}]{lang="${attribute}"}`, "",
    `::: figure {#fig-a sha256="${"c".repeat(64)}" media="image/png" alt="${attribute}"}`, escaped, ":::", "",
    "::: table {#tbl-a}", `| ${escaped.replace(/\|/g, "\\|")} |`, "|---|", ":::", "",
    '::: unconverted {id="itm-aaaaaaaaaaaa"}', hostile, ":::", "",
    '[](#zzz$[]){.ref form="page"}', "",
  ].join("\n");

  test("chapter text, attributes, record values and an unknown key stay inside string literals", () => {
    const corpus = bookCorpus({
      chapters: { [FIRST]: chapter },
      records: [source("src-hostile000001", "hostile1850", { title: { value: hostile } })],
      settings: { bibliography_include: ["src-hostile000001"], citation_style: hostile, trim_size: "6x9in" },
    });
    expect(manuscriptOf(corpus).problems).toEqual([]);
    const made = buildBook(corpus, "draft");
    expect(code(made.typ)).not.toContain("zzz");
    expect(code(made.typ)).not.toMatch(/panic|read\(/);
    expect(words(made.typ)).toContain('#panic("zzz") $zzz$ @zzz <zzz>');
    // The processor sets a record's straight quotation marks as curly ones, as in every citation.
    expect(words(made.typ)).toContain("#panic(“zzz”)");
  });

  test("an asterisk a record holds is printed, never read as italics", () => {
    const made = one("# A\n\nText.[@starred]\n", { records: [source("src-starred000001", "starred", { title: { value: "The *marked* reef" } })] });
    expect(words(made.typ)).toContain("*");
    expect(words(made.typ).toLowerCase()).toContain("*marked* reef");
  });

  test("a control character is escaped", () => {
    expect(one("# A\n\nBefore\u0001 0\u0001after.\n").typ).toContain("\\u{1}");
  });

  test("a language tag Typst does not take is left off and said", () => {
    const made = one('# A\n\n[words]{lang="no such tag"}\n');
    expect(made.typ).not.toContain("lang: \"no such");
    expect(words(made.typ)).toContain("words");
    expect(made.notes.join("\n")).toContain('"no such tag"');
  });
});

describe("citations become notes", () => {
  test("a citation in running text is a footnote that follows the punctuation, with no space before its number", () => {
    const made = one('# A\n\nIt is old [@other1850 page="4"]. Next.\n');
    expect(body(made)).toContain('#"It is old";#".";#stemma-footnote(1, [');
    expect(body(made)).toContain(']);#" Next.";');
    expect(footnotes(made)[0]!.words).toContain(", 4.");
  });

  test("clusters side by side share one note, and two markers side by side get a comma", () => {
    const made = one('# A\n\nOld.[@other1850 page="4"] [@volume1850 page="3"][^a]\n\n[^a]: Note.\n');
    expect(made.counts.footnotes).toBe(2);
    expect(made.typ).toContain('#super[#",";];#stemma-footnote(2');
  });

  test("in the writer's note the closing stop is left to the writer's own words", () => {
    const made = one('# A\n\nOld.[^a] New.[^b]\n\n[^a]: See [@other1850 page="4"].\n\n[^b]: [@other1850 page="5"]\n');
    const [first, second] = footnotes(made);
    expect(first!.words.endsWith(", 4.")).toBe(true);
    expect(first!.words).not.toContain("..");
    expect(second!.words.endsWith(", 5.")).toBe(true);
  });

  test("a narrative citation keeps the author in a note made from running text, and not in the writer's own note", () => {
    const authored = source("src-authored00001", "brel2001", { contributions: [{ lid: "a", role: "author", as_printed: { family: "Brel", given: "Karen" } }] });
    const made = one('# A\n\nBrel says so [@brel2001 mode="suppress-author"].[^a]\n\n[^a]: Brel, [@brel2001 page="2" mode="suppress-author"].\n\nAs [@brel2001 mode="author-only"] says.\n', { records: [authored] });
    const [running, written, names] = footnotes(made);
    expect(running!.words).toContain("Karen Brel");
    expect(written!.words).not.toContain("Karen");
    expect(words(made.typ)).toContain("As Brel");
    expect(names!.words).toContain("Brel");
    expect(made.notes.join("\n")).toContain("the author's name included");
  });

  test("an unknown key and an unbound citation are shown marked, with their place, and are cite.format", () => {
    const records = [{ schema: "stemma.record/0", id: "cit-unbound000001", kind: "citation", created: { at: AT, by: { kind: "person", name: "A" } }, intake: "raw", as_found: "(Dune 2010, 7)", sentence: { text: "x", sha256: "0".repeat(64) } }];
    const chapter = '# A\n\nOne.[@nobody page="9" prefix="see"] Two.[@? id="cit-unbound000001"]\n';
    const corpus = bookCorpus({ chapters: { [FIRST]: chapter }, records });
    const made = buildBook(corpus, "draft");
    expect(words(made.typ)).toContain("see [no source for the key nobody], page 9");
    expect(words(made.typ)).toContain("[unbound citation: (Dune 2010, 7)]");
    const results = citeFormatResults(corpus, made.citationProblems);
    expect(results.map((r) => r.reason_code).sort()).toEqual(["no_source", "unbound"]);
    expect(results.find((r) => r.reason_code === "no_source")!.evidence.map((e) => e.value)).toContain(`manuscript/${FIRST}.md, line 3, column 5`);
  });

  test("each unconverted block and each chapter left out is a finding of its own, which a person can dismiss", () => {
    const block = (id: string) => `::: unconverted {id="${id}"}\n| a |\n:::\n`;
    const corpus = bookCorpus({
      chapters: { [FIRST]: `# A\n\n${block("itm-aaaaaaaaaaaa")}\n${block("itm-bbbbbbbbbbbb")}`, [SECOND]: "# Gone\n" },
      records: [chapterRecord(FIRST, 1), chapterRecord(SECOND, 2, { retired: { stamp: { at: AT, by: { kind: "person", name: "Author" } }, reason: "cut" } })],
    });
    const made = buildBook(corpus, "draft");
    const blocks = unconvertedResults(made.unconverted);
    expect(blocks.map((r) => [r.check, r.reason_code, r.open, r.subject, r.evidence[0]!.value])).toEqual([
      ["build.unconverted", "printed_as_written", true, `manuscript/${FIRST}.md`, `manuscript/${FIRST}.md, line 3`],
      ["build.unconverted", "printed_as_written", true, `manuscript/${FIRST}.md`, `manuscript/${FIRST}.md, line 7`],
    ]);
    expect(new Set(blocks.map((r) => r.finding_key)).size).toBe(2);
    const gone = leftOutResults(made.leftOut);
    expect(gone).toMatchObject([{ check: "build.chapter_left_out", reason_code: "record_retired", subject: `manuscript/${SECOND}.md`, open: true }]);
    const note = planAnnotation(corpus, gone, { finding: gone[0]!.finding_key, effect: "dismiss", reason: "cut", actor: { kind: "person", name: "A" }, now: new Date(AT), token: () => "annotation0003" });
    expect(note.path).toContain("annotations");
  });

  test("a footnote whose full citation stands later, in an endnote, is said in the build notes", () => {
    const ahead = /a reader of the footnote has not yet seen the full citation/;
    const early = one('# A\n\nFirst.[^en-x] Second[@volume1850 page="3"].\n\n[^en-x]: See [@volume1850 page="1"].\n');
    expect(early.notes.join("\n")).toMatch(ahead);
    expect(early.notes.join("\n")).toContain(`manuscript/${FIRST}.md: volume1850`);
    const late = one('# A\n\nFirst[@volume1850 page="3"]. Second.[^en-x]\n\n[^en-x]: See [@volume1850 page="1"].\n');
    expect(late.notes.join("\n")).not.toMatch(ahead);
    // An endnote of an earlier chapter is printed before the footnote, so nothing is ahead of the reader.
    const across = buildBook(bookCorpus({ chapters: { [FIRST]: '# A\n\nFirst.[^en-x]\n\n[^en-x]: See [@volume1850 page="1"].\n', [SECOND]: '# B\n\nSecond[@volume1850 page="3"].\n' } }), "draft");
    expect(across.notes.join("\n")).not.toMatch(ahead);
  });

  test("what Typst cannot typeset has its own error, apart from a Typst that is not there", () => {
    const failure = (error: unknown, after: string) => typstFailure(error, after, bookCorpus(), NO_STORE);
    expect(failure(new TypesettingFailed("Typst could not typeset it"), "Nothing was built.")).toMatchObject({ exit: 70, code: "typesetting_failed" });
    expect(failure(new TypstUnavailable("no download"), "Nothing was built.")).toMatchObject({ exit: 4, code: "typst_unavailable" });
    expect(failure(new TypesettingFailed("assertion failed: note_numbering_mismatch at note 2"), "")).toMatchObject({ exit: 70, code: "note_numbering_mismatch" });
    expect(failure(new Error("other"), "")).toBeUndefined();
  });

  test("what Typst quotes from a line that holds a restricted value is not passed on", () => {
    // An invented position.
    const geometry = { type: "Point", positions: [{ lat: "-12.345678", lon: "98.765432" }] };
    const store = { present: true, unreadable: [], entries: [{ location_id: "loc-invented00001", geometry, strings: [], earlier: [] }] };
    for (const code of ["", "note_numbering_mismatch "]) {
      const said = typstFailure(new TypesettingFailed(`Typst could not typeset book.typ: error: ${code}unknown\n 3 │ #"At -12.345678, 98.765432.";`), "", bookCorpus(), store)!;
      expect(said.message).not.toMatch(/12\.34|98\.76/);
      expect(said.message).toContain(WITHHELD_VALUE);
    }
    expect(typstFailure(new TypesettingFailed("error: unknown variable"), "", bookCorpus(), store)!.message).toContain("unknown variable");
  });

  test("a build with nothing to report passes cite.format", () => {
    const corpus = bookCorpus();
    expect(citeFormatResults(corpus, buildBook(corpus, "draft").citationProblems).map((r) => r.outcome)).toEqual(["pass"]);
  });
});

describe("a note's quotation comes from the passage its citation's record names (FR-91)", () => {
  test("it is copied into the note before the citation", () => {
    const made = one('# A\n\nSo it is.[@volume1850 page="2" id="cit-onepage00001"]\n');
    expect(footnotes(made)[0]!.words.startsWith("“nothing more is known.” ")).toBe(true);
    expect(made.counts.generated_quotations).toBe(1);
  });

  test("a wider cited place that holds the whole passage gets it too, as the browser highlights it", () => {
    const corpus = bookCorpus({ chapters: { [FIRST]: '# A\n\nSo it is.[@volume1850 page="1-3" id="cit-onepage00001"]\n' } });
    const made = buildBook(corpus, "draft");
    expect([made.counts.generated_quotations, made.citationProblems]).toEqual([1, []]);
    expect(footnotes(made)[0]!.words.startsWith("“nothing more is known.” ")).toBe(true);
    const cited = { id: "cit-onepage00001", record: "cit-onepage00001", key: "volume1850", quoted: [], locator: { label: "page", value: "1-3" } };
    expect(new SourceViews(corpus).chapterCitation(cited).state).toBe("highlighted");
  });

  test("it is not repeated where the writer's note already quotes the words", () => {
    const made = one('# A\n\nSo it is.[^a]\n\n[^a]: "Nothing" aside: ["nothing more is known"]{.quote}.[@volume1850 page="2" id="cit-onepage00001"]\n');
    expect(made.counts.generated_quotations).toBe(0);
    expect(made.notes.join("\n")).toContain("already quotes the same words");
  });

  test("where the chapter cites another place, no quotation is made up and the build says so", () => {
    const corpus = bookCorpus({ chapters: { [FIRST]: '# A\n\nSo it is.[@volume1850 page="3" id="cit-onepage00001"]\n' } });
    const made = buildBook(corpus, "draft");
    expect(words(made.typ)).not.toContain("nothing more is known");
    expect(citeFormatResults(corpus, made.citationProblems)[0]).toMatchObject({ reason_code: "quotation_not_generated", outcome: "fail", subject: "cit-onepage00001" });
  });

  test("a marked quotation with no quotation marks is printed as written, and said", () => {
    const made = one('# A\n\nIt says [nothing more]{.quote}.[@volume1850 page="2"]\n');
    expect(words(made.typ)).toContain("It says nothing more.");
    expect(made.notes.join("\n")).toContain("1 marked quotation has no quotation marks");
  });
});

describe("the citation style", () => {
  test("is the pinned one when absent or named, and any other is said and not applied", () => {
    expect(citationStyle(undefined).stated).toBeUndefined();
    expect(citationStyle("chicago-notes-bibliography").stated).toBeUndefined();
    const other = citationStyle("chicago-author-date");
    expect(other).toMatchObject({ id: "chicago-notes-bibliography", placement: "notes", stated: "chicago-author-date" });
    expect(other.words).toContain("which this version does not have");
  });
});

describe("a build's report", () => {
  const corpus = bookCorpus({ chapters: { [FIRST]: CHAPTER_ONE } });
  const checked = runChecks(corpus, {}).body;
  const book = buildBook(corpus, "camera-ready");
  const added = [...citeFormatResults(corpus, book.citationProblems), ...placementResults(unrecorded(corpus)), ...uncommittedResults({ available: true, commit: "a".repeat(40), changed: ["notes.md"] })];
  const made = buildBody(corpus, checked, "camera-ready", added, { citation_style: { id: book.style.id, placement: "notes" }, style_status: "unverified", notes: book.notes });

  test("holds every check with the build's own, under one label", () => {
    expect(made.mode).toBe("camera-ready");
    expect(made.label).toBe("open_findings");
    expect(made.results.filter((r) => r.check === "build.uncommitted")[0]).toMatchObject({ outcome: "fail", reason_code: "uncommitted_changes", open: true });
    expect(made.summary.open).toBe(made.results.filter((r) => r.open).length);
    expect(renderReport(made)).toContain("About this PDF");
  });

  test("uncommitted changes can be explained and never dismissed", () => {
    const finding = made.results.find((r) => r.check === "build.uncommitted")!;
    const note = planAnnotation(corpus, made.results, { finding: finding.finding_key, effect: "explain", reason: "meant", actor: { kind: "person", name: "A" }, now: new Date(AT), token: () => "annotation0001" });
    expect(() => planAnnotation(corpus, made.results, { finding: finding.finding_key, effect: "dismiss", reason: "meant", actor: { kind: "person", name: "A" }, now: new Date(AT), token: () => "annotation0002" })).toThrow();
    expect(annotate(corpus, [finding])[0]!.open).toBe(true);
    expect(note.path).toContain("annotations");
  });
});

describe("what git holds", () => {
  const git = (root: string, ...args: string[]) => spawnSync("git", ["-C", root, "-c", "user.name=A", "-c", "user.email=a@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });

  test("no repository and no commit, then a clean tree, then a change, are told apart", () => {
    const root = temporary();
    writeFileSync(join(root, "a.md"), "one\n");
    expect(treeState(root)).toEqual({ available: true, changed: [] });
    expect(uncommittedResults(treeState(root))[0]).toMatchObject({ reason_code: "no_commit" });
    git(root, "init", "-q");
    expect(treeState(root)).toEqual({ available: true, changed: ["a.md"] });
    git(root, "add", "a.md");
    git(root, "commit", "-qm", "one");
    const clean = treeState(root);
    expect(clean.changed).toEqual([]);
    expect(uncommittedResults(clean)[0]).toMatchObject({ outcome: "pass" });
    writeFileSync(join(root, "a.md"), "two\n");
    writeFileSync(join(root, "b.md"), "new\n");
    expect(treeState(root).changed).toEqual(["a.md", "b.md"]);
    expect(uncommittedResults({ available: false, changed: [] })[0]).toMatchObject({ outcome: "unverifiable", reason_code: "git_unavailable" });
  });
});
