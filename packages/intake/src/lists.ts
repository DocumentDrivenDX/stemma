import type { Document } from "./document.ts";
import {
  isCapitalWord,
  isConnector,
  isInitials,
  isName,
  isParticle,
  MONTHS,
  SENTENCE_WORDS,
  words,
  fold,
  yearForms,
  type YearForm,
} from "./text.ts";

export type Layout = "after_authors" | "near_end";
export type UnreadReason =
  | "no_year"
  | "authors"
  | "year_place"
  | "repeated_author"
  | "several_entries"
  | "uncertain_boundary"
  | "uncertain_hyphen";
export type EntryFlag =
  | "line_break"
  | "several_entries"
  | "continuation"
  | "bracketed_note"
  | "long_surname_form";

export interface Authors {
  authors: string[];
  longer?: Record<number, string[]>;
  whole: boolean;
  alias?: string;
  cutShort: boolean;
  firstGiven?: string[];
}

export type EntryReading =
  | (Authors & { status: "read"; year: string; suffix: string; layout: Layout })
  | { status: "unread"; why: UnreadReason };

export type Entry = EntryReading & {
  paragraph: number;
  asFound: string;
  flags: EntryFlag[];
  couldBe: string;
};

export interface ReferenceList {
  file: string;
  start: number;
  end: number;
  title: string;
  serves: { from: number; to: number };
  entries: Entry[];
  subheadings: number[];
  after: Entry[];
  endedBefore?: { paragraph: number; asFound: string };
  unseparatedTo?: number;
  incomplete?: "not_separable" | "unread_page";
}

const REPEATED_AUTHOR = /^\s*(?:[—―⸺⸻]|(?:[-‐‑–_]\s?){2,})/;
const OPENING_QUOTE = /["“‘«„]|(?<=[\s,.])'/u;
const SUFFIX_NAME = /^(?:Jr|Sr|II|III|IV)\.?$/;

const withoutEditorMarks = (text: string): string =>
  text
    .replace(/\s*[([](?:[Ee]ds?\.?|[Ee]ditors?|Hrsg\.?)[)\]]/g, "")
    .replace(/,\s*(?:eds?|editors?|Hrsg)\b\.?(?=\s*(?:[,.(:"“‘']|\d|$))/g, "")
    .replace(/(?<=[\p{L}.])\s+eds?\.(?=\s*(?:[,(:"“‘']|\d|$))/gu, "");

const BARE_INITIALS = /^(?:\p{Lu}\.?-?){1,3}$/u;

const initialsOnly = (given: string): boolean => {
  const parts = words(given);
  return parts.length > 0 && parts.every((w) => BARE_INITIALS.test(w));
};

function isGiven(given: string): boolean {
  const parts = words(given);
  while (parts.length > 1 && isParticle(parts.at(-1)!)) parts.pop();
  if (parts.length === 0 || parts.length > 4) return false;
  if (initialsOnly(parts.join(" "))) return true;
  const firstInitial = parts.findIndex((w) => isInitials(w));
  const full = firstInitial < 0 ? parts : parts.slice(0, firstInitial);
  const rest = firstInitial < 0 ? [] : parts.slice(firstInitial);
  return (
    full.length > 0 &&
    full.length <= 3 &&
    full.every(isCapitalWord) &&
    rest.every(isInitials)
  );
}

const isFamily = (family: string): boolean => {
  const parts = words(family);
  return (
    isName(family) &&
    parts.length <= 5 &&
    !parts.some(
      (w) => isInitials(w) || (parts.length > 1 && /^\p{Lu}{1,3}$/u.test(w)),
    ) &&
    !SENTENCE_WORDS.has(fold(parts[0]!))
  );
};

const initialsThenGiven = (given: string): boolean => {
  const parts = words(given);
  const last = parts.at(-1) ?? "";
  return (
    parts.length > 1 &&
    parts.slice(0, -1).every(isInitials) &&
    isCapitalWord(last) &&
    !SENTENCE_WORDS.has(fold(last))
  );
};

const JOINERS = new Set(
  "and with und et plus och og in the of for on".split(" "),
);

interface Natural {
  family: string;
  initials: boolean;
  longer: string[];
}

function longerForms(parts: string[], from: number): string[] {
  const forms: string[] = [];
  for (let at = from - 1; at > 0 && !BARE_INITIALS.test(parts[at]!); at--)
    forms.push(parts.slice(at).join(" "));
  return forms;
}

function naturalOrder(segment: string): Natural | undefined {
  const parts = words(segment);
  let from = parts.length - 1;
  if (from < 1 || !isCapitalWord(parts[from]!)) return undefined;
  while (from > 0 && isParticle(parts[from - 1]!)) from--;
  const given = parts.slice(0, from);
  if (given.length === 0) return undefined;
  const family = parts.slice(from).join(" ");
  const longer = longerForms(parts, from);
  if (isGiven(given.join(" ")))
    return { family, initials: given.some(isInitials), longer };
  if (
    !initialsThenGiven(given.join(" ")) ||
    JOINERS.has(fold(given.at(-1)!)) ||
    /^y\s/.test(family)
  )
    return undefined;
  return { family, initials: false, longer };
}

const EXPANSION_WORDS = new Set(["in", "at", "to"]);

function wholeName(text: string, expansion = false): boolean {
  const parts = words(text);
  if (parts.length === 0 || parts.length > 14 || parts.some(isInitials))
    return false;
  if (
    SENTENCE_WORDS.has(fold(parts[0]!)) ||
    (!isCapitalWord(parts.at(-1)!) && !isParticle(parts[0]!))
  )
    return false;
  return parts.every(
    (w, i) =>
      isCapitalWord(w) ||
      isParticle(w) ||
      (i > 0 && (isConnector(w) || w === "and" || w === "&")) ||
      (expansion && i > 0 && i < parts.length - 1 && EXPANSION_WORDS.has(w)),
  );
}

function citableGiven(given: string): string[] {
  const parts = words(given);
  const writtenOut = (all: string[]) => all.some((w) => !BARE_INITIALS.test(w));
  if (isParticle(parts.at(-1)!) || !writtenOut(parts)) return [];
  let end = parts.length;
  while (end > 0 && isInitials(parts[end - 1]!)) end--;
  const short = parts.slice(0, end);
  return end < parts.length && writtenOut(short)
    ? [parts.join(" "), short.join(" ")]
    : [parts.join(" ")];
}

const ABBREVIATED = /^(\p{Lu}[\p{Lu}&.-]*\p{Lu}\.?)\s+\(([^()]+)\)$/u;

const CUT_SHORT = /,?\s*(?<![\p{L}])(?:et al\.?|and others)$/u;

function parseAuthors(text: string, beforeYear = false): Authors | undefined {
  let rest = text.trim();
  const cutShort = CUT_SHORT.test(rest);
  if (cutShort) rest = rest.replace(CUT_SHORT, "");
  if (/(?<![\p{L}])(?:with|et al)(?![\p{L}])/u.test(rest)) return undefined;
  const [, short, full] = ABBREVIATED.exec(rest) ?? [];
  if (short && full && words(full).length > 1 && wholeName(full, true)) {
    return {
      authors: [short],
      whole: true,
      alias: words(full).join(" "),
      cutShort,
    };
  }
  if (!rest.includes(",") && !words(rest).some(isInitials)) {
    return wholeName(rest)
      ? { authors: [words(rest).join(" ")], whole: true, cutShort }
      : undefined;
  }
  const split = rest.split(/(\s*,\s*(?:(?:and\s+|&\s*))?|\s+(?:and\s+|&\s*))/);
  const segments = split.filter((_, i) => i % 2 === 0).map((s) => s.trim());
  const separators = split.filter((_, i) => i % 2 === 1);
  const joins = (separator: string | undefined) =>
    /and|&/.test(separator ?? "");
  const [family, given] = segments;
  const givenReads = (g: string) =>
    isGiven(g) ||
    (beforeYear &&
      initialsThenGiven(g) &&
      (separators[1]?.includes(",") ?? true));
  if (
    !family ||
    !given ||
    joins(separators[0]) ||
    !isFamily(family) ||
    !givenReads(given)
  )
    return undefined;
  const authors = [family];
  const longer: Record<number, string[]> = {};
  for (let i = 2; i < segments.length; i++) {
    const segment = segments[i]!;
    if (SUFFIX_NAME.test(segment)) continue;
    const next = segments[i + 1];
    if (
      next !== undefined &&
      !joins(separators[i]) &&
      initialsOnly(next) &&
      isFamily(segment)
    ) {
      authors.push(segment);
      i++;
      continue;
    }
    const natural = naturalOrder(segment);
    if (
      !natural ||
      !(
        natural.initials ||
        (beforeYear && cutShort) ||
        separators.slice(i - 1).some(joins)
      )
    )
      return undefined;
    if (natural.longer.length > 0) longer[authors.length] = natural.longer;
    authors.push(natural.family);
  }
  const firstGiven = citableGiven(given);
  return {
    authors,
    whole: false,
    cutShort,
    ...(Object.keys(longer).length > 0 ? { longer } : {}),
    ...(firstGiven.length > 0 ? { firstGiven } : {}),
  };
}

function authorsBefore(text: string): Authors | undefined {
  let before = withoutEditorMarks(text).replace(/[\s([,:;]+$/u, "");
  const last = words(before).at(-1) ?? "";
  if (
    last.endsWith(".") &&
    !isInitials(last) &&
    !/(?:et al|Jr|Sr)\.$/.test(before)
  )
    before = before.slice(0, -1);
  return parseAuthors(before, true);
}

const rangeFollows = (text: string, year: YearForm): boolean =>
  /^\s*[-‐‑–—/]\s*(?:\d|present)/.test(text.slice(year.end));

function yearAfterAuthors(text: string): EntryReading | undefined {
  const year = yearForms(text)[0];
  if (!year || year.start === 0 || rangeFollows(text, year)) return undefined;
  const authors = authorsBefore(text.slice(0, year.start));
  return authors
    ? {
        status: "read",
        ...authors,
        year: year.year,
        suffix: year.suffix,
        layout: "after_authors",
      }
    : undefined;
}

const ANOTHER_AUTHOR =
  /^[\s.,;:/…‐‑‒–—([-]*(?:(?:and|with|in collaboration|und|u|et|y|e|en|och|og|plus)(?![\p{L}‐-])|[&+|·]|\p{Lu}[\p{L}'’‐‑-]+,\s*\p{Lu}\.|(?:\p{Lu}\.[\s-]*)+(?:\p{Lu}[\p{L}'’‐‑-]+\s+)?\p{Lu}[\p{L}'’‐‑-]+\s*[,.;)])/iu;

function leadingAuthors(
  text: string,
): { authors: Authors; end: number } | undefined {
  const quote = OPENING_QUOTE.exec(text)?.index ?? text.length;
  let stop = text.length;
  for (const m of text.matchAll(/[^\s,]+?\.(?=\s|$|["“‘'(])/gu)) {
    const word = m[0];
    if (isInitials(word) || /^(?:St|Jr|Sr|al)\.$/.test(word)) continue;
    stop = m.index + word.length - 1;
    break;
  }
  const limit = Math.min(quote, stop);
  const head = text.slice(0, limit);
  const done = (found: Authors | undefined, end: number) => {
    if (!found || ANOTHER_AUTHOR.test(text.slice(end))) return undefined;
    return { authors: found, end };
  };
  const cuts = new Set<number>([limit]);
  for (const m of head.matchAll(/,/g)) cuts.add(m.index);
  for (const m of head.matchAll(
    /(?<![\p{L}])\p{Lu}\.(?=\s+(?![\s&]|and\s|\p{Lu}\.))/gu,
  ))
    cuts.add(m.index + m[0].length);
  const readable = [...cuts].sort((a, b) => b - a);
  for (const cut of readable) {
    const found = parseAuthors(head.slice(0, cut).replace(/[\s,;:(]+$/u, ""));
    if (!found) continue;
    if (cut === limit) return done(found, cut);
    const after = head.slice(cut);
    if (after.startsWith(",")) {
      if (found.whole && !(cut === head.trimEnd().length - 1 && quote < stop))
        return undefined;
      const segment = after.slice(1).trim();
      const first = segment.split(",")[0]!.trim();
      if (
        /(?<![\p{L}])(?:and|with)(?![\p{L}])|&/u.test(segment) ||
        words(first).some(isInitials) ||
        naturalOrder(first)
      )
        return undefined;
      if (isFamily(first) && initialsOnly(segment.split(",")[1]?.trim() ?? ""))
        return undefined;
      return done(found, cut);
    }
    if (
      !/^\s+(?!\p{Lu}\.)[\p{L}\p{N}]/u.test(after) &&
      !(cut + after.trimEnd().length === quote && /^\s+$/.test(after))
    )
      return undefined;
    if (!/(?<![\p{L}])\p{Lu}\.$/u.test(head.slice(0, cut))) return undefined;
    return done(found, cut);
  }
  return undefined;
}

const MONTH = [...MONTHS].join("|");
const BEFORE_END_YEAR = new RegExp(
  String.raw`[,:;.(\[]\s*(?:\d{1,2}\s+)?(?:(?:${MONTH})\s+(?:\d{1,2},\s*)?)?$`,
  "i",
);
const AFTER_END_YEAR =
  /^(?:[\s.,;:()[\]\-‐‑–—]|\d+(?:ff?(?!\p{L}))?|(?:pp?|vols?|nos?)\.|(?<![\p{L}])[ivxlc]+(?![\p{L}]))*$/iu;

function yearNearEnd(text: string): EntryReading {
  const trimmed = text
    .replace(
      /[[(]?\s*(?<![\p{L}])(?:last )?(?:accessed|retrieved)(?![\p{L}]).*$/isu,
      "",
    )
    .replace(/(?:https?:\/\/|www\.|doi:\s*|(?<![\d.])10\.\d{4,}\/)\S+/giu, "");
  const forms = yearForms(trimmed);
  if (forms.length === 0) return { status: "unread", why: "no_year" };
  const years = forms.filter((y, i) => {
    const before = trimmed.slice(0, y.start);
    if (
      /(?<![\p{L}])pp?\.\s*$/u.test(before) ||
      /\d\s*[-‐‑–—/]\s*$/.test(before) ||
      rangeFollows(trimmed, y)
    )
      return false;
    return !(
      i > 0 &&
      /:\s*$/.test(before) &&
      /^\)?\s*:/.test(trimmed.slice(forms[i - 1]!.end))
    );
  });
  const found = leadingAuthors(withoutEditorMarks(trimmed));
  if (!found) return { status: "unread", why: "authors" };
  const year = years.at(-1);
  if (
    !year ||
    !BEFORE_END_YEAR.test(trimmed.slice(0, year.start)) ||
    !AFTER_END_YEAR.test(trimmed.slice(year.end))
  ) {
    return { status: "unread", why: "year_place" };
  }
  return {
    status: "read",
    ...found.authors,
    year: year.year,
    suffix: year.suffix,
    layout: "near_end",
  };
}

function holdsAnotherEntry(text: string): boolean {
  for (const m of text.matchAll(
    /(?:\n\s*|[.)\d]\s+)(?=\p{Lu}[^,.\n]{1,40},\s)/gu,
  )) {
    if (
      !m[0].includes("\n") &&
      /(?<![\p{L}])\p{Lu}\.$/u.test(text.slice(0, m.index + 1))
    )
      continue;
    const rest = text.slice(m.index + m[0].length);
    const reading = yearAfterAuthors(rest);
    if (
      reading?.status === "read" &&
      !reading.whole &&
      /^[^,]+,\s*(?:\p{Lu}\.|\p{Lu}\p{Ll})/u.test(rest)
    )
      return true;
  }
  return false;
}

export function readEntry(text: string): EntryReading {
  const line = text.trim();
  if (REPEATED_AUTHOR.test(line))
    return { status: "unread", why: "repeated_author" };
  if (holdsAnotherEntry(line))
    return { status: "unread", why: "several_entries" };
  const flat = line.replace(/\s+/g, " ");
  return yearAfterAuthors(flat) ?? yearNearEnd(flat);
}

function continues(text: string): boolean {
  const line = text.trim();
  if (REPEATED_AUTHOR.test(line)) return false;
  if (/^[^\p{L}]/u.test(line)) return true;
  const parts = words(line.split(/[,.;:]/)[0]!);
  if (!/^\p{Ll}/u.test(line) || /^(?:d['’]|al-|el-)\p{Lu}/u.test(line))
    return false;
  const name = parts.findIndex((w) => !isParticle(w));
  return !(name > 0 && isCapitalWord(parts[name]!));
}

const addsToEntry = (text: string): boolean => {
  const plain = text.replace(/(?:https?:\/\/|www\.|doi:\s*)\S+/giu, "");
  return yearForms(plain).length > 0 || /(?<![\p{L}])\p{Lu}\./u.test(plain);
};

const BRACKETED_NOTE =
  /\[(?!\s*(?:(?:last\s+)?accessed|retrieved)(?!\p{L}))[^[\]]*\p{L}[^[\]]*\]/iu;

export const LIST_TITLES = [
  "References",
  "Bibliography",
  "References Cited",
  "Works Cited",
  "Literature Cited",
  "Cited References",
  "Cited Works",
  "Reference List",
  "List of References",
  "Select Bibliography",
  "Selected Bibliography",
];

export const isStart = (text: string): boolean => {
  const title = fold(text)
    .replace(/^(?:\d{1,3}(?:\.\d{1,3})*\.?|[ivxl]{1,6}\.)\s+/, "")
    .replace(/\s*:$/, "");
  return LIST_TITLES.some((t) => fold(t) === title);
};

export function nearTitles(
  document: Document,
): { paragraph: number; asFound: string }[] {
  return document.paragraphs.flatMap((p, paragraph) => {
    const text = p.text.trim();
    return p.location === "body" &&
      !isStart(text) &&
      words(text).length <= 6 &&
      !/[()]/.test(text) &&
      /(?<![\p{L}])(?:references?|bibliography|works|literature|sources)(?![\p{L}])/iu.test(
        text,
      ) &&
      !/[.!?]$/.test(text)
      ? [{ paragraph, asFound: text }]
      : [];
  });
}

const OPENS_WITH_NAME =
  /^(\p{Lu}[^,.:;()\d]{0,40}),\s+(?:\p{Lu}\.|\p{Lu}[\p{Ll}\p{M}'’-]+(?:\s+\p{Lu}\.)*\s*(?:[.,]|\s(?:and|&)\s))/u;
const OPENS_WITH_YEAR =
  /^\p{Lu}[^.\d()]{1,100}\.\s*\(?(?:(?:1\d{3}|20\d{2})[a-z]?(?![\p{L}\p{N}])|n\.\s?d\.)/u;

function looksLikeEntry(entry: Entry): boolean {
  const line = entry.asFound.trim().replace(/\s+/g, " ");
  if (
    REPEATED_AUTHOR.test(line) ||
    continues(line) ||
    entry.flags.includes("several_entries")
  )
    return true;
  const name = OPENS_WITH_NAME.exec(line)?.[1];
  return (
    (name !== undefined &&
      words(name).length <= 4 &&
      !SENTENCE_WORDS.has(fold(words(name)[0]!))) ||
    OPENS_WITH_YEAR.test(line)
  );
}

function endList(list: ReferenceList): void {
  const from = list.entries.findLastIndex((e) => e.status === "read") + 1;
  const at = list.entries.findIndex(
    (e, i) =>
      i >= from &&
      !looksLikeEntry(e) &&
      (from > 0 || yearForms(e.asFound).length === 0),
  );
  if (at < 0) return;
  const rest = list.entries.splice(at);
  const first = rest[0]!;
  list.end = first.paragraph;
  list.endedBefore = { paragraph: first.paragraph, asFound: first.asFound };
  list.subheadings = list.subheadings.filter((i) => i < list.end);
  list.after = rest.filter((e) => !/\([^()]*\d{4}[^()]*\)/.test(e.asFound));
}

function structuralEnd(document: Document, start: number): number {
  const level = document.paragraphs[start]!.headingLevel;
  const at = document.paragraphs.findIndex(
    (p, i) =>
      i > start &&
      p.location === "body" &&
      (isStart(p.text) ||
        (p.headingLevel !== undefined &&
          (level === undefined || p.headingLevel <= level))),
  );
  return at < 0 ? document.paragraphs.length : at;
}

export function readReferenceLists(document: Document): ReferenceList[] {
  const { paragraphs } = document;
  const unseparated = new Set(document.unseparatedLists ?? []);
  const lists: ReferenceList[] = [];
  let open: { list: ReferenceList; level: number | undefined } | undefined;
  const close = (end: number) => {
    if (open) open.list.end = end;
    open = undefined;
  };
  for (const [index, paragraph] of paragraphs.entries()) {
    if (paragraph.location !== "body") continue;
    if (isStart(paragraph.text)) {
      close(index);
      const list: ReferenceList = {
        file: document.file,
        start: index,
        end: paragraphs.length,
        title: paragraph.text.trim(),
        serves: { from: 0, to: paragraphs.length },
        entries: [],
        subheadings: [],
        after: [],
      };
      lists.push(list);
      if (unseparated.has(index)) {
        list.end = index + 1;
        list.unseparatedTo = structuralEnd(document, index);
      } else open = { list, level: paragraph.headingLevel };
      continue;
    }
    if (!open) continue;
    const level = paragraph.headingLevel;
    if (level !== undefined) {
      if (open.level === undefined || level <= open.level) close(index);
      else open.list.subheadings.push(index);
      continue;
    }
    if (paragraph.text.trim() === "") continue;
    const reading = readEntry(paragraph.text);
    const previous = open.list.entries.at(-1);
    const flags: EntryFlag[] = [];
    if (paragraph.text.trim().includes("\n")) flags.push("line_break");
    if (reading.status === "unread" && reading.why === "several_entries")
      flags.push("several_entries");
    if (reading.status === "unread" && previous && continues(paragraph.text))
      flags.push("continuation");
    if (BRACKETED_NOTE.test(paragraph.text)) flags.push("bracketed_note");
    if (
      reading.status === "read" &&
      Object.values(reading.longer ?? {}).some((forms) => forms.length > 1)
    )
      flags.push("long_surname_form");
    let couldBe = paragraph.text;
    if (flags.includes("continuation") && addsToEntry(paragraph.text))
      couldBe = `${previous!.asFound} ${paragraph.text}`;
    if (reading.status === "unread" && reading.why === "repeated_author") {
      const named = open.list.entries.findLast(
        (e) => !REPEATED_AUTHOR.test(e.asFound),
      );
      if (named) couldBe = `${named.asFound} ${paragraph.text}`;
    }
    open.list.entries.push({
      ...reading,
      paragraph: index,
      asFound: paragraph.text,
      flags,
      couldBe,
    });
  }
  for (const list of lists) endList(list);
  const kept = lists.some((l) => l.entries.length > 0)
    ? lists.filter((l) => l.entries.length > 0 || l.unseparatedTo !== undefined)
    : lists;
  if (kept.length > 1) {
    let from = 0;
    for (const list of kept) {
      list.serves = { from, to: list.start };
      from = list.end;
    }
  }
  return kept;
}
