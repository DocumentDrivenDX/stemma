// Whether two descriptions are of one work, and whether a typed reference names
// one (SD-015 BR-1507 and BR-1508). Only equal values decide. What these rules
// cannot decide is `possible`, which the caller reports and never binds.
import { citationKeys, idOf, isObject, isRetired, type Json, type JsonObject, type LoadedFile } from "@stemma/records";
import { readEntry } from "./lists.ts";
import { fold, yearForms } from "./text.ts";

/** Folded, with every double quotation mark made straight. */
export const plain = (text: string): string => fold(text).replace(/[“”„‟«»〝〞]/g, '"');

export const tokens = (text: string): string[] => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** A title or name as it is compared: its words alone. */
export const wordKey = (text: string): string => tokens(text).join(" ");

export interface Name {
  /** Every way the family name may be written: alone, and with its particle. A whole name is the only one. */
  families: string[];
  /** Every word of the name, as compared. */
  words: string[];
  /** The first letters of the given names. */
  initials: string[];
  /** As the record holds it, to say who. */
  said: string;
}

export interface Description {
  type?: string;
  title?: string;
  shortTitle?: string;
  authors: Name[];
  year?: string;
  dois: string[];
  isbns: string[];
  /** Other bibliography values, by CSL variable. */
  bib: Record<string, string>;
  url?: string;
}

const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const string = (value: Json | undefined): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

export const doiKey = (value: string): string =>
  value.trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, "");

/** The ISBNs in one value, which may hold several. They compare as typed, without hyphens or spaces. */
export const isbnKeys = (value: string): string[] =>
  (value.match(/(?:\d[\d -]{7,15}[\dXx])(?![\d])/g) ?? []).map((v) => v.replace(/[- ]/g, "").toUpperCase()).filter((v) => v.length === 10 || v.length === 13);

function nameOf(printed: JsonObject): Name | undefined {
  const family = string(printed.family);
  const particle = string(printed.particle);
  const literal = string(printed.literal);
  const given = string(printed.given);
  const families = family ? [family, ...(particle ? [`${particle} ${family}`] : [])] : literal ? [literal] : [];
  if (families.length === 0) return undefined;
  return {
    families: families.map(wordKey).filter((f) => f !== ""),
    words: [family, particle, literal, given, string(printed.suffix)].flatMap((v) => (v ? tokens(v) : [])),
    initials: given ? tokens(given).map((w) => w[0]!) : [],
    said: [given, particle, family ?? literal].filter(Boolean).join(" "),
  };
}

/** What a source record, or fields read the way a record holds them, says of a work. */
export function describe(record: JsonObject): Description {
  const bib: Record<string, string> = {};
  for (const field of list(record.bib)) {
    const value = isObject(field.value) ? string(field.value.value) : undefined;
    if (typeof field.name === "string" && value !== undefined) bib[field.name] = value;
  }
  const identifiers = (scheme: string) => list(record.identifiers).filter((i) => i.scheme === scheme && typeof i.value === "string").map((i) => String(i.value));
  const title = isObject(record.title) ? string(record.title.value) : undefined;
  const year = isObject(record.issued) ? /^(\d{4})(?![\d])/.exec(String(record.issued.edtf ?? ""))?.[1] : undefined;
  const type = string(record.type);
  return {
    ...(type ? { type } : {}),
    ...(title ? { title } : {}),
    ...(bib["title-short"] ? { shortTitle: bib["title-short"] } : {}),
    authors: list(record.contributions).filter((c) => c.role === "author" && isObject(c.as_printed))
      .flatMap((c) => nameOf(c.as_printed as JsonObject) ?? []),
    ...(year ? { year } : {}),
    dois: identifiers("doi").map(doiKey).filter((d) => d !== ""),
    isbns: identifiers("isbn").flatMap(isbnKeys),
    bib,
    ...(bib.URL ? { url: bib.URL } : {}),
  };
}

export const firstFamilies = (work: Description): string[] => work.authors[0]?.families ?? [];

const shares = (a: string[], b: string[]): boolean => a.some((x) => b.includes(x));

/** Values that tell two works of one title, author, and year apart, where both state them. */
const TELLS_APART = ["container-title", "volume", "issue", "edition"];

export type Likeness = "same" | "possible" | "different";

export function compareWorks(a: Description, b: Description): Likeness {
  const doi = a.dois.length > 0 && b.dois.length > 0;
  if (doi && !shares(a.dois, b.dois)) return "different";
  const isbn = shares(a.isbns, b.isbns);
  // Most pairs of a large library end here, before any title is folded.
  if (!doi && !isbn && (a.year === undefined || a.year !== b.year || !shares(firstFamilies(a), firstFamilies(b)))) return "different";
  const titles = a.title !== undefined && b.title !== undefined;
  const sameTitle = titles && wordKey(a.title!) === wordKey(b.title!) && wordKey(a.title!) !== "";
  const otherType = a.type !== undefined && b.type !== undefined && a.type !== b.type;
  // A book's DOI is sometimes copied onto its chapters.
  if (doi) return otherType && titles && !sameTitle ? "possible" : "same";
  const conflict = otherType || TELLS_APART.some((name) => a.bib[name] !== undefined && b.bib[name] !== undefined && wordKey(a.bib[name]!) !== wordKey(b.bib[name]!));
  // The chapters of a book share its ISBN.
  if (isbn) return sameTitle && !conflict ? "same" : "possible";
  if (!sameTitle) return "different";
  return conflict ? "possible" : "same";
}

/** The DOIs a typed reference prints. */
export const typedDois = (text: string): string[] =>
  (text.match(/(?<![\p{L}\p{N}])10\.\d{4,9}\/[^\s"“”<>]+/gu) ?? []).map((d) => doiKey(d.replace(/[.,;:)\]]+$/, "")));

export interface Span { start: number; end: number }

/**
 * Where `title` stands in a typed reference as a whole part of it, in `text`
 * already made `plain`. Words before or after it that could belong to a longer
 * title mean it does not stand there. A reference-list entry sets a title off
 * with a full stop or quotation marks; a note also with commas.
 */
export function titleSpans(text: string, title: string, style: "list" | "note"): Span[] {
  const wanted = plain(title).replace(/\.$/, "");
  if (wordKey(wanted).length < 2) return [];
  const found: Span[] = [];
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const end = at + wanted.length;
    const quoted = /(?:^|[\s(.,])["']$/.test(text.slice(Math.max(0, at - 2), at));
    const before = text.slice(0, at).trimEnd();
    const opens = quoted || before === "" || (style === "list" ? /[.?!)\]]$/.test(before) : before.endsWith(","));
    const after = text.slice(end);
    const closes = after === "" || /^[.?!](?=$|\s|["'])/.test(after) || /^(?:"|'(?!\p{L}))/u.test(after) || /^\s*[([]/.test(after) ||
      (style === "list" ? /^,\s*["']/.test(after) : after.startsWith(",")) ||
      (/[?!]$/.test(wanted) && /^(?:\s|,)/.test(after));
    if (opens && closes) found.push({ start: at, end });
  }
  return found;
}

/**
 * Whether a reference-list entry names this work (BR-1508): its first author's
 * family name and year as the list reader reads them, and its whole title.
 */
export function entryNames(asFound: string, family: string, year: string, work: Description): boolean {
  if (work.title === undefined || work.year !== year || !firstFamilies(work).includes(wordKey(family))) return false;
  const printed = typedDois(asFound);
  if (printed.length > 0 && work.dois.length > 0 && !shares(printed, work.dois)) return false;
  return titleSpans(plain(asFound.replace(/\s+/g, " ")), work.title, "list").length > 0;
}

/** The same for a text read on its own. An entry whose authors or year cannot be read names nothing. */
export function textNames(asFound: string, work: Description): boolean {
  // Looked for first: reading an entry costs more than any other comparison.
  if (work.year === undefined || !asFound.includes(work.year)) return false;
  const entry = readEntry(asFound);
  return entry.status === "read" && yearForms(entry.year).length > 0 && entryNames(asFound, entry.authors[0]!, entry.year, work);
}

// ---- The works a project holds ----

export interface Work {
  /** The source record's ID. */
  id: string;
  /** Its citation key, without which no marker can name it. */
  key?: string;
  /** What the record says, and what any library entry found to be this work said. */
  descriptions: Description[];
  /** The text a provisional source made from a typed entry holds. */
  asFound?: string;
  /** Preserved native entries, by their batch's format. */
  entries: { format: string; text: string }[];
}

export function workOf(record: JsonObject, formats: Map<string, string>): Work {
  const key = citationKeys(record)[0];
  const own = typeof record.citation_key === "string" ? record.citation_key : key;
  const asFound = string(record.as_found);
  return {
    id: String(record.id), ...(own ? { key: own } : {}), descriptions: [describe(record)],
    ...(asFound ? { asFound } : {}),
    entries: list(record.legacy).flatMap((e) => (typeof e.entry_text === "string" ? [{ format: formats.get(String(e.import)) ?? "", text: e.entry_text }] : [])),
  };
}

/** The project's sources that a reference may be bound to: not retired, and not rejected. */
export function projectWorks(sources: LoadedFile[], formats: Map<string, string>): Work[] {
  return sources.filter((f) => f.data && !isRetired(f.data) && f.data.admission !== "rejected").map((f) => workOf({ ...f.data!, id: idOf(f)! }, formats));
}

export interface Matches {
  /** Works these values show to be the one meant. */
  same: Work[];
  /** Works that might be it. */
  possible: Work[];
}

/** The works that fields read from a library entry or an embedded citation describe (BR-1507). */
export function matchesFor(works: Work[], item: Description, native?: { format: string; text: string }): Matches {
  const out: Matches = { same: [], possible: [] };
  for (const work of works) {
    const identical = native !== undefined && work.entries.some((e) => e.format === native.format && e.text === native.text);
    const likeness = work.descriptions.map((d) => compareWorks(item, d));
    const typed = work.asFound !== undefined && work.descriptions.every((d) => d.title === undefined) &&
      item.title !== undefined && textNames(work.asFound, item);
    if (identical || typed || likeness.includes("same")) out.same.push(work);
    else if (likeness.includes("possible")) out.possible.push(work);
  }
  return out;
}
