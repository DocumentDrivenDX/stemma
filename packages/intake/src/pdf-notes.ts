import { NOTE_MARKER, pairFootnotes, raisedMarkers } from "@stemma/core";
import {
  isListTitle,
  isNotesTitle,
  isSizeHeading,
  type NumberStart,
  numberOf,
  numberStart,
  type Row,
} from "./pdf-rows.ts";

/** One note's lines, and how much of its first line is its own number. */
export interface NoteLines {
  rows: Row[];
  numberLength: number;
}

export interface Footnote extends NoteLines {
  page: number;
  marker: string;
}

export interface NotesSection {
  /** The `Notes` or `Endnotes` line, where one heads the section. It stays body text. */
  heading?: Row;
  numeral: NumberStart["numeral"];
  /** The notes in order, numbered from 1. */
  notes: (NoteLines & { value: number })[];
}

export interface Unrecognized {
  heading: Row;
  rule: string;
}

/** A paired note marker in a line of text: the line, and the piece. */
export interface Marker {
  row: Row;
  piece: number;
  note:
    | { kind: "footnote"; page: number; marker: string }
    | { kind: "endnote"; section: number; value: number };
}

export interface Notes {
  footnotes: Footnote[];
  sections: NotesSection[];
  markers: Marker[];
  /** Smaller lines at the foot of their pages that no marker pairs. */
  footText: Set<Row>;
  unrecognized: Unrecognized[];
}

const SAME_SIZE = 0.1;
const SAME_LEFT = 2;

const sameSize = (a: Row, b: Row): boolean =>
  Math.abs(a.size - b.size) <= SAME_SIZE;

/** A run of lines read as one notes section, or the rule it breaks. */
function sectionOf(
  run: Row[],
  heading: Row | undefined,
): NotesSection | { rule: string } {
  const first = run[0] ? numberStart(run[0]) : undefined;
  if (!first || first.value !== 1)
    return { rule: "its first line does not begin with note number 1" };
  const alike = (start: NumberStart | undefined) =>
    start !== undefined &&
    start.form === first.form &&
    start.numeral === first.numeral;
  const notes: NotesSection["notes"] = [];
  for (const row of run) {
    const start = numberStart(row);
    if (alike(start) && Math.abs(row.left - run[0]!.left) <= SAME_LEFT) {
      if (start!.value !== notes.length + 1) {
        return {
          rule: `its numbers do not run from 1 without a gap or a repeat: ${start!.label} follows note ${notes.length}`,
        };
      }
      notes.push({
        value: start!.value,
        rows: [row],
        numberLength: start!.length,
      });
    } else notes.at(-1)!.rows.push(row);
  }
  const misplaced = notes
    .at(-1)!
    .rows.slice(1)
    .find(
      (row) =>
        alike(numberStart(row)) && numberStart(row)!.value === notes.length + 1,
    );
  if (misplaced)
    return {
      rule: `a line begins with the next number, ${notes.length + 1}, at another left position`,
    };
  return { ...(heading ? { heading } : {}), numeral: first.numeral, notes };
}

/** Whether a line after the section's end starts, in its form, with its next number, before another section's first note. */
function endInDoubt(section: NotesSection, after: Row[]): boolean {
  const opening = numberStart(section.notes[0]!.rows[0]!)!;
  for (const row of after) {
    const start = numberStart(row);
    if (
      !start ||
      start.form !== opening.form ||
      start.numeral !== opening.numeral ||
      !sameSize(row, section.notes[0]!.rows[0]!)
    )
      continue;
    if (start.value === 1) return false;
    if (start.value === section.notes.length + 1) return true;
  }
  return false;
}

/** The runs of lines that can be notes sections, in order. */
function findSections(
  rows: Row[],
  body: number,
): { sections: NotesSection[]; unrecognized: Unrecognized[] } {
  const sections: NotesSection[] = [];
  const unrecognized: Unrecognized[] = [];
  const taken = new Set<Row>();
  for (const [i, heading] of rows.entries()) {
    if (!isNotesTitle(heading)) continue;
    let end = i + 1;
    while (
      end < rows.length &&
      sameSize(rows[end]!, rows[i + 1]!) &&
      !isSizeHeading(rows[end]!, body) &&
      !isListTitle(rows[end]!) &&
      !isNotesTitle(rows[end]!)
    )
      end++;
    const found = sectionOf(rows.slice(i + 1, end), heading);
    if ("rule" in found) unrecognized.push({ heading, rule: found.rule });
    else if (endInDoubt(found, rows.slice(end))) {
      unrecognized.push({
        heading,
        rule: `a line after its end begins with the next number, ${found.notes.length + 1}, so where it ends is in doubt`,
      });
    } else {
      sections.push(found);
      for (const row of rows.slice(i, end)) taken.add(row);
    }
  }
  // With no heading line, as a word processor prints its endnotes: raised numbers to the end of the file.
  // Only the lines of one size that reach the end of the file can be such a section.
  const last = rows.at(-1);
  let tail = rows.length;
  while (
    tail > 0 &&
    !taken.has(rows[tail - 1]!) &&
    sameSize(rows[tail - 1]!, last!) &&
    !isSizeHeading(rows[tail - 1]!, body)
  )
    tail--;
  for (let i = tail; i < rows.length; i++) {
    const start = numberStart(rows[i]!);
    if (start?.form !== "raised" || start.value !== 1) continue;
    const found = sectionOf(rows.slice(i), undefined);
    if ("rule" in found) continue;
    sections.push(found);
    break;
  }
  const order = new Map(rows.map((row, i) => [row, i]));
  sections.sort(
    (a, b) =>
      order.get(a.notes[0]!.rows[0]!)! - order.get(b.notes[0]!.rows[0]!)!,
  );
  return { sections, unrecognized };
}

/** Whether a foot line begins with a note's marker, and not with a longer number that starts the same way. */
const beginsWith = (row: Row, label: string): boolean =>
  row.text.startsWith(label) &&
  !(/\d$/.test(label) && /^\d/.test(row.text.slice(label.length)));

/** The footnotes of one page's lines, by the pairing of CONTRACT-007 I. */
function pageFootnotes(
  rows: Row[],
  body: number,
): { notes: Footnote[]; markers: Marker[]; footText: Row[] } {
  const lines = rows.map((r) => r.line);
  const byLine = new Map(rows.map((r) => [r.line, r]));
  const found = pairFootnotes(lines, body, (line, label) =>
    beginsWith(byLine.get(line)!, label),
  );
  const notes: Footnote[] = [];
  const cut = new Set<string>();
  for (const [i, label] of [...found.notes].sort(([a], [b]) => a - b)) {
    const row = rows[i]!;
    if (found.starts.has(i)) {
      const typed = numberStart(row);
      const length = typed?.label === label ? typed.length : label.length;
      notes.push({
        page: row.page,
        marker: label,
        rows: [row],
        numberLength: length,
      });
      continue;
    }
    const note = notes.at(-1)!;
    const next = numberStart(row);
    const opening = numberStart(note.rows[0]!);
    // A line that opens as another note does is not the rest of this one.
    if (
      next &&
      (next.form === "raised" ||
        (opening &&
          next.form === opening.form &&
          next.value === opening.value + 1 &&
          Math.abs(row.left - note.rows[0]!.left) <= SAME_LEFT))
    )
      cut.add(label);
    if (!cut.has(label)) note.rows.push(row);
  }
  const inNotes = new Set(notes.flatMap((n) => n.rows));
  return {
    notes,
    markers: found.markers.map((m) => ({
      row: rows[m.line]!,
      piece: m.at,
      note: { kind: "footnote", page: rows[m.line]!.page, marker: m.label },
    })),
    // A page that is all smaller text has no foot to speak of.
    footText:
      found.foot > 0
        ? rows.slice(found.foot).filter((r) => !inNotes.has(r))
        : [],
  };
}

/** The raised numbers in the text that can mark a note, whether paired or not. */
export const raisedIn = (row: Row): { piece: number; label: string }[] => {
  const markers = raisedMarkers(
    row.line,
    new RegExp(`${NOTE_MARKER.source}|^[ivxlc]+$`),
  ).map((m) => ({ piece: m.at, label: m.label }));
  const opening = numberStart(row);
  return opening?.form === "raised"
    ? [{ piece: 0, label: opening.label }, ...markers]
    : markers;
};

/** Pairs each section's notes with raised numbers that stand after the section before and before it. */
function pairEndnotes(
  rows: Row[],
  sections: NotesSection[],
  taken: Set<Row>,
  paired: Marker[],
): Marker[] {
  const order = new Map(rows.map((row, i) => [row, i]));
  const used = new Set(paired.map((m) => `${order.get(m.row)}:${m.piece}`));
  const markers: Marker[] = [];
  let from = 0;
  for (const [s, section] of sections.entries()) {
    const to = order.get(section.heading ?? section.notes[0]!.rows[0]!)!;
    const open = rows
      .slice(from, to)
      .filter((row) => !taken.has(row))
      .flatMap((row) =>
        raisedIn(row)
          .filter(
            (m) =>
              m.piece > 0 &&
              !used.has(`${order.get(row)}:${m.piece}`) &&
              numberOf(m.label)?.numeral === section.numeral,
          )
          .map((m) => ({
            row,
            piece: m.piece,
            value: numberOf(m.label)!.value,
          })),
      );
    const only = section.notes.flatMap((note) => {
      const found = open.filter((m) => m.value === note.value);
      return found.length === 1 ? found : [];
    });
    const place = (m: (typeof only)[number]) =>
      order.get(m.row)! * 10_000 + m.piece;
    // The paired numbers rise in reading order: any that are out of it with another are not paired.
    const rising = only.filter((m) =>
      only.every((o) => o === m || o.value < m.value === place(o) < place(m)),
    );
    markers.push(
      ...rising.map(
        (m): Marker => ({
          row: m.row,
          piece: m.piece,
          note: { kind: "endnote", section: s, value: m.value },
        }),
      ),
    );
    from = order.get(section.notes.at(-1)!.rows.at(-1)!)! + 1;
  }
  return markers;
}

/** The notes of a file whose lines are `rows`, in reading order. `body` is the size most text is set in. */
export function readNotes(rows: Row[], body: number): Notes {
  let { sections, unrecognized } = findSections(rows, body);
  for (;;) {
    const taken = new Set(
      sections.flatMap((s) => s.notes.flatMap((n) => n.rows)),
    );
    const pages = new Map<number, Row[]>();
    for (const row of rows)
      if (!taken.has(row))
        pages.set(row.page, [...(pages.get(row.page) ?? []), row]);
    const feet = [...pages.values()].map((page) => pageFootnotes(page, body));
    const footnotes = feet.flatMap((f) => f.notes);
    const footMarkers = feet.flatMap((f) => f.markers);
    const inNotes = new Set([...taken, ...footnotes.flatMap((n) => n.rows)]);
    const endMarkers = pairEndnotes(rows, sections, inNotes, footMarkers);
    const unpaired = sections.filter(
      (_, s) =>
        !endMarkers.some(
          (m) => m.note.kind === "endnote" && m.note.section === s,
        ),
    );
    if (unpaired.length === 0) {
      return {
        footnotes,
        sections,
        markers: [...footMarkers, ...endMarkers],
        footText: new Set(feet.flatMap((f) => f.footText)),
        unrecognized,
      };
    }
    // A section with no paired note is not a notes section: its lines are ordinary lines, and the pairing starts again.
    unrecognized = [
      ...unrecognized,
      ...unpaired.flatMap((s) =>
        s.heading
          ? [
              {
                heading: s.heading,
                rule: "no raised number in the text before it pairs with any of its notes",
              },
            ]
          : [],
      ),
    ];
    sections = sections.filter((s) => !unpaired.includes(s));
  }
}
