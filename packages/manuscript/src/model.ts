
export interface Position { line: number; column: number }

export type ProblemCode = "manuscript_unsupported" | "manuscript_syntax" | "manuscript_duplicate_id";

export interface ManuscriptProblem extends Position { path: string; code: ProblemCode; detail: string }

export interface Locator { label: string; value: string }

export interface Citation extends Position {
  key: string;
  id?: string;
  locator?: Locator;
  prefix?: string;
  suffix?: string;
  mode?: "suppress-author" | "author-only";
  sentence: number;
  ordinal: number;
}

export type NoteKind = "footnote" | "endnote";

export const noteKindOf = (label: string): NoteKind => (label.startsWith("en-") ? "endnote" : "footnote");

export const a = (kind: NoteKind): string => (kind === "endnote" ? "an endnote" : "a footnote");

export interface Sentence extends Position {
  text: string;
  sha256: string;
  block: number;
  start: number;
  end: number;
  note?: string;
  noteKind?: NoteKind;
  citations: Citation[];
}

export type BlockKind = "heading" | "paragraph" | "caption" | "cell" | "unconverted";

export type Mark = "quote" | "claim" | "needs-source" | "not-quote";

export type Direction = "ltr" | "rtl";

export interface Language { lang?: string; dir?: Direction }

export type Format =
  | { type: "emphasis" }
  | { type: "strong" }
  | ({ type: "span"; mark?: Mark } & Language);

export type ReferenceForm = "number" | "page";

export interface CrossReference extends Position {
  id: string;
  form: ReferenceForm;
}

export interface IndexTerm { term: string; sub?: string; sort?: string; index?: string }

export interface IndexEntry extends Position, IndexTerm {
  block: number;
  sentence?: number;
}

export interface ReferenceUse extends CrossReference { block: number; sentence?: number }

export type AnchorKind = "section" | "figure" | "table" | "alternatives";

export interface Anchor extends Position { id: string; type: AnchorKind }

export type InlineEvent = { offset: number } & (
  | { type: "open" | "close"; format: Format }
  | { type: "citations"; citations: number[] }
  | { type: "note"; note: string; noteKind: NoteKind }
  | { type: "reference"; id: string; form: ReferenceForm }
  | ({ type: "index" } & IndexTerm)
  | { type: "break" }
);

export interface Block extends Position {
  kind: BlockKind;
  level?: number;
  id?: string;
  quoted: boolean;
  list: boolean;
  note?: string;
  noteKind?: NoteKind;
  text: string;
  inline: InlineEvent[];
}

export type ColumnAlignment = "default" | "left" | "center" | "right";

export type Node = Position & (
  | { type: "block"; block: number }
  | { type: "quote"; language?: Language; children: Node[] }
  | { type: "list"; ordered: boolean; start?: number; delimiter: string; tight: boolean; items: Node[][] }
  | { type: "figure"; id: string; sha256: string; media: string; alt?: string; width?: string; caption?: number }
  | { type: "table"; id: string; columns: ColumnAlignment[]; head: number[]; rows: number[][]; caption?: number }
  | { type: "alternatives"; id: string; children: Node[] }
);

export interface Note extends Position { note: string; noteKind: NoteKind; children: Node[] }

export interface Quotation extends Position {
  form: "marked" | "block" | "double";
  text: string;
  sentence?: number;
  citation?: Citation;
  keys?: string[];
}

export interface ClaimSpan extends Position { ids: string[]; text: string; sentence?: number; sentences: number[]; citations: Citation[] }

export interface NeedsSource extends Position {
  text: string;
  sentence?: number;
  sourced: boolean;
}

export interface Passage extends Position { text: string }

export interface Chapter {
  path: string;
  id: string;
  blocks: Block[];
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
  notQuotes: Passage[];
  unpairedQuoteMarks: Position[];
}

export interface Manuscript {
  chapters: Chapter[];
  problems: ManuscriptProblem[];
  unread: string[];
}

export class Refusal extends Error {
  constructor(readonly code: ProblemCode, readonly detail: string, readonly at: Position) {
    super(`${code}: ${detail}`);
  }
}

export const unsupported = (detail: string, at: Position) => new Refusal("manuscript_unsupported", detail, at);
export const malformed = (detail: string, at: Position) => new Refusal("manuscript_syntax", detail, at);

export function checkLabel(label: string, at: Position): void {
  if (label === "en-") throw malformed("an endnote label has text after `en-`", at);
}
