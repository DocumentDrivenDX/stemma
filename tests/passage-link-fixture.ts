// An invented chapter in an invented Word file, taken over through the built
// command line, with invented page-numbered text for two of the three works it
// cites. Used by passage-link.test.ts and passage-link-browser.test.ts, each of
// which calls `bundleCli` first.
import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Corpus, loadCorpus } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { catalogFixture } from "./small-project.ts";
import { zip } from "./helpers.ts";
import { ACQUIRED, AUTHOR, Book } from "./sources-book.ts";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const paragraph = (text: string, style = "", footnote?: number) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r>${footnote === undefined ? "" : `<w:r><w:footnoteReference w:id="${footnote}"/></w:r>`}</w:p>`;

function chapterFile(): Uint8Array {
  const body = [
    paragraph("The Tolls of an Invented River", "H1"),
    paragraph('The toll was "paid in salt at the old landing" (Adair 2017, 12).'),
    paragraph("The keeper left one account of the weir.", "", 2),
    paragraph("The lock books were kept by one family for three generations. (Adair 2017, 13–14)", "Quote"),
    paragraph('Each autumn took "the miller\'s share" first (Adair 2017, 12).'),
    paragraph('The toll, again, was "paid in salt at the old landing" (Adair 2017, 12).'),
    paragraph('The river ran "very low" that year (Brel 2001, 5).'),
    paragraph('The gate was "painted red every spring" (Adair 2017, 12).'),
    paragraph('Someone wrote that it "sank without a trace" (Brel 2001, 4).'),
    paragraph('A work with no text here says "held nowhere at all" (Corso 1999, 3).'),
    paragraph("This sentence quotes nothing (Adair 2017, 12)."),
    paragraph('The inventory lists "three iron paddles" (Adair 2017, 14; Brel 2001, 5).'),
    paragraph('A page is not cited for the "toll house" (Brel 2001).'),
    paragraph("References", "H1"),
    ...["Adair, Mary. 2017. Rivers of salt.", "Brel, K. 2001. Weirs.", "Corso, L. 1999. Locks."].map((entry) => paragraph(entry)),
  ].join("");
  return zip({
    "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `<w:styles ${W}><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Quote"><w:name w:val="Quote"/></w:style></w:styles>`,
    "word/footnotes.xml": `<w:footnotes ${W}><w:footnote w:id="2">${paragraph('He adds that it was "never rebuilt after the flood" (Brel 2001, 4).')}</w:footnote></w:footnotes>`,
  });
}

const page = (index: number, label: string, text: string) =>
  `<!-- stemma:page index="${index}" label="${label}" basis="page_image" -->\n<!-- stemma:block role="paragraph" -->\n${text}`;

const TEXTS: Record<string, string[]> = {
  adair2017: [
    "On the lower river the toll was paid in salt at the old landing, and each autumn took the miller’s share before any other.",
    "The lock books were kept by one family for three genera-\ntions. Nothing else of theirs survives.",
    "The inventory names three iron paddles. The gate was painted red every spring.",
  ],
  brel2001: [
    "The weir fell in a wet year and was never rebuilt after the flood. A toll house stood by it.",
    "In July the river was very low, and in August it was very low again. No three iron paddles were found.",
  ],
};
const FIRST_PAGE: Record<string, number> = { adair2017: 12, brel2001: 4 };

export const corpusOf = (book: Book): Corpus => loadCorpus(readProject(book.project));

export interface Citing { id: string; record: Record<string, any> }

export interface TakenOver {
  book: Book;
  chapter: string;
  /** The chapter file, by its path in the project. */
  path: string;
  /** The source takeover made for a key. */
  source: (key: string) => string;
  /** Converts the invented text of a work into the project, as an author does after takeover. */
  hold: (key: string) => void;
}

export function takenOverChapter(converted = false): TakenOver {
  const book = new Book();
  if (converted) {
    book.source("unrelatedfixture");
    catalogFixture(book.project);
  }
  const file = join(book.base, "tolls.docx");
  writeFileSync(file, chapterFile());
  const taken = book.run("takeover", file);
  expect(taken.code, taken.out + taken.err).toBe(1);
  const corpus = corpusOf(book);
  const path = corpus.manuscript[0]!.path;
  // A quotation in a sentence with two citations is tied to neither until the author says which.
  const text = book.read(path);
  const tied = text.replace('"three iron paddles"', '[three iron paddles]{.quote cite="1"}');
  expect(tied).not.toBe(text);
  book.write(path, tied);
  const source = (key: string) => corpus.records.find((f) => f.data?.kind === "source" && f.data.citation_key === key)!.data!.id as string;
  return {
    book, path, chapter: path.slice("manuscript/".length, -".md".length), source,
    hold: (key) => {
      const pages = TEXTS[key]!.map((words, i) => page(i, String(FIRST_PAGE[key]! + i), words)).join("\n");
      const made = book.run("source", "convert", "--source", source(key), ...AUTHOR, ...ACQUIRED, "--method", "manual",
        "--held-at", "an invented shelf", "--description", "An invented paper copy", "--transcription", book.file(`${key}.txt`, pages));
      expect(made.code, made.out + made.err).toBeLessThan(2);
    },
  };
}
