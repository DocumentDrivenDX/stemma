import { blockText, tableRows } from "@stemma/records";
import { addressText } from "./passages.ts";
import { blockSpans, type SourceTexts, type TextView } from "./matching/texts.ts";

export interface NamedRow {
  view: TextView;
  start: number;
  end: number;
  address: string;
  cells: string[];
  caption?: string;
  heading?: string;
}

export const sameWords = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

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

export const rowLine = (row: NamedRow): string =>
  `${row.address} (${row.caption !== undefined ? `table “${row.caption}”` : "a table with no caption"}${row.heading !== undefined ? ` under “${row.heading}”` : ""}): ${row.cells.join(" | ")}`;
