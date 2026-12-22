import type { Styling } from "@stemma/manuscript";

export type Location = "body" | "footnote" | "endnote" | "table" | "caption";

export interface ListPlace {
  list: string;
  level: number;
  ordered: boolean;
  number?: number;
  delimiter?: "." | ")";
  label?: string;
}

export interface Paragraph {
  text: string;
  location: Location;
  headingLevel?: number;
  note?: string;
  noteRefs?: { at: number; location: "footnote" | "endnote"; note: string }[];
  table?: { table: number; row: number; cell: number };
  /**
   * Offsets where what stands on the two sides may not belong together. Offset 0
   * or the text's length means that the paragraph's start or end may be false.
   * A reader sets these where it cannot vouch for its text (CONTRACT-003 I).
   * A mark only ever removes or withholds a link.
   */
  seams?: number[];
  hyphens?: number[];
  lines?: LinePlace[];
  styles?: Styling[];
  quote?: true;
  list?: ListPlace;
}

export interface LinePlace {
  page: number;
  line: number;
  box: { x0: number; y0: number; x1: number; y1: number };
  start: number;
  end: number;
}

export interface Document {
  file: string;
  paragraphs: Paragraph[];
  unreadPages?: number[];
  unseparatedLists?: number[];
}

export interface Position {
  file: string;
  paragraph: number;
  start: number;
  end: number;
}
