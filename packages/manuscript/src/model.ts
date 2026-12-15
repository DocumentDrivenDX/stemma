// The parsed manuscript that checks, build and preview share (CONTRACT-006 D).

export interface Position { line: number; column: number }

export type ProblemCode = "manuscript_unsupported" | "manuscript_syntax" | "manuscript_duplicate_id";

/** Says what is wrong and where. `detail` never holds manuscript text. */
export interface ManuscriptProblem extends Position { path: string; code: ProblemCode; detail: string }

export interface Locator { label: string; value: string }

export interface Citation extends Position {
  /** A citation key, or `?` for an unbound occurrence. */
  key: string;
  /** The `citation` record an occurrence from takeover links to. */
  id?: string;
  locator?: Locator;
  prefix?: string;
  suffix?: string;
  mode?: "suppress-author" | "author-only";
  /** The sentence it belongs to, as an index into the chapter's sentences. */
  sentence: number;
  /** Its place among equal occurrences (key and locator) in that sentence, from 0. */
  ordinal: number;
}

/** Which kind of note a label names (CONTRACT-006 E). Both are read alike; a build prints them in different places. */
export type NoteKind = "footnote" | "endnote";

export const noteKindOf = (label: string): NoteKind => (label.startsWith("en-") ? "endnote" : "footnote");

/** The kind with its article, for what a problem says. */
export const a = (kind: NoteKind): string => (kind === "endnote" ? "an endnote" : "a footnote");

export interface Sentence extends Position {
  /** Plain text without citations or marker syntax, normalized (CONTRACT-001 E). */
  text: string;
  sha256: string;
  block: number;
  /** Where it lies in its block's text, for a renderer that marks it (CONTRACT-006 H). */
  start: number;
  end: number;
  /** The note's label, for a sentence inside a footnote or an endnote. */
  note?: string;
  noteKind?: NoteKind;
  /**
   * Citations in reading order. A note that holds only citations adds them
   * here, at its marker.
   */
  citations: Citation[];
}

/** `caption` is a figure's or a table's caption; `cell` is one cell of a table. */
export type BlockKind = "heading" | "paragraph" | "caption" | "cell" | "unconverted";

export type Mark = "quote" | "claim" | "needs-source" | "not-quote";

export type Direction = "ltr" | "rtl";

/** The language and direction of a span or a block quote, as written. */
export interface Language { lang?: string; dir?: Direction }

/** What holds over a stretch of a block's text. */
export type Format =
  | { type: "emphasis" }
  | { type: "strong" }
  | ({ type: "span"; mark?: Mark } & Language);

export type ReferenceForm = "number" | "page";

/** A cross-reference, `[](#id){.ref form="…"}`. It has no text of its own: a build writes the number or page. */
export interface CrossReference extends Position {
  /** The anchor it names, which may be in another chapter or nowhere. */
  id: string;
  form: ReferenceForm;
}

/** The values of an index entry, `[]{.index term="…"}`. No check reads them. */
export interface IndexTerm { term: string; sub?: string; sort?: string; index?: string }

export interface IndexEntry extends Position, IndexTerm {
  /** The block that holds it, as an index into the chapter's blocks. */
  block: number;
  /** The sentence it stands in or after. Absent where the block has no sentences of its own. */
  sentence?: number;
}

export interface ReferenceUse extends CrossReference { block: number; sentence?: number }

export type AnchorKind = "section" | "figure" | "table" | "alternatives";

/** A place a cross-reference can name: a heading with `{#sec-…}`, a figure, a table or an alternatives section. */
export interface Anchor extends Position { id: string; type: AnchorKind }

/**
 * What stands in a block's text and between its characters, in the order it was
 * written. `offset` points into `Block.text`. A renderer walks the text and
 * these together. An `open` and its `close` pair up by their order; a bracketed
 * span and emphasis may cross each other, so they need not nest.
 */
export type InlineEvent = { offset: number } & (
  | { type: "open" | "close"; format: Format }
  /** One cluster as written: its items are formatted together. Indexes into the chapter's citations. */
  | { type: "citations"; citations: number[] }
  /** The marker of a footnote or an endnote; its content is in the chapter's notes. */
  | { type: "note"; note: string; noteKind: NoteKind }
  | { type: "reference"; id: string; form: ReferenceForm }
  | ({ type: "index" } & IndexTerm)
  /** A hard line break: the line feed at `offset` is kept. Any other line feed in the text is a soft break. */
  | { type: "break" }
);

export interface Block extends Position {
  kind: BlockKind;
  /** Heading level 1 to 4. */
  level?: number;
  /** A heading's `#sec-id`, or an unconverted block's intake item. */
  id?: string;
  /** Whether a block quote or a list holds it. The chapter's tree says which, and how they nest. */
  quoted: boolean;
  list: boolean;
  /** The label of the note that holds it. */
  note?: string;
  noteKind?: NoteKind;
  /** Plain text. For an unconverted block, its lines as written. */
  text: string;
  /** Empty for an unconverted block, which is typeset as it stands. */
  inline: InlineEvent[];
}

export type ColumnAlignment = "default" | "left" | "center" | "right";

/**
 * The chapter's structure, for a renderer. Its leaves are indexes into the
 * chapter's blocks, so that checks and a build read one parsed text (D).
 */
export type Node = Position & (
  | { type: "block"; block: number }
  /** `language` is that of the attribute line, which the outermost quote carries. */
  | { type: "quote"; language?: Language; children: Node[] }
  /**
   * `start` is the first number of an ordered list. `delimiter` is the bullet,
   * or the `.` or `)` after a number. A list that is not `tight` has a blank
   * line between items or between the blocks of one.
   */
  | { type: "list"; ordered: boolean; start?: number; delimiter: string; tight: boolean; items: Node[][] }
  /** `sha256` and `media` name the image file; no check compares them with a file. `caption` is a block. */
  | { type: "figure"; id: string; sha256: string; media: string; alt?: string; width?: string; caption?: number }
  /** `head` and each of `rows` are cell blocks, one for each column. */
  | { type: "table"; id: string; columns: ColumnAlignment[]; head: number[]; rows: number[][]; caption?: number }
  | { type: "alternatives"; id: string; children: Node[] }
);

/** A footnote's or an endnote's content, in the order the file defines the notes. */
export interface Note extends Position { note: string; noteKind: NoteKind; children: Node[] }

export interface Quotation extends Position {
  form: "marked" | "block" | "double";
  /** The quoted words, without surrounding quotation marks. */
  text: string;
  sentence?: number;
  /** The citation it quotes. Absent when it cannot be told. */
  citation?: Citation;
  /**
   * The distinct keys of the candidate citations when two or more compete for
   * this quotation, in reading order; absent when at most one key competes.
   * It records that no single key owns the quote; it does not resolve it, so
   * `citation` stays absent as long as attribution cannot tell.
   */
  keys?: string[];
}

/**
 * `sentence` is the one the span begins in, and `sentences` every one whose
 * words it holds some of, as indexes into the chapter's sentences.
 */
export interface ClaimSpan extends Position { ids: string[]; text: string; sentence?: number; sentences: number[]; citations: Citation[] }

export interface NeedsSource extends Position {
  text: string;
  /** The sentence the span begins in. */
  sentence?: number;
  /** A citation with a bound key and a locator is in the passage itself, or in a note whose marker lies in it or in a sentence it overlaps (`draft.marked`). */
  sourced: boolean;
}

export interface Passage extends Position { text: string }

export interface Chapter {
  path: string;
  id: string;
  /**
   * Every block that holds text: the body in reading order, then each note. A
   * table's cells come row by row, then its caption.
   */
  blocks: Block[];
  /** The body's structure. Note definitions are not in it: see `notes`. */
  body: Node[];
  notes: Note[];
  anchors: Anchor[];
  references: ReferenceUse[];
  indexEntries: IndexEntry[];
  sentences: Sentence[];
  citations: Citation[];
  quotations: Quotation[];
  claims: ClaimSpan[];
  needsSource: NeedsSource[];
  /** Words marked `.not-quote`; a report lists them. */
  notQuotes: Passage[];
  /** Double quotation marks with no partner, so what they quote was not read. */
  unpairedQuoteMarks: Position[];
}

export interface Manuscript {
  chapters: Chapter[];
  /** A file with a problem gives no chapter: no check over it can run. */
  problems: ManuscriptProblem[];
  /** Files under manuscript/ that are not chapter files, so nothing in them was read. */
  unread: string[];
}

export class Refusal extends Error {
  constructor(readonly code: ProblemCode, readonly detail: string, readonly at: Position) {
    super(`${code}: ${detail}`);
  }
}

export const unsupported = (detail: string, at: Position) => new Refusal("manuscript_unsupported", detail, at);
export const malformed = (detail: string, at: Position) => new Refusal("manuscript_syntax", detail, at);

/** `en-` with nothing after it is neither an endnote label nor a footnote label. */
export function checkLabel(label: string, at: Position): void {
  if (label === "en-") throw malformed("an endnote label has text after `en-`", at);
}
