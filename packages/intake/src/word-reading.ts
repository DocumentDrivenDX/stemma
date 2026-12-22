// reports beside it (CONTRACT-003 F, "The Word reader").
import type { Document } from "./document.ts";

export const WORD_REVISION_VIEW =
  "Insertions and move destinations are applied; deletions, move sources, and deleted table rows and cells are removed; a paragraph whose mark is removed joins the next.";

export const WORD_COVERAGE = [
  "No Word file saved by a named tool and version has been tested with this reader; its Word support is untested.",
  "The reader returns reference-manager fields as stored and reads their visible text as typed; takeover decodes the data of some forms.",
  "Text boxes, equations, symbols, headers, footers, document properties, charts, diagrams, imported chunks, and elements the reader does not know are reported, not converted.",
  "Images and embedded objects are not read; their names are listed.",
  "Hidden text is read as ordinary text. It is reported where it is set on the text itself, not where only a style hides it.",
  "Headings come from paragraph styles and outline levels, and captions from the Caption style. Other headings and captions are read as body text.",
  "A block quotation comes from a paragraph style, or a style it is based on, named Quote, Intense Quote, Block Text, Block Quote, Block Quotation, Quotation, or Quotations. A quotation set off only by indentation or other formatting is read as body text.",
  "A list comes from Word's numbering definitions. A paragraph numbered by a definition the file does not hold is read as an ordinary paragraph.",
  "Italic and bold are read where set on the text or by its character style, not where the paragraph's own style sets them, and right-to-left text where set on the text. Style rules that switch each other off are not worked out.",
  "Footnote and endnote labels are counted in order of reference and may differ from the marks Word prints.",
  "Style, numbering, setting, font, theme, and package parts are not examined for text.",
];

export interface Place {
  part: string;
  path: string;
  paragraph?: number;
  start?: number;
  end?: number;
  after?: number;
  comment?: string;
}

export type WordItemKind =
  | "text_box" | "shape_text" | "drawing" | "attribute_text" | "embedded_object" | "imported_chunk" | "equation"
  | "symbol" | "generated_text" | "list_number" | "hidden_text" | "ruby_text" | "placeholder_text" | "alternate_content"
  | "unknown_element" | "unexpected_text"
  | "unreferenced_note" | "missing_note" | "repeated_note_reference" | "unread_note_reference" | "missing_comment"
  | "header" | "footer" | "metadata" | "custom_data" | "chart" | "diagram" | "glossary" | "other_part";

export interface WordItem {
  kind: WordItemKind;
  text: string;
  place: Place;
  detail?: string;
}

export type WordFieldKind = "zotero" | "mendeley" | "endnote" | "citavi" | "word_citation" | "word_bibliography" | "other";

export interface WordField {
  kind: WordFieldKind;
  form: "field" | "simple_field" | "content_control" | "bookmark";
  instruction: string;
  data?: string;
  decoded: false;
  from: Place;
  to: Place;
}

export interface WordComment {
  id: string;
  author?: string;
  initials?: string;
  date?: string;
  text: string;
  anchor: "range" | "point" | "none";
  from?: Place;
  to?: Place;
  anchoredText?: string;
  onRemovedText?: true;
}

export type RevisionKind =
  | "insertion" | "deletion" | "move_to" | "move_from" | "paragraph_mark_inserted" | "paragraph_mark_removed"
  | "row_inserted" | "row_deleted" | "cell_inserted" | "cell_deleted" | "cell_merged" | "formatting";

export type WordUnkeptKind =
  | "underline" | "strikethrough" | "superscript" | "subscript" | "small_capitals" | "all_capitals" | "highlighting"
  | "roman_in_italic" | "unbold_in_bold" | "link";

export interface WordUnkept {
  kind: WordUnkeptKind;
  place: Place;
  detail?: string;
}

export interface Revision {
  kind: RevisionKind;
  author?: string;
  date?: string;
  place: Place;
}

export interface PartReport {
  name: string;
  disposition: "read" | "reported" | "not_read" | "support";
}

export interface WordAccount {
  values: number;
  converted: number;
  removed: number;
  reported: number;
  layout: number;
  duplicate: number;
}

export interface WordReading {
  file: string;
  sha256: string;
  size: number;
  support: "untested";
  revisionView: typeof WORD_REVISION_VIEW;
  coverage: string[];
  document: Document;
  comments: WordComment[];
  fields: WordField[];
  revisions: Revision[];
  items: WordItem[];
  unkept: WordUnkept[];
  parts: PartReport[];
  account: WordAccount;
}
