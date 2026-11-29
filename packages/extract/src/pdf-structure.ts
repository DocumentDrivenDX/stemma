// PDF structure, assigned only by the rules of CONTRACT-007 I. Each role records
// the rule it rests on; everything else stays "undetermined", with its lines as
// found. Nothing is invented, and the same input gives the same output. The
// rules that read lines are shared with the manuscript reader (core/pdf-layout);
// the notes-section rule is the converter's own (pdf-notes-v3.ts).
// A change to any of them that changes a source's text is a new rules version.
//
// Rules version 3 adds code, tagged tables, and numbered notes sections. Under
// versions 1 and 2 none of that is done.
import { type Block, encodeText, inline, pairedCells } from "@stemma/records";
import {
  bodySize, columnSide, columnsOf, edgeLettersOf, edgesOf, lineSize, pairFootnotes, PDF_RULES, recurringHeads,
} from "../../core/src/pdf-layout.ts";
import { PdfNotesReport, type EndnoteSections, readEndnotes } from "./pdf-endnotes.ts";
import { fixedShare, readCode } from "./pdf-code.ts";
import type { PdfLine, PdfText } from "./index.ts";
import { placeTable } from "./pdf-tables.ts";
import { block, chosenRules, cleanText, type Converted, type ConvertedPart, type Label, Unconvertible } from "./model.ts";

export { bodySize, PDF_RULES, recurringHeads };

const bare = (text: string) => text.trim().replace(/^[[(—–\s.-]+|[\])—–\s.-]+$/g, "");

type Tagged = {
  line: PdfLine; role: string; basis?: string; label?: string; column?: string; markers?: { at: number; label: string }[];
  /** The endnote a line belongs to, and whether that note began on an earlier page. */
  note?: string; continued?: true;
  /** A whole block made from several lines, as code and tables are. */
  content?: string;
};

function pairNotes(body: Tagged[], size: number): void {
  const found = pairFootnotes(body.map((t) => t.line), size);
  for (const [i, label] of found.notes) Object.assign(body[i]!, { role: "footnote", basis: "font-size", label });
  for (const marker of found.markers) (body[marker.line]!.markers ??= []).push({ at: marker.at, label: marker.label });
}

const lineText = (tagged: Tagged): string => {
  if (!tagged.markers) return encodeText(cleanText(tagged.line.text).replace(/\n/g, " "));
  let out = "";
  let at = 0;
  const text = tagged.line.text;
  tagged.line.items.forEach((item, i) => {
    const found = text.indexOf(item.text, at);
    if (found < 0) return;
    out += encodeText(cleanText(text.slice(at, found)));
    const marker = tagged.markers!.find((m) => m.at === i);
    out += marker ? inline("fnref", { label: marker.label }, encodeText(item.text)) : encodeText(cleanText(item.text));
    at = found + item.text.length;
  });
  return out + encodeText(cleanText(text.slice(at)));
};

/** Consecutive lines with the same role become one block, line breaks kept. */
function blocksOf(lines: Tagged[]): Block[] {
  const blocks: (Block & { key?: string })[] = [];
  for (const tagged of lines) {
    const key = tagged.content === undefined ? [tagged.role, tagged.label, tagged.column, tagged.basis, tagged.note].join("|") : undefined;
    const last = blocks.at(-1);
    if (key !== undefined && last?.key === key && tagged.role !== "heading" && tagged.role !== "running-head") last.content += `\n${lineText(tagged)}`;
    else {
      blocks.push({
        ...(key !== undefined ? { key } : {}), role: tagged.role, content: tagged.content ?? lineText(tagged), ...(tagged.label ? { label: tagged.label } : {}),
        ...(tagged.continued ? { continued: "yes" } : {}),
        ...(tagged.column ? { column: tagged.column } : {}), ...(tagged.basis ? { basis: tagged.basis } : {}),
        ...(tagged.role === "table" && tagged.content !== undefined ? pairedCells(tagged.content) : {}),
      });
    }
  }
  return blocks.map(({ key: _, ...b }) => b);
}

export interface PdfStructureOptions {
  /** True when the text layer was made by character recognition: font sizes then say nothing reliable. */
  recognized: boolean;
  labels: Map<number, Label>;
  /** The converter version a source file records, when its text is made again. */
  version?: string;
}

/** A run of lines that becomes one block takes the place of those lines. */
function replace(lines: Tagged[], made: { from: number; count: number; content: string }[], role: string, basis: string): Tagged[] {
  const out = [...lines];
  for (const { from, count, content } of [...made].sort((a, b) => b.from - a.from)) {
    const { line, column } = lines[from]!;
    out.splice(from, count, { line, role, basis, content, ...(column ? { column } : {}) });
  }
  return out;
}

/** Tables the file's tags state, then code, among a page's lines in reading order. */
function exactBlocks(lines: Tagged[], read: PdfText, index: number, code: boolean, report: PdfNotesReport): Tagged[] {
  const plain = (at: number) => lines[at]!.content === undefined && !lines[at]!.markers;
  const joins = (a: number, b: number) => lines[a]!.column === lines[b]!.column;
  const geometry = lines.map((t) => t.line);

  const placed: { from: number; count: number; content: string }[] = [];
  const taken = new Set<number>();
  // A heading the size rule found may be a row of a tagged table: the tags say which.
  const open = (at: number) => plain(at) && !taken.has(at) && (lines[at]!.role === "undetermined" || lines[at]!.basis === "font-size" && lines[at]!.role === "heading");
  for (const table of read.tables[index] ?? []) {
    const found = placeTable(table, geometry, open, joins, report.lost);
    if (!found) continue;
    if ("refused" in found) report.tableRefused(index, found.refused);
    else {
      placed.push(found);
      for (let at = found.from; at < found.from + found.count; at++) taken.add(at);
      report.table(index);
    }
  }
  const withTables = replace(lines, placed, "table", "structure-tree");
  if (!code) return withTables;

  const made = readCode(
    withTables.map((t) => t.line),
    (at) => withTables[at]!.role === "undetermined" && withTables[at]!.content === undefined && !withTables[at]!.markers,
    (a, b) => withTables[a]!.column === withTables[b]!.column,
  );
  report.code(index, made.blocks.length, made.refused);
  return replace(withTables, made.blocks, "preformatted", "fixed-pitch");
}

function structure(read: PdfText, options: PdfStructureOptions): { parts: ConvertedPart[]; notes: string[] } {
  const current = chosenRules(options.version).exact;
  const heads = recurringHeads(read.lines);
  const size = bodySize(read.lines);
  const report = new PdfNotesReport();
  const isFolio = (line: PdfLine, index: number) => {
    const label = options.labels.get(index)?.label;
    return label !== undefined && bare(line.text) === label;
  };
  const sized = !options.recognized && size > 0;
  const endnotes: EndnoteSections | undefined = current && sized
    ? readEndnotes(read, size, (index, at) => edgesOf(read.lines[index]!).includes(at) && isFolio(read.lines[index]![at]!, index))
    : undefined;
  const mostlyFixed = current && fixedShare(read.lines) > 0.5;

  const parts = read.lines.map((lines, index): ConvertedPart => {
    const label = options.labels.get(index) ?? { status: "undetermined" as const };
    const edges = new Set(edgesOf(lines));
    const tagged: Tagged[] = lines.map((line, i) => {
      if (endnotes?.headings.has(line)) return { line, role: "heading", basis: "notes-section" };
      const note = endnotes?.lines.get(line);
      if (note) return { line, role: "footnote", basis: "notes-section", label: note.label, note: note.id, ...(note.page < index ? { continued: true as const } : {}) };
      if (edges.has(i)) {
        if (isFolio(line, index)) return { line, role: "folio", basis: "printed-label" };
        if (heads.has(edgeLettersOf(line.text))) return { line, role: "running-head", basis: "repeated-line" };
      }
      return { line, role: "undetermined" };
    });
    // The lines of the page's text, a notes section among them, which keep its reading order.
    const body = tagged.filter((t) => t.role === "undetermined" || t.basis === "notes-section");
    const columns = columnsOf(body.map((t) => t.line), read.widths[index]!);
    if (sized) {
      const unread = body.filter((t) => t.role === "undetermined");
      pairNotes(unread, size);
      for (const t of unread) {
        for (const marker of endnotes?.markers.get(t.line) ?? []) {
          if (!t.markers?.some((m) => m.at === marker.at)) (t.markers ??= []).push(marker);
        }
        if (t.role === "undetermined" && lineSize(t.line) >= size * PDF_RULES.heading_ratio && t.line.text.trim().length <= PDF_RULES.heading_characters) {
          Object.assign(t, { role: "heading", basis: "font-size" });
        }
      }
    }
    let ordered = tagged;
    if (columns === "2") {
      for (const t of body) if (t.role !== "footnote" || t.note !== undefined) t.column = columnSide(t.line, read.widths[index]!);
      // Left column, then right; heads stay where they were found, notes go last.
      const before = tagged.filter((t, i) => !body.includes(t) && i < lines.length / 2);
      const after = tagged.filter((t) => !body.includes(t) && !before.includes(t));
      ordered = [...before, ...body.filter((t) => t.column === "1"), ...body.filter((t) => t.column === "2"), ...body.filter((t) => !t.column), ...after];
    }
    if (current && !options.recognized) {
      ordered = exactBlocks(ordered, read, index, !mostlyFixed, report);
      report.gaps(index, ordered.filter((t) => t.role === "undetermined" && t.content === undefined).map((t) => t.line), read.widths[index]!);
    }
    const blocks = blocksOf(ordered);
    const undetermined = [
      "paragraphs", "block-quotes", "tables", "captions", "figures",
      ...(blocks.some((b) => b.role === "heading") ? [] : ["headings"]),
      ...(blocks.some((b) => b.role === "footnote") ? [] : ["footnotes"]),
      ...(lines.length > 0 && label.label === undefined ? ["folio"] : []),
      ...(lines.length > 0 && columns === "undetermined" ? ["reading-order"] : []),
    ];
    const removed = read.removed[index] ?? [];
    return { index, label, columns, undetermined: lines.length > 0 ? undetermined : [], blocks, ...(removed.length > 0 ? { removed } : {}), ...(lines.length === 0 ? { note: "The file's text layer holds no text on this page." } : {}) };
  });
  const notes = !current ? [] : options.recognized
    ? ["The text layer was made by character recognition, so no code, table or endnote is marked: any endnotes stay in the main text."]
    : report.said(mostlyFixed, endnotes);
  return { parts, notes };
}

export function structurePdf(read: PdfText, options: PdfStructureOptions): ConvertedPart[] {
  return structure(read, options).parts;
}

export function convertPdf(read: PdfText, options: PdfStructureOptions): Converted {
  if (!read.pages.some((p) => /\S/u.test(p))) {
    throw new Unconvertible("There is no machine-readable text: no page of this PDF has a text layer, as with a scan that was never put through character recognition. Its text has to come from a recognition tool you run, or be typed, as a transcription.");
  }
  const empty = read.lines.filter((l) => l.length === 0).length;
  const produced = [read.info.producer && `producer ${read.info.producer}`, read.info.creator && `creator ${read.info.creator}`].filter(Boolean).join("; ");
  const { parts, notes } = structure(read, options);
  return {
    paged: true, coverage: "all", page_count: read.pages.length, parts,
    identity: {
      ...(read.info.title ? { title: read.info.title } : {}), ...(read.info.author ? { contributors: [read.info.author] } : {}),
      ...(read.info.title || read.info.author ? { basis: "the PDF's document information" } : {}),
    },
    method: options.recognized ? "ocr" : "text_layer",
    tools: [read.tool, chosenRules(options.version).tool],
    ...(options.recognized ? { recognition: `Character recognition that made the PDF's text layer; engine not stated by the file${produced ? ` (${produced})` : ""}` } : {}),
    notes: [
      "Text is read from the PDF's text layer and was not compared with the page images by this conversion.",
      ...(empty > 0 ? [`${empty} of ${read.pages.length} pages have no text in the text layer.`] : []),
      ...(produced && !options.recognized ? [`The PDF names its ${produced}.`] : []),
      ...notes,
    ],
  };
}

export { block };
