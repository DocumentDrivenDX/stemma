// (CONTRACT-003 I; SD-015, step P5): places by page and line, what the layout
import { fold as quoteFold, type PdfFactsPort } from "@stemma/core";
import type { Document, LinePlace, Paragraph } from "./document.ts";
import { dehyphenate } from "./marks.ts";
import { PDF_PROFILE, type PdfReading, type PdfReported, readPdfLayout } from "./pdf-reader.ts";
import { isStart } from "./lists.ts";
import type { Layout, NoteIn } from "./takeover-chapter.ts";
import type { WordReading } from "./word-reading.ts";

export const PDF_TAKEOVER_CODEC = "stemma takeover, PDF";

export const PDF_REVISION_VIEW = "The page text is read as printed. A PDF does not say which text was inserted or deleted under tracked changes.";

export const PDF_TAKEOVER_COVERAGE = [
  "No PDF saved by a named program and version has been tested with this reader; its PDF support is untested.",
  "One PDF file becomes one chapter. Chapter divisions inside a file are not detected.",
  "Paragraphs, headings, notes and reference lists are set only by the layout rules. A heading is found by its larger size alone.",
  "A footnote or endnote becomes citations only where all of it is full references, short forms, or ibid. that rules bind, with every word accounted for by the source's record, a page, or a lead-in, and where the layout reading of it is not in doubt. A note with other words stays as typed, and a typed reference binds only to a source that has a title: from a reference library or the project.",
  "A reference-list entry binds to a source only on an equal DOI, or on its first author's family name, year, and whole title, and never where its boundaries are in doubt. Otherwise it becomes its own source holding its text, author family names, and year. Nothing is merged, and no title is read from an entry.",
  "Comments, form values, and reported content are not examined for citations.",
  "Only double quotation marks are read as quotations. A quotation with no marks, such as an indented block, is not read as one.",
];

export async function readPdfManuscript(facts: PdfFactsPort, file: { name: string; bytes: Uint8Array }): Promise<PdfReading> {
  return readPdfLayout(file.name, await facts(file.bytes));
}

export function asManuscript(reading: PdfReading, file: { bytes: Uint8Array }, sha256: string): Pick<WordReading,
  "sha256" | "size" | "support" | "fields" | "comments" | "items" | "parts" | "revisions" | "coverage" | "document" | "unkept"> & { revisionView: string } {
  return {
    sha256, size: file.bytes.length, support: reading.support, fields: [], comments: [], items: [], parts: [], revisions: [], unkept: [],
    revisionView: PDF_REVISION_VIEW, coverage: reading.coverage, document: reading.document,
  };
}


function linesOf(paragraph: Paragraph, start?: number, end?: number): LinePlace[] {
  const all = paragraph.lines ?? [];
  const some = start === undefined ? all : all.filter((l) => l.end > start && l.start < (end ?? start + 1));
  return some.length > 0 ? some : all;
}

export function pageAndLine(lines: LinePlace[]): string {
  const [first] = lines;
  if (!first) return "page unknown";
  const last = lines.at(-1)!;
  if (first.page !== last.page) return `page ${first.page}, line ${first.line} to page ${last.page}, line ${last.line}`;
  const numbers = lines.map((l) => l.line);
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  return `page ${first.page}, ${low === high ? `line ${low}` : `lines ${low}-${high}`}`;
}

function noteName(note: Pick<NoteIn, "kind" | "number">): string {
  const dash = note.number.indexOf("-");
  const [group, number] = [note.number.slice(1, dash), note.number.slice(dash + 1)];
  return note.kind === "footnote" ? `footnote ${number}` : `endnote ${number} of section ${group}`;
}

export function pdfPositions(document: Document, found: Layout): (paragraph: number, start?: number, end?: number) => string {
  const note = new Map(found.notes.flatMap((n) => n.paragraphs.map((i) => [i, `${noteName(n)}, `] as const)));
  return (paragraph, start, end) =>
    `${pageAndLine(linesOf(document.paragraphs[paragraph]!, start, end))}, ${note.get(paragraph) ?? ""}paragraph ${paragraph + 1}${
      start === undefined ? "" : `, characters ${start}-${end}`}`;
}

const wordsAt = (text: string, from = 0): { word: string; start: number; end: number }[] =>
  [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ word: m[0], start: from + m.index, end: from + m.index + m[0].length }));

export function sentenceStretch(
  text: string, cuts: { start: number; end: number }[], sentence: string, near: number,
): { start: number; end: number } | undefined {
  const ordered = [...cuts].sort((a, b) => a.start - b.start);
  const kept = [...ordered, { start: text.length, end: text.length }]
    .flatMap((cut, i) => wordsAt(text.slice(i === 0 ? 0 : ordered[i - 1]!.end, cut.start), i === 0 ? 0 : ordered[i - 1]!.end));
  const wanted = wordsAt(sentence).map((w) => w.word);
  if (wanted.length === 0) return undefined;
  let best: { start: number; end: number } | undefined;
  const away = (s: { start: number; end: number }) => Math.max(0, s.start - near, near - s.end);
  for (let i = 0; i + wanted.length <= kept.length; i++) {
    if (!wanted.every((w, n) => kept[i + n]!.word === w)) continue;
    const here = { start: kept[i]!.start, end: kept[i + wanted.length - 1]!.end };
    if (!best || away(here) < away(best)) best = here;
  }
  return best;
}


export interface NoteDoubts {
  earlierUnbound: boolean;
  divided: (note: NoteIn) => boolean;
  previous: (note: NoteIn) => { note: NoteIn; shown: boolean } | undefined;
}

export function pdfNoteDoubts(reading: PdfReading, found: Layout): NoteDoubts {
  const { paragraphs } = reading.document;
  const divided = (note: NoteIn) => note.paragraphs.some((i) => (paragraphs[i]!.seams?.length ?? 0) > 0);
  const pageOf = (note: NoteIn) => paragraphs[note.paragraphs[0]!]!.lines![0]!.page;
  const numberOf = (note: NoteIn) => note.number.slice(note.number.indexOf("-") + 1);
  const group = (note: NoteIn) => note.number.slice(0, note.number.indexOf("-"));
  const lost = ["unread_page", "unpaired_foot_text", "unrecognized_notes", "unreferenced_note", "unpaired_marker"];
  return {
    earlierUnbound: reading.reported.some((r) => lost.includes(r.kind)),
    divided,
    previous: (note) => {
      const same = found.notes.filter((n) => n.kind === note.kind);
      const at = same.indexOf(note);
      if (note.kind === "endnote") {
        const before = same.find((n) => group(n) === group(note) && Number(numberOf(n)) === Number(numberOf(note)) - 1);
        return before ? { note: before, shown: !divided(before) } : undefined;
      }
      const before = same[at - 1];
      if (!before) return undefined;
      const [from, to] = [pageOf(before), pageOf(note)];
      const follows = /^\d+$/.test(numberOf(note)) && Number(numberOf(before)) === Number(numberOf(note)) - 1;
      const between = reading.reported.some((r) => (r.kind === "unread_page" || r.kind === "unpaired_foot_text") && r.page > from && r.page <= to);
      return { note: before, shown: follows && !between && !divided(before) };
    },
  };
}

export const withoutHyphens = (paragraph: Paragraph): string | undefined =>
  paragraph.hyphens?.length ? dehyphenate(paragraph.text, paragraph.hyphens) : undefined;


const EDGES = /^[^\p{L}\p{M}\p{N}|]+|[^\p{L}\p{M}\p{N}|]+$/gu;

export function keptHyphenWords(paragraphs: Paragraph[]): string[] {
  const words = new Set<string>();
  for (const { text, hyphens = [] } of paragraphs) {
    for (const mark of hyphens) {
      let start = mark;
      let end = mark;
      while (start > 0 && !/\s/u.test(text[start - 1]!)) start--;
      while (end < text.length && !/\s/u.test(text[end]!)) end++;
      const within = hyphens.filter((h) => h > start && h <= end).sort((a, b) => b - a);
      let word = text.slice(start, end);
      for (const h of within) word = `${word.slice(0, h - start)}|${word.slice(h - start)}`;
      const folded = quoteFold(word.replace(EDGES, ""), "quotation").text;
      if (/[-‐‑]\|/u.test(folded)) words.add(folded);
    }
  }
  return [...words].sort();
}


export interface PdfItemSaid { reason: string; as_found: string; position: string }

const STATE_WORDS: Record<string, string> = { no_text: "no text layer", invisible_text: "text drawn invisibly" };

export function pdfItems(reading: PdfReading, at: (paragraph: number) => string): PdfItemSaid[] {
  const placed = (r: PdfReported) => (r.paragraphs?.length ? at(r.paragraphs[0]!) : `page ${r.page}`);
  return [
    ...reading.reported.filter((r) => r.kind !== "unreferenced_note").map((r): PdfItemSaid => {
      if (r.kind === "unread_page") {
        const state = reading.pages[r.page - 1]!.state;
        return { reason: r.kind, position: `page ${r.page}`, as_found: `Page ${r.page} was not read: ${STATE_WORDS[state] ?? state}. ${r.detail ?? ""}`.trim() };
      }
      return { reason: r.kind, position: placed(r), as_found: [r.text, r.detail ?? ""].filter((t) => t !== "").join("\n") };
    }),
    ...reading.lists.filter((l) => !l.separable).map((l): PdfItemSaid => ({ reason: "list_not_separable", position: at(l.paragraph), as_found: l.message! })),
    ...reading.comments.map((c): PdfItemSaid => ({
      reason: "comment", position: `page ${c.page}`,
      as_found: `${c.author ? `${c.author}: ` : ""}${c.text.trim() === "" ? `(${c.subtype} annotation with no text)` : c.text}${c.date ? ` [${c.date}]` : ""}`,
    })),
    ...reading.forms.filter((f) => f.value.trim() !== "").map((f): PdfItemSaid => ({
      reason: "form_value", position: `page ${f.page}`, as_found: `${f.name}: ${f.value}`,
    })),
    ...reading.attachments.map((a): PdfItemSaid => ({
      reason: "attachment", position: a.page === undefined ? "the whole file" : `page ${a.page}`, as_found: a.name,
    })),
  ];
}

const imagesOf = (reading: PdfReading): { page: number; images: number }[] =>
  reading.pages.flatMap((p) => (p.images > 0 ? [{ page: p.page, images: p.images }] : []));

export function pdfNotConverted(reading: PdfReading, emptyNotes: number): string[] {
  const images = imagesOf(reading).reduce((n, p) => n + p.images, 0);
  return [
    "emphasis, tables, captions, block quotations, and other layout, which a PDF does not state; their text is ordinary paragraphs",
    ...(reading.removed.length > 0 ? [`lines removed as running heads, page numbers, repeated list titles, or download stamps: ${reading.removed.length}, each listed`] : []),
    ...(images > 0 ? [`images: ${images}, not read`] : []),
    ...(reading.links.count > 0 ? [`link annotations: ${reading.links.count}, their addresses listed in the report and none fetched`] : []),
    ...(reading.layers.length > 0 ? [`optional content (layers) is present: ${reading.layers.length}`] : []),
    ...(reading.document.paragraphs.some((p) => (p.headingLevel ?? 0) > 4) ? ["heading levels below 4, written as level 4"] : []),
    ...(emptyNotes > 0 ? [`notes with no text, whose markers are dropped: ${emptyNotes}`] : []),
  ];
}

export const pdfRemovedLosses = (reading: PdfReading): { path: string; note: string }[] =>
  reading.removed.map((r, i) => ({
    path: `pdf/removed/${i + 1}`,
    note: `Removed from page ${r.page} by the ${r.rule} rule${r.text === undefined ? ` (${r.stamp})` : `: ${r.text}`}`,
  }));

export const pdfTitle = (document: Document): string | undefined => document.paragraphs.find((p) =>
  p.note === undefined && p.location === "body" && p.headingLevel === 1 && !isStart(p.text) && !/^(?:end)?notes$/i.test(p.text.trim()))
  ?.text.replace(/\s+/g, " ").trim();

export interface PdfIntake {
  layout_profile: typeof PDF_PROFILE;
  producer?: string;
  creator?: string;
  tool: { name: string; version: string };
  pages: number;
  partial: boolean;
  unread_pages: { page: number; state: string; invisible_characters?: number }[];
  order_uncertain_pages: number[];
  lists: { title: string; page: number; separable: boolean; message?: string }[];
  removed: PdfReading["removed"];
  reported: PdfReported[];
  comments: number;
  form_values: PdfReading["forms"];
  links: PdfReading["links"];
  attachments: PdfReading["attachments"];
  layers: string[];
  images: { page: number; images: number }[];
  account: PdfReading["account"];
}

export function pdfSummary(reading: PdfReading): PdfIntake {
  return {
    layout_profile: PDF_PROFILE,
    ...(reading.producer ? { producer: reading.producer } : {}), ...(reading.creator ? { creator: reading.creator } : {}),
    tool: reading.tool, pages: reading.pages.length, partial: reading.partial,
    unread_pages: reading.pages.flatMap((p) => (p.state === "no_text" || p.state === "invisible_text"
      ? [{ page: p.page, state: p.state, ...(p.state === "invisible_text" ? { invisible_characters: p.invisibleCharacters } : {}) }] : [])),
    order_uncertain_pages: reading.pages.flatMap((p) => (p.orderDoubts.length > 0 ? [p.page] : [])),
    lists: reading.lists.map((l) => ({ title: l.title, page: l.page, separable: l.separable, ...(l.message ? { message: l.message } : {}) })),
    removed: reading.removed,
    reported: reading.reported.map((r) => ({ ...r, ...(r.paragraphs ? { paragraphs: r.paragraphs.map((i) => i + 1) } : {}) })),
    comments: reading.comments.length, form_values: reading.forms.filter((f) => f.value.trim() !== ""),
    links: reading.links, attachments: reading.attachments, layers: reading.layers, images: imagesOf(reading), account: reading.account,
  };
}
