// A table row named by its label (FR-102; CONTRACT-002 B): the words of its
// first cell, optionally with words of its table's caption or of the heading it
// lies under. Finding one is a lookup, not a choice: where several rows fit,
// all are listed and none is taken.
import { blockText, tableRows } from "@stemma/records";
import { addressText } from "./passages.ts";
import { blockSpans, type SourceTexts, type TextView } from "./matching/texts.ts";

export interface NamedRow {
  view: TextView;
  /** Where the row's words lie in the joined main stream, first cell to last. */
  start: number;
  end: number;
  address: string;
  cells: string[];
  caption?: string;
  heading?: string;
}

/** Words compared on one line, whatever their case. */
export const sameWords = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/** Every body row of the source's tables whose first cell holds the label, in reading order. */
export function rowsNamed(texts: SourceTexts, source: string, label: string, table?: string): NamedRow[] {
  const wanted = sameWords(label);
  const within = table === undefined ? undefined : sameWords(table);
  if (wanted === "") return [];
  const found: NamedRow[] = [];
  for (const view of texts.of(source).views) {
    let heading: string | undefined;
    let caption: string | undefined;
    for (const span of view.streams.main.spans) {
      const part = view.part(span.index)!;
      for (const { block, start } of blockSpans(part.part, part.streams.main)) {
        if (block.role === "heading") heading = blockText(block).replace(/\s+/g, " ").trim();
        if (block.role !== "table") {
          caption = block.role === "caption" ? blockText(block).replace(/\s+/g, " ").trim() : undefined;
          continue;
        }
        const named = [caption, heading].some((words) => words !== undefined && sameWords(words).includes(within ?? ""));
        const { rows, header } = tableRows(block);
        let at = span.start + start;
        rows.forEach((cells, index) => {
          const text = cells.join(" ");
          if (index >= header && sameWords(cells[0] ?? "") === wanted && (within === undefined || named)) {
            const from = at + text.length - text.trimStart().length;
            const to = at + text.trimEnd().length;
            found.push({
              view, start: from, end: to, address: addressText(view.id, view.address("main", from, to)), cells,
              ...(caption !== undefined ? { caption } : {}), ...(heading !== undefined ? { heading } : {}),
            });
          }
          at += text.length + 1;
        });
        caption = undefined;
      }
    }
  }
  return found;
}

/** One line for a row in a list of candidates: its address, where it stands, and its cells. */
export const rowLine = (row: NamedRow): string =>
  `${row.address} (${row.caption !== undefined ? `table “${row.caption}”` : "a table with no caption"}${row.heading !== undefined ? ` under “${row.heading}”` : ""}): ${row.cells.join(" | ")}`;
