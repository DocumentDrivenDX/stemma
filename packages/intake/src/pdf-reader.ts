// The PDF manuscript reader (CONTRACT-003 I, profile `pdf-layout/1`; SD-015
// BR-1527 to BR-1533): from a file's page facts to the neutral document, with
// the places of its lines, the marks the matcher honours, everything reported,
// and an account of every character. A PDF does not state paragraphs, notes, or
// lists, so structure is set only by a rule, and what no rule settles is
// reported. It is a pure function: it recognizes nothing, writes nothing, and
// fetches nothing.
import { bodySize, type PdfAnnotationFacts, type PdfFacts, type PdfPageState, PdfRefused, type PdfRect } from "@stemma/core";
import type { Document, LinePlace, Paragraph } from "./document.ts";
import { readReferenceLists } from "./lists.ts";
import { type Marker, type NoteLines, type Notes, raisedIn, readNotes } from "./pdf-notes.ts";
import { mayRunOn, type NotSeparable, separate, stopsUnfinished } from "./pdf-lists.ts";
import { isListTitle, isNotesTitle, isSizeHeading, type OrderDoubt, readingOrder, type RemovedLine, removeFurniture, type Row, rowOf } from "./pdf-rows.ts";
import { fold, yearForms } from "./text.ts";

export const PDF_PROFILE = "pdf-layout/1";

/** What no rule can detect, said in every report (CONTRACT-003 I, "What a PDF cannot show"). */
export const PDF_COVERAGE = [
  "A PDF does not say whether it was made showing tracked changes. If it was, deleted text is read as current text and can produce citations. Export with changes accepted, or take over the Word file.",
  "Comments printed onto the page are read as page text.",
  "Only endnotes under a Notes or Endnotes line, or printed at the end of the file with raised numbers, are read as endnotes. Endnotes in any other form, or in another file, are read as body text, and no citation in them is handled as a note.",
  "Hidden, white, struck-through, covered, and switched-off-layer text is read like other text. Text placed wholly off the page may not be returned at all.",
  "Tables, captions, block quotations, emphasis, and each passage's language and direction are not recognized. Table text becomes ordinary text, so a citation in a table is not listed as one. Block quotations are not attributed, and quotation checks do not cover them.",
  "A PDF holds no reference-manager fields, so no embedded reference is recovered.",
  "Text in images or drawn as shapes is not read. Stemma recognizes no text.",
  "Recognized text drawn visibly cannot be told from typed text.",
  "Spaces and character order are as the PDF library rebuilds them from the page. Right-to-left text is untested.",
];

export type PdfReportedKind =
  | "unread_page" | "order_uncertain" | "unpaired_foot_text" | "unpaired_marker" | "unrecognized_notes" | "unreferenced_note"
  | "note_kind_uncertain" | "unpaired_bracket" | "unreadable_characters";

/** Something the reader could not establish or did not convert. */
export interface PdfReported {
  kind: PdfReportedKind;
  page: number;
  /** The text it concerns, as read. */
  text: string;
  detail?: string;
  rect?: PdfRect;
  /** The paragraphs it concerns, by index in the document. */
  paragraphs?: number[];
}

export interface PdfPageReport {
  page: number;
  state: PdfPageState;
  /** Why the page's reading order is in doubt; empty when it is not. */
  orderDoubts: OrderDoubt[];
  images: number;
  invisibleCharacters: number;
}

export interface PdfListReport {
  /** The paragraph that starts the list, and its page. */
  paragraph: number;
  page: number;
  title: string;
  separable: boolean;
  /** For a list that is not separable, the first line that broke the rule, and what to tell the author. */
  broke?: { page: number; line: string; rule: string };
  message?: string;
}

/** Where every character the library returned on converted pages ended, counting those that are not white space. */
export interface PdfAccount {
  returned: number;
  paragraphs: number;
  noteMarkers: number;
  endnoteNumbers: number;
  removed: number;
  stamps: number;
}

export interface PdfReading {
  profile: typeof PDF_PROFILE;
  /** No producer is supported until tests on files it saved pass (CONTRACT-003 A). */
  support: "untested";
  producer?: string;
  creator?: string;
  tool: { name: string; version: string };
  document: Document;
  pages: PdfPageReport[];
  /** Whether any page was not read, so that the import is partial. */
  partial: boolean;
  lists: PdfListReport[];
  comments: PdfAnnotationFacts[];
  forms: PdfFacts["forms"];
  links: { count: number; addresses: { page: number; address: string }[] };
  attachments: PdfFacts["attachments"];
  layers: string[];
  reported: PdfReported[];
  removed: RemovedLine[];
  account: PdfAccount;
  coverage: string[];
}

/** The reading failed its own account: a Stemma defect. */
export class PdfReadingDefect extends Error {}

const marks = (text: string): number => [...text.replace(/\s/gu, "")].length;

// ---- A line as a paragraph takes it ----

interface LinePart {
  row: Row;
  text: string;
  /** Note references and seams, as offsets in `text`. */
  refs: { at: number; marker: Marker }[];
  seams: number[];
}

interface Counted { noteMarkers: number; endnoteNumbers: number }

/** Told of a raised number, in the piece of the line given, that no rule pairs. */
type Unpaired = (row: Row, label: string, piece: number) => void;

/**
 * A line without its paired markers and, for the first line of a note, without
 * the note's own number. A raised number nothing paired stays, with a seam on
 * each side.
 */
function partOf(row: Row, paired: Marker[], number: number, unpaired: Unpaired): LinePart {
  const cuts: { start: number; end: number; marker?: Marker }[] = number > 0 ? [{ start: 0, end: number }] : [];
  const kept: { start: number; end: number }[] = [];
  for (const raised of raisedIn(row)) {
    const span = row.spans[raised.piece]!;
    const typed = row.text.slice(span.start, span.end);
    const start = span.start + typed.length - typed.trimStart().length;
    const end = span.start + typed.trimEnd().length;
    // The note's own number is no marker in its text.
    if (start < number) continue;
    const marker = paired.find((m) => m.row === row && m.piece === raised.piece);
    if (marker) cuts.push({ start, end, marker });
    else {
      kept.push({ start, end });
      unpaired(row, raised.label, raised.piece);
    }
  }
  cuts.sort((a, b) => a.start - b.start);
  let text = "";
  let at = 0;
  const refs: LinePart["refs"] = [];
  const moved: { end: number; by: number }[] = [];
  for (const cut of cuts) {
    text += row.text.slice(at, cut.start);
    if (cut.marker) refs.push({ at: text.length, marker: cut.marker });
    at = cut.end;
    // Two spaces left side by side become one.
    if ((text === "" || text.endsWith(" ")) && row.text[at] === " ") at++;
    moved.push({ end: cut.end, by: cut.end - cut.start + (at - cut.end) });
  }
  text = (text + row.text.slice(at)).replace(/ +$/, "");
  const place = (offset: number) => Math.min(text.length, Math.max(0, offset - moved.filter((m) => m.end <= offset).reduce((n, m) => n + m.by, 0)));
  return {
    row, text, refs: refs.map((r) => ({ ...r, at: Math.min(r.at, text.length) })),
    seams: [...kept.flatMap((k) => [place(k.start), place(k.end)]), ...row.apart.map(place)],
  };
}

// ---- Paragraphs ----

interface Draft {
  kind: "text" | "entry" | "foot";
  parts: LinePart[];
  text: string;
  seams: Set<number>;
  hyphens: number[];
  lines: LinePlace[];
  refs: LinePart["refs"];
  headingLevel?: number;
  /** A heading, or a line that is only a list's or a notes section's title. */
  heading: boolean;
}

const startDraft = (kind: Draft["kind"], heading = false): Draft =>
  ({ kind, parts: [], text: "", seams: new Set(), hyphens: [], lines: [], refs: [], heading });

/** A hyphen of any kind, a soft one too, right after a letter or digit. */
const HYPHEN_END = /[\p{L}\p{N}][-‐‑­]$/u;

/** Adds a line. `seam` says that the join is one the reader cannot vouch for. */
function append(draft: Draft, part: LinePart, seam: boolean): void {
  let offset = 0;
  if (draft.parts.length > 0 && draft.text !== "" && part.text !== "") {
    // A hyphen at a line's end is kept: the reader does not choose whether it belongs to the word.
    if (HYPHEN_END.test(draft.text) && /^[\p{L}\p{N}]/u.test(part.text)) draft.hyphens.push(draft.text.length);
    else draft.text += " ";
  }
  offset = draft.text.length;
  if (draft.parts.length > 0 && seam) draft.seams.add(offset);
  draft.text += part.text;
  for (const s of part.seams) draft.seams.add(offset + s);
  draft.refs.push(...part.refs.map((r) => ({ ...r, at: offset + r.at })));
  const { page, box } = part.row;
  draft.lines.push({ page, line: part.row.at + 1, box: { ...box }, start: offset, end: offset + part.text.length });
  draft.parts.push(part);
}

const openBrackets = (text: string): number => {
  let open = 0;
  for (const c of text) {
    if (c === "(") open++;
    else if (c === ")" && open > 0) open--;
  }
  return open;
};

const hasUnpairedBracket = (text: string): boolean => {
  let open = 0;
  for (const c of text) {
    if (c === "(") open++;
    else if (c === ")" && open-- === 0) return true;
  }
  return open > 0;
};

const endsSentence = (text: string): boolean => /[.?!:]["'”’»)\]]*$/u.test(text);

const mode = (values: number[]): number | undefined => {
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
};

/** The usual spacing of lines, as a part of their size, from lines that follow one another on a page. */
function usualSpacing(rows: Row[]): number | undefined {
  return mode(rows.flatMap((row, i) => {
    const before = rows[i - 1];
    if (!before || before.page !== row.page || before.column !== row.column || Math.abs(before.size - row.size) > 0.1) return [];
    const gap = before.y - row.y;
    return gap > 0 ? [Math.round((gap / row.size) * 20) / 20] : [];
  }));
}

const wideGap = (before: Row, row: Row, spacing: number | undefined): boolean =>
  spacing !== undefined && before.page === row.page && before.column === row.column &&
  before.y - row.y > 1.4 * spacing * Math.max(before.size, row.size) + 0.01;

/** Whether a line is indented from the left margin of its page and column. */
function indentation(rows: Row[], body: number): (row: Row) => boolean {
  const ordinary = rows.filter((r) => Math.abs(r.size - body) <= 0.5);
  const usual = mode(ordinary.map((r) => Math.round(r.left)));
  const margins = new Map<string, number[]>();
  for (const r of ordinary) margins.set(`${r.page} ${r.column}`, [...margins.get(`${r.page} ${r.column}`) ?? [], r.left]);
  return (row) => {
    const lefts = margins.get(`${row.page} ${row.column}`) ?? [];
    // A few lines may all be indented, so a page with few of them is also held to the file's usual margin.
    const margin = Math.min(...lefts, ...(lefts.length < 3 && usual !== undefined ? [usual] : []));
    return Number.isFinite(margin) && row.left > margin + 2;
  };
}

// ---- Lists ----

interface ListLayout {
  title: Row;
  /** The list's lines, subheadings left out. */
  members: Row[];
  /** For a separable list, the members that begin an entry. */
  starts?: Set<Row>;
  /** For each member that a subheading or the list's title stands directly before. */
  opening: Set<Row>;
  broke?: NotSeparable;
}

interface Headings { is: (row: Row) => boolean; level: (row: Row) => number | undefined }

const endsList = (row: Row, level: number | undefined, headings: Headings): boolean =>
  isListTitle(row) || (headings.is(row) && (level === undefined || (headings.level(row) ?? level) <= level));

/** Takes out the title that a continuing list repeats at the top of a page. */
function removeRepeatedTitles(flow: Row[], headings: Headings, farthest: number, removed: RemovedLine[]): Row[] {
  const kept: Row[] = [];
  let open: { at: number; level: number | undefined } | undefined;
  for (const row of flow) {
    if (isListTitle(row)) {
      const before = kept.at(-1);
      if (open && before && before.page < row.page && row.at < 2 && ["references", "bibliography"].includes(fold(row.text))) {
        // The page continues the list only where all between is laid out as a list's lines can be.
        const between = kept.slice(open.at + 1).filter((r) => !headings.is(r));
        if (!("rule" in separate(between, farthest, false))) {
          removed.push({ page: row.page, rule: "list-heading-repeat", text: row.text });
          continue;
        }
      }
      open = { at: kept.length, level: headings.level(row) };
    } else if (open && endsList(row, open.level, headings)) open = undefined;
    kept.push(row);
  }
  return kept;
}

function layLists(flow: Row[], headings: Headings, farthest: number): ListLayout[] {
  return flow.flatMap((title, from): ListLayout[] => {
    if (!isListTitle(title)) return [];
    const level = headings.level(title);
    let to = from + 1;
    while (to < flow.length && !endsList(flow[to]!, level, headings)) to++;
    const within = flow.slice(from + 1, to);
    const members = within.filter((r) => !headings.is(r));
    // A title with nothing under it is read as the reference-list rules read it.
    if (members.length === 0) return [];
    const opening = new Set(within.filter((r, i) => !headings.is(r) && (i === 0 || headings.is(within[i - 1]!))));
    const found = separate(members, farthest);
    if ("rule" in found) return [{ title, members, opening, broke: found }];
    const starts = new Set(members.filter((_, i) => found.starts[i]));
    const indented = members.find((r) => opening.has(r) && !starts.has(r));
    return [indented
      ? { title, members, opening, broke: { row: indented, rule: "the line after a subheading is indented, so it begins no entry" } }
      : { title, members, opening, starts }];
  });
}

const listMessage = (title: string, page: number, broke: NotSeparable): string =>
  `The entries of the list that starts "${title}" on page ${page} could not be told apart. On page ${broke.row.page}, in the line "${broke.row.text}", ${broke.rule}. ` +
  "No entry of this list was carried forward for the bibliography, no citation it serves is linked, and its lines are read as ordinary text. " +
  "Exporting each chapter as its own file, or taking over its Word file, can help.";

// ---- The reading ----

interface Context {
  uncertain: Set<number>;
  markers: Marker[];
  unpaired: Unpaired;
  counted: Map<number, Counted>;
}

/** Whether the join of two lines is one the reader cannot vouch for. */
const doubtfulJoin = (context: Context, before: Row, row: Row): boolean =>
  before.page !== row.page || before.column !== row.column || context.uncertain.has(row.page);

function part(context: Context, row: Row, number = 0, endnote = false): LinePart {
  const made = partOf(row, context.markers, number, context.unpaired);
  const gone = marks(row.text) - marks(made.text);
  if (gone > 0) {
    const counted = context.counted.get(row.page) ?? { noteMarkers: 0, endnoteNumbers: 0 };
    context.counted.set(row.page, counted);
    const own = number > 0 ? marks(row.text.slice(0, number)) : 0;
    counted.endnoteNumbers += endnote ? own : 0;
    counted.noteMarkers += gone - (endnote ? own : 0);
  }
  return made;
}

/** A note's paragraphs: divided only at a wide gap, since a note's lines are indented in ways that start none. */
function noteDrafts(context: Context, note: NoteLines, endnote: boolean, spacing: number | undefined): Draft[] {
  const drafts: Draft[] = [];
  for (const [i, row] of note.rows.entries()) {
    const made = part(context, row, i === 0 ? note.numberLength : 0, endnote);
    const draft = drafts.at(-1);
    const before = draft?.parts.at(-1)!.row;
    if (!draft || (wideGap(before!, row, spacing) && openBrackets(draft.text) === 0)) {
      const next = startDraft("text");
      append(next, made, false);
      if (draft && !endsSentence(draft.text)) next.seams.add(0);
      drafts.push(next);
    } else append(draft, made, doubtfulJoin(context, before!, row));
  }
  return drafts;
}

interface BodyRules { headings: Headings; lists: ListLayout[]; footText: Set<Row>; farthest: number; indented: (row: Row) => boolean; spacing: number | undefined }

function bodyDrafts(context: Context, flow: Row[], rules: BodyRules): Draft[] {
  const { headings } = rules;
  const entryOf = new Map(rules.lists.flatMap((l) => (l.starts ? l.members.map((r) => [r, l] as const) : [])));
  const alone = (row: Row) => headings.is(row) || isListTitle(row) || isNotesTitle(row);
  const drafts: Draft[] = [];
  /** The line before this one in an entry list. */
  let listed: Row | undefined;
  for (const [i, row] of flow.entries()) {
    const draft = drafts.at(-1);
    const before = i > 0 ? flow[i - 1]! : undefined;
    const made = part(context, row);
    const begin = (kind: Draft["kind"]) => {
      const next = startDraft(kind, alone(row));
      const level = headings.level(row);
      if (level !== undefined) next.headingLevel = level;
      append(next, made, false);
      drafts.push(next);
      return next;
    };
    const list = entryOf.get(row);
    if (list) {
      if (list.starts!.has(row)) {
        const entry = begin("entry");
        // The layout shows a new entry here. Where the line before reads as unfinished, neither side is vouched for.
        if (listed && !list.opening.has(row) && mayRunOn(listed, rules.farthest)) {
          entry.seams.add(0);
          draft!.seams.add(draft!.text.length);
        }
      } else append(draft!, made, doubtfulJoin(context, before!, row));
      listed = row;
      continue;
    }
    listed = undefined;
    if (rules.footText.has(row)) {
      if (draft?.kind === "foot" && before && rules.footText.has(before) && before.page === row.page) append(draft, made, doubtfulJoin(context, before, row));
      else begin("foot");
      continue;
    }
    const joins = draft !== undefined && before !== undefined && draft.kind === "text" && !alone(row) && !alone(before) &&
      (openBrackets(draft.text) > 0 || !((rules.indented(row) && !rules.indented(before)) || wideGap(before, row, rules.spacing)));
    if (joins) append(draft, made, doubtfulJoin(context, before, row));
    else begin("text");
  }
  return drafts;
}

/** The seams that stand at paragraphs' ends: where the text before or after may not be what it seems. */
function boundarySeams(context: Context, drafts: Draft[], unread: number[]): void {
  const between = (after: number, before: number) => unread.some((p) => p > after && p < before);
  for (const [i, draft] of drafts.entries()) {
    const before = drafts[i - 1];
    const first = draft.lines[0]!.page;
    const lost = between(before ? before.lines.at(-1)!.page : 0, first);
    if (draft.kind === "foot") draft.seams.add(0).add(draft.text.length);
    // The layout shows where a list's entry begins, so only an uncertain order puts that in doubt.
    else if (draft.kind === "entry") {
      if (draft.lines.some((l) => context.uncertain.has(l.page))) draft.seams.add(0).add(draft.text.length);
    } else {
      // A line found to be a heading by its size alone may still be the first half of a sentence.
      if (before && (before.heading ? stopsUnfinished(before.text) : !endsSentence(before.text))) draft.seams.add(0);
      // Smaller text at a page's foot may have come between two halves of one paragraph.
      if (before?.kind === "foot" || lost) draft.seams.add(0);
      if (lost) before?.seams.add(before.text.length);
    }
  }
}

const paragraphOf = (draft: Draft, location: Paragraph["location"], note?: string): Paragraph => ({
  text: draft.text, location,
  ...(draft.headingLevel !== undefined ? { headingLevel: draft.headingLevel } : {}),
  ...(note !== undefined ? { note } : {}),
  ...(draft.seams.size > 0 ? { seams: [...draft.seams].sort((a, b) => a - b) } : {}),
  ...(draft.hyphens.length > 0 ? { hyphens: [...draft.hyphens] } : {}),
  lines: draft.lines,
});

const footnoteLabel = (page: number, marker: string) => `p${page}-${marker}`;
const endnoteLabel = (section: number, value: number) => `e${section + 1}-${value}`;

const labelOf = (marker: Marker): { location: "footnote" | "endnote"; note: string } =>
  marker.note.kind === "footnote"
    ? { location: "footnote", note: footnoteLabel(marker.note.page, marker.note.marker) }
    : { location: "endnote", note: endnoteLabel(marker.note.section, marker.note.value) };

/** The paragraphs in document order, each note after the paragraph that refers to it. */
function assemble(
  context: Context, body: Draft[], notes: Notes, order: Map<Row, number>, spacing: number | undefined, reported: PdfReported[],
): { paragraphs: Paragraph[]; indexOf: Map<Draft, number> } {
  const written = new Map<string, { location: "footnote" | "endnote"; drafts: Draft[] }>();
  for (const note of notes.footnotes) {
    written.set(footnoteLabel(note.page, note.marker), { location: "footnote", drafts: noteDrafts(context, note, false, spacing) });
  }
  /** Endnotes nothing refers to, by the body paragraph they follow; -1 is the start. */
  const unreferenced = new Map<number, string[]>();
  for (const [s, section] of notes.sections.entries()) {
    const from = order.get(section.heading ?? section.notes[0]!.rows[0]!)!;
    for (const note of section.notes) {
      const label = endnoteLabel(s, note.value);
      written.set(label, { location: "endnote", drafts: noteDrafts(context, note, true, spacing) });
      if (context.markers.some((m) => labelOf(m).note === label)) continue;
      const after = body.findLastIndex((d) => order.get(d.parts[0]!.row)! < from);
      unreferenced.set(after, [...unreferenced.get(after) ?? [], label]);
      reported.push({
        kind: "unreferenced_note", page: note.rows[0]!.page, text: written.get(label)!.drafts.map((d) => d.text).join(" "),
        detail: `Endnote ${note.value} of section ${s + 1} has no single raised number in the text that pairs with it. It is kept as an endnote after the text its section serves.`,
      });
    }
    // On one page, endnotes printed at the end look the same as that page's footnotes.
    const pages = new Set([...section.notes.flatMap((n) => n.rows.map((r) => r.page)), ...context.markers.filter((m) => m.note.kind === "endnote" && m.note.section === s).map((m) => m.row.page)]);
    if (!section.heading && pages.size === 1) {
      reported.push({
        kind: "note_kind_uncertain", page: [...pages][0]!, text: "",
        detail: "These notes and every number that refers to them are on one page. They were read as endnotes, by the rule for notes printed at the end of a file; they may be that page's footnotes.",
      });
    }
  }
  const paragraphs: Paragraph[] = [];
  const indexOf = new Map<Draft, number>();
  const emitted = new Set<string>();
  const emit = (label: string) => {
    const note = written.get(label)!;
    emitted.add(label);
    for (const draft of note.drafts) {
      indexOf.set(draft, paragraphs.length);
      paragraphs.push(paragraphOf(draft, note.location, label));
    }
  };
  for (const label of unreferenced.get(-1) ?? []) emit(label);
  for (const [i, draft] of body.entries()) {
    const paragraph = paragraphOf(draft, "body");
    const refs = [...draft.refs].sort((a, b) => a.at - b.at);
    if (refs.length > 0) paragraph.noteRefs = refs.map((r) => ({ at: r.at, ...labelOf(r.marker) }));
    indexOf.set(draft, paragraphs.length);
    paragraphs.push(paragraph);
    for (const ref of refs) emit(labelOf(ref.marker).note);
    for (const label of unreferenced.get(i) ?? []) emit(label);
  }
  if (emitted.size !== written.size) throw new PdfReadingDefect("a note was read and not placed");
  return { paragraphs, indexOf };
}

/** Fails unless every character the library returned on a converted page ended in exactly one place. */
function accountFor(facts: PdfFacts, paragraphs: Paragraph[], counted: Map<number, Counted>, removed: RemovedLine[]): PdfAccount {
  const text = new Map<number, number>();
  for (const p of paragraphs) {
    let held = 0;
    for (const line of p.lines!) {
      const n = marks(p.text.slice(line.start, line.end));
      text.set(line.page, (text.get(line.page) ?? 0) + n);
      held += n;
    }
    if (held !== marks(p.text)) throw new PdfReadingDefect("a paragraph holds text that none of its lines gave");
  }
  const total: PdfAccount = { returned: 0, paragraphs: 0, noteMarkers: 0, endnoteNumbers: 0, removed: 0, stamps: 0 };
  for (const [index, page] of facts.pages.entries()) {
    if (page.state !== "converted") continue;
    const number = index + 1;
    const ended = {
      paragraphs: text.get(number) ?? 0, noteMarkers: counted.get(number)?.noteMarkers ?? 0, endnoteNumbers: counted.get(number)?.endnoteNumbers ?? 0,
      removed: removed.reduce((n, r) => n + (r.page === number ? marks(r.text ?? "") : 0), 0), stamps: page.stamped,
    };
    const sum = Object.values(ended).reduce((a, b) => a + b, 0);
    if (sum !== page.returned) {
      throw new PdfReadingDefect(`the account of page ${number} does not add up: ${page.returned} characters returned, ${sum} accounted for`);
    }
    total.returned += page.returned;
    for (const key of Object.keys(ended) as (keyof typeof ended)[]) total[key] += ended[key];
  }
  return total;
}

/** What the reader reads from a PDF manuscript's page facts. `file` is the original's base name. */
export function readPdfLayout(file: string, facts: PdfFacts): PdfReading {
  const unread = facts.pages.flatMap((p, i) => (p.state === "no_text" || p.state === "invisible_text" ? [i + 1] : []));
  if (!facts.pages.some((p) => p.state === "converted")) {
    throw new PdfRefused("pdf_no_text",
      "No page of this PDF has text that can be converted: its pages are blank, pictures with no text, or text drawn invisibly, as over a scan. Stemma recognizes no text. Supply the Word file, or a PDF made from the document itself.");
  }
  const reported: PdfReported[] = facts.pages.flatMap((page, i): PdfReported[] => (unread.includes(i + 1) ? [{
    kind: "unread_page", page: i + 1, text: "",
    detail: page.state === "invisible_text"
      ? `Some of the page's text is drawn invisibly, as a recognition layer over a scan is. None of the page was converted (${page.returned - page.stamped} characters).`
      : "The page has no text and paints something, as a scan or a full-page figure does. Stemma recognizes no text.",
  }] : []));

  const converted = facts.pages.flatMap((page, i) => (page.state === "converted" ? [{ page, number: i + 1 }] : []));
  const body = bodySize(converted.map((c) => c.page.lines));
  const furniture = removeFurniture(converted.map((c) => c.page.lines.map((line, at) => rowOf(c.number, at, line))));
  const removed: RemovedLine[] = [
    ...facts.pages.flatMap((page, i) => page.stamps.map((stamp): RemovedLine => ({ page: i + 1, rule: "download_stamp", stamp }))),
    ...furniture.removed,
  ];
  const uncertain = new Set<number>();
  const doubts = new Map<number, OrderDoubt[]>();
  const rows = furniture.pages.flatMap((pageRows, n) => {
    const { page, number } = converted[n]!;
    const read = readingOrder(pageRows, page);
    if (read.doubts.length > 0) {
      uncertain.add(number);
      doubts.set(number, read.doubts);
      reported.push({ kind: "order_uncertain", page: number, text: "", detail: `The order of this page's text is uncertain (${read.doubts.join(", ").replaceAll("_", " ")}). It is kept in the file's order, and no citation is linked across its line breaks.` });
    }
    return read.rows;
  });
  const order = new Map(rows.map((row, i) => [row, i]));

  const notes = readNotes(rows, body);
  const inNotes = new Set([...notes.footnotes.flatMap((n) => n.rows), ...notes.sections.flatMap((s) => s.notes.flatMap((n) => n.rows))]);
  const outside = rows.filter((r) => !inNotes.has(r));
  const sectionHeadings = new Set(notes.sections.flatMap((s) => (s.heading ? [s.heading] : [])));
  const sizes = [...new Set(outside.filter((r) => isSizeHeading(r, body)).map((r) => Math.round(r.size * 10) / 10))].sort((a, b) => b - a);
  const headings: Headings = {
    is: (row) => isSizeHeading(row, body) || sectionHeadings.has(row),
    level: (row) => (isSizeHeading(row, body) ? Math.min(sizes.indexOf(Math.round(row.size * 10) / 10) + 1, 4) : sectionHeadings.has(row) ? 1 : undefined),
  };
  const farthest = Math.max(0, ...outside.map((r) => r.right));
  const flow = removeRepeatedTitles(outside, headings, farthest, removed);
  const lists = layLists(flow, headings, farthest);
  const listed = new Set(lists.flatMap((l) => (l.starts ? l.members : [])));
  const footText = new Set(flow.filter((r) => notes.footText.has(r) && !listed.has(r) && !headings.is(r)));

  const unpaired = new Set<string>();
  const context: Context = {
    uncertain, markers: notes.markers, counted: new Map(),
    unpaired: (row, label, piece) => {
      const key = `${row.page} ${row.at} ${piece} ${label}`;
      if (unpaired.has(key)) return;
      unpaired.add(key);
      reported.push({ kind: "unpaired_marker", page: row.page, text: label, rect: row.box, detail: `A raised "${label}" pairs with no note by any rule. It stays in the text as typed, and no citation is linked across it. Line: ${row.text}` });
    },
  };
  const prose = flow.filter((r) => !headings.is(r) && !listed.has(r) && !footText.has(r));
  // Every line of text says how lines are usually spaced, a list's lines included.
  const spacing = usualSpacing(flow.filter((r) => !headings.is(r)));
  const drafts = bodyDrafts(context, flow, { headings, lists, footText, farthest, indented: indentation(prose, body), spacing });
  boundarySeams(context, drafts, unread);
  const { paragraphs, indexOf } = assemble(context, drafts, notes, order, spacing, reported);

  const draftOf = (row: Row) => drafts.find((d) => d.parts.some((p) => p.row === row))!;
  for (const draft of drafts.filter((d) => d.kind === "foot")) {
    reported.push({
      kind: "unpaired_foot_text", page: draft.lines[0]!.page, text: draft.text, paragraphs: [indexOf.get(draft)!],
      detail: "Smaller text at the foot of the page that no raised marker pairs, such as the rest of a footnote carried over. It is kept as a paragraph of its own, and no citation is linked across its ends.",
    });
  }
  for (const found of notes.unrecognized) {
    reported.push({
      kind: "unrecognized_notes", page: found.heading.page, text: found.heading.text,
      detail: `The lines after this one were not read as endnotes because ${found.rule}. They are read as body text.`,
    });
  }
  const unreadable = new Map<number, { count: number; paragraphs: Set<number> }>();
  for (const [index, paragraph] of paragraphs.entries()) {
    if (hasUnpairedBracket(paragraph.text) && yearForms(paragraph.text).length > 0) {
      reported.push({
        kind: "unpaired_bracket", page: paragraph.lines![0]!.page, text: paragraph.text, paragraphs: [index],
        detail: "A round bracket here has no partner, in a paragraph that holds a year. A citation may have been divided; it is not examined.",
      });
    }
    for (const line of paragraph.lines!) {
      const count = paragraph.text.slice(line.start, line.end).match(/[�\p{Co}]/gu)?.length ?? 0;
      if (count === 0) continue;
      const found = unreadable.get(line.page) ?? { count: 0, paragraphs: new Set<number>() };
      unreadable.set(line.page, found);
      found.count += count;
      found.paragraphs.add(index);
    }
  }
  for (const [page, found] of unreadable) {
    reported.push({ kind: "unreadable_characters", page, text: "", paragraphs: [...found.paragraphs], detail: `${found.count} character(s) the file maps to no readable character.` });
  }

  const account = accountFor(facts, paragraphs, context.counted, removed);
  const listReports: PdfListReport[] = lists.map((l) => {
    const paragraph = indexOf.get(draftOf(l.title))!;
    const title = paragraphs[paragraph]!.text;
    return {
      paragraph, page: l.title.page, title, separable: !l.broke,
      ...(l.broke ? { broke: { page: l.broke.row.page, line: l.broke.row.text, rule: l.broke.rule }, message: listMessage(title, l.title.page, l.broke) } : {}),
    };
  });
  // The list reader takes entries from every paragraph that starts a list. Where it would take them from paragraphs
  // that the layout did not separate, as under a title that held a note marker, they are not entries.
  const documentOf = (unseparated: number[]): Document => ({
    file, paragraphs,
    ...(unread.length > 0 ? { unreadPages: unread } : {}),
    ...(unseparated.length > 0 ? { unseparatedLists: unseparated } : {}),
  });
  const known = new Set(listReports.map((l) => l.paragraph));
  const broken = listReports.filter((l) => !l.separable).map((l) => l.paragraph);
  for (const found of readReferenceLists(documentOf(broken))) {
    if (known.has(found.start) || found.entries.length + found.after.length === 0) continue;
    const title = paragraphs[found.start]!.lines![0]!;
    const next = paragraphs[(found.entries[0] ?? found.after[0])!.paragraph]!;
    const broke: NotSeparable = {
      row: { page: next.lines![0]!.page, text: next.text }, rule: "the list's title line was not read as one by the layout rules",
    };
    broken.push(found.start);
    listReports.push({
      paragraph: found.start, page: title.page, title: found.title, separable: false,
      broke: { page: broke.row.page, line: broke.row.text, rule: broke.rule }, message: listMessage(found.title, title.page, broke),
    });
  }
  return {
    profile: PDF_PROFILE, support: "untested",
    ...(facts.info.producer ? { producer: facts.info.producer } : {}), ...(facts.info.creator ? { creator: facts.info.creator } : {}),
    tool: facts.tool,
    document: documentOf(broken.sort((a, b) => a - b)),
    pages: facts.pages.map((p, i) => ({ page: i + 1, state: p.state, orderDoubts: doubts.get(i + 1) ?? [], images: p.images, invisibleCharacters: p.invisible })),
    partial: unread.length > 0,
    lists: listReports.sort((a, b) => a.paragraph - b.paragraph),
    comments: facts.annotations, forms: facts.forms,
    links: { count: facts.links.length, addresses: facts.links.flatMap((l) => (l.address ? [{ page: l.page, address: l.address }] : [])) },
    attachments: facts.attachments, layers: facts.layers,
    reported: reported.sort((a, b) => a.page - b.page),
    removed: removed.sort((a, b) => a.page - b.page),
    account, coverage: PDF_COVERAGE,
  };
}
