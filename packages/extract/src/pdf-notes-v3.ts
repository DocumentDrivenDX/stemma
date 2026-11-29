// The notes-section rule of the PDF source converter, rules version 3
// (CONTRACT-007 I, "Endnotes in PDF"). It began as the PDF manuscript reader's
// rule (CONTRACT-003 I, "Removed lines", "Reading order", "Footnotes" and
// "Endnotes") and is the converter's own copy, so that a change to the reader
// cannot change the text a source's original gives.
//
// FROZEN. A source file that records version 3 is restored with these rules. A
// change here, or in core/pdf-layout, that changes a part file is a new rules
// version, which keeps this one as it is. tests/pdf-rules-pinned.test.ts pins
// what version 3 gives.
import {
  columnSide, columnsOf, edgeLettersOf, edgesOf, isRaised, lineSize, NOTE_MARKER, pairFootnotes, type PdfLine, PDF_RULES,
  raisedMarkers, recurringHeads,
} from "../../core/src/pdf-layout.ts";

export interface Row {
  /** The page, counted from 1, and the line's place among the page's lines as the file gives them. */
  page: number;
  at: number;
  /** The line without the white-space pieces that open it. */
  line: PdfLine;
  /** The line's text with runs of space made one, and none at its ends. */
  text: string;
  /** For each piece of `line`, where its text lies in `text`. */
  spans: { start: number; end: number }[];
  size: number;
  left: number;
}

export function rowOf(page: number, at: number, line: PdfLine): Row {
  const first = line.items.findIndex((i) => i.text.trim() !== "");
  const items = line.items.slice(Math.max(0, first));
  let text = "";
  const spans = items.map((item) => {
    let piece = item.text.replace(/[ \t\r\n\f\v]+/g, " ");
    if (piece.startsWith(" ") && (text === "" || text.endsWith(" "))) piece = piece.slice(1);
    const start = text.length;
    text += piece;
    return { start, end: text.length };
  });
  text = text.replace(/ +$/, "");
  for (const span of spans) {
    span.start = Math.min(span.start, text.length);
    span.end = Math.min(span.end, text.length);
  }
  const trimmed: PdfLine = { items, text: items.map((i) => i.text).join("") };
  const inked = items.filter((i) => i.text.trim() !== "");
  return { page, at, line: trimmed, text, spans, size: lineSize({ items: inked, text: trimmed.text }), left: Math.min(...inked.map((i) => i.x)) };
}

// ---- Numbers ----

const ROMAN = /^(?=[ivxlc])(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/;

/** The number a lower-case Roman numeral up to 99 writes, or nothing. */
function romanValue(text: string): number | undefined {
  if (!ROMAN.test(text)) return undefined;
  const worth: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  return [...text].reduce((total, c, i) => total + (worth[c]! < (worth[text[i + 1]!] ?? 0) ? -worth[c]! : worth[c]!), 0);
}

type Numeral = "arabic" | "roman";

interface NumberStart {
  form: "raised" | "stop" | "space";
  numeral: Numeral;
  value: number;
  label: string;
  /** How much of the row's text the number takes, with the full stop after it. */
  length: number;
}

function numberOf(label: string): { numeral: Numeral; value: number } | undefined {
  if (/^\d{1,3}$/.test(label)) return { numeral: "arabic", value: Number(label) };
  const roman = romanValue(label);
  return roman === undefined ? undefined : { numeral: "roman", value: roman };
}

/** The note number a line begins with: raised, or followed by a full stop or a space. */
export function numberStart(row: Row): NumberStart | undefined {
  const first = row.line.items[0]!;
  const raised = first.text.trim();
  if (isRaised(row.line, 0) && numberOf(raised)) {
    const stop = /^\s*\./.exec(row.text.slice(raised.length))?.[0].length ?? 0;
    return { form: "raised", ...numberOf(raised)!, label: raised, length: raised.length + stop };
  }
  const typed = /^(\d{1,3}|[ivxlc]+)(?:(\.)(?=\s|$)|(?=\s))/.exec(row.text);
  const number = typed ? numberOf(typed[1]!) : undefined;
  return typed && number ? { form: typed[2] ? "stop" : "space", ...number, label: typed[1]!, length: typed[0].length } : undefined;
}

// ---- Headings and titles ----

const isSizeHeading = (row: Row, body: number): boolean =>
  body > 0 && row.size >= body * PDF_RULES.heading_ratio && row.text.length <= PDF_RULES.heading_characters;

/** Case, diacritics, and apostrophe and hyphen forms folded away. */
const fold = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[’‘ʼ′´`＇]/g, "'")
    .replace(/[‐‑‒–—―−﹘﹣－]/g, "-")
    .toLowerCase().replace(/\s+/g, " ").trim();

/** A line's text with no raised piece after its first, so that a title keeps its words when a note marker follows it. */
const unmarked = (row: Row): string => row.spans
  .map((span, i) => (i > 0 && isRaised(row.line, i) ? "" : row.text.slice(span.start, span.end))).join("").trim();

/** A line that is only `Notes` or `Endnotes`. */
const isNotesTitle = (row: Row): boolean => ["notes", "endnotes"].includes(fold(unmarked(row)));

/** The titles that start a reference list. */
const LIST_TITLES = [
  "references", "bibliography", "references cited", "works cited", "literature cited", "cited references", "cited works",
  "reference list", "list of references", "select bibliography", "selected bibliography",
];

/** A line that is only a reference list's title. A section number and a closing colon are no part of it. */
const isListTitle = (row: Row): boolean =>
  LIST_TITLES.includes(fold(unmarked(row)).replace(/^(?:\d{1,3}(?:\.\d{1,3})*\.?|[ivxl]{1,6}\.)\s+/, "").replace(/\s*:$/, ""));

// ---- Removed lines and reading order ----

const PAGE_NUMBER = /^(?:\d{1,4}|[ivxlcdm]+|[IVXLCDM]+)$/;

const pageNumberValue = (text: string): { kind: Numeral; value: number } | undefined => {
  if (!PAGE_NUMBER.test(text)) return undefined;
  if (/^\d/.test(text)) return { kind: "arabic", value: Number(text) };
  const value = romanValue(text.toLowerCase());
  return value === undefined ? undefined : { kind: "roman", value };
};

/**
 * Takes out running heads and feet and page numbers. `pages` are the rows of
 * each page. A list or notes title is no running head here.
 */
export function removeFurniture(pages: Row[][]): Row[][] {
  const heads = recurringHeads(pages.map((rows) => rows.map((r) => r.line)));
  /** By how much a page number differs from its page's index, with the pages it does so on. */
  const offsets = new Map<string, Set<number>>();
  const edges = pages.map((rows) => new Set(edgesOf(rows.map((r) => r.line))));
  const offsetOf = (row: Row) => {
    const found = pageNumberValue(row.text);
    return found ? `${found.kind} ${found.value - (row.page - 1)}` : undefined;
  };
  for (const [n, rows] of pages.entries()) {
    for (const [i, row] of rows.entries()) {
      const offset = edges[n]!.has(i) ? offsetOf(row) : undefined;
      if (offset !== undefined) offsets.set(offset, (offsets.get(offset) ?? new Set()).add(row.page));
    }
  }
  return pages.map((rows, n) => rows.filter((row, i) => {
    if (!edges[n]!.has(i)) return true;
    const offset = offsetOf(row);
    if (offset !== undefined && offsets.get(offset)!.size >= PDF_RULES.recurring_pages) return false;
    return isListTitle(row) || isNotesTitle(row) || !heads.has(edgeLettersOf(row.text));
  }));
}

/** A page's rows in reading order: the file's order, except that a page of two columns is read left column, then right. */
export function readingOrder(rows: Row[], width: number): Row[] {
  if (columnsOf(rows.map((r) => r.line), width) !== "2") return rows;
  return ["1", "2"].flatMap((column) => rows.filter((r) => columnSide(r.line, width) === column));
}

// ---- Notes ----

/** One note's lines. */
interface NoteLines { rows: Row[] }

export interface NotesSection {
  /** The `Notes` or `Endnotes` line, where one heads the section. */
  heading?: Row;
  numeral: Numeral;
  /** The notes in order, numbered from 1. */
  notes: (NoteLines & { value: number })[];
}

export interface Unrecognized { heading: Row; rule: string }

/** A paired note marker in a line of text: the line, the piece, and the endnote or footnote it refers to. */
export interface Marker { row: Row; piece: number; note: { kind: "footnote" } | { kind: "endnote"; section: number; value: number } }

export interface Notes {
  sections: NotesSection[];
  markers: Marker[];
  unrecognized: Unrecognized[];
}

const SAME_SIZE = 0.1;
const SAME_LEFT = 2;

const sameSize = (a: Row, b: Row): boolean => Math.abs(a.size - b.size) <= SAME_SIZE;

/** A run of lines read as one notes section, or the rule it breaks. */
function sectionOf(run: Row[], heading: Row | undefined): NotesSection | { rule: string } {
  const first = run[0] ? numberStart(run[0]) : undefined;
  if (!first || first.value !== 1) return { rule: "its first line does not begin with note number 1" };
  const alike = (start: NumberStart | undefined) => start !== undefined && start.form === first.form && start.numeral === first.numeral;
  const notes: NotesSection["notes"] = [];
  for (const row of run) {
    const start = numberStart(row);
    if (alike(start) && Math.abs(row.left - run[0]!.left) <= SAME_LEFT) {
      if (start!.value !== notes.length + 1) {
        return { rule: `its numbers do not run from 1 without a gap or a repeat: ${start!.label} follows note ${notes.length}` };
      }
      notes.push({ value: start!.value, rows: [row] });
    } else notes.at(-1)!.rows.push(row);
  }
  const misplaced = notes.at(-1)!.rows.slice(1).find((row) => alike(numberStart(row)) && numberStart(row)!.value === notes.length + 1);
  if (misplaced) return { rule: `a line begins with the next number, ${notes.length + 1}, at another left position` };
  return { ...(heading ? { heading } : {}), numeral: first.numeral, notes };
}

/** Whether a line after the section's end starts, in its form, with its next number, before another section's first note. */
function endInDoubt(section: NotesSection, after: Row[]): boolean {
  const opening = numberStart(section.notes[0]!.rows[0]!)!;
  for (const row of after) {
    const start = numberStart(row);
    if (!start || start.form !== opening.form || start.numeral !== opening.numeral || !sameSize(row, section.notes[0]!.rows[0]!)) continue;
    if (start.value === 1) return false;
    if (start.value === section.notes.length + 1) return true;
  }
  return false;
}

/** The runs of lines that can be notes sections, in order. */
function findSections(rows: Row[], body: number): { sections: NotesSection[]; unrecognized: Unrecognized[] } {
  const sections: NotesSection[] = [];
  const unrecognized: Unrecognized[] = [];
  const taken = new Set<Row>();
  for (const [i, heading] of rows.entries()) {
    if (!isNotesTitle(heading)) continue;
    let end = i + 1;
    while (end < rows.length && sameSize(rows[end]!, rows[i + 1]!) && !isSizeHeading(rows[end]!, body) && !isListTitle(rows[end]!) && !isNotesTitle(rows[end]!)) end++;
    const found = sectionOf(rows.slice(i + 1, end), heading);
    if ("rule" in found) unrecognized.push({ heading, rule: found.rule });
    else if (endInDoubt(found, rows.slice(end))) {
      unrecognized.push({ heading, rule: `a line after its end begins with the next number, ${found.notes.length + 1}, so where it ends is in doubt` });
    } else {
      sections.push(found);
      for (const row of rows.slice(i, end)) taken.add(row);
    }
  }
  // With no heading line, as a word processor prints its endnotes: raised numbers to the end of the file.
  // Only the lines of one size that reach the end of the file can be such a section.
  const last = rows.at(-1);
  let tail = rows.length;
  while (tail > 0 && !taken.has(rows[tail - 1]!) && sameSize(rows[tail - 1]!, last!) && !isSizeHeading(rows[tail - 1]!, body)) tail--;
  for (let i = tail; i < rows.length; i++) {
    const start = numberStart(rows[i]!);
    if (start?.form !== "raised" || start.value !== 1) continue;
    const found = sectionOf(rows.slice(i), undefined);
    if ("rule" in found) continue;
    sections.push(found);
    break;
  }
  const order = new Map(rows.map((row, i) => [row, i]));
  sections.sort((a, b) => order.get(a.notes[0]!.rows[0]!)! - order.get(b.notes[0]!.rows[0]!)!);
  return { sections, unrecognized };
}

/** Whether a foot line begins with a note's marker, and not with a longer number that starts the same way. */
const beginsWith = (row: Row, label: string): boolean =>
  row.text.startsWith(label) && !(/\d$/.test(label) && /^\d/.test(row.text.slice(label.length)));

/** The footnotes of one page's lines, which are paired before the endnotes are. */
function pageFootnotes(rows: Row[], body: number): { notes: NoteLines[]; markers: Marker[] } {
  const lines = rows.map((r) => r.line);
  const byLine = new Map(rows.map((r) => [r.line, r]));
  const found = pairFootnotes(lines, body, (line, label) => beginsWith(byLine.get(line)!, label));
  const notes: NoteLines[] = [];
  const cut = new Set<string>();
  for (const [i, label] of [...found.notes].sort(([a], [b]) => a - b)) {
    const row = rows[i]!;
    if (found.starts.has(i)) {
      notes.push({ rows: [row] });
      continue;
    }
    const note = notes.at(-1)!;
    const next = numberStart(row);
    const opening = numberStart(note.rows[0]!);
    // A line that opens as another note does is not the rest of this one.
    if (next && (next.form === "raised" || (opening && next.form === opening.form && next.value === opening.value + 1 && Math.abs(row.left - note.rows[0]!.left) <= SAME_LEFT))) cut.add(label);
    if (!cut.has(label)) note.rows.push(row);
  }
  return { notes, markers: found.markers.map((m): Marker => ({ row: rows[m.line]!, piece: m.at, note: { kind: "footnote" } })) };
}

/** The raised numbers in the text that can mark a note, whether paired or not. */
const raisedIn = (row: Row): { piece: number; label: string }[] => {
  const markers = raisedMarkers(row.line, new RegExp(`${NOTE_MARKER.source}|^[ivxlc]+$`)).map((m) => ({ piece: m.at, label: m.label }));
  const opening = numberStart(row);
  return opening?.form === "raised" ? [{ piece: 0, label: opening.label }, ...markers] : markers;
};

/** Pairs each section's notes with raised numbers that stand after the section before and before it. */
function pairEndnotes(rows: Row[], sections: NotesSection[], taken: Set<Row>, paired: Marker[]): Marker[] {
  const order = new Map(rows.map((row, i) => [row, i]));
  const used = new Set(paired.map((m) => `${order.get(m.row)}:${m.piece}`));
  const markers: Marker[] = [];
  let from = 0;
  for (const [s, section] of sections.entries()) {
    const to = order.get(section.heading ?? section.notes[0]!.rows[0]!)!;
    const open = rows.slice(from, to).filter((row) => !taken.has(row)).flatMap((row) => raisedIn(row)
      .filter((m) => m.piece > 0 && !used.has(`${order.get(row)}:${m.piece}`) && numberOf(m.label)?.numeral === section.numeral)
      .map((m) => ({ row, piece: m.piece, value: numberOf(m.label)!.value })));
    const only = section.notes.flatMap((note) => {
      const found = open.filter((m) => m.value === note.value);
      return found.length === 1 ? found : [];
    });
    const place = (m: (typeof only)[number]) => order.get(m.row)! * 10_000 + m.piece;
    // The paired numbers rise in reading order: any that are out of it with another are not paired.
    const rising = only.filter((m) => only.every((o) => o === m || (o.value < m.value) === (place(o) < place(m))));
    markers.push(...rising.map((m): Marker => ({ row: m.row, piece: m.piece, note: { kind: "endnote", section: s, value: m.value } })));
    from = order.get(section.notes.at(-1)!.rows.at(-1)!)! + 1;
  }
  return markers;
}

/** The notes of a file whose lines are `rows`, in reading order. `body` is the size most text is set in. */
export function readNotes(rows: Row[], body: number): Notes {
  let { sections, unrecognized } = findSections(rows, body);
  for (;;) {
    const taken = new Set(sections.flatMap((s) => s.notes.flatMap((n) => n.rows)));
    const pages = new Map<number, Row[]>();
    for (const row of rows) if (!taken.has(row)) pages.set(row.page, [...pages.get(row.page) ?? [], row]);
    const feet = [...pages.values()].map((page) => pageFootnotes(page, body));
    const footMarkers = feet.flatMap((f) => f.markers);
    const inNotes = new Set([...taken, ...feet.flatMap((f) => f.notes.flatMap((n) => n.rows))]);
    const endMarkers = pairEndnotes(rows, sections, inNotes, footMarkers);
    const unpaired = sections.filter((_, s) => !endMarkers.some((m) => m.note.kind === "endnote" && m.note.section === s));
    if (unpaired.length === 0) return { sections, markers: [...footMarkers, ...endMarkers], unrecognized };
    // A section with no paired note is not a notes section: its lines are ordinary lines, and the pairing starts again.
    unrecognized = [...unrecognized, ...unpaired.flatMap((s) => (s.heading ? [{ heading: s.heading, rule: "no raised number in the text before it pairs with any of its notes" }] : []))];
    sections = sections.filter((s) => !unpaired.includes(s));
  }
}
