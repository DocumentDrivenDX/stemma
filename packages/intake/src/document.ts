// The neutral document that the reference-list reader and the author-date
// matcher read. A format reader builds it; no format's own shapes appear here.

export type Location = "body" | "footnote" | "endnote" | "table" | "caption";

export interface Paragraph {
  text: string;
  location: Location;
  /** 1 is the highest level. Only a body paragraph's level counts. A heading is a body paragraph. */
  headingLevel?: number;
  /** For a note, the label that marks it in the text. */
  note?: string;
  /** Where this paragraph's text refers to notes. A reference adds no text. The matcher does not use it. */
  noteRefs?: { at: number; location: "footnote" | "endnote"; note: string }[];
  /** For a paragraph in a table, its table, row, and cell, each counted from 1. The matcher does not use it. */
  table?: { table: number; row: number; cell: number };
  /**
   * Offsets where what stands on the two sides may not belong together. Offset 0
   * or the text's length means that the paragraph's start or end may be false.
   * A reader sets these where it cannot vouch for its text (CONTRACT-003 I).
   * A mark only ever removes or withholds a link.
   */
  seams?: number[];
  /** Offsets just after a hyphen kept where two lines were joined: it may or may not belong to the word. */
  hyphens?: number[];
  /** For a reading of pages, the lines the paragraph was made from, in order. */
  lines?: LinePlace[];
}

/** One printed line of a paragraph: its page, counted from 1, its rectangle, and where its text lies in the paragraph's. */
export interface LinePlace {
  page: number;
  /** Its place among the page's lines in the order the file gives them, counted from 1, download stamps left out. */
  line: number;
  box: { x0: number; y0: number; x1: number; y1: number };
  start: number;
  end: number;
}

/** One manuscript file. Paragraphs are in document order, each note after the paragraph that refers to it. */
export interface Document {
  file: string;
  paragraphs: Paragraph[];
  /** Pages, counted from 1, whose text was not read. */
  unreadPages?: number[];
  /**
   * Paragraphs that start a reference list whose entries the reader could not
   * separate. Such a list has no entries and ends at that paragraph; the
   * paragraphs after it are ordinary text.
   */
  unseparatedLists?: number[];
}

/** A place in a document: the paragraph's index, and offsets into its text in UTF-16 units. */
export interface Position {
  file: string;
  paragraph: number;
  start: number;
  end: number;
}
