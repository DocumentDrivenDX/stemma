// Many passages in one run (FR-90; CONTRACT-002 B): a list of sources with the
// words to find, or with a table row's label. An entry is captured only where
// its words stand in exactly one place as given, or exactly one row fits; every
// other entry is listed with what was found, and nothing is chosen for the
// author. The words and locators are copied as `passage capture` copies them.
import { type Corpus, idOf, isObject, isRetired } from "@stemma/records";
import { findSource } from "./enrich.ts";
import { type Actor, InvalidInput } from "./operations.ts";
import { addressText, anchorsOf, capturePassage, type FoundPassage, searchPassages } from "./passages.ts";
import { SourceTexts } from "./matching/texts.ts";
import { rowLine, rowsNamed } from "./table-rows.ts";

export type BatchEntry = { source: string; words: string } | { source: string; row: string; table?: string };

/** How many candidates an entry lists. */
const MOST = 20;

export interface BatchLine {
  /** The entry's line in the input. */
  line: number;
  entry?: BatchEntry;
  outcome: "captured" | "would_capture" | "already" | "repeated" | "none" | "several" | "refused" | "unreadable";
  /** Why an entry was not read or not captured. */
  reason?: string;
  passage?: string;
  /** The line of the entry this one repeats. */
  repeats?: number;
  address?: string;
  locator?: { label: string; value: string };
  quotation?: string;
  /** The header rows of the table the row is in, where the passage holds body rows only. */
  columns?: string;
  /** Places or rows found, where there were none as given, or several. */
  candidates?: string[];
  /** How many places were found, of any kind, or how many rows fit. */
  total?: number;
}

export interface BatchPlan {
  lines: BatchLine[];
  records: { id: string; path: string; text: string }[];
}

const KEYS = new Set(["source", "words", "row", "table"]);

/** The entries of a JSON-lines file, each with its line number, or why a line cannot be read. */
export type BatchItem = { line: number; entry: BatchEntry } | { line: number; reason: string };

export function readBatch(text: string): BatchItem[] {
  return text.split(/\r?\n/).flatMap((raw, i): BatchItem[] => {
    const line = i + 1;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) return [];
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return [{ line, reason: "it is not one JSON object" }];
    }
    if (!isObject(value as never)) return [{ line, reason: "it is not one JSON object" }];
    const object = value as Record<string, unknown>;
    const unknown = Object.keys(object).filter((k) => !KEYS.has(k));
    if (unknown.length > 0) return [{ line, reason: `it has a field this version does not read: ${unknown.join(", ")}` }];
    const text = (name: string) => (typeof object[name] === "string" && (object[name] as string).trim() !== "" ? (object[name] as string) : undefined);
    const source = text("source");
    if (!source) return [{ line, reason: "it names no source (\"source\": an ID or citation key)" }];
    const words = text("words");
    const row = text("row");
    if ((words === undefined) === (row === undefined)) return [{ line, reason: "it needs \"words\" to find, or \"row\" to name a table row, and not both" }];
    if (words !== undefined && object.table !== undefined) return [{ line, reason: "\"table\" goes with \"row\", not with \"words\"" }];
    if (object.table !== undefined && text("table") === undefined) return [{ line, reason: "\"table\" is not words" }];
    return [{ line, entry: words !== undefined ? { source, words } : { source, row: row!, ...(text("table") ? { table: text("table")! } : {}) } }];
  });
}

const foundLine = (f: FoundPassage): string =>
  `${f.address}; ${f.match} match; ${f.locator ? `${f.locator.label} ${f.locator.value}` : "no locator can be copied here"}; ${f.quotation}`;

export interface BatchRequest { actor: Actor; now: Date; token: () => string; save: boolean }

/** What a run would capture from these entries, and the records it writes when saved. */
export function planBatch(corpus: Corpus, entries: BatchItem[], request: BatchRequest): BatchPlan {
  const texts = new SourceTexts(corpus);
  const held = new Map<string, string>();
  for (const file of corpus.records) {
    const data = file.data;
    if (file.state !== "ok" || data?.kind !== "passage" || isRetired(data)) continue;
    held.set(addressText(String(data.text), anchorsOf(data)), String(data.id));
  }
  const taken = new Map<string, number>();
  const records: BatchPlan["records"] = [];
  const lines = entries.map((item): BatchLine => {
    if ("reason" in item) return { line: item.line, outcome: "unreadable", reason: item.reason };
    const { line, entry } = item;
    let source: string;
    try {
      source = idOf(findSource(corpus, entry.source))!;
    } catch (error) {
      if (error instanceof InvalidInput) return { line, entry, outcome: "refused", reason: error.message };
      throw error;
    }
    let address: string;
    if ("words" in entry) {
      const { found, total } = searchPassages(corpus, source, entry.words, MOST, texts);
      const given = found.filter((f) => f.match !== "loose");
      if (given.length !== 1) {
        return {
          line, entry, outcome: given.length === 0 ? "none" : "several", total,
          ...(found.length > 0 ? { candidates: (given.length === 0 ? found : given).map(foundLine) } : {}),
          reason: given.length === 0 ? (found.length === 0 ? "the words are not in this source's text" : "the words stand nowhere as given; the places listed differ in case or are part of longer words")
            : "the words stand in more than one place; give more of them to name one",
        };
      }
      address = given[0]!.address;
    } else {
      const rows = rowsNamed(texts, source, entry.row, entry.table);
      if (rows.length !== 1) {
        return {
          line, entry, outcome: rows.length === 0 ? "none" : "several", total: rows.length,
          ...(rows.length > 0 ? { candidates: rows.slice(0, MOST).map(rowLine) } : {}),
          reason: rows.length === 0 ? "no body row of a table has that label in its first cell" + (entry.table !== undefined ? " under that caption or heading" : "")
            : "more than one row has that label; give \"table\", words of its caption or heading, to name one",
        };
      }
      address = rows[0]!.address;
    }
    const already = held.get(address);
    if (already) return { line, entry, outcome: "already", passage: already, address };
    const earlier = taken.get(address);
    if (earlier !== undefined) return { line, entry, outcome: "repeated", repeats: earlier, address };
    try {
      const made = capturePassage(corpus, { address, actor: request.actor, now: request.now, token: request.token, texts });
      taken.set(address, line);
      if (request.save) records.push(made.record);
      return {
        line, entry, outcome: request.save ? "captured" : "would_capture", ...(request.save ? { passage: made.passage } : {}),
        address: made.address, locator: made.locator, quotation: made.quotation, ...(made.columns ? { columns: made.columns } : {}),
      };
    } catch (error) {
      if (error instanceof InvalidInput) return { line, entry, outcome: "refused", address, reason: error.message };
      throw error;
    }
  });
  return { lines, records };
}

/** Whether any entry was left uncaptured. */
export const batchOpen = (plan: BatchPlan): boolean => plan.lines.some((l) => !["captured", "would_capture", "already", "repeated"].includes(l.outcome));
