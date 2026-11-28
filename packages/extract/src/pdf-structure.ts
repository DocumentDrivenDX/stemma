// PDF structure, assigned only by the rules of CONTRACT-007 I. Each role records
// the rule it rests on; everything else stays "undetermined", with its lines as
// found. Nothing is invented, and the same input gives the same output. The
// rules that read lines are shared with the manuscript reader (core/pdf-layout).
import { type Block, encodeText, inline } from "@stemma/records";
import {
  bodySize, columnSide, columnsOf, edgeLettersOf, edgesOf, lineSize, pairFootnotes, PDF_RULES, recurringHeads,
} from "../../core/src/pdf-layout.ts";
import type { PdfLine, PdfText } from "./index.ts";
import { block, cleanText, type Converted, type ConvertedPart, converterTool, type Label, Unconvertible } from "./model.ts";

export { bodySize, PDF_RULES, recurringHeads };

const bare = (text: string) => text.trim().replace(/^[[(—–\s.-]+|[\])—–\s.-]+$/g, "");

type Tagged = { line: PdfLine; role: string; basis?: string; label?: string; column?: string; markers?: { at: number; label: string }[] };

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
  const blocks: (Block & { key: string })[] = [];
  for (const tagged of lines) {
    const key = [tagged.role, tagged.label, tagged.column, tagged.basis].join("|");
    const last = blocks.at(-1);
    if (last?.key === key && tagged.role !== "heading" && tagged.role !== "running-head") last.content += `\n${lineText(tagged)}`;
    else {
      blocks.push({
        key, role: tagged.role, content: lineText(tagged), ...(tagged.label ? { label: tagged.label } : {}),
        ...(tagged.column ? { column: tagged.column } : {}), ...(tagged.basis ? { basis: tagged.basis } : {}),
      });
    }
  }
  return blocks.map(({ key: _, ...b }) => b);
}

export interface PdfStructureOptions {
  /** True when the text layer was made by character recognition: font sizes then say nothing reliable. */
  recognized: boolean;
  labels: Map<number, Label>;
}

export function structurePdf(read: PdfText, options: PdfStructureOptions): ConvertedPart[] {
  const heads = recurringHeads(read.lines);
  const size = bodySize(read.lines);
  return read.lines.map((lines, index) => {
    const label = options.labels.get(index) ?? { status: "undetermined" as const };
    const edges = new Set(edgesOf(lines));
    const tagged: Tagged[] = lines.map((line, i) => {
      if (edges.has(i)) {
        if (label.label !== undefined && bare(line.text) === label.label) return { line, role: "folio", basis: "printed-label" };
        if (heads.has(edgeLettersOf(line.text))) return { line, role: "running-head", basis: "repeated-line" };
      }
      return { line, role: "undetermined" };
    });
    const body = tagged.filter((t) => t.role === "undetermined");
    const columns = columnsOf(body.map((t) => t.line), read.widths[index]!);
    if (!options.recognized && size > 0) {
      pairNotes(body, size);
      for (const t of body) {
        if (t.role === "undetermined" && lineSize(t.line) >= size * PDF_RULES.heading_ratio && t.line.text.trim().length <= PDF_RULES.heading_characters) {
          Object.assign(t, { role: "heading", basis: "font-size" });
        }
      }
    }
    let ordered = tagged;
    if (columns === "2") {
      for (const t of body) if (t.role !== "footnote") t.column = columnSide(t.line, read.widths[index]!);
      // Left column, then right; heads stay where they were found, notes go last.
      const before = tagged.filter((t, i) => !body.includes(t) && i < lines.length / 2);
      const after = tagged.filter((t) => !body.includes(t) && !before.includes(t));
      ordered = [...before, ...body.filter((t) => t.column === "1"), ...body.filter((t) => t.column === "2"), ...body.filter((t) => !t.column), ...after];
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
}

export function convertPdf(read: PdfText, options: PdfStructureOptions): Converted {
  if (!read.pages.some((p) => /\S/u.test(p))) {
    throw new Unconvertible("There is no machine-readable text: no page of this PDF has a text layer, as with a scan that was never put through character recognition. Its text has to come from a recognition tool you run, or be typed, as a transcription.");
  }
  const empty = read.lines.filter((l) => l.length === 0).length;
  const produced = [read.info.producer && `producer ${read.info.producer}`, read.info.creator && `creator ${read.info.creator}`].filter(Boolean).join("; ");
  return {
    paged: true, coverage: "all", page_count: read.pages.length, parts: structurePdf(read, options),
    identity: {
      ...(read.info.title ? { title: read.info.title } : {}), ...(read.info.author ? { contributors: [read.info.author] } : {}),
      ...(read.info.title || read.info.author ? { basis: "the PDF's document information" } : {}),
    },
    method: options.recognized ? "ocr" : "text_layer",
    tools: [read.tool, converterTool],
    ...(options.recognized ? { recognition: `Character recognition that made the PDF's text layer; engine not stated by the file${produced ? ` (${produced})` : ""}` } : {}),
    notes: [
      "Text is read from the PDF's text layer and was not compared with the page images by this conversion.",
      ...(empty > 0 ? [`${empty} of ${read.pages.length} pages have no text in the text layer.`] : []),
      ...(produced && !options.recognized ? [`The PDF names its ${produced}.`] : []),
    ],
  };
}

export { block };
