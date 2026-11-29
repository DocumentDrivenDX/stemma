// The book apparatus of a chapter build (CONTRACT-006 G, "Book layout"): contents
// and running heads where the settings ask, an index where the chapters hold
// index entries, and front matter numbered apart. Most of it is read from the
// Typst source; the last tests typeset with the pinned Typst and read the pages
// back. All text is invented.
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assetDirectory, readPdf } from "@stemma/extract";
import { type Book, buildBook, compileTypst, indexesOf, obtainTypst, sortKey } from "@stemma/publish";
import { type BookChange, bookCorpus, chapterRecord, FIRST, SECOND } from "./chapter-book.ts";
import { ROOT, temporary } from "./helpers.ts";

const THIRD = "chp-cccccccccccc";
const FILLER = "Invented words fill this page of the invented book. ".repeat(12);
const entry = (term: string, more = "") => `[]{.index term="${term}"${more}}`;

const PREFACE = `# Preface\n\n${FILLER}${entry("tides")}\n`;
const ONE = [
  "# The *Reef*[^a]",
  "",
  "[^a]: A note on the title.",
  "",
  `## Depths`,
  "",
  `${FILLER}${entry("Étang")}${entry("eel", ' sub="young"')}${entry("tides")}`,
  "",
  `> ## A quoted heading`,
  "",
  "### Too deep for the contents",
  "",
  `A note stands here.[^b]`,
  "",
  `[^b]: Said in a note.${entry("zebra mussel")}`,
  "",
  `See page [](#sec-lagoon){.ref form="page"} and page [](#sec-pre){.ref form="page"}.`,
  "",
].join("\n");
const TWO = `# The Lagoon {#sec-lagoon}\n\n${FILLER}${entry("tides")}${entry("Adair", ' index="people"')}${entry("eel")}\n`;

const LAYOUT = { book_style: { style: "book" } };
const BOOK: BookChange = {
  chapters: { [FIRST]: ONE, [SECOND]: TWO, [THIRD]: PREFACE.replace("# Preface", "# Preface {#sec-pre}") },
  records: [chapterRecord(FIRST, 1), chapterRecord(SECOND, 2), chapterRecord(THIRD, 1, { matter: "front" })],
  settings: LAYOUT,
};
/** bookCorpus makes a chapter record for each chapter, so the ones given here are the only ones. */
function corpus(change: BookChange = BOOK) {
  const made = bookCorpus({ chapters: change.chapters!, settings: change.settings ?? {} });
  if (!change.records) return made;
  const byId = new Map(change.records.map((r) => [String(r.id), r]));
  for (const file of made.records) {
    if (file.state === "ok" && file.data?.kind === "chapter") Object.assign(file.data, byId.get(String(file.data.id)));
  }
  return made;
}
const made = (change: BookChange = BOOK, mode: "draft" | "camera-ready" = "camera-ready"): Book => buildBook(corpus(change), mode);
const body = (book: Book): string => book.typ.slice(book.typ.indexOf("\n\n"));

describe("what the apparatus holds, and when it is made", () => {
  test("with nothing asking, there are no contents, running heads, index or second numbering", () => {
    const book = made({ chapters: { [FIRST]: "# A\n\nText.\n\n## B\n\nMore.\n" } });
    expect(book.layout).toEqual({ contents: false, running_heads: false, front_matter_numbering: false, indexes: [] });
    for (const absent of ["#stemma-contents-line(1", "#stemma-head([", "header: stemma-running-head", '#"Contents";', '#"Index";', "counter(page).update"]) {
      expect([absent, body(book).includes(absent)]).toEqual([absent, false]);
    }
    expect(book.typ).toContain('numbering: "1"');
    expect(book.notes.at(-1)).toContain('book_style.style "book"');
  });

  test("the settings ask for contents and running heads; headings of levels 1 and 2 are listed, in book order", () => {
    const book = made();
    expect(book.layout).toEqual({ contents: true, running_heads: true, front_matter_numbering: true, indexes: ["Index", "Index: people"] });
    const lines = [...book.typ.matchAll(/^#stemma-contents-line\((\d), "contents-\d+", \[(.*)\]\)$/gm)]
      .map((m) => [Number(m[1]), [...m[2]!.matchAll(/#"((?:[^"\\]|\\.)*)";/g)].map((w) => w[1]).join("")]);
    expect(lines).toEqual([[1, "Preface"], [1, "The Reef"], [2, "Depths"], [1, "The Lagoon"], [1, "Index"], [1, "Index: people"]]);
    // A heading's note is set once, with the heading: not in the contents or the running head.
    expect(book.typ.match(/A note on the title/g)).toHaveLength(1);
    expect(book.typ.match(/#stemma-footnote\(\d+,/g)).toHaveLength(2);
    expect(book.typ).toContain('#stemma-head([#"The ";#emph[#"Reef";];])');
    expect(book.typ).toContain("header: stemma-running-head");
    // The contents stand first, the front matter next, and the numbers start again after it.
    const at = ['#"Contents";', '#stemma-mark("contents-1");', "#counter(page).update(1)", '#stemma-mark("contents-2")'].map((t) => body(book).indexOf(t));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(book.typ).toContain('numbering: "i"');
    expect(book.counts).toMatchObject({ contents_entries: 6, index_entries: 8 });
    expect(book.notes.join("\n")).toContain("The contents list the chapters' headings of levels 1 and 2");
    expect(book.notes.join("\n")).toContain("numbered i, ii, …");
  });

  test("front matter asks for its own numbering without any setting", () => {
    const book = made({ ...BOOK, settings: {} });
    expect(book.layout).toMatchObject({ contents: false, running_heads: false, front_matter_numbering: true });
    expect(book.typ).toContain('numbering: "i"');
    expect(book.typ.match(/#counter\(page\)\.update\(1\)/g)).toHaveLength(1);
  });

  test("a book of front matter alone keeps one numbering", () => {
    const book = made({ chapters: { [FIRST]: "# Preface\n" }, records: [chapterRecord(FIRST, 1, { matter: "front" })] });
    expect(book.layout.front_matter_numbering).toBe(false);
    expect(book.typ).not.toContain("counter(page).update");
  });

  test("index entries ask for an index, whatever the settings", () => {
    const book = made({ chapters: { [FIRST]: `# A\n\nText.${entry("tides")}\n` } });
    expect(book.layout).toMatchObject({ contents: false, indexes: ["Index"] });
    expect(book.typ).toContain('#stemma-index-line(0, [#"tides";], ("index-1",))');
    expect(book.notes.join("\n")).toContain("made from the 1 index entry marked in the chapters");
  });

  test("a chapter with no level-1 heading is said to have no running head, and takes no other's", () => {
    const book = made({ chapters: { [FIRST]: "# A\n\nText.\n", [SECOND]: "Only text.\n" }, settings: LAYOUT });
    expect(book.typ).toContain("#stemma-head(none)");
    expect(book.notes.join("\n")).toContain(`manuscript/${SECOND}.md has no level-1 heading`);
  });

  test("another book style and settings not applied are said", () => {
    const notes = made({ chapters: { [FIRST]: "# A\n" }, settings: { book_style: { style: "grand", bleed: "3mm" } } }).notes.join("\n");
    expect(notes).toContain("a book_style.style this version does not have");
    expect(notes).toContain("book_style.bleed, which this version does not apply");
  });

  test("only the draft is marked, and the same files give the same bytes", () => {
    expect(made(BOOK, "draft").typ).toContain("UNVERIFIED DRAFT");
    expect(made().typ).not.toContain("UNVERIFIED DRAFT");
    expect(made().typ).toBe(made().typ);
  });
});

describe("the index's order", () => {
  test("terms are ordered without accents or case, by the sort attribute where one is given", () => {
    const use = (term: string, mark: string, more: object = {}) => ({ term, mark, ...more });
    const { indexes, disagree } = indexesOf([
      use("zebra", "a"), use("Étang", "b"), use("eel", "c", { sub: "young" }), use("eel", "d", { sub: "Old" }), use("The Weir", "e", { sort: "Weir" }),
      use("“Quay”", "f"), use("The Weir", "g", { sort: "The" }), use("Øst", "h"), use("Adair", "i", { index: "people" }),
    ]);
    expect(indexes.map((i) => i.heading)).toEqual(["Index", "Index: people"]);
    expect(indexes[0]!.terms.map((t) => t.term)).toEqual(["eel", "Étang", "“Quay”", "The Weir", "zebra", "Øst"]);
    expect(indexes[0]!.terms[0]).toEqual({ term: "eel", marks: [], subs: [{ sub: "Old", marks: ["d"] }, { sub: "young", marks: ["c"] }] });
    expect(indexes[0]!.terms[3]!.marks).toEqual(["e", "g"]);
    expect(disagree).toEqual(["The Weir"]);
    expect(sortKey("(Ångström)")).toBe("angstrom)");
  });
});

describe("what a chapter holds is never read as Typst in the apparatus", () => {
  const hostile = '#panic("zzz") ]; $zzz$ <zzz> @zzz';
  const escaped = hostile.replace(/[\\`*_[\]<>{}@]/g, "\\$&");
  const attribute = hostile.replace(/[\\"]/g, "\\$&");

  test("headings, index terms, sub-terms, sort keys and index names stay inside string literals", () => {
    const book = made({
      chapters: { [FIRST]: `# ${escaped}\n\n## ${escaped}\n\nText.[]{.index term="${attribute}" sub="${attribute}" sort="${attribute}" index="${attribute}"}\n` },
      settings: LAYOUT,
    });
    const code = body(book).replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    expect(code).not.toContain("zzz");
    expect(book.typ).toContain('#"#panic(\\"zzz\\")');
  });
});

describe("typeset by the pinned Typst", () => {
  const typeset = async (change: BookChange): Promise<string[]> => {
    const typst = await obtainTypst(join(ROOT, ".tools"), (line) => process.stderr.write(`${line}\n`));
    const folder = temporary();
    writeFileSync(join(folder, "book.typ"), made(change).typ);
    compileTypst(typst, folder, join(folder, "book.typ"), join(folder, "book.pdf"));
    const read = await readPdf(new Uint8Array(readFileSync(join(folder, "book.pdf"))), { pages: 50, text_bytes: 1_000_000, milliseconds: 60_000 }, assetDirectory());
    return read.pages.map((page) => page.replace(/\s+/g, " ").trim());
  };

  test("page numbers in the contents, cross-references and index are those the pages print, with no blank page", async () => {
    const pages = await typeset(BOOK);
    // Contents, preface, two chapters, two indexes: each starts a page, and none is blank.
    expect(pages).toHaveLength(6);
    const squeezed = pages.map((page) => page.replace(/[ .]/g, ""));
    // The contents: the preface is page ii, and the numbers start again at the first chapter.
    expect(pages[0]).toContain("Contents");
    expect(squeezed[0]).toMatch(/Prefaceii.*TheReef1.*Depths1.*TheLagoon2.*Index3.*Index:people4/);
    expect(pages[0]).not.toContain("quoted heading");
    expect(pages[0]).not.toContain("A note on the title");
    expect(pages[1]!.endsWith("ii")).toBe(true);
    expect(pages[2]!.endsWith("1")).toBe(true);
    expect(pages[3]!.endsWith("2")).toBe(true);
    // A page cross-reference prints the number as that page prints it.
    expect(squeezed[2]).toContain("Seepage2andpageii");
    // The index: each page once, in book order, roman where the page is roman.
    for (const line of ["eel,2", "young,1", "Étang,1", "tides,ii,1,2", "zebramussel,1"]) expect([line, squeezed[4]!.includes(line)]).toEqual([line, true]);
    expect(squeezed[4]!.indexOf("eel,2")).toBeLessThan(squeezed[4]!.indexOf("Étang,1"));
    expect(squeezed[5]).toContain("Adair,2");
    // An opening page has no running head.
    expect(pages.filter((page) => page.startsWith("The Lagoon The Lagoon"))).toEqual([]);
  }, 120_000);

  test("a running head gives the chapter's title on the pages after the one that opens it", async () => {
    const long = Array.from({ length: 24 }, () => FILLER).join("\n\n");
    const pages = await typeset({ chapters: { [FIRST]: `# Shoals\n\n${long}\n`, [SECOND]: "# Weirs\n\nShort.\n" }, settings: LAYOUT });
    const opening = pages.findIndex((page) => page.startsWith("Shoals"));
    expect(pages[opening + 1]!.startsWith("Shoals ")).toBe(true);
    expect(pages[opening + 1]!.match(/Shoals/g)).toHaveLength(1);
    expect(pages[opening]!.match(/Shoals/g)).toHaveLength(1);
    expect(pages.at(-1)!.match(/Weirs/g)).toHaveLength(1);
  }, 120_000);
});
