// US-117 through takeover and `check`: PDF manuscripts built here from invented
// text. No PDF that a real program saved is tested. What needs many runs of the
// command is in pdf-takeover-cli.test.ts.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { readPdfFacts } from "../packages/extract/src/pdf-facts.ts";
import { PDF_COVERAGE, planTakeover, readPdfManuscript } from "../packages/intake/src/index.ts";
import { randomToken, readProject, withWriteLock, writeStaged } from "../packages/workspace/src/index.ts";
import { heading, indented, placed, run, small, spaced, type Spec, up } from "./pdf-layout-pages.ts";
import { CHAPTER, command, type Pages, pdf, project, tree } from "./pdf-takeover-fixture.ts";
import type { PdfOptions } from "./pdf.ts";

/** The coordinator over a PDF's reading, without the command line, written into a new project. */
async function takeOver(pages: Pages, more: Partial<PdfOptions> = {}, library?: string) {
  const made = project();
  const bytes = pdf(pages, more);
  const reading = await readPdfManuscript((given) => readPdfFacts(given.slice(), { ...PDF_MANUSCRIPT_LIMITS }), { name: "chapter.pdf", bytes });
  const plan = planTakeover({
    content: readProject(made.root), file: { name: "chapter.pdf", bytes }, pdf: reading,
    libraries: library ? [{ name: "lib.bib", bytes: new TextEncoder().encode(library), format: "biblatex" }] : [],
    actor: { kind: "software", name: "stemma takeover" }, now: new Date("2026-11-28T00:00:00Z"), token: randomToken, version: "test",
  });
  if (plan.status !== "imported") throw new Error(`not imported: ${plan.status}`);
  withWriteLock(made.root, () => writeStaged(made.root, plan.files, new Map(
    plan.files.some((f) => f.path === "stemma.json") ? [["stemma.json", readFileSync(join(made.root, "stemma.json"))]] : [])));
  return { ...made, report: plan.report.body };
}

describe("takeover of a PDF chapter through the command", () => {
  test("US-117-AC1, AC8, and AC9: records, copy, places, report, and an unchanged original", () => {
    const { root, file, records, chapter, problems, items } = project();
    const path = file("weirs.pdf", pdf(CHAPTER, { notes: [{ page: 0, subtype: "Text", contents: "Is that right?", author: "R. Reader" }], attachment: "extra.txt" }));
    const digest = () => createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = digest();
    const done = command(root, "takeover", path);
    expect([done.code, done.err]).toEqual([1, ""]);
    expect(digest()).toBe(before);

    expect(chapter()).toContain("# The Weirs of an Invented River");
    expect(chapter()).toMatch(/\[@adair2017 id="cit-[a-z0-9]+" page="12"\]/);
    expect(chapter()).toMatch(/one keeper\.\[\^p1-1\]\]\{\.claim [^}]*\} \[Others doubt it/);
    expect(chapter()).toMatch(/\[\^p1-1\]: \[See the keeper's book \[@corso1999 /);
    expect(chapter()).not.toContain("References");
    expect(problems()).toEqual([]);

    const [batch] = records("imports");
    expect([batch!.format, batch!.codec.name, batch!.original_name, batch!.original_sha256]).toEqual(["pdf", "stemma takeover, PDF", "weirs.pdf", before]);
    expect(batch!.kept_hyphen_words).toBeUndefined();
    expect(records("sources")).toHaveLength(4);
    expect(records("citations").map((c) => c.document_position).sort()).toEqual([
      expect.stringMatching(/^page 1, line 2, paragraph 2, characters \d+-\d+$/),
      expect.stringMatching(/^page 1, line 3, paragraph 2, characters \d+-\d+$/),
      expect.stringMatching(/^page 1, line 4, footnote 1, paragraph 3, characters \d+-\d+$/),
    ]);
    // A claim's origin names the lines of its own sentence, not its whole paragraph.
    expect(records("claims").map((c) => c.origins[0].document_position).sort()).toEqual([
      "page 1, line 3, paragraph 2", "page 1, line 4, footnote 1, paragraph 3", "page 1, lines 2-3, paragraph 2",
    ]);
    expect(items().filter(([reason]) => reason === "comment")).toEqual([["comment", "page 1", "R. Reader: Is that right?"]]);
    expect(items().filter(([reason]) => reason === "attachment")).toEqual([["attachment", "the whole file", "extra.txt"]]);
    expect(items().find(([reason]) => reason === "list_entry")![1]).toMatch(/^page 2, lines? [\d-]+, paragraph \d+$/);

    expect(done.out).toStartWith("Took over weirs.pdf into manuscript/");
    expect(done.out).toContain("one PDF file is one chapter");
    expect(done.out).toContain("Reading PDF files is still untested");
    expect(done.out).toContain("layout profile pdf-layout/1, author-date profile author-date/4");
    for (const limit of PDF_COVERAGE) expect(done.out).toContain(limit);
    const saved = JSON.parse(readFileSync(done.out.match(/Full intake report: (.+)/)![1]!, "utf8"));
    expect([saved.body.original.support, saved.body.pdf.layout_profile, saved.body.pdf.partial]).toEqual(["untested", "pdf-layout/1", false]);
    expect([saved.body.counts.footnotes, saved.body.counts.citations, saved.body.counts.bound]).toEqual([1, 3, 3]);
    expect(saved.body.pdf.account.returned).toBeGreaterThan(0);

    const check = command(root, "check");
    expect([check.code, check.err]).toEqual([1, ""]);
    expect(check.out).not.toContain("[record.valid]");
    expect(check.out).toContain("Comments from the original file");

    const again = command(root, "takeover", path);
    expect([again.code, again.out.includes("already taken over")]).toEqual([0, true]);
  });

  test("doctor publishes the PDF limits", () => {
    const { root } = project();
    expect(JSON.parse(command(root, "doctor", "--format", "json").out).pdf_manuscript_limits).toEqual(PDF_MANUSCRIPT_LIMITS);
    expect(command(root, "doctor").out).toContain(`Limits on a PDF manuscript: 200 MiB a file, ${PDF_MANUSCRIPT_LIMITS.pages} pages`);
  });
});

describe("US-117-AC16: a quotation with a hyphen that a PDF kept at a line end", () => {
  const entries = ["Adair, Mary. 2017. Rivers.", "Brel, K. 2001. Weirs.", "Corso, L. 1999. Locks.", "Dune, P. 2002. Reefs."];
  /** Each quotation is broken after the first hyphen of one of its words. */
  const quoted = (before: string, after: string, who: string): (string | Spec)[] =>
    [spaced(`One survey calls the work "${before}`), `${after}" and says no more (${who}).`];

  test("passes with or without that hyphen, says what it removed, and fails otherwise", () => {
    const { root, file, records } = project();
    const path = file("weirs.pdf", pdf([
      [
        heading("Weirs"),
        ...quoted("a patched mont-", "rose wall", "Adair 2017"), ...quoted("a reef-", "building trade", "Brel 2001"),
        ...quoted("a very mont-", "rose gate", "Corso 1999"), ...quoted("a mud-", "and-straw dike", "Dune 2002"),
      ],
      [heading("References"), entries[0]!, indented("of salt."), ...entries.slice(1)],
    ]));
    expect(command(root, "takeover", path).code).toBe(1);
    expect(records("imports")[0]!.kept_hyphen_words).toEqual(["mont-|rose", "mud-|and-straw", "reef-|building"]);

    // The sources print: the word with no hyphen, with it, another word altogether, and a word with real hyphens.
    const texts: Record<string, string> = {
      Adair: "It was a patched montrose wall.",
      Brel: "It was a reef-building trade.",
      Corso: "It was a very mountain rose gate.",
      Dune: "It was a mud-and-straw dike.",
    };
    for (const source of records("sources")) {
      const text = texts[String(source.contributions[0].as_printed.family)]!;
      const converted = command(root, "source", "convert", file(`${source.id}.md`, `${text}\n`), "--source", source.id,
        "--acquired-at", "2026-11-28T00:00:00Z", "--actor", "person:tester");
      expect([converted.code === 0 || converted.code === 1, converted.err]).toEqual([true, ""]);
    }
    const value = (r: any, name: string): string[] => r.evidence.filter((e: any) => e.name === name).map((e: any) => e.value);
    const quotations = () => JSON.parse(command(root, "check", "--format", "json").out).body.results
      .filter((r: any) => r.check === "quote.present" && value(r, "cited_text").length > 0);
    const results = quotations();
    expect(results.map((r: any) => [value(r, "cited_text")[0], r.outcome, value(r, "pdf_line_end_hyphen_removed")]).sort()).toEqual([
      ["a mud-and-straw dike", "pass", []],
      ["a patched mont-rose wall", "pass", ["mont-|rose"]],
      ["a reef-building trade", "pass", []],
      ["a very mont-rose gate", "fail", []],
    ]);
    const removed = results.find((r: any) => value(r, "pdf_line_end_hyphen_removed").length > 0);
    expect(value(removed, "match")).toEqual(["normalized"]);
    expect(value(removed, "differences_allowed")[0]).toContain("kept at a line end");

    // The same chapter without the batch's list, as a Word chapter is, gets no such allowance.
    const [batchPath, batch] = Object.entries(tree(root)).find(([p]) => p.startsWith("records/imports/"))!;
    const { kept_hyphen_words: _, ...plain } = JSON.parse(batch);
    writeFileSync(join(root, batchPath), `${JSON.stringify(plain)}\n`);
    expect(command(root, "fmt").code).toBeLessThan(2);
    expect(quotations().find((r: any) => value(r, "cited_text")[0] === "a patched mont-rose wall").outcome).toBe("fail");
  });
});

const NOTE_LIBRARY = `
@book{adair-salt, author = {Adair, Mary}, title = {Rivers of Salt}, date = {2017}}
@book{brel-weirs, author = {Brel, Karl}, title = {Weirs of the North}, date = {2001}}
`;

describe("US-117-AC17: endnotes", () => {
  const body = (marks: string[]): (string | Spec)[] => [
    heading("Weirs"),
    spaced("The lower reach had three locks and as many keepers, each with a book of tolls."),
    { text: [run("The first kept salt."), up(marks[0]!), run(" The second kept reeds."), up(marks[1]!)] },
    { text: [run("The third kept stone."), up(marks[2]!), run(" One called it sound."), up(marks[3]!)] },
  ];
  const notes = ["Mary Adair, Rivers of Salt, 2017, 7.", "Ibid., 9.", "Adair, Rivers of Salt, 11.", 'He calls it "a sound wall" in his book.'];
  const roman = ["i", "ii", "iii", "iv"];
  const headed: Pages = [body(["1", "2", "3", "4"]), [spaced("Notes"), ...notes.map((n, i) => `${i + 1}. ${n}`)]];
  const atEnd: Pages = [body(roman), notes.map((n, i): Spec => small([up(roman[i]!), run(` ${n}`)], { space: 4 }))];

  for (const [name, pages] of [["under a Notes line", headed], ["at the end with Roman numbers", atEnd]] as const) {
    test(`${name}: kept as endnotes, bound, and counted apart`, async () => {
      const { report, chapter, records, items } = await takeOver(pages, {}, NOTE_LIBRARY);
      expect([report.counts.footnotes, report.counts.endnotes]).toEqual([0, 4]);
      expect(chapter()).toMatch(/\[\^en-e1-4\]: He calls it/);
      for (const [n, page] of [["1", "7"], ["2", "9"], ["3", "11"]]) {
        expect(chapter()).toMatch(new RegExp(`\\[\\^en-e1-${n}\\]: \\[@adair-salt id="cit-[a-z0-9]+" page="${page}"\\]`));
      }
      expect(report.bindings.rows.map((r) => r.rule)).toEqual(["full_reference", "ibid", "short_form"]);
      expect(records("citations")[0]!.document_position).toMatch(/endnote \d of section 1, paragraph \d+/);
      expect(items().map(([reason]) => reason)).toContain("note_without_author_date");
      expect(report.counts.quotations.unattributed).toBe(1);
    });
  }

  test("US-117-AC19: an endnote that nothing refers to is kept as text and listed, and nothing is lost", async () => {
    // The third note's number is missing from the text, and the fourth stands there twice.
    const pages: Pages = [body(["1", "2", "4", "4"]), [spaced("Notes"), ...notes.map((n, i) => `${i + 1}. ${n}`)]];
    const { chapter, items, problems, report } = await takeOver(pages, {}, NOTE_LIBRARY);
    expect(report.counts.endnotes).toBe(4);
    for (const words of ["Rivers of Salt, 11.", "a sound wall"]) expect(chapter()).toContain(words);
    const reasons = items().map(([reason]) => reason);
    expect(reasons.filter((r) => r === "unreferenced_note")).toHaveLength(2);
    expect(reasons).toContain("unpaired_marker");
    expect(problems()).toEqual([]);
  });
});

describe("doubt only withholds (BR-1529 and BR-1530)", () => {
  /** A page with one line of text that cites a footnote, and the footnote at its foot. */
  const noted = (text: string, mark: string, ...foot: string[]): (string | Spec)[] => [
    "The lower reach had three locks.", "Each lock had its own keeper.",
    { text: [run(text), up(mark)] },
    small([up(mark), run(` ${foot[0]!}`)], { y: 90 }), ...foot.slice(1).map((line, i): Spec => small(line, { y: 80 - 10 * i })),
  ];
  const FULL_NOTE = "Mary Adair, Rivers of Salt, 2017, 7.";
  const rules = (report: Awaited<ReturnType<typeof takeOver>>["report"]) => report.bindings.rows.map((r) => r.rule);

  test("ibid. binds to the footnote before it only where the numbers show that it is the one before", async () => {
    const sure = await takeOver([noted("Salt was paid.", "1", FULL_NOTE), noted("So were reeds.", "2", "Ibid., 9.")], {}, NOTE_LIBRARY);
    expect(rules(sure.report)).toEqual(["full_reference", "ibid"]);

    // A number is missing between them, so another note may stand between.
    const gap = await takeOver([noted("Salt was paid.", "1", FULL_NOTE), noted("So were reeds.", "3", "Ibid., 9.")], {}, NOTE_LIBRARY);
    expect(rules(gap.report)).toEqual(["full_reference"]);
    expect(gap.chapter()).toContain("Ibid., 9.");
    expect(gap.items().filter(([reason]) => reason === "note_ibid")).toHaveLength(1);

    // The foot of the later page holds text that may be the rest of the note before.
    const carried = await takeOver([
      noted("Salt was paid.", "1", FULL_NOTE),
      ["The lower reach had three locks.", { text: [run("So were reeds."), up("2")] }, small("and see the keeper's other book.", { y: 90 }), small([up("2"), run(" Ibid., 9.")], { y: 80 })],
    ], {}, NOTE_LIBRARY);
    expect(carried.items().map(([reason]) => reason)).toContain("unpaired_foot_text");
    expect(rules(carried.report)).toEqual(["full_reference"]);
  });

  test("a note with a line-end hyphen is rewritten only where both readings agree", async () => {
    // With the hyphen kept the title is not the record's; without it, it is.
    const { chapter, items, report } = await takeOver([noted("Salt was paid.", "1", "Mary Adair, Rivers of Sa-", "lt, 2017, 7.")], {}, NOTE_LIBRARY);
    expect(rules(report)).toEqual([]);
    expect(chapter()).toContain("Rivers of Sa-lt, 2017, 7.");
    expect(items().filter(([reason]) => reason === "note_uncertain_layout")).toHaveLength(1);
  });

  test("a list entry whose boundary is in doubt is bound to nothing, by its DOI either, and the likeness is offered", async () => {
    const library = "@book{adair-salt, author = {Adair, Mary}, title = {Rivers of Salt}, date = {2017}, doi = {10.5555/salt.17}}\n";
    const { report, records } = await takeOver([
      [heading("Weirs"), spaced("Salt was paid (Adair 2017)."), "The lower reach had three locks.", "Each had a keeper."],
      [
        heading("References"),
        "Brel, K. 2001. Weirs and the long keeping of an invented toll over a great many", indented("years of the lower reach, as told by Brel, Corso, and"),
        "Adair, Mary. 2017. Rivers of salt. doi:10.5555/salt.17.",
        "Eyre, J. 1988. Never cited.", indented("Leeds."),
      ],
    ], {}, library);
    expect([report.bindings.list_entries.bound, report.counts.bound]).toEqual([0, 0]);
    const offered = records("intake-items").find((i) => String(i.as_found).startsWith("Adair, Mary") && i.reason === "list_entry_unread")!;
    expect(offered.candidates).toContain(records("sources").find((s) => s.citation_key === "adair-salt")!.id);
  });

  test("a list that cannot be separated keeps its title and lines in the copy, and links nothing", async () => {
    const { chapter, items, report } = await takeOver([
      [heading("Weirs"), spaced("Salt was paid (Adair 2017).")],
      [heading("References"), spaced("Adair, Mary. 2017. Rivers."), spaced("Brel, K. 2001. Weirs.")],
    ]);
    expect(chapter()).toContain("# References");
    expect(chapter()).toContain("Brel, K. 2001. Weirs.");
    expect([report.counts.sources, report.counts.bound, report.author_date.items.unresolvedByReason.list_incomplete]).toEqual([0, 0, 1]);
    expect(items().map(([reason]) => reason).sort()).toEqual(["citation_list_incomplete", "list_not_separable"]);
  });

  test("a citation divided by a page is listed as one to look at, and removed lines are listed", async () => {
    const page = (n: number, ...lines: (string | Spec)[]): (string | Spec)[] => [placed("Coral drafts of an invented book", 770), ...lines, placed(String(n), 30, 300)];
    const { report, records } = await takeOver([
      page(1, "The lower reach had three locks.", "Each lock had its own keeper.", "The first was named by Adair and"),
      page(2, "Brel (2001) as the oldest of them all."),
      page(3, "Nothing more is said of it here."),
      page(4, heading("References"), "Brel, K. 2001. Weirs.", indented("Leeds.")),
    ]);
    expect(report.author_date.unlinkedByReason.uncertain_layout).toBe(1);
    expect(report.takeover.may_cite.map((i) => i.as_found)).toEqual(["(2001)"]);
    expect(report.pdf!.removed).toHaveLength(8);
    expect(records("imports")[0]!.losses.filter((l: any) => l.path.startsWith("pdf/removed/"))).toHaveLength(8);
  });
});
