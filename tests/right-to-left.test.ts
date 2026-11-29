// Right-to-left words and fonts in a chapter build (CONTRACT-006 G,
// "Right-to-left text and fonts"), as far as the Typst source. What the pages
// then hold is tested through the command line in chapter-build-cli.test.ts.
// All text is invented.
import { describe, expect, test } from "bun:test";
import { type Book, bookFonts, buildBook, builtInFace, lastDirection, rightToLeft, textFamilies } from "@stemma/publish";
import { type BookChange, bookCorpus, FIRST } from "./chapter-book.ts";

const one = (chapter: string, change: BookChange = {}, added?: string[]): Book =>
  buildBook(bookCorpus({ chapters: { [FIRST]: chapter }, ...change }), "camera-ready", added);
const body = (book: Book): string => book.typ.slice(book.typ.indexOf("\n\n"));
const MARK = '#"‎";';
const RTL_MARK = '#"‏";';
const HEBREW = "שלום";

describe("which way words run", () => {
  test("a stated direction wins, then the language; with neither, the surroundings hold", () => {
    expect([rightToLeft("en", "rtl"), rightToLeft("ar", "ltr"), rightToLeft("ar-EG", undefined), rightToLeft("he", undefined), rightToLeft("el", undefined), rightToLeft(undefined, undefined)])
      .toEqual([true, false, true, true, false, undefined]);
  });

  test("the last letter or direction mark decides, whatever punctuation and figures follow", () => {
    expect([lastDirection(`a ${HEBREW}. (12)`), lastDirection(`${HEBREW} a.`), lastDirection("مَرْحَبًا،"), lastDirection(`${HEBREW}‎. `), lastDirection(" 12. ")])
      .toEqual(["rtl", "ltr", "rtl", "ltr", undefined]);
  });
});

describe("note numbers beside right-to-left words", () => {
  test("a mark follows a right-to-left span, by its dir or by its language alone, before the note number", () => {
    for (const attributes of ['dir="rtl"', 'lang="he"', 'lang="he" dir="rtl"']) {
      const made = body(one(`# A\n\nA word [${HEBREW}]{${attributes}}.[^a]\n\n[^a]: Said.\n`));
      expect([attributes, made.includes(`];${MARK}#".";#stemma-footnote(1, [#"Said.";]);`)]).toEqual([attributes, true]);
    }
  });

  test("unmarked right-to-left words get the mark before the number, once, and the build says to mark them", () => {
    const book = one(`# A\n\nThe words ${HEBREW}[^a][^b] stand.\n\nThen [@volume1850 page="1"] ${HEBREW} [@volume1850 page="2"].\n\n[^a]: One.\n\n[^b]: Two.\n`);
    expect(body(book)).toContain(`${HEBREW}";${MARK}#stemma-footnote(1, `);
    expect(body(book)).toContain(`]);#super[#",";];#stemma-footnote(2, `);
    expect(body(book)).toContain(`.";${MARK}#stemma-footnote(4, `);
    expect(body(book).split(MARK)).toHaveLength(3);
    expect(book.notes.join("\n")).toContain("2 note numbers follow right-to-left words that no");
  });

  test("left-to-right words get no mark", () => {
    const book = one("# A\n\nPlain words.[^a]\n\n[^a]: Said.\n");
    expect(book.typ).not.toContain("‎");
    expect(book.notes.join("\n")).not.toContain("right-to-left");
  });

  test("a note whose number stands inside right-to-left words is itself set left to right, with no mark added there", () => {
    const quoted = body(one(`# A\n\n> ${HEBREW}.[^a]\n{lang="he" dir="rtl"}\n\n[^a]: An English note.\n`));
    expect(quoted).toContain(`${HEBREW}.";#stemma-footnote(1, [#set text(dir: ltr, lang: "en")\n#"An English note.";]);`);
    const spanned = body(one(`# A\n\n[${HEBREW}[^a] ${HEBREW}]{lang="he" dir="rtl"} end.\n\n[^a]: An English note [@volume1850 page="1"].\n`));
    expect(spanned).toContain(`#stemma-footnote(1, [#set text(dir: ltr, lang: "en")\n#"An English note `);
    expect(spanned).toContain(`];${MARK}#" end.";`);
    // A citation in right-to-left running text becomes a note, set left to right too.
    const cited = body(one(`# A\n\n> ${HEBREW} [@volume1850 page="1"].\n{lang="he"}\n`));
    expect(cited).toContain('#stemma-footnote(1, [#set text(dir: ltr, lang: "en")\n');
    // An endnote is printed outside the quotation, so it needs no setting.
    const ended = body(one(`# A\n\n> ${HEBREW}.[^en-a]\n{dir="rtl"}\n\n[^en-a]: At the end.\n`));
    expect(ended).not.toContain("#set text(dir: ltr");
  });

  test("a left-to-right span inside a right-to-left quotation is followed by a right-to-left mark", () => {
    const made = body(one(`# A\n\n> ${HEBREW} [word]{lang="en"}.\n{lang="he" dir="rtl"}\n`));
    expect(made).toContain(`#"word";];${RTL_MARK}#".";`);
  });

  test("a note's own right-to-left words are judged inside the note", () => {
    const made = body(one(`# A\n\nText.[^a]\n\n[^a]: The word [${HEBREW}]{dir="rtl"}, and no more.\n`));
    expect(made).toContain(`];${MARK}#", and no more.";`);
    expect(made).not.toContain("#set text(dir: ltr");
  });
});

describe("the faces a book asks for", () => {
  test("by default only Typst's own, and the typesetter is not given this computer's fonts", () => {
    const book = one("# A\n\nText.\n");
    expect(book.fonts).toEqual({ named: [], added: [], system: false });
    expect(book.typ).toContain('#set text(font: ("Libertinus Serif", "New Computer Modern",), size: 10.5pt, lang: "en")');
    expect(book.typ).not.toContain("fallback: false");
  });

  test("families named in the settings come first; families looked for come after the built-in ones, with no stand-in search", () => {
    const book = one("# A\n\nText.\n", { settings: { book_style: { fonts: ["Amiri", " "] } } }, ["Geeza Pro"]);
    expect(book.fonts).toEqual({ named: ["Amiri"], added: ["Geeza Pro"], system: true });
    const families = '("Amiri", "Libertinus Serif", "New Computer Modern", "Geeza Pro", "New Computer Modern Math", "DejaVu Sans Mono",)';
    expect(book.typ).toContain(`#set text(font: ${families}, fallback: false, size: 10.5pt, lang: "en")`);
    expect(book.typ).toContain('#show raw: set text(font: ("DejaVu Sans Mono", "Amiri", ');
    expect(textFamilies(bookFonts(["Libertinus Serif"]))).toEqual(["Libertinus Serif", "New Computer Modern", "New Computer Modern Math", "DejaVu Sans Mono"]);
  });

  test("a family name is never read as Typst", () => {
    const hostile = 'x", "y"); #panic("zzz") //';
    const made = one("# A\n\nText.\n", { settings: { book_style: { fonts: [hostile] } } });
    const code = made.typ.split("\n").filter((line) => !line.startsWith("//")).join("\n").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    expect(code).not.toContain("panic");
  });

  test("a face is told apart by the name a PDF gives it", () => {
    expect(["LibertinusSerif-Regular", "NewCM10-Regular", "NewCMMath-Regular", "DejaVuSansMono", "GeezaPro", "STSongti-SC-Regular"].map(builtInFace))
      .toEqual([true, true, true, true, false, false]);
  });
});
