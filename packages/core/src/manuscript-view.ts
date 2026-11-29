// The shape of the manuscript view (`stemma.manuscript/0`; CONTRACT-005 L): the
// assembled report as an export read it, with what each quotation, citation and
// bibliography entry rests on. `publish` makes it from the data the report is
// built from, `graph` writes it, and the explorer reads it. None of them finds a
// link by matching text.
import type { SourceView, ViewWork } from "./source-view.ts";

export const MANUSCRIPT_SCHEMA = "stemma.manuscript/0";

export type ManuscriptPart =
  /** The Markdown subset the Typst output reads: `*italic*` and bare web addresses. */
  | { kind: "text"; text: string }
  | { kind: "quotation"; id: string }
  | { kind: "note"; number: number }
  /** Text left out because it begins as a path on someone's machine. */
  | { kind: "withheld" };

export type ManuscriptBlock = { kind: "text"; level?: 1 | 2 | 3; parts: ManuscriptPart[] } | { kind: "bibliography" };

export interface ManuscriptCitation {
  /** The quotations the citation supports, in order. */
  quotations: string[];
  /** The formatted citation, without the quotations the note gives before it. */
  text?: string;
  withheld?: string;
  /** The cited source. */
  source?: string;
  /** The source whose bibliography entry lists it: a printed letter is listed under its collection. */
  entry?: string;
}

export interface ManuscriptNote {
  number: number;
  citations: ManuscriptCitation[];
  comment?: ManuscriptPart[];
}

export interface ManuscriptQuotation {
  /** Only what `build report` would give, of a quotation that is not broken. */
  text?: string;
  /** The words the report's list sets in italics, each marked `*word*` in the text. */
  italic?: string[];
  /** Preformatted text or a table, which the report prints as a block: the lines of `text` count. */
  block?: boolean;
  /** How the report's text differs from the source text. */
  changes: string[];
  view: SourceView;
}

export interface ManuscriptEntry {
  source?: string;
  text?: string;
  withheld?: string;
  /** Every note citation listed under this entry, by its index in the note. */
  places: { note: number; citation: number }[];
  /** Quotations of a work listed here, given in the text or a comment, that no citation lists. */
  quoted: { quotation: string; note?: number; block?: number }[];
}

export interface ManuscriptView {
  schema: typeof MANUSCRIPT_SCHEMA;
  state: "none" | "unavailable" | "read";
  why?: string;
  inputs?: { directory: string; template: string };
  blocks: ManuscriptBlock[];
  notes: ManuscriptNote[];
  quotations: Record<string, ManuscriptQuotation>;
  bibliography: ManuscriptEntry[];
  works: Record<string, ViewWork>;
  problems: string[];
  /** The chapter files of the manuscript, when the project has any (CONTRACT-005 L, "The chapter files"). */
  chapters?: ChaptersView;
}

/** A stretch of formatted text from the citation processor. */
export interface FormattedRun { text: string; italic?: true }

/** Text of a chapter, as data: nothing in it is read as markup. */
export type ChapterPart =
  | { kind: "text"; text: string; emphasis?: true; strong?: true; lang?: string; dir?: "ltr" | "rtl" }
  /** The marker of a note, by its number in `notes`. */
  | { kind: "note"; note: number }
  /** A citation cluster where it stands in its note: `items` are indexes into the note's citations, which hold its words. */
  | { kind: "cluster"; items: number[] }
  | { kind: "break" }
  /** Text left out because it begins as a path on someone's machine. */
  | { kind: "withheld" };

export type ChapterNode =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; parts: ChapterPart[] }
  | { kind: "paragraph"; parts: ChapterPart[] }
  | { kind: "quote"; lang?: string; dir?: "ltr" | "rtl"; children: ChapterNode[] }
  | { kind: "list"; ordered: boolean; start?: number; items: ChapterNode[][] }
  | { kind: "table"; head: ChapterPart[][]; rows: ChapterPart[][][]; caption?: ChapterPart[] }
  /** No image is loaded or shown. */
  | { kind: "figure"; alt?: string; caption?: ChapterPart[] }
  | { kind: "alternatives"; children: ChapterNode[] }
  /** Content marked unconverted, as written. Absent when it is withheld. */
  | { kind: "unconverted"; text?: string };

/** Where a citing sentence stood in the file takeover read, as the records say. Nothing is found by matching text. */
export interface OriginalPlace {
  /** The name of the file that was taken over. */
  file?: string;
  /** Where the citation stood in it. */
  citation?: string;
  /** Where the sentence stood in it, as the record of a claim of this sentence says. */
  sentence?: string;
  /** The sentence is no longer the one takeover read. */
  sentence_changed?: true;
}

/** One citation item of a chapter. */
export interface ChapterCitation {
  /** The key as the chapter writes it; `?` for one tied to no source. */
  key: string;
  /** The cited place as the chapter writes it. */
  locator?: string;
  source?: string;
  /** The source whose bibliography entry lists it. */
  entry?: string;
  /** The formatted words of its whole cluster, which the items of one cluster share. */
  text?: FormattedRun[];
  /** Why the cluster has no words. */
  withheld?: string;
  /** For a citation tied to no source: what takeover found. */
  as_found?: string;
  /** The sentence that holds it, as the chapter reads now. */
  sentence?: string;
  /** The words the chapter quotes and attributes to this citation. */
  quoted: string[];
  /** The passage's words as `build draft` puts them in the note, only where they are highlighted. */
  note_quotation?: { text: string; block?: true };
  original?: OriginalPlace;
  /** A source view of this citation as the chapter cites it now (K). */
  view: SourceView;
}

export interface ChapterNote {
  /** Its place among all notes in the order their markers stand, from 1: what a route names. */
  number: number;
  /** The number printed at its marker. Footnotes and endnotes are two series. */
  label: string;
  endnote: boolean;
  /** Whether the chapter writes this note. Otherwise it stands for citations in the running text. */
  written: boolean;
  body: ChapterNode[];
  citations: ChapterCitation[];
}

export interface ChapterText {
  path: string;
  title?: string;
  body: ChapterNode[];
  /** The numbers of the chapter's endnotes, printed after its text. */
  endnotes: number[];
}

export interface ChaptersView {
  state: "read" | "unavailable";
  why?: string;
  chapters: ChapterText[];
  notes: ChapterNote[];
  bibliography: { source?: string; text?: FormattedRun[]; withheld?: string; places: { note: number; citation: number }[] }[];
  works: Record<string, ViewWork>;
  /** What was left out or could not be read or formatted, in words. */
  problems: string[];
}

export const emptyChapters = (why: string, problems: string[] = []): ChaptersView =>
  ({ state: "unavailable", why, chapters: [], notes: [], bibliography: [], works: {}, problems });

export const emptyManuscript = (state: "none" | "unavailable", why?: string): ManuscriptView => ({
  schema: MANUSCRIPT_SCHEMA, state, ...(why === undefined ? {} : { why }),
  blocks: [], notes: [], quotations: {}, bibliography: [], works: {}, problems: [],
});

export interface Run { kind: "text" | "italic" | "link"; text: string }

/** The Markdown subset of manuscript text and formatted citations, as the Typst output reads it: `*italic*` and bare web addresses. */
export function inlineRuns(text: string): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(/\*([^*]+)\*|https?:\/\/\S+?(?=[.,;)]?(?:\s|$))/g)) {
    if (m.index > at) runs.push({ kind: "text", text: text.slice(at, m.index) });
    runs.push(m[1] === undefined ? { kind: "link", text: m[0] } : { kind: "italic", text: m[1] });
    at = m.index + m[0].length;
  }
  if (at < text.length) runs.push({ kind: "text", text: text.slice(at) });
  return runs;
}

/**
 * A quotation's words as they go inside Stemma's own double quotation marks:
 * curly double marks of its own are printed single. Straight double marks stay,
 * since in quoted commands and names they are part of what is quoted
 * (CONTRACT-006 I). Only these marks change, and the length stays the same.
 */
export const runInQuotation = (text: string): string => text.replaceAll("“", "‘").replaceAll("”", "’");

/**
 * A quotation's words. Only the italics the report's list names are applied:
 * any other asterisk is one of the source's own characters.
 */
export function quotationRuns(text: string, italic: string[] = []): Run[] {
  let runs: Run[] = [{ kind: "text", text }];
  for (const word of italic) {
    const marked = `*${word}*`;
    runs = runs.flatMap((run): Run[] => (run.kind !== "text" ? [run] : run.text.split(marked)
      .flatMap((piece, i): Run[] => [...(i > 0 ? [{ kind: "italic" as const, text: word }] : []), ...(piece ? [{ kind: "text" as const, text: piece }] : [])])));
  }
  return runs;
}
