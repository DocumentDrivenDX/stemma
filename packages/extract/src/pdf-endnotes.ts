// Endnotes of a published PDF (CONTRACT-007 I, rules version 3; FR-96), and what
// a PDF conversion says it did and did not keep. A notes section is found by the
// PDF manuscript reader's own rule (CONTRACT-003 I, "Endnotes"): a run of notes
// numbered from 1, under a `Notes` or `Endnotes` line or at the end of the file
// with raised numbers, that a raised number in the text before it refers to.
// Notes in any other form stay in the main text, and the conversion says so.
import { numberStart, readingOrder, removeFurniture, rowOf, type Row } from "../../intake/src/pdf-rows.ts";
import { readNotes } from "../../intake/src/pdf-notes.ts";
import type { PdfFactsPage } from "../../core/src/pdf-manuscript.ts";
import type { PdfLine, PdfText } from "./index.ts";
import type { CodeRefusal } from "./pdf-code.ts";
import type { TableRefusal } from "./pdf-tables.ts";

export interface EndnoteSections {
  /** The lines of the notes, each with its note's printed number and the index of the page the note begins on. */
  lines: Map<PdfLine, { id: string; label: string; page: number }>;
  /** The `Notes` or `Endnotes` lines that head a section. */
  headings: Set<PdfLine>;
  /** The raised numbers in the text that refer to a note, by line, each at its piece. */
  markers: Map<PdfLine, { at: number; label: string }[]>;
  sections: number;
  notes: number;
  /** Notes that no raised number pairs with. */
  unreferenced: number;
  /** Headed runs that were not read as sections: the page of the heading, and the rule broken. */
  unrecognized: { page: number; rule: string }[];
}

/** `body` is the size most text is set in; `folio` says whether the line at a place on a page is its printed number. */
export function readEndnotes(read: PdfText, body: number, folio: (index: number, at: number) => boolean): EndnoteSections {
  const pages = read.lines.map((lines, index) => lines.flatMap((line, at) => (folio(index, at) ? [] : [rowOf(index + 1, at, line)])));
  const rows: Row[] = removeFurniture(pages).pages
    .flatMap((own, index) => readingOrder(own, { width: read.widths[index]!, rotated: false } as PdfFactsPage).rows);
  const found = readNotes(rows, body);
  const lineOf = (row: Row): PdfLine => read.lines[row.page - 1]![row.at]!;
  const made: EndnoteSections = {
    lines: new Map(), headings: new Set(), markers: new Map(), sections: found.sections.length, notes: 0, unreferenced: 0,
    unrecognized: found.unrecognized.map((u) => ({ page: u.heading.page, rule: u.rule })),
  };
  const referred = new Set<string>();
  for (const marker of found.markers) {
    if (marker.note.kind !== "endnote") continue;
    const { section, value } = marker.note;
    referred.add(`${section}-${value}`);
    const line = lineOf(marker.row);
    // A row leaves out the white-space pieces that open its line.
    const at = marker.piece + line.items.length - marker.row.line.items.length;
    const label = numberStart(found.sections[section]!.notes[value - 1]!.rows[0]!)!.label;
    (made.markers.get(line) ?? made.markers.set(line, []).get(line)!).push({ at, label });
  }
  for (const [s, section] of found.sections.entries()) {
    if (section.heading) made.headings.add(lineOf(section.heading));
    for (const note of section.notes) {
      const id = `${s}-${note.value}`;
      const label = numberStart(note.rows[0]!)!.label;
      for (const row of note.rows) made.lines.set(lineOf(row), { id, label, page: note.rows[0]!.page - 1 });
      made.notes++;
      if (!referred.has(id)) made.unreferenced++;
    }
  }
  return made;
}

const CODE_REFUSALS: Record<CodeRefusal, string> = {
  lone: "a line stands alone",
  spacing: "the line spacing does not show where blank lines are",
  grid: "the characters do not stand on one grid, or are only figures and signs",
};

const TABLE_REFUSALS: Record<TableRefusal, string> = {
  nested: "it holds another table",
  unmatched: "some of its text could not be found among the page's lines",
  mixed: "its cells do not account for exactly the text of a run of whole lines",
};

const LISTED = 20;

/** Page indexes as the file's own page numbers, runs joined. */
function pageList(indexes: Set<number>): string {
  const runs: [number, number][] = [];
  for (const page of [...indexes].map((i) => i + 1).sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last[1] === page - 1) last[1] = page;
    else runs.push([page, page]);
  }
  const said = runs.slice(0, LISTED).map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
  return `${indexes.size === 1 ? "file page" : "file pages"} ${said}${runs.length > LISTED ? " and more" : ""}`;
}

/** More of a page's width than this between two pieces of a line sets them apart, as cells are. */
const GAP = 0.04;
/** So many such lines one after another look like a table, or text set side by side. */
const GAPPED_LINES = 3;

const gapped = (line: PdfLine, width: number): boolean => line.items.filter((i) => i.text.trim() !== "")
  .some((item, i, all) => i > 0 && item.x - (all[i - 1]!.x + all[i - 1]!.width) > width * GAP);

/** What a PDF conversion kept exactly and what it did not, gathered page by page. */
export class PdfNotesReport {
  readonly lost = new Set<string>();
  private codeBlocks = 0;
  private tables = 0;
  private readonly codePages = new Set<number>();
  private readonly tablePages = new Set<number>();
  private readonly gapPages = new Set<number>();
  private readonly codeLeft = new Map<CodeRefusal, Set<number>>();
  private readonly tableLeft = new Map<TableRefusal, Set<number>>();

  code(index: number, blocks: number, refused: CodeRefusal[]): void {
    this.codeBlocks += blocks;
    if (blocks > 0) this.codePages.add(index);
    for (const why of refused) (this.codeLeft.get(why) ?? this.codeLeft.set(why, new Set()).get(why)!).add(index);
  }

  table(index: number): void {
    this.tables++;
    this.tablePages.add(index);
  }

  tableRefused(index: number, why: TableRefusal): void {
    (this.tableLeft.get(why) ?? this.tableLeft.set(why, new Set()).get(why)!).add(index);
  }

  /** `lines` are those left as text. */
  gaps(index: number, lines: PdfLine[], width: number): void {
    let run = 0;
    for (const line of lines) {
      run = gapped(line, width) ? run + 1 : 0;
      if (run >= GAPPED_LINES) this.gapPages.add(index);
    }
  }

  said(mostlyFixed: boolean, endnotes: EndnoteSections | undefined): string[] {
    const notes: string[] = [
      "Code is recognized only in a font the file shows to be fixed width, and a table only where the file's own tags state its rows and cells. Any other code or table keeps its text, line by line, with its layout not marked.",
    ];
    if (mostlyFixed) notes.push("Most of this PDF's text is in a fixed-width font, so the font does not tell code from other text: no code block is marked.");
    if (this.codeBlocks > 0) {
      notes.push(`${this.codeBlocks} block(s) of fixed-width text on ${pageList(this.codePages)} are kept line for line. A PDF holds places, not spaces: indents are counted from each block's leftmost line, a tab cannot be told from spaces, a block that crosses a page is two, and a line the page wraps is two lines.`);
    }
    for (const [why, pages] of this.codeLeft) {
      notes.push(`Fixed-width text on ${pageList(pages)} was left as ordinary text because ${CODE_REFUSALS[why]}. Check the original before relying on its spacing.`);
    }
    if (this.tables > 0) notes.push(`${this.tables} table(s) on ${pageList(this.tablePages)} are kept as rows and cells, as the file's tags state them. A table that crosses a page is one on each page.`);
    if (this.lost.size > 0) notes.push(`Not kept as the page shows them in those tables: ${[...this.lost].join("; ")}.`);
    for (const [why, pages] of this.tableLeft) notes.push(`A table the file tags on ${pageList(pages)} was left as text because ${TABLE_REFUSALS[why]}.`);
    if (this.gapPages.size > 0) notes.push(`Lines on ${pageList(this.gapPages)} have wide gaps, as a table or text set side by side has. Their rows and cells are not recovered: check the original before relying on what stands beside what.`);
    return [...notes, ...endnoteNotes(endnotes)];
  }
}

const FORM = "Endnotes are recognized only as a numbered notes section, under a Notes or Endnotes line or at the end of the file with raised numbers, that a raised number in the text refers to";

function endnoteNotes(found: EndnoteSections | undefined): string[] {
  const notes: string[] = [];
  if (!found || found.sections === 0) notes.push(`No such notes section was found. ${FORM}; any other endnotes stay in the main text.`);
  else {
    notes.push(`${found.notes} note(s) in ${found.sections} numbered notes section(s) are marked as notes, apart from the main text.${
      found.unreferenced > 0 ? ` ${found.unreferenced} of them have no raised number in the text that pairs with them.` : ""} ${FORM}; any other endnotes stay in the main text.`);
  }
  for (const { page, rule } of found?.unrecognized.slice(0, 5) ?? []) {
    notes.push(`The lines after the notes heading on file page ${page} were not read as endnotes because ${rule}. They stay in the main text.`);
  }
  if ((found?.unrecognized.length ?? 0) > 5) notes.push(`${found!.unrecognized.length - 5} more notes heading(s) were not read as endnotes.`);
  return notes;
}
