// Invented PDF pages with code, a tagged table and numbered endnotes, for the
// tests of the PDF source rules (CONTRACT-007 I). Every word is invented.
import type { PdfLineSpec, PdfOptions } from "./pdf.ts";

/** A line of ordinary text at a height. */
export const prose = (text: string, y: number, x = 72): PdfLineSpec => ({ segments: [{ text }], x, y });

/** A line of fixed-width text; the indent is set by the line's place, as a PDF sets it, not by spaces. */
export const code = (text: string, y: number, more: Partial<PdfLineSpec> & { indent?: number } = {}): PdfLineSpec => {
  const { indent = 0, ...rest } = more;
  // A Courier character at 10 points is 6 units wide.
  return { segments: [{ text, mono: true }], x: 90 + indent * 6, y, ...rest };
};

/** Four lines of prose, different on each page, so that none reads as a running head. */
export const opening = (word: string): PdfLineSpec[] => [
  `The invented ${word} service reads its settings from one file at start.`,
  `Each ${word} setting below is made up, and so is every value given here.`,
  `A ${word} reader should keep the spacing of the file as the page shows it.`,
  `The ${word} service refuses a file whose indented lines have lost places.`,
].map((text, i) => prose(text, 740 - i * 14));

/** Code with indents, several spaces inside a line, a space typed as a space, and one blank line. */
export const CODE_PAGE: PdfLineSpec[] = [
  ...opening("harbour"),
  code("def moor(boat):", 660),
  code("if boat.draught > 3:", 648, { indent: 4 }),
  code("return    None   # too deep", 636, { indent: 8 }),
  code("return boat <& berth", 612, { indent: 4 }),
  prose("The lines above are the whole of the invented function.", 580),
];
export const CODE_TEXT = "def moor(boat):\n    if boat.draught > 3:\n        return    None   # too deep\n\n    return boat <& berth";

const cell = (text: string, x: number, y: number, mcid: number): PdfLineSpec => ({ segments: [{ text }], x, y, mcid });

/** A table whose rows, cells and header cells the file's own tags state. */
export const TABLE_PAGE: PdfLineSpec[] = [
  ...opening("lantern"),
  cell("Setting", 72, 660, 0), cell("Value", 250, 660, 1),
  cell("berths", 72, 646, 2), cell("12", 250, 646, 3),
  cell("tide | ebb", 72, 632, 4), cell("low", 250, 632, 5),
  prose("The table above lists the invented settings.", 600),
];
export const TABLE_TAGS: NonNullable<PdfOptions["tags"]>[number]["tree"] = {
  role: "Table",
  kids: [
    { role: "TR", kids: [{ role: "TH", kids: [0] }, { role: "TH", kids: [1] }] },
    { role: "TR", kids: [{ role: "TD", kids: [2] }, { role: "TD", kids: [3] }] },
    { role: "TR", kids: [{ role: "TD", kids: [4] }, { role: "TD", kids: [5] }] },
  ],
};
export const TABLE_TEXT = "| Setting | Value |\n| --- | --- |\n| berths | 12 |\n| tide \\| ebb | low |";

const up = (text: string) => ({ text, size: 6, rise: 4 });
const note = (number: string, text: string, y: number): PdfLineSpec => ({ segments: [up(number), { text: ` ${text}`, size: 8 }], x: 72, y, size: 8 });

/** Two pages of text with raised numbers, and a headed numbered notes section on the third. */
export const ENDNOTE_PAGES: PdfLineSpec[][] = [
  [...opening("granary"), { segments: [{ text: "The first claim is invented." }, up("1")], x: 72, y: 660 }],
  [...opening("orchard"), { segments: [{ text: "The second claim is invented too." }, up("2")], x: 72, y: 660 }],
  [
    { segments: [{ text: "Notes" }], x: 72, y: 700, size: 16 },
    note("1", "See the invented Toll Book, page nine, for the first claim.", 670),
    { segments: [{ text: "It is a made-up volume.", size: 8 }], x: 82, y: 660, size: 8 },
    note("2", "The keeper's invented letter says the second.", 648),
  ],
];

/** Pages whose notes are numbered with a gap, so that no section is read. */
export const BROKEN_NOTES: PdfLineSpec[][] = [
  ENDNOTE_PAGES[0]!, ENDNOTE_PAGES[1]!,
  [ENDNOTE_PAGES[2]![0]!, ENDNOTE_PAGES[2]![1]!, note("3", "A third note with no second.", 648)],
];

/** One file holding all three, as the pinned output of the earlier rules was made from. */
export const EVERYTHING: PdfOptions = {
  pages: [CODE_PAGE, TABLE_PAGE, ...ENDNOTE_PAGES],
  tags: [{ page: 1, tree: TABLE_TAGS }],
};
