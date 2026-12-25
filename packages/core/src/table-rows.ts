import { blockText, tableRows } from "@stemma/records";
import { addressText, type FoundPassage, parseAddress, resolveSpan } from "./passages.ts";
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
  return bodyRows(texts, source)
    .filter((row) => sameWords(row.cells[0] ?? "") === wanted
      && (within === undefined || [row.caption, row.heading].some((words) => words !== undefined && sameWords(words).includes(within))));
}

function bodyRows(texts: SourceTexts, source: string): NamedRow[] {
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
        const { rows, header } = tableRows(block);
        let at = span.start + start;
        rows.forEach((cells, index) => {
          const text = cells.join(" ");
          if (index >= header) {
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

export function rowHint(texts: SourceTexts, source: string, named: string, words: string, given: FoundPassage[]): string | undefined {
  if (given.length > 1) return undefined;
  const rows = bodyRows(texts, source);
  const wanted = sameWords(words);
  let fit: NamedRow[];
  if (given[0]) {
    const { text, exact } = given[0];
    const address = parseAddress(given[0].address);
    if (address.stream !== "main") return undefined;
    const { start, end } = resolveSpan(texts.view(text)!, address);
    fit = rows.filter((row) => row.view.id === text && row.start <= start && end <= row.end
      && row.cells.some((cell) => sameWords(cell).includes(sameWords(exact))));
  } else {
    fit = rows.filter((row) => `${wanted} `.startsWith(`${sameWords(row.cells[0] ?? "")} `));
    if (fit.length === 0) {
      fit = rows.filter((row) => {
        const held = new Set(sameWords(row.cells.join(" ")).split(" "));
        return wanted.split(" ").every((word) => held.has(word));
      });
    }
  }
  const forms = fit.flatMap((row) => {
    const label = row.cells[0] ?? "";
    const table = row.caption ?? row.heading;
    if (rowsNamed(texts, source, label, table).length !== 1) return [];
    const flags = `--row ${JSON.stringify(label)}${table !== undefined ? ` --table ${JSON.stringify(table)}` : ""}`;
    return [`${flags} (in --input: ${JSON.stringify({ source: named, row: label, table })})`];
  }).slice(0, 3);
  if (forms.length === 0) return undefined;
  return `${given[0] ? "These words are in one cell of a table row." : "These words are of a table row, not next to each other as given."} To capture the whole row: ${forms.join(" or ")}.`;
}
