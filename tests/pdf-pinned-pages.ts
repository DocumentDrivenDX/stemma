// Invented PDF books that lead the version 3 PDF source rules (CONTRACT-007 I)
// through their paths, for tests/pdf-rules-pinned.test.ts. Changing a page here
// changes its pinned digests. Every word is invented.
import type { Label } from "@stemma/extract";
import type { PdfLineSpec, PdfOptions } from "./pdf.ts";

type Segment = PdfLineSpec["segments"][number];

const at = (text: string | Segment[], y: number, x = 72, size = 10): PdfLineSpec =>
  ({ segments: typeof text === "string" ? [{ text }] : text, x, y, size });
const up = (text: string): Segment => ({ text, size: 6, rise: 4 });
const raised = (number: string, text: string, y: number, x = 72): PdfLineSpec => at([up(number), { text: ` ${text}`, size: 8 }], y, x, 8);
const small = (text: string, y: number, x = 72): PdfLineSpec => at(text, y, x, 8);
const heading = (text: string, y: number, x = 72): PdfLineSpec => at(text, y, x, 16);

/** Prose lines under a height, different on each page, so that only the running head recurs. */
const body = (word: string, y: number): PdfLineSpec[] => [
  `The invented ${word} wardens kept a roll of every boat that came by night.`,
  `Their ${word} roll names the master, the cargo and the toll that was taken.`,
  `No ${word} entry in it is older than the made-up charter of the lower gate.`,
  `A later ${word} hand added the sums, which do not always agree with it.`,
].map((text, i) => at(text, y - i * 14));

const RUNNING_HEAD = "THE INVENTED GATE ROLLS";
/** A page with a recurring head and a printed number at its foot. */
const framed = (folio: string, lines: PdfLineSpec[]): PdfLineSpec[] => [at(RUNNING_HEAD, 770), ...lines, at(folio, 40, 290)];

/**
 * Running heads and page numbers; footnotes by number and by symbol; two headed
 * notes sections with numbering that restarts, one with a note that nothing
 * refers to and one carried over a page; a headed run with a gap in its numbers;
 * and a reference list's title after the last section.
 */
const HEADED_PAGES: PdfLineSpec[][] = [
  framed("11", [
    heading("Of the First Gate", 720),
    ...body("weir", 690),
    at([{ text: "The first roll is lost." }, up("1")], 620),
    at([{ text: "A toll was paid in reeds." }, up("*")], 606),
    at([{ text: "The second roll survives." }, up("2")], 592),
    small("* An invented footnote on reeds, set at the foot.", 90),
    small("It runs on to a second line of its own.", 80),
  ]),
  framed("12", [
    ...body("ferry", 720),
    at([{ text: "The third claim stands." }, up("3")], 650),
    at("Notes", 600, 72, 14),
    raised("1", "See the invented Gate Book, leaf two.", 576),
    raised("2", "The invented clerk says as much.", 564),
    small("He says it twice, in a made-up letter.", 554, 82),
    raised("3", "A note that goes on to the next page,", 542),
  ]),
  framed("13", [
    small("where it ends after one line more.", 720, 82),
    raised("4", "A note that no raised number refers to.", 708),
    heading("Of the Second Gate", 660),
    ...body("sluice", 630),
    at([{ text: "Numbering starts again here." }, up("1")], 560),
    at([{ text: "And it goes on." }, up("2")], 546),
  ]),
  framed("14", [
    at("Endnotes", 720, 72, 10),
    raised("1", "The first note of the second section.", 696),
    raised("2", "The second note of the second section.", 684),
    heading("Of the Third Gate", 620),
    ...body("lock", 590),
    at([{ text: "The last claim is made." }, up("1")], 520),
  ]),
  framed("15", [
    at("Notes", 720),
    raised("1", "A note whose run has a gap after it.", 696),
    raised("3", "The third, with no second before it.", 684),
    heading("References", 620),
    at("Reed, A. 1900. An Invented Account of Gates.", 590),
  ]),
];

/** Notes with no heading, in one smaller size to the end of the file, with raised numbers, as a word processor prints them. */
const END_PAGES: PdfLineSpec[][] = [
  framed("1", [
    ...body("mill", 720),
    at([{ text: "The miller's count is invented." }, up("1"), { text: " So is the sum." }, up("2")], 650),
    at([{ text: "One more is claimed." }, up("3")], 636),
  ]),
  framed("2", [
    ...body("kiln", 720),
    raised("1", "First note, with no heading over it.", 200),
    small("1. A line in it that opens with a number and a stop.", 190, 90),
    raised("2", "Second note of the same size.", 178),
  ]),
  framed("3", [
    raised("3", "Third note, which ends the file.", 720),
  ]),
];

/** One side of a two-column page, written line by line in turn with the other, so that only reading order parts them. */
const interleaved = (left: PdfLineSpec[], right: PdfLineSpec[]): PdfLineSpec[] =>
  Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [left[i], right[i]]).flat().filter((l) => l !== undefined);

const side = (x: number, y: number, lines: (string | Segment[])[]): PdfLineSpec[] => lines.map((text, i) => at(text, y - i * 14, x));

/** Two columns on both pages, with raised numbers in each and a headed notes section that runs down the right column. */
const COLUMN_PAGES: PdfLineSpec[][] = [
  interleaved(
    side(40, 700, ["Left one tells of eels.", [{ text: "Left two makes a claim." }, up("1")], "Left three goes on.", "Left four goes on.", "Left five goes on.", "Left six ends here."]),
    side(330, 560,["Right one tells of salt.", [{ text: "Right two makes another." }, up("2")], "Right three goes on.", "Right four goes on.", "Right five goes on.", "Right six ends here."]),
  ),
  interleaved(
    side(40, 700, ["Left words on page two.", [{ text: "Here is a third claim." }, up("3")], "Left lines go on.", "Left lines go on yet.", "Left lines still go.", "The left column ends."]),
    [
      at("Notes", 560, 330),
      raised("1", "Column note the first.", 540, 330),
      small("Its second line.", 530, 340),
      raised("2", "Column note the second.", 518, 330),
      raised("3", "Column note the third.", 506, 330),
      small("Its second line too.", 496, 340),
    ],
  ),
];

/** Notes numbered in Roman numerals, a number followed by a full stop, and pages that are not framed. */
const ROMAN_PAGES: PdfLineSpec[][] = [
  [...body("tithe", 720), at([{ text: "A barn is claimed." }, up("i")], 650), at([{ text: "A loft is claimed." }, up("ii")], 636)],
  [
    at("Notes", 720),
    small("i. The invented barn roll.", 696),
    small("ii. The invented loft roll,", 684),
    small("which is shorter.", 674, 82),
  ],
];

export interface PinnedBook { name: string; options: PdfOptions; labels?: Map<number, Label> }

const printed = (folios: string[]): Map<number, Label> =>
  new Map(folios.map((label, i) => [i, { status: "labelled", label, basis: "printed_sequence" }]));

export const PINNED_BOOKS: PinnedBook[] = [
  { name: "headed notes sections", options: { pages: HEADED_PAGES }, labels: printed(["11", "12", "13", "14", "15"]) },
  // With no page labels, the reader's own removal of page numbers is what keeps them out of the notes.
  { name: "headed notes sections with no page labels", options: { pages: HEADED_PAGES } },
  { name: "notes at the end of the file", options: { pages: END_PAGES }, labels: printed(["1", "2", "3"]) },
  { name: "two columns", options: { pages: COLUMN_PAGES } },
  { name: "Roman numerals", options: { pages: ROMAN_PAGES } },
];
