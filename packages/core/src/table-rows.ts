import { blockText, tableRows } from "@stemma/records";
import { once } from "./corpus-index.ts";
import { foldQuotation } from "./matching/quote-fold.ts";
import { addressText, type FoundPassage, parseAddress, resolveSpan } from "./passages.ts";
import { blockSpans, type SourceTexts, type TextView } from "./matching/texts.ts";
import { printable } from "./render.ts";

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

const searchedWords = (text: string): string => sameWords(foldQuotation(text).text);

const inTable = (row: NamedRow, table: string | undefined): boolean =>
  table === undefined || [row.caption, row.heading].some((words) => words !== undefined && sameWords(words).includes(sameWords(table)));

export function rowsNamed(texts: SourceTexts, source: string, label: string, table?: string): NamedRow[] {
  const wanted = sameWords(label);
  if (wanted === "") return [];
  return bodyRows(texts, source).byLabel.get(wanted)?.filter((row) => inTable(row, table)) ?? [];
}

const bodyRows = (texts: SourceTexts, source: string): { rows: NamedRow[]; byLabel: Map<string, NamedRow[]> } =>
  once(texts.corpus, `body rows of ${source}`, () => {
    const rows = readRows(texts, source);
    return { rows, byLabel: Map.groupBy(rows, (row) => sameWords(row.cells[0] ?? "")) };
  });

function readRows(texts: SourceTexts, source: string): NamedRow[] {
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

const shellWord = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

const option = (name: string, value: string): string => `${name}${value.startsWith("-") ? "=" : " "}${shellWord(value)}`;

export function rowHint(texts: SourceTexts, source: string, named: string, words: string, given: FoundPassage[]): string | undefined {
  if (given.length > 1) return undefined;
  const { rows } = bodyRows(texts, source);
  const wanted = searchedWords(words);
  let fit: NamedRow[];
  let said = "These words are of a table row.";
  if (given[0]) {
    const { text, exact } = given[0];
    const address = parseAddress(given[0].address);
    if (address.stream !== "main") return undefined;
    const { start, end } = resolveSpan(texts.view(text)!, address);
    fit = rows.filter((row) => row.view.id === text && row.start <= start && end <= row.end
      && row.cells.some((cell) => searchedWords(cell).includes(searchedWords(exact))));
    said = "These words are in one cell of a table row.";
  } else {
    const holds = (row: NamedRow): boolean => {
      const held = new Set(searchedWords(row.cells.join(" ")).split(" "));
      return wanted.split(" ").every((word) => held.has(word));
    };
    const labelled = rows.filter((row) => `${wanted} `.startsWith(`${searchedWords(row.cells[0] ?? "")} `));
    fit = labelled.filter(holds);
    if (fit.length === 0) fit = rows.filter(holds);
    if (fit.length === 0) {
      fit = labelled;
      said = "The first words are the label of a table row; not all of the other words are in it.";
    }
  }
  const forms: string[] = [];
  const tried = new Set<string>();
  for (const row of fit) {
    const label = row.cells[0] ?? "";
    const table = row.caption ?? row.heading;
    const key = JSON.stringify([label, table]);
    if (tried.has(key)) continue;
    tried.add(key);
    if (rowsNamed(texts, source, label, table).length !== 1) continue;
    if ([label, table ?? ""].some((name) => printable(name) !== name)) {
      forms.push(`--address ${row.address} (its label or table name cannot be typed as printed)`);
    } else {
      const flags = [option("--row", label), ...(table !== undefined ? [option("--table", table)] : [])].join(" ");
      forms.push(`${flags} (in --input: ${JSON.stringify({ source: named, row: label, table })})`);
    }
    if (forms.length === 3) break;
  }
  if (forms.length === 0) return undefined;
  return `${said} To capture the whole row: ${forms.join(" or ")}.`;
}
