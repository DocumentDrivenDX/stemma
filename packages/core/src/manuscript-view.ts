import type { SourceView, ViewWork } from "./source-view.ts";

export const MANUSCRIPT_SCHEMA = "stemma.manuscript/0";

export type ManuscriptPart =
  | { kind: "text"; text: string }
  | { kind: "quotation"; id: string }
  | { kind: "note"; number: number }
  | { kind: "withheld" };

export type ManuscriptBlock = { kind: "text"; level?: 1 | 2 | 3; parts: ManuscriptPart[] } | { kind: "bibliography" };

export interface ManuscriptCitation {
  quotations: string[];
  text?: string;
  withheld?: string;
  source?: string;
  entry?: string;
}

export interface ManuscriptNote {
  number: number;
  citations: ManuscriptCitation[];
  comment?: ManuscriptPart[];
}

export interface ManuscriptQuotation {
  text?: string;
  italic?: string[];
  block?: boolean;
  changes: string[];
  view: SourceView;
}

export interface ManuscriptEntry {
  source?: string;
  text?: string;
  withheld?: string;
  places: { note: number; citation: number }[];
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
  chapters?: ChaptersView;
}

export interface FormattedRun { text: string; italic?: true }

export type ChapterPart =
  | { kind: "text"; text: string; emphasis?: true; strong?: true; lang?: string; dir?: "ltr" | "rtl" }
  | { kind: "note"; note: number }
  | { kind: "cluster"; items: number[] }
  | { kind: "break" }
  | { kind: "withheld" };

export type ChapterNode =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; parts: ChapterPart[] }
  | { kind: "paragraph"; parts: ChapterPart[] }
  | { kind: "quote"; lang?: string; dir?: "ltr" | "rtl"; children: ChapterNode[] }
  | { kind: "list"; ordered: boolean; start?: number; items: ChapterNode[][] }
  | { kind: "table"; head: ChapterPart[][]; rows: ChapterPart[][][]; caption?: ChapterPart[] }
  | { kind: "figure"; alt?: string; caption?: ChapterPart[] }
  | { kind: "alternatives"; children: ChapterNode[] }
  | { kind: "unconverted"; text?: string };

export interface OriginalPlace {
  file?: string;
  citation?: string;
  sentence?: string;
  sentence_changed?: true;
}

export interface ChapterCitation {
  key: string;
  locator?: string;
  source?: string;
  entry?: string;
  text?: FormattedRun[];
  withheld?: string;
  as_found?: string;
  sentence?: string;
  quoted: string[];
  note_quotation?: { text: string; block?: true };
  original?: OriginalPlace;
  view: SourceView;
}

export interface ChapterNote {
  number: number;
  label: string;
  endnote: boolean;
  written: boolean;
  body: ChapterNode[];
  citations: ChapterCitation[];
}

export interface ChapterText {
  path: string;
  title?: string;
  body: ChapterNode[];
  endnotes: number[];
}

export interface ChaptersView {
  state: "read" | "unavailable";
  why?: string;
  chapters: ChapterText[];
  notes: ChapterNote[];
  bibliography: { source?: string; text?: FormattedRun[]; withheld?: string; places: { note: number; citation: number }[] }[];
  works: Record<string, ViewWork>;
  problems: string[];
}

export const emptyChapters = (why: string, problems: string[] = []): ChaptersView =>
  ({ state: "unavailable", why, chapters: [], notes: [], bibliography: [], works: {}, problems });

export const emptyManuscript = (state: "none" | "unavailable", why?: string): ManuscriptView => ({
  schema: MANUSCRIPT_SCHEMA, state, ...(why === undefined ? {} : { why }),
  blocks: [], notes: [], quotations: {}, bibliography: [], works: {}, problems: [],
});

export interface Run { kind: "text" | "italic" | "link"; text: string }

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

export const runInQuotation = (text: string): string => text.replaceAll("“", "‘").replaceAll("”", "’");

export function quotationRuns(text: string, italic: string[] = []): Run[] {
  let runs: Run[] = [{ kind: "text", text }];
  for (const word of italic) {
    const marked = `*${word}*`;
    runs = runs.flatMap((run): Run[] => (run.kind !== "text" ? [run] : run.text.split(marked)
      .flatMap((piece, i): Run[] => [...(i > 0 ? [{ kind: "italic" as const, text: word }] : []), ...(piece ? [{ kind: "text" as const, text: piece }] : [])])));
  }
  return runs;
}
