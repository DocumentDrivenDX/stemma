// US-117 at the layout reader and matcher: PDF manuscripts built here from
// invented text. No PDF that a real program saved is tested.
import { describe, expect, test } from "bun:test";
import { PdfRefused } from "@stemma/core";
import { PDF_COVERAGE } from "../packages/intake/src/index.ts";
import {
  FULL, heading, indented, INDENT, kinds, match, MARGIN, outcomes, placed, readPages, run, small, spaced, type Spec, texts, up,
} from "./pdf-layout-pages.ts";

/** A hanging-indent entry: its first line at the margin, the rest indented. */
const entry = (first: string, ...rest: string[]): (string | Spec)[] => [first, ...rest.map(indented)];

/** Lines enough to show how a page's lines are usually spaced. */
const usual: string[] = ["The lower reach had three locks.", "Each lock had its own keeper.", "Each keeper had a toll book."];

describe("US-117-AC1: a whole chapter", () => {
  const made = readPages([
    [
      heading("The Weirs of an Invented River"),
      spaced("The toll was paid in salt (Adair 2017, 12), and the weir was a patched wall in the eyes of"),
      { text: [run("one keeper."), up("1"), run(" Others doubt it (Brel 2001).")] },
      small([up("1"), run(" See the keeper's book (Corso 1999).")], { y: 90 }),
    ],
    [
      heading("References"),
      ...entry("Adair, Mary. 2017. Rivers of salt and the keeping of an invented toll over many", "years. Leeds: Invented Press."),
      "Brel, K. 2001. Weirs.",
      "Corso, L. 1999. Locks.",
      "Eyre, J. 1988. Never cited.",
    ],
  ]);

  test("reads headings, paragraphs, a footnote after its paragraph, and one paragraph for each entry", async () => {
    const reading = await made;
    expect(reading.document.paragraphs.map((p) => [p.location, p.headingLevel, p.note, p.text])).toEqual([
      ["body", 1, undefined, "The Weirs of an Invented River"],
      ["body", undefined, undefined, "The toll was paid in salt (Adair 2017, 12), and the weir was a patched wall in the eyes of one keeper. Others doubt it (Brel 2001)."],
      ["footnote", undefined, "p1-1", "See the keeper's book (Corso 1999)."],
      ["body", 1, undefined, "References"],
      ["body", undefined, undefined, "Adair, Mary. 2017. Rivers of salt and the keeping of an invented toll over many years. Leeds: Invented Press."],
      ["body", undefined, undefined, "Brel, K. 2001. Weirs."],
      ["body", undefined, undefined, "Corso, L. 1999. Locks."],
      ["body", undefined, undefined, "Eyre, J. 1988. Never cited."],
    ]);
    const prose = reading.document.paragraphs[1]!;
    expect(prose.noteRefs).toEqual([{ at: prose.text.indexOf("keeper.") + "keeper.".length, location: "footnote", note: "p1-1" }]);
    expect([reading.document.paragraphs.flatMap((p) => p.seams ?? []), kinds(reading)]).toEqual([[], []]);
  });

  test("keeps the page, rectangle, and offsets of each line", async () => {
    const [, prose] = (await made).document.paragraphs;
    expect(prose!.lines!.map((l) => [l.page, Math.round(l.box.x0), prose!.text.slice(l.start, l.end)])).toEqual([
      [1, 72, "The toll was paid in salt (Adair 2017, 12), and the weir was a patched wall in the eyes of"],
      [1, 72, "one keeper. Others doubt it (Brel 2001)."],
    ]);
  });

  test("reads the four entries and links each citation", async () => {
    const reading = await made;
    expect(reading.lists).toEqual([{ paragraph: 3, page: 2, title: "References", separable: true }]);
    expect(match(reading).lists[0]!.entries.map((e) => e.status)).toEqual(["read", "read", "read", "read"]);
    expect(outcomes(reading)).toEqual([
      "(Adair 2017, 12) => linked Adair, Mary. 2017. Rivers of salt and the keeping of an invented toll over many years. Leeds: Invented Press.",
      "(Brel 2001) => linked Brel, K. 2001. Weirs.",
      "(Corso 1999) => linked Corso, L. 1999. Locks.",
    ]);
  });

  test("gives the same reading twice (US-117-AC14), and says every limit and that the producer is untested (AC9)", async () => {
    const reading = await made;
    expect([reading.profile, reading.support, reading.coverage]).toEqual(["pdf-layout/1", "untested", PDF_COVERAGE]);
    const again = await readPages([[heading("A title"), spaced("A sentence of invented text.")]]);
    expect(JSON.stringify(again)).toBe(JSON.stringify(await readPages([[heading("A title"), spaced("A sentence of invented text.")]])));
    expect(again.coverage.join(" ")).toContain("tracked changes");
  });
});

describe("US-117-AC2 and AC12: removed lines and the account", () => {
  const pages = ["salt", "reeds", "stone", "timber"].map((word, i): (string | Spec)[] => [
    placed("Coral drafts of an invented book", 770),
    `The first weir was built of ${word}.`,
    `The second weir took ${word} as well.`,
    spaced(`A third sentence about ${word} follows.`),
    `So much for ${word}.`,
    `Nothing more is said of ${word}.`,
    placed(String(i + 21), 40, 300),
  ]);

  test("takes out the running head and the page numbers, listing each, and accounts for every character", async () => {
    const reading = await readPages(pages);
    expect(texts(reading).join(" ")).not.toMatch(/Coral drafts|\b2[1-4]\b/);
    expect(reading.removed.map((r) => [r.page, r.rule, r.text])).toEqual([1, 2, 3, 4].flatMap((n) => [
      [n, "repeated-line", "Coral drafts of an invented book"], [n, "page-number", String(n + 20)],
    ]));
    const { account } = reading;
    expect(account.returned).toBe(account.paragraphs + account.noteMarkers + account.endnoteNumbers + account.removed + account.stamps);
    expect(account.removed).toBeGreaterThan(100);
  });

  test("a download stamp's words are counted and never recorded", async () => {
    const stamp = "This content downloaded from 192.0.2.7 on Mon, 05 Jan 2026 09:00:00 UTC";
    const reading = await readPages([["A sentence of invented text.", placed(stamp, 30)]]);
    expect(reading.removed).toEqual([{ page: 1, rule: "download_stamp", stamp: "jstor" }]);
    expect(JSON.stringify(reading)).not.toContain("192.0.2.7");
    expect(reading.account.stamps).toBeGreaterThan(40);
  });

  test("a year in brackets that a paragraph break divided is reported as an unpaired bracket", async () => {
    const reading = await readPages([[`The keeper said so (Adair`, heading("A new section"), spaced("2017) and no more.")]]);
    expect(reading.reported.filter((r) => r.kind === "unpaired_bracket").map((r) => r.text)).toEqual(["2017) and no more."]);
    expect(outcomes(reading)).toEqual([]);
  });

  test("a paragraph is not ended while a bracket is open, even at an indent or a gap", async () => {
    const reading = await readPages([["The keeper said so (Adair", spaced("2017) and no more.", { x: INDENT })]]);
    expect(texts(reading)).toEqual(["The keeper said so (Adair 2017) and no more."]);
  });
});

describe("US-117-AC3: an entry split across pages", () => {
  test("is unread, and its citation is not linked even where another entry reads as a solo work", async () => {
    const reading = await readPages([
      ["The point holds (Brel 2017) for the lower reach."],
      [heading("References"), ...entry("Brel, B. 2017. A solo work on invented weirs, in which one line of the entry", "runs over."), "Adair, A., and"],
      [indented("Brel, B. 2017. Title of a shared work."), "Corso, L. 1999. Locks."],
    ]);
    const [list] = match(reading).lists;
    expect(list!.entries.map((e) => [e.status, e.status === "unread" ? e.why : ""])).toEqual([["read", ""], ["unread", "uncertain_boundary"], ["read", ""]]);
    expect(outcomes(reading)).toEqual(["(Brel 2017) => unresolved unread_entry"]);
  });
});

describe("US-117-AC4: narrative names divided from the bracket", () => {
  const list = [heading("References"), ...entry("Corso, L. 2001. A work by one author, whose entry is long enough that it runs", "over."), "Dunmore, P. 1999. Weirs."];

  test("across a page break", async () => {
    const reading = await readPages([["The first account was given by Adair and"], ["Corso (2001) in the same year.", ...list]]);
    expect(outcomes(reading)).toEqual(["(2001) => unlinked uncertain_layout"]);
  });

  test("in a paragraph whose predecessor breaks off mid-sentence", async () => {
    const reading = await readPages([[...usual, "The first account was given by Adair and", spaced("Corso (2001) in the same year."), ...list]]);
    expect(texts(reading).slice(0, 2).map((t) => t.replace(usual.join(" ") + " ", ""))).toEqual(["The first account was given by Adair and", "Corso (2001) in the same year."]);
    expect(outcomes(reading)).toEqual(["(2001) => unlinked uncertain_layout"]);
  });

  test("not where the predecessor ends its sentence and the names follow another word", async () => {
    const reading = await readPages([["An account was given.", spaced("Then Corso (2001) wrote."), ...list]]);
    expect(outcomes(reading)).toEqual(["(2001) => linked Corso, L. 2001. A work by one author, whose entry is long enough that it runs over."]);
  });

  test("after an unread page, whatever the text before it ends with", async () => {
    const reading = await readPages([["An account was given."], [], ["Corso (2001) wrote too.", ...list]], {
      paint: [{ page: 1, operators: "0 0 100 100 re f" }],
    });
    expect([reading.partial, reading.document.unreadPages]).toEqual([true, [2]]);
    expect(match(reading).brackets[0]).toMatchObject({ state: "unlinked", reason: "uncertain_layout" });
  });
});

describe("US-117-AC5: line-end hyphens", () => {
  test("a divided name blocks its entry and its citation, a title's hyphen blocks nothing, and every hyphen stays", async () => {
    const reading = await readPages([[
      "The reef was first described by Mont-",
      "rose (2001) and again later (Adair 2017).",
      heading("References"),
      "Mont-",
      indented("rose, K. 2001. Weirs of the north."),
      "Adair, J. 2017. Rivers of a reef-",
      indented("building coast."),
    ]]);
    expect(texts(reading)).toContain("The reef was first described by Mont-rose (2001) and again later (Adair 2017).");
    expect(match(reading).lists[0]!.entries.map((e) => [e.asFound, e.status, e.status === "unread" ? e.why : ""])).toEqual([
      ["Mont-rose, K. 2001. Weirs of the north.", "unread", "uncertain_hyphen"],
      ["Adair, J. 2017. Rivers of a reef-building coast.", "read", ""],
    ]);
    expect(outcomes(reading)).toEqual(["(2001) => unlinked uncertain_layout", "(Adair 2017) => linked Adair, J. 2017. Rivers of a reef-building coast."]);
  });
});

describe("US-117-AC6: a list whose entries cannot be separated", () => {
  const cited = "Both are cited here (Adair 2017) and (Brel 2001).";

  test("space between entries only: nothing it serves links, its lines stay text, and the report says why", async () => {
    const reading = await readPages([[...usual, cited, heading("References"), "Adair, J. 2017. Rivers.", spaced("Brel, K. 2001. Weirs (2nd printing 2003).")]]);
    expect(outcomes(reading)).toEqual([
      "(Adair 2017) => unresolved list_incomplete", "(Brel 2001) => unresolved list_incomplete", "(2nd printing 2003) => unlinked unrecognized_form",
    ]);
    expect(match(reading).lists[0]).toMatchObject({ entries: [], incomplete: "not_separable" });
    expect(reading.lists[0]).toMatchObject({ separable: false, broke: { page: 1, rule: "no line of the list is indented under an entry, as a hanging indent is" } });
    expect(reading.lists[0]!.message).toContain("No entry of this list was carried forward for the bibliography");
    expect(reading.lists[0]!.message).toContain("Word file");
    expect(texts(reading).slice(2)).toEqual(["Adair, J. 2017. Rivers.", "Brel, K. 2001. Weirs (2nd printing 2003)."]);
  });

  test("a hanging list run on into prose with no heading", async () => {
    const reading = await readPages([[
      cited, heading("References"), ...entry("Adair, J. 2017. Rivers, in an entry long enough that it has to run over on to a", "second line."), "Brel, K. 2001. Weirs.",
      spaced(FULL), FULL, FULL, FULL, "So ends the appendix.",
    ]]);
    expect(reading.lists[0]).toMatchObject({ separable: false, broke: { line: FULL } });
    expect(reading.lists[0]!.broke!.rule).toContain("three lines in a row");
    expect(outcomes(reading)).toEqual(["(Adair 2017) => unresolved list_incomplete", "(Brel 2001) => unresolved list_incomplete"]);
  });

  test("a third left position, another size, and an indented first line each break the list", async () => {
    const broken = async (...lines: (string | Spec)[]) => (await readPages([[heading("References"), ...lines]])).lists[0]!.broke?.rule;
    expect(await broken("Adair, J. 2017. Rivers.", indented("More."), { text: "Deeper.", x: 130 })).toBe("it stands at a third left position on its page");
    expect(await broken("Adair, J. 2017. Rivers.", indented("More."), small("Small."))).toBe("it is set in another size than the list's first line");
    expect(await broken(indented("More."), "Adair, J. 2017. Rivers.")).toBe("the list begins with an indented line");
  });

  test("the two positions may shift together from page to page", async () => {
    const reading = await readPages([
      [cited, heading("References"), ...entry("Adair, J. 2017. Rivers, in an entry long enough that it has to run over on to a", "second line.")],
      [{ text: "Brel, K. 2001. Weirs, in an entry long enough that it also runs over to one more", x: MARGIN + 30 }, { text: "line.", x: INDENT + 30 }],
    ]);
    expect(reading.lists[0]!.separable).toBe(true);
    expect(outcomes(reading).map((o) => o.split(" => ")[1]!.split(" ")[0])).toEqual(["linked", "linked"]);
  });

  test("a line that stops unfinished before the entry position puts both entries in doubt", async () => {
    const reading = await readPages([[
      cited, heading("References"), "Adair, A., and", "Brel, K. 2001. Weirs.", "Corso, L. 1999. Locks, in an entry that is long enough to run over on to a",
      indented("second line."),
    ]]);
    expect(match(reading).lists[0]!.entries.slice(0, 2).map((e) => e.status === "unread" && e.why)).toEqual(["uncertain_boundary", "uncertain_boundary"]);
    expect(outcomes(reading)[1]).toBe("(Brel 2001) => unresolved unread_entry");
  });

  test("a title that holds a note marker still starts a list, whose lines are not read as entries unless separated", async () => {
    const reading = await readPages([
      [...usual, cited, { text: [run("References"), up("1")] }, "Adair, A., and", "Brel, K. 2001. Weirs.", small([up("1"), run(" A note on the list.")], { y: 90 })],
      ["The end of the file stands on a page of its own."],
    ]);
    expect(reading.lists).toMatchObject([{ title: "References", separable: false }]);
    expect(match(reading).lists[0]!.entries).toEqual([]);
    expect(outcomes(reading)).toEqual(["(Adair 2017) => unresolved list_incomplete", "(Brel 2001) => unresolved list_incomplete"]);
  });

  test("a title that a continuing list repeats at the top of a page is taken out", async () => {
    const reading = await readPages([
      [cited, heading("References"), ...entry("Adair, J. 2017. Rivers, in an entry long enough that it has to run over on to a", "second line.")],
      ["References", "Brel, K. 2001. Weirs."],
    ]);
    expect(reading.removed.map((r) => [r.page, r.rule, r.text])).toEqual([[2, "list-heading-repeat", "References"]]);
    expect(reading.lists.map((l) => l.separable)).toEqual([true]);
    expect(match(reading).lists[0]!.entries.map((e) => e.status)).toEqual(["read", "read"]);
  });
});

describe("US-117-AC7: doubtful layout", () => {
  const list = [heading("References"), ...entry("Adair, J. 2017. Rivers, in an entry long enough that it has to run over on to a", "second line.")];

  test("side-by-side text, unpaired foot text, and an unpaired marker are reported, and nothing links across their seams", async () => {
    const reading = await readPages([
      [...[0, 1, 2].flatMap((i): Spec[] => [{ text: "Left column text by Adair", y: 700 - i * 14 }, { text: "(2017) at the right", y: 700 - i * 14, x: 360 }])],
      ["A weir stood here, as in Adair", { text: [up("7"), run("(2017) it did.")] }, small("and so the carried note ends here.", { y: 80 })],
      list,
    ]);
    expect(kinds(reading)).toEqual(["order_uncertain", "unpaired_marker", "unpaired_foot_text"]);
    expect(reading.pages[0]!.orderDoubts).toContain("side_by_side");
    // Across the cells and columns of one printed line nothing links. After the
    // unpaired "7" the names do not stand before the brackets, so that one stays unlinked as before.
    expect(outcomes(reading)).toEqual([...Array(3).fill("(2017) => unlinked uncertain_layout"), "(2017) => unlinked no_author_form"]);
    expect(texts(reading).join(" ")).toContain("as in Adair 7(2017) it did.");
  });

  test("an unpaired marker between the names and the bracket withholds the link", async () => {
    const reading = await readPages([[{ text: [run("So said Corso"), up("*"), run(" (2017) once.")] }, ...list.map((l) => l), "Corso, L. 2017. Locks."]]);
    expect(outcomes(reading)).toEqual(["(2017) => unlinked no_author_form"]);
  });

  test("a line written out of order and turned text put a page's order in doubt", async () => {
    const out = await readPages([[placed("A lower line.", 500), placed("A higher line.", 600)]]);
    expect(out.pages[0]!.orderDoubts).toEqual(["out_of_order"]);
    const turned = await readPages([["A line.", { text: "DRAFT", y: 300, x: 300, turned: true }]]);
    expect(turned.pages[0]!.orderDoubts).toContain("turned_text");
  });

  test("a paragraph that follows unpaired foot text is not vouched for, though that text ends a sentence", async () => {
    const reading = await readPages([
      ["The first account was given by Adair and", small("The rest of a note ends here.", { y: 80 })],
      ["Corso (2001) agreed.", heading("References"), ...entry("Corso, L. 2001. A work by one author, whose entry is long enough that it runs", "over.")],
    ]);
    expect(outcomes(reading)).toEqual(["(2001) => unlinked uncertain_layout"]);
  });
});

describe("US-117-AC10: unread pages", () => {
  const scan = { paint: [0, 1].map((page) => ({ page, operators: "0 0 500 700 re f" })) };

  test("a file with no page to convert is refused", async () => {
    await expect(readPages([[], []], scan)).rejects.toThrow(PdfRefused);
    const invisible = readPages([[{ text: "Recognized words.", mode: 3 }]]);
    await expect(invisible).rejects.toMatchObject({ code: "pdf_no_text" });
  });

  test("one unread page among typed ones is named, and no list it could affect links", async () => {
    const reading = await readPages([
      ["The point holds (Adair 2017) here.", heading("References"), ...entry("Adair, J. 2017. Rivers, in an entry long enough that it has to run over on to a", "second line.")],
      [{ text: "Recognized words over a scan.", mode: 3 }],
    ]);
    expect([reading.partial, reading.document.unreadPages]).toEqual([true, [2]]);
    expect(reading.reported.map((r) => [r.kind, r.page])).toEqual([["unread_page", 2]]);
    expect(reading.reported[0]!.detail).toContain("invisibly");
    expect(outcomes(reading)).toEqual(["(Adair 2017) => unresolved list_incomplete"]);
  });
});

describe("US-117-AC8: what a PDF holds besides page text", () => {
  test("comments are kept with their text and page; the rest is reported, and nothing is opened", async () => {
    const reading = await readPages([["A sentence of invented text."]], {
      notes: [
        { page: 0, subtype: "Text", contents: "Is that right?", author: "R. Reader" },
        { page: 0, subtype: "Highlight" },
        { page: 0, subtype: "Link", entries: "/A << /S /URI /URI (https://example.org/weirs) >>" },
        { page: 0, subtype: "Widget", entries: "/FT /Tx /T (name) /V (A filled value) /DA (/F1 10 Tf 0 g)" },
      ],
      attachment: "tides.txt", layer: "Draft marks", info: { producer: "An invented producer" },
    });
    expect(reading.comments.map((c) => [c.page, c.subtype, c.author, c.text])).toEqual([[1, "Text", "R. Reader", "Is that right?"], [1, "Highlight", undefined, ""]]);
    expect(reading.forms.map((f) => [f.name, f.value])).toEqual([["name", "A filled value"]]);
    expect(reading.links).toEqual({ count: 1, addresses: [{ page: 1, address: "https://example.org/weirs" }] });
    expect([reading.attachments, reading.layers, reading.producer]).toEqual([[{ name: "tides.txt" }], ["Draft marks"], "An invented producer"]);
    expect(texts(reading)).toEqual(["A sentence of invented text."]);
    expect(JSON.stringify(reading)).not.toContain("ATTACHED-SECRET");
  });

  test("characters the file maps to nothing readable are counted by page and kept", async () => {
    const reading = await readPages([["A sentence of invented text."]]);
    expect(kinds(reading)).toEqual([]);
  });
});

describe("US-117-AC17 and AC19: endnotes", () => {
  /** Enough body text that the notes' smaller size is not taken for the body's. */
  const prose = Array.from({ length: 6 }, (_, i) => `Invented sentence ${"abcdef"[i]} of the body fills a line of its own here.`);
  const body: (string | Spec)[] = [
    { text: [run("A full reference follows."), up("1"), run(" Then a short form."), up("2"), run(" Then more."), up("3")] },
    { text: [run("And a quotation closes it."), up("4")] },
    ...prose,
  ];
  const withoutProse = (all: [string, string | undefined, string][]) => all.map(([location, label, text]) =>
    [location, label, prose.reduce((t, p) => t.replace(` ${p}`, ""), text)]);
  const note = (n: string, text: string): Spec => small(`${n}. ${text}`);
  const NOTES = ["A Full Author, A Title (Adair 2017).", "Short form.", "Ibid.", "It was \"paid in salt\" (Adair 2017)."];

  test("under a Notes line, each is an endnote after the paragraph that cites it", async () => {
    const reading = await readPages([body, [heading("Notes"), ...NOTES.map((t, i) => note(String(i + 1), t))]]);
    expect(withoutProse(reading.document.paragraphs.map((p) => [p.location, p.note, p.text]))).toEqual([
      ["body", undefined, "A full reference follows. Then a short form. Then more. And a quotation closes it."],
      ...NOTES.map((t, i) => ["endnote", `e1-${i + 1}`, t]),
      ["body", undefined, "Notes"],
    ]);
    expect(reading.document.paragraphs[0]!.noteRefs!.map((r) => r.note)).toEqual(["e1-1", "e1-2", "e1-3", "e1-4"]);
    expect([kinds(reading), reading.account.endnoteNumbers]).toEqual([[], 8]);
  });

  test("printed at the end with raised Roman numbers", async () => {
    const romans = ["i", "ii", "iii", "iv"];
    const reading = await readPages([[
      { text: [run("A full reference follows."), up("i"), run(" Then a short form."), up("ii"), run(" Then more."), up("iii"), run(" End."), up("iv")] },
    ], NOTES.map((t, i): Spec => small([up(romans[i]!), run(` ${t}`)]))]);
    expect(reading.document.paragraphs.filter((p) => p.location === "endnote").map((p) => [p.note, p.text])).toEqual(NOTES.map((t, i) => [`e1-${i + 1}`, t]));
  });

  test("a missing or repeated number leaves the section as body text, reported", async () => {
    for (const numbers of [["1", "3"], ["1", "2", "2"]]) {
      const reading = await readPages([body, [heading("Notes"), ...numbers.map((n) => note(n, "A note."))]]);
      expect(reading.document.paragraphs.every((p) => p.location !== "endnote")).toBe(true);
      expect(reading.reported.find((r) => r.kind === "unrecognized_notes")!.detail).toContain("without a gap or a repeat");
      expect(texts(reading).join(" ")).toContain(`${numbers.at(-1)}. A note.`);
    }
  });

  test("a note with no single marker is still an endnote, reported unreferenced", async () => {
    const twice: (string | Spec)[] = [{ text: [run("One."), up("1"), run(" Two."), up("2"), run(" Two again."), up("2")] }];
    const reading = await readPages([twice, [heading("Notes"), note("1", "First."), note("2", "Second."), note("3", "Third.")]]);
    expect(reading.document.paragraphs.filter((p) => p.location === "endnote").map((p) => p.note)).toEqual(["e1-1", "e1-2", "e1-3"]);
    expect(reading.reported.filter((r) => r.kind === "unreferenced_note").map((r) => r.text)).toEqual(["Second.", "Third."]);
    expect(reading.reported.filter((r) => r.kind === "unpaired_marker").map((r) => r.text)).toEqual(["2", "2"]);
  });

  test("a numbered list at the end with no raised numbers stays body text", async () => {
    const reading = await readPages([["A list follows.", spaced("1. First thing."), "2. Second thing."]]);
    expect(reading.document.paragraphs.every((p) => p.location === "body")).toBe(true);
    expect(texts(reading).join(" ")).toContain("2. Second thing.");
  });

  test("a footnote between two endnotes puts the section's end in doubt", async () => {
    const reading = await readPages([body, [
      heading("Notes"), note("1", "First."), { text: "A line of another size.", size: 10 }, note("2", "Second."),
    ]]);
    expect(reading.reported.find((r) => r.kind === "unrecognized_notes")!.detail).toContain("where it ends is in doubt");
    expect(texts(reading).join(" ")).toContain("2. Second.");
  });

  test("footnotes on earlier pages stay footnotes beside endnotes, and no text is lost", async () => {
    const reading = await readPages([
      [{ text: [run("A claim here."), up("1")] }, ...prose, small([up("1"), run(" A footnote.")], { y: 80 })],
      [{ text: [run("A later claim."), up("2")] }],
      [heading("Notes"), note("1", "An unreferred note."), note("2", "An endnote.")],
    ]);
    expect(reading.document.paragraphs.filter((p) => p.location !== "body").map((p) => [p.location, p.note, p.text])).toEqual([
      // The note nothing refers to follows the last paragraph of the text, after the notes that paragraph refers to.
      ["footnote", "p1-1", "A footnote."], ["endnote", "e1-2", "An endnote."], ["endnote", "e1-1", "An unreferred note."],
    ]);
  });

  test("notes at the end of a one-page file are read as endnotes, and the report says they may be footnotes", async () => {
    const reading = await readPages([[{ text: [run("A claim here."), up("1")] }, small([up("1"), run(" A note.")], { y: 80 })]]);
    expect(reading.document.paragraphs.map((p) => p.location)).toEqual(["body", "endnote"]);
    expect(kinds(reading)).toEqual(["note_kind_uncertain"]);
  });

  test("a footnote carried over to the next page is unpaired foot text there", async () => {
    const reading = await readPages([
      [{ text: [run("A claim here."), up("1")] }, ...prose, small([up("1"), run(" A footnote that runs")], { y: 80 })],
      ["More text.", small("over to the next page.", { y: 80 })],
      ["The end."],
    ]);
    expect(reading.reported.filter((r) => r.kind === "unpaired_foot_text").map((r) => r.text)).toEqual(["over to the next page."]);
    expect(reading.document.paragraphs.find((p) => p.location === "footnote")!.text).toBe("A footnote that runs");
  });
});

describe("US-117-AC18: ligatures", () => {
  // WinAnsi has no ligature, so the reading's paragraphs are changed as a file mapping one would give them.
  test.each([["entry"], ["citation"]])("a family name with U+FB01 in the %s links, and the character stays", async (where) => {
    const reading = await readPages([["The point holds (Delfino 2001) here.", heading("References"), ...entry("Delfino, K. 2001. Weirs, in an entry long enough that it has to run over on to a", "second line.")]]);
    const target = reading.document.paragraphs[where === "entry" ? 2 : 0]!;
    target.text = target.text.replace("fi", "ﬁ");
    expect(outcomes(reading)[0]).toContain("=> linked");
    expect(target.text).toContain("ﬁ");
  });
});
