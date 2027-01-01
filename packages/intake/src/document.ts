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
