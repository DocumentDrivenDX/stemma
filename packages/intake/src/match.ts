import { isAttributionVerb } from "@stemma/core";
import type { Document, Location, Paragraph, Position } from "./document.ts";
import {
  type Authors,
  type Entry,
  readReferenceLists,
  type ReferenceList,
} from "./lists.ts";
import { dehyphenate, markLists } from "./marks.ts";
import {
  fold,
  holdsWords,
  isCapitalWord,
  isConnector,
  isInitials,
  isName,
  isParticle,
  MONTHS,
  PROFILE,
  SENTENCE_WORDS,
  words,
  yearAt,
  yearForms,
  type YearForm,
} from "./text.ts";

export type UnresolvedReason =
  | "no_list"
  | "list_incomplete"
  | "several_entries"
  | "unread_entry"
  | "no_entry";
export type UnlinkedReason =
  | "in_table"
  | "year_range"
  | "no_author_form"
  | "mixed_parts"
  | "unrecognized_form"
  | "uncertain_layout";

export const UNLINKED_REASONS: UnlinkedReason[] = [
  "in_table",
  "year_range",
  "no_author_form",
  "mixed_parts",
  "unrecognized_form",
  "uncertain_layout",
];
export const UNRESOLVED_REASONS: UnresolvedReason[] = [
  "no_list",
  "list_incomplete",
  "several_entries",
  "unread_entry",
  "no_entry",
];

export interface EntryRef {
  file: string;
  paragraph: number;
  asFound: string;
}
export type Candidate = EntryRef & {
  why: "matches" | "could_fit" | "other_list";
};

export interface Cited {
  names: string[] | undefined;
  whole: string;
  etAl: boolean;
}

export type CitationItem = Cited & {
  year: string;
  suffix: string;
  narrative: boolean;
  part: number;
  prefix?: string;
  locator?: string;
  marker?: string;
  candidates: Candidate[];
} & (
    | { state: "linked"; entry: EntryRef }
    | { state: "unresolved"; reason: UnresolvedReason }
  );

export interface PartReading {
  text: string;
  read: "citation" | "years_only" | "not_citation";
}

export interface KeptPart {
  part: number;
  text: string;
  year: boolean;
  yearsOf?: string;
}

export type Bracket = Position & {
  location: Location;
  text: string;
} & (
    | {
        state: "linked" | "unresolved";
        items: CitationItem[];
        kept?: KeptPart[];
      }
    | {
        state: "unlinked";
        reason: UnlinkedReason;
        parts: PartReading[];
        possibleNarrative: boolean;
      }
  );

export interface NamedAttribution {
  file: string;
  paragraph: number;
  start: number;
  end: number;
  text: string;
  sentence: string;
  entries: Candidate[];
}

export interface AuthorDateResult {
  profile: typeof PROFILE;
  lists: ReferenceList[];
  files: { file: string; lists: number }[];
  brackets: Bracket[];
  unpaired: (Position & { location: Location })[];
  namedAttributions: NamedAttribution[];
  counts: {
    examined: number;
    linked: number;
    unresolved: number;
    unlinked: number;
    unlinkedByReason: Record<UnlinkedReason, number>;
    items: {
      linked: number;
      unresolved: number;
      unresolvedByReason: Record<UnresolvedReason, number>;
    };
    kept: { brackets: number; partsWithYear: number };
  };
}

interface Pair {
  start: number;
  end: number;
  nested: boolean;
  own: string;
}

function pairs(text: string): { pairs: Pair[]; unpaired: number[] } {
  const stack: { start: number; inner: Pair[] }[] = [];
  const found: Pair[] = [];
  const alone: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") stack.push({ start: i, inner: [] });
    else if (text[i] === ")") {
      const open = stack.pop();
      if (!open) {
        alone.push(i);
        continue;
      }
      let own = "";
      let at = open.start + 1;
      for (const inner of open.inner) {
        own += `${text.slice(at, inner.start)} · `;
        at = inner.end;
      }
      const pair = {
        start: open.start,
        end: i + 1,
        nested: open.inner.length > 0,
        own: own + text.slice(at, i),
      };
      found.push(pair);
      stack.at(-1)?.inner.push(pair);
    }
  }
  alone.push(...stack.map((s) => s.start));
  const outside = found.reduce(
    (t, p) =>
      t.slice(0, p.start) + " ".repeat(p.end - p.start) + t.slice(p.end),
    text,
  );
  return {
    pairs: found
      .filter((p) => yearForms(p.own).length > 0)
      .sort((a, b) => a.start - b.start),
    unpaired: alone
      .filter((i) => yearForms(outside.slice(i + 1)).length > 0)
      .sort((a, b) => a - b),
  };
}

interface YearItem {
  year: string;
  suffix: string;
  locator?: string;
  marker?: string;
}

function withoutMarkers(part: string): { body: string; marker?: string } {
  let body = part;
  for (;;) {
    const found = /(?<=[^\s,])(?:\s*,)?\s+\[([^[\]]*)\]\s*$/.exec(body);
    if (!found || !/\p{L}/u.test(found[1]!) || yearForms(found[1]!).length > 0)
      break;
    body = body.slice(0, found.index);
  }
  return body === part
    ? { body }
    : { body, marker: part.slice(body.length).trim() };
}

const splitParts = (content: string): string[] =>
  content.split(/;(?![^[\]]*\])/);

const PAGE = String.raw`(?:\d+(?:ff?\.?(?![\p{L}]))?|[ivxlc]+)(?![\p{L}\p{N}])`;
const RANGE = String.raw`${PAGE}(?:\s*[-‐‑–]\s*${PAGE})?`;

function pageList(
  text: string,
  at: number,
): { printed: string; end: number } | undefined {
  const first = new RegExp(RANGE, "yu");
  first.lastIndex = at;
  if (!first.test(text)) return undefined;
  let end = first.lastIndex;
  for (;;) {
    const comma = /\s*,\s*/y;
    comma.lastIndex = end;
    if (!comma.test(text) || yearAt(text, comma.lastIndex)) break;
    const next = new RegExp(RANGE, "yu");
    next.lastIndex = comma.lastIndex;
    if (!next.test(text)) break;
    end = next.lastIndex;
  }
  return { printed: text.slice(at, end), end };
}

function locatorAt(
  text: string,
  at: number,
): { printed: string; end: number } | undefined {
  const marked = /\s*(?::\s*(?:pp?\.\s*)?|,?\s*(?<![\p{L}])pp?\.\s*)/uy;
  marked.lastIndex = at;
  if (marked.test(text)) return pageList(text, marked.lastIndex);
  const comma = /\s*,\s*/y;
  comma.lastIndex = at;
  if (!comma.test(text) || yearAt(text, comma.lastIndex)) return undefined;
  return pageList(text, comma.lastIndex);
}

const RANGE_END = /^\s*[-‐‑–—/]\s*(?:\d|present)/;

function yearItems(text: string, at: number): YearItem[] | undefined {
  const items: YearItem[] = [];
  for (let year: YearForm | undefined = yearAt(text, at); year; ) {
    if (RANGE_END.test(text.slice(year.end))) return undefined;
    const locator = locatorAt(text, year.end);
    items.push({
      year: year.year,
      suffix: year.suffix,
      ...(locator ? { locator: locator.printed } : {}),
    });
    const end = locator?.end ?? year.end;
    if (/^\s*$/.test(text.slice(end))) return items;
    const comma = /\s*,\s*/y;
    comma.lastIndex = end;
    year = comma.test(text) ? yearAt(text, comma.lastIndex) : undefined;
  }
  return undefined;
}

const SERIES = /(\s*,\s*(?:(?:and\s+|&\s*))?|\s+(?:and\s+|&\s*))/;

function series(whole: string, etAl: boolean): string[] | undefined {
  const split = whole.split(SERIES);
  const names = split.filter((_, i) => i % 2 === 0).map((s) => s.trim());
  const joins = split.filter((_, i) => i % 2 === 1).map((s) => /and|&/.test(s));
  if (!names.every(isName)) return undefined;
  const ordered = joins.every((joined, i) =>
    i === joins.length - 1 ? joined || etAl : !joined,
  );
  return ordered ? names : undefined;
}

const ET_AL = /,?\s+et al\.?$/;

interface Known {
  families: Set<string>;
  wholes: Set<string>;
  given: Set<string>;
}

function namesInBrackets(text: string, known: Known): Cited | undefined {
  const etAl = ET_AL.test(text);
  const whole = words(text.replace(ET_AL, "")).join(" ");
  if (!whole) return undefined;
  let names = series(whole, etAl);
  if (!names && !(known.wholes.has(fold(whole)) && !etAl)) return undefined;
  const first = words(names?.[0] ?? whole);
  if (SENTENCE_WORDS.has(fold(first[0]!))) return undefined;
  if (names?.some((n) => MONTHS.has(fold(n)) && !known.families.has(fold(n))))
    names = undefined;
  if (!names && !known.wholes.has(fold(whole))) return undefined;
  return { names, whole, etAl };
}

type Part =
  | { read: "citation"; cited: Cited; prefix?: string; items: YearItem[] }
  | { read: "years_only"; items: YearItem[] }
  | { read: "not_citation" };

const LEAD_IN = /^(see also|see|cf\.|based on)\s+/i;

function readPart(typed: string, known: Known): Part {
  const { body, marker } = withoutMarkers(typed);
  const part = readCitation(body, known);
  if (marker && part.read !== "not_citation")
    part.items.push({ ...part.items.pop()!, marker });
  return part;
}

function readCitation(raw: string, known: Known): Part {
  const text = raw.replace(/\s+/g, " ").trim();
  const only = yearItems(text, 0);
  if (only) return { read: "years_only", items: only };
  const lead = LEAD_IN.exec(text);
  const rest = lead ? text.slice(lead[0].length) : text;
  const year = yearForms(rest)[0];
  if (!year || year.start === 0) return { read: "not_citation" };
  const before = rest.slice(0, year.start);
  if (!/[\s,]$/.test(before)) return { read: "not_citation" };
  const cited = namesInBrackets(before.replace(/\s*,?\s*$/, ""), known);
  const items = cited ? yearItems(rest, year.start) : undefined;
  if (!cited || !items) return { read: "not_citation" };
  return {
    read: "citation",
    cited,
    ...(lead ? { prefix: lead[1]! } : {}),
    items,
  };
}

const ERA = /(?<![\p{L}])(?:BCE|CE|BC|AD)(?![\p{L}])/gu;

const isDateRange = (parts: string[]): boolean =>
  parts.some((p) =>
    yearForms(p).some(
      (y) =>
        /^\d/.test(y.year) &&
        RANGE_END.test(p.slice(y.end)) &&
        !/(?::|(?<![\p{L}])pp?\.)\s*$/u.test(p.slice(0, y.start)),
    ),
  ) && parts.every((p) => !/(?<![\p{L}])\p{Lu}/u.test(p.replace(ERA, "")));

function namesBefore(
  text: string,
  known: Known,
): { cited: Cited; at: number } | undefined {
  const tail = text.slice(-400);
  const found = [...tail.trimEnd().matchAll(/,|[^\s,]+/g)];
  const tokens: string[] = found.map((m) => m[0]);
  const startOf = (token: number) =>
    text.length - tail.length + found[token]!.index;
  const last = tokens.pop();
  if (last !== undefined)
    tokens.push(last.replace(/(?<=.)['’]s$|(?<=s)['’]$/u, ""));
  let at = tokens.length - 1;
  let etAl = false;
  if (/^al\.?$/.test(tokens[at] ?? "") && tokens[at - 1] === "et") {
    etAl = true;
    at -= 2;
    if (tokens[at] === ",") at--;
  }
  const names: { word: string; at: number }[][] = [[]];
  const joins: string[] = [];
  let joinedByAnd = false;
  for (; at >= 0; at--) {
    const token = tokens[at]!;
    const bare = token.replace(/^["'“‘«„([{]+/u, "");
    if (token === "and" || token === "&") {
      if (names.at(-1)!.length === 0) break;
      joins.push(token);
      names.push([]);
      joinedByAnd = true;
    } else if (token === ",") {
      if (
        names.at(-1)!.length === 0 &&
        joins.at(-1) !== undefined &&
        !joins.at(-1)!.startsWith(",")
      ) {
        joins.push(`, ${joins.pop()!}`);
      } else if ((joinedByAnd || etAl) && names.at(-1)!.length > 0) {
        const earlier = tokens[at - 1] ?? "";
        if (SENTENCE_WORDS.has(fold(earlier))) break;
        joins.push(",");
        names.push([]);
      } else break;
    } else if (
      isCapitalWord(bare) ||
      isInitials(bare) ||
      isParticle(bare) ||
      isConnector(bare)
    ) {
      names.at(-1)!.unshift({ word: bare, at: startOf(at) });
      if (bare !== token) break;
    } else break;
  }
  if (names.at(-1)!.length === 0) {
    names.pop();
    joins.pop();
  }
  const first = names.at(-1);
  if (!first) return undefined;
  while (
    first.length > 0 &&
    (isConnector(first[0]!.word) ||
      (first.length > 1 && SENTENCE_WORDS.has(fold(first[0]!.word))))
  )
    first.shift();
  if (
    first.length === 0 ||
    (first.length === 1 && SENTENCE_WORDS.has(fold(first[0]!.word)))
  ) {
    names.pop();
    joins.pop();
  }
  if (names.length === 0) return undefined;
  const start = names.at(-1)![0]!.at;
  const ordered = names.reverse().map((n) => n.map((w) => w.word).join(" "));
  if (!ordered.every(isName) && !known.wholes.has(fold(ordered.join(" "))))
    return undefined;
  joins.reverse();
  const whole = ordered.reduce((all, name, i) => {
    const join = joins[i - 1]!;
    return i === 0
      ? name
      : `${all}${join.startsWith(",") ? `${join} ` : ` ${join} `}${name}`;
  }, "");
  return { cited: { names: series(whole, etAl), whole, etAl }, at: start };
}

const withGiven = (entry: Authors): string[] =>
  (entry.whole ? [] : (entry.firstGiven ?? [])).map(
    (given) => `${given} ${entry.authors[0]!}`,
  );

const anyKnown = (cited: Cited, known: Known): boolean =>
  known.given.has(fold(cited.whole)) ||
  [
    cited.whole,
    ...cited.whole.split(SERIES).filter((_, i) => i % 2 === 0),
  ].some(
    (n) =>
      known.families.has(fold(n)) ||
      known.families.has(fold(words(n).at(-1) ?? "")),
  );

const wholeNames = (entry: Authors): string[] => [
  entry.authors[0]!,
  ...(entry.alias ? [entry.alias] : []),
];

const forms = (entry: Authors, position: number): string[] => [
  entry.authors[position]!,
  ...(entry.longer?.[position] ?? []),
];

const namesFirst = (entry: Authors, names: string[]): boolean =>
  names.every(
    (name, i) =>
      i < entry.authors.length &&
      forms(entry, i).some((form) => fold(form) === fold(name)),
  );

function matches(
  entry: Entry,
  cited: Cited,
  year: string,
  suffix: string,
): boolean {
  if (entry.status !== "read" || entry.year !== year || entry.suffix !== suffix)
    return false;
  const { names } = cited;
  if (cited.etAl) {
    if (!names) return false;
    const enough = entry.cutShort
      ? entry.authors.length >= names.length
      : entry.authors.length > names.length;
    return !entry.whole && enough && namesFirst(entry, names);
  }
  if (entry.cutShort) return false;
  if (
    entry.whole &&
    wholeNames(entry).some((n) => fold(n) === fold(cited.whole))
  )
    return true;
  return (
    names !== undefined &&
    entry.authors.length === names.length &&
    namesFirst(entry, names)
  );
}

const byFamily = (cited: Cited, entry: Authors): Cited => ({
  names: [entry.authors[0]!],
  whole: entry.authors[0]!,
  etAl: cited.etAl,
});

const matchesByGiven = (
  entry: Entry,
  cited: Cited,
  year: string,
  suffix: string,
): boolean =>
  entry.status === "read" &&
  cited.names?.length === 1 &&
  withGiven(entry).some((name) => fold(name) === fold(cited.whole)) &&
  matches(entry, byFamily(cited, entry), year, suffix);

function couldFit(
  entry: Entry,
  cited: Cited,
  year: string,
  suffix: string,
): boolean {
  const first = cited.names?.[0] ?? cited.whole;
  if (entry.status === "read") {
    return (
      entry.whole &&
      entry.year === year &&
      entry.suffix === suffix &&
      wholeNames(entry).some((n) => holdsWords(n, first))
    );
  }
  if (!holdsWords(entry.couldBe, first)) return false;
  return /^\d/.test(year)
    ? new RegExp(`(?<![\\p{N}])${year}(?![\\p{N}])`, "u").test(entry.couldBe)
    : yearForms(entry.couldBe).some((y) => y.year === year);
}

const reference = (list: ReferenceList, entry: Entry): EntryRef => ({
  file: list.file,
  paragraph: entry.paragraph,
  asFound: entry.asFound,
});

function link(
  cited: Cited,
  narrative: boolean,
  item: YearItem,
  own: ReferenceList | undefined,
  lists: ReferenceList[],
): { candidates: Candidate[] } & (
  | { state: "linked"; entry: EntryRef }
  | { state: "unresolved"; reason: UnresolvedReason }
) {
  const { year, suffix } = item;
  const named = (e: Entry) =>
    matches(e, cited, year, suffix) ||
    (narrative && matchesByGiven(e, cited, year, suffix));
  const families = narrative
    ? (
        own?.entries.filter((e) => matchesByGiven(e, cited, year, suffix)) ?? []
      ).map((e) => byFamily(cited, e as Authors))
    : [];
  const fits: Entry[] =
    own?.entries.filter(
      (e) => named(e) || families.some((f) => matches(e, f, year, suffix)),
    ) ?? [];
  const could = [...(own?.entries ?? []), ...(own?.after ?? [])].filter(
    (e) =>
      !fits.includes(e) &&
      [cited, ...families].some((f) => couldFit(e, f, year, suffix)),
  );
  const candidates: Candidate[] = [
    ...fits.map((e): Candidate => ({ ...reference(own!, e), why: "matches" })),
    ...could.map(
      (e): Candidate => ({ ...reference(own!, e), why: "could_fit" }),
    ),
    ...lists
      .filter((l) => l !== own)
      .flatMap((l) =>
        l.entries
          .filter(named)
          .map((e): Candidate => ({ ...reference(l, e), why: "other_list" })),
      ),
  ];
  if (own && fits.length === 1 && could.length === 0)
    return { state: "linked", entry: reference(own, fits[0]!), candidates };
  const reason: UnresolvedReason = !own
    ? "no_list"
    : fits.length > 1
      ? "several_entries"
      : could.length > 0
        ? "unread_entry"
        : "no_entry";
  return { state: "unresolved", reason, candidates };
}

function sentences(text: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?]+["”’')\]]*(?=\s|$)/gu)) {
    found.push({ start, end: m.index + m[0].length });
    start = m.index + m[0].length;
    while (start < text.length && /\s/u.test(text[start]!)) start++;
  }
  if (start < text.length) found.push({ start, end: text.length });
  return found;
}

const WORD_TOKENS = /[\p{L}\p{N}'’\-]+/gu;
const POSSESSIVE = /(?<=.)['’]s$|(?<=s)['’]$/u;

function tokens(text: string): { word: string; start: number; end: number }[] {
  return [...text.matchAll(WORD_TOKENS)].map((m) => ({
    word: m[0].replace(POSSESSIVE, ""),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

function ownFamilies(own: ReferenceList[]): Map<string, Candidate[]> {
  const byName = new Map<string, Candidate[]>();
  const add = (name: string, candidate: Candidate): void => {
    const folded = fold(name);
    if (folded === "") return;
    const held = byName.get(folded) ?? [];
    if (
      !held.some(
        (h) =>
          h.paragraph === candidate.paragraph &&
          h.asFound === candidate.asFound,
      )
    )
      held.push(candidate);
    byName.set(folded, held);
  };
  for (const list of own) {
    for (const entry of list.entries) {
      if (entry.status !== "read") continue;
      const candidate: Candidate = {
        ...reference(list, entry),
        why: "matches",
      };
      for (const form of forms(entry, 0)) add(form, candidate);
      if (entry.whole)
        for (const name of wholeNames(entry)) add(name, candidate);
    }
  }
  return byName;
}

type KeyedBracket = { start: number; end: number; names: Set<string> };

function namedAttributionsIn(
  file: string,
  paragraph: number,
  text: string,
  byName: Map<string, Candidate[]>,
  keyed: KeyedBracket[],
): NamedAttribution[] {
  const found: NamedAttribution[] = [];
  const all = tokens(text);
  for (const sentence of sentences(text)) {
    const inSentence = all.filter(
      (t) => t.start >= sentence.start && t.end <= sentence.end,
    );
    const citedHere = keyed.filter(
      (k) => k.start >= sentence.start && k.start < sentence.end,
    );
    const seen = new Set<string>();
    for (const [i, tok] of inSentence.entries()) {
      if (!isCapitalWord(tok.word)) continue;
      const folded = fold(tok.word);
      if ((folded.match(/\p{L}/gu) ?? []).length < 3) continue;
      const entries = byName.get(folded);
      if (!entries || seen.has(folded)) continue;
      if (i === 0 && !isAttributionVerb(fold(inSentence[1]?.word ?? "")))
        continue;
      if (citedHere.some((k) => k.names.has(folded))) continue;
      seen.add(folded);
      found.push({
        file,
        paragraph,
        start: tok.start,
        end: tok.end,
        text: tok.word,
        sentence: text.slice(sentence.start, sentence.end).trim(),
        entries,
      });
    }
  }
  return found;
}

interface CitedPart {
  part: number;
  cited: Cited;
  prefix?: string;
  narrative: boolean;
  items: YearItem[];
}

type Reading =
  | {
      cited: CitedPart[];
      kept: KeptPart[];
      parts: PartReading[];
      namesAt?: number;
    }
  | {
      reason: UnlinkedReason;
      parts: PartReading[];
      possibleNarrative: boolean;
    };

const QUOTATION_MARK = /["“”«»„]/u;

const firstName = (cited: Cited): string => cited.names?.[0] ?? cited.whole;

function mixed(
  raw: string[],
  parts: Part[],
  narrative: Cited | undefined,
  own: ReferenceList | undefined,
  known: Known,
): { cited: CitedPart[]; kept: KeptPart[] } | undefined {
  const cited: CitedPart[] = [];
  const kept: KeptPart[] = [];
  let anchored = false;
  let running: CitedPart | undefined;
  for (const [n, part] of parts.entries()) {
    const typed = raw[n]!.trim();
    if (typed === "") continue;
    const before = running;
    running = undefined;
    if (part.read === "citation") {
      running = {
        part: n,
        cited: part.cited,
        ...(part.prefix ? { prefix: part.prefix } : {}),
        narrative: false,
        items: part.items,
      };
      cited.push(running);
      anchored ||=
        anyKnown(part.cited, known) ||
        part.items.some((item) =>
          [...(own?.entries ?? [])].some(
            (e) =>
              e.status === "unread" &&
              couldFit(e, part.cited, item.year, item.suffix),
          ),
        );
    } else if (part.read === "years_only" && n === 0 && narrative) {
      running = {
        part: n,
        cited: narrative,
        narrative: true,
        items: part.items,
      };
      cited.push(running);
      anchored = true;
    } else if (part.read === "years_only") {
      const previous = cited.at(-1);
      if (!previous) return undefined;
      if (
        before &&
        part.items.every(
          (item) =>
            link(before.cited, before.narrative, item, own, []).state ===
            "linked",
        )
      ) {
        running = {
          part: n,
          cited: before.cited,
          narrative: before.narrative,
          items: part.items,
        };
        cited.push(running);
      } else {
        running = before;
        kept.push({
          part: n,
          text: typed,
          year: true,
          yearsOf: firstName(previous.cited),
        });
      }
    } else {
      if (QUOTATION_MARK.test(typed)) return undefined;
      kept.push({ part: n, text: typed, year: yearForms(typed).length > 0 });
    }
  }
  return anchored ? { cited, kept } : undefined;
}

function readBracket(
  text: string,
  pair: Pair,
  location: Location,
  own: ReferenceList | undefined,
  known: Known,
): Reading {
  const raw = splitParts(
    pair.nested ? pair.own : text.slice(pair.start + 1, pair.end - 1),
  );
  const parts = raw.map((part) => readPart(part, known));
  const yearsOnly = parts.every((p) => p.read === "years_only");
  const before = text.slice(0, pair.start);
  const narrative =
    yearsOnly && !pair.nested ? namesBefore(before, known) : undefined;
  const readable =
    narrative !== undefined &&
    (narrative.cited.etAl || anyKnown(narrative.cited, known));
  const readings: PartReading[] = parts.map((p, i) => ({
    text: raw[i]!.trim(),
    read: p.read,
  }));
  const unlinked = (reason: UnlinkedReason): Reading => ({
    reason,
    parts: readings,
    possibleNarrative:
      reason === "no_author_form" &&
      /(?<![\p{L}])\p{Lu}[\p{L}\p{M}'’-]*[.,]?["'”’]?\s*$/u.test(before),
  });
  if (location === "table") return unlinked("in_table");
  if (isDateRange(raw.map((p) => withoutMarkers(p).body)))
    return unlinked("year_range");
  if (yearsOnly) {
    if (pair.nested) return unlinked("unrecognized_form");
    if (!readable) return unlinked("no_author_form");
    return {
      cited: parts.map((p, part) => ({
        part,
        cited: narrative!.cited,
        narrative: true,
        items: (p as Extract<Part, { read: "years_only" }>).items,
      })),
      kept: [],
      parts: readings,
      namesAt: narrative!.at,
    };
  }
  if (!pair.nested && parts.every((p) => p.read === "citation")) {
    return {
      cited: (parts as Extract<Part, { read: "citation" }>[]).map(
        (p, part) => ({
          part,
          cited: p.cited,
          ...(p.prefix ? { prefix: p.prefix } : {}),
          narrative: false,
          items: p.items,
        }),
      ),
      kept: [],
      parts: readings,
    };
  }
  if (!pair.nested) {
    const opening =
      parts[0]?.read === "years_only" ? namesBefore(before, known) : undefined;
    const usable =
      opening && (opening.cited.etAl || anyKnown(opening.cited, known))
        ? opening
        : undefined;
    const found = mixed(raw, parts, usable?.cited, own, known);
    if (found)
      return {
        ...found,
        parts: readings,
        ...(found.cited.some((c) => c.narrative) && usable
          ? { namesAt: usable.at }
          : {}),
      };
  }
  return unlinked(
    !pair.nested && parts.some((p) => p.read === "citation")
      ? "mixed_parts"
      : "unrecognized_form",
  );
}

type Linked = ReturnType<typeof link>;

interface Served {
  plain: ReferenceList | undefined;
  marked: ReferenceList | undefined;
  plainAll: ReferenceList[];
  markedAll: ReferenceList[];
}

function linkUnderMarks(
  cited: Cited,
  narrative: boolean,
  item: YearItem,
  served: Served,
): Linked {
  const marked = link(cited, narrative, item, served.marked, served.markedAll);
  if (
    served.marked === served.plain &&
    served.markedAll.every((list, i) => list === served.plainAll[i])
  )
    return marked;
  const plain = link(cited, narrative, item, served.plain, served.plainAll);
  if (served.marked?.incomplete)
    return {
      state: "unresolved",
      reason: "list_incomplete",
      candidates: marked.candidates,
    };
  if (marked.state !== "linked") return marked;
  if (plain.state !== "linked") return plain;
  return plain.entry.paragraph === marked.entry.paragraph
    ? marked
    : {
        state: "unresolved",
        reason: "unread_entry",
        candidates: marked.candidates,
      };
}

const itemsOf = (
  reading: Extract<Reading, { cited: CitedPart[] }>,
  served: Served,
): CitationItem[] =>
  reading.cited.flatMap((part) =>
    part.items.map((item) => ({
      ...part.cited,
      ...item,
      part: part.part,
      narrative: part.narrative,
      ...(part.prefix ? { prefix: part.prefix } : {}),
      ...linkUnderMarks(part.cited, part.narrative, item, served),
    })),
  );

const linksOf = (items: CitationItem[]): string =>
  JSON.stringify(
    items.map((i) => [
      i.state === "linked" ? i.entry.paragraph : i.state,
      i.year,
      i.suffix,
      i.locator ?? "",
    ]),
  );

function seamDivides(
  paragraph: Paragraph,
  pair: Pair,
  namesAt: number | undefined,
): boolean {
  const from =
    namesAt === undefined
      ? undefined
      : paragraph.text.slice(0, namesAt).trimEnd().length;
  return (paragraph.seams ?? []).some(
    (s) =>
      (s > pair.start && s < pair.end) ||
      (from !== undefined && s >= from && s <= pair.start),
  );
}

function hyphenDecides(
  paragraph: Paragraph,
  pair: Pair,
  items: CitationItem[],
  served: Served,
  known: Known,
): boolean {
  const near = (paragraph.hyphens ?? []).filter(
    (h) => h > pair.start - 400 && h <= pair.end,
  );
  if (near.length === 0) return false;
  const choices = [...near.map((h) => [h]), ...(near.length > 1 ? [near] : [])];
  return choices.some((removed) => {
    const text = dehyphenate(paragraph.text, removed);
    const start = pair.start - removed.filter((h) => h <= pair.start).length;
    const same = pairs(text).pairs.find((p) => p.start === start);
    if (!same) return true;
    const reading = readBracket(
      text,
      same,
      paragraph.location,
      served.plain,
      known,
    );
    return (
      "reason" in reading ||
      linksOf(itemsOf(reading, served)) !== linksOf(items)
    );
  });
}

export function checkAccount(result: AuthorDateResult, examined: number): void {
  const { counts, brackets } = result;
  const places = new Set(
    brackets.map((b) => JSON.stringify([b.file, b.paragraph, b.start])),
  );
  const byReason = Object.values(counts.unlinkedByReason).reduce(
    (a, b) => a + b,
    0,
  );
  if (
    counts.linked + counts.unresolved + counts.unlinked !== examined ||
    counts.examined !== examined ||
    places.size !== examined ||
    byReason !== counts.unlinked
  ) {
    throw new Error(
      `the author-date account does not add up: ${examined} bracketed years examined, ` +
        `${counts.linked} linked, ${counts.unresolved} unresolved, ${counts.unlinked} left unlinked`,
    );
  }
}

export function matchAuthorDate(documents: Document[]): AuthorDateResult {
  if (new Set(documents.map((d) => d.file)).size !== documents.length)
    throw new Error("two documents have the same file name");
  const plain = documents.map(readReferenceLists);
  const plainAll = plain.flat();
  const lists = documents.flatMap((d, i) => markLists(d, plain[i]!));
  const known: Known = {
    families: new Set(),
    wholes: new Set(),
    given: new Set(),
  };
  for (const entry of plainAll.flatMap((l) => l.entries)) {
    if (entry.status !== "read") continue;
    for (const position of entry.authors.keys()) {
      for (const name of forms(entry, position)) known.families.add(fold(name));
    }
    for (const name of withGiven(entry)) known.given.add(fold(name));
    if (entry.whole) {
      for (const name of wholeNames(entry)) {
        known.families.add(fold(name));
        known.wholes.add(fold(name));
      }
    }
  }

  const brackets: Bracket[] = [];
  const unpaired: AuthorDateResult["unpaired"] = [];
  const named: NamedAttribution[] = [];
  let examined = 0;
  for (const document of documents) {
    const own = lists.filter((l) => l.file === document.file);
    const byName = ownFamilies(own);
    for (const [index, paragraph] of document.paragraphs.entries()) {
      const { text, location } = paragraph;
      if (
        location === "body" &&
        own.some(
          (l) =>
            index >= l.start &&
            index < l.end &&
            (index === l.start || !l.subheadings.includes(index)),
        )
      )
        continue;
      const serving =
        own.find(
          (l) =>
            l.unseparatedTo !== undefined &&
            index > l.start &&
            index < l.unseparatedTo,
        ) ?? own.find((l) => index >= l.serves.from && index < l.serves.to);
      const served: Served = {
        plain: serving ? plainAll[lists.indexOf(serving)] : undefined,
        marked: serving,
        plainAll,
        markedAll: lists,
      };
      const found = pairs(text);
      unpaired.push(
        ...found.unpaired.map((at) => ({
          file: document.file,
          paragraph: index,
          start: at,
          end: at + 1,
          location,
        })),
      );
      const keyed: KeyedBracket[] = [];
      for (const pair of found.pairs) {
        examined++;
        const place = {
          file: document.file,
          paragraph: index,
          start: pair.start,
          end: pair.end,
          location,
          text: text.slice(pair.start, pair.end),
        };
        const reading = readBracket(text, pair, location, served.plain, known);
        if (!("reason" in reading)) {
          const names = new Set<string>();
          for (const part of reading.cited) {
            for (const name of part.cited.names ?? []) names.add(fold(name));
            names.add(fold(part.cited.whole));
          }
          keyed.push({ start: pair.start, end: pair.end, names });
        }
        if ("reason" in reading) {
          brackets.push({ ...place, state: "unlinked", ...reading });
          continue;
        }
        const items = itemsOf(reading, served);
        if (
          seamDivides(paragraph, pair, reading.namesAt) ||
          hyphenDecides(paragraph, pair, items, served, known)
        ) {
          brackets.push({
            ...place,
            state: "unlinked",
            reason: "uncertain_layout",
            parts: reading.parts,
            possibleNarrative: false,
          });
          continue;
        }
        brackets.push({
          ...place,
          state: items.every((i) => i.state === "linked")
            ? "linked"
            : "unresolved",
          items,
          ...(reading.kept.length > 0 ? { kept: reading.kept } : {}),
        });
      }
      if (
        byName.size > 0 &&
        (location === "body" ||
          location === "footnote" ||
          location === "endnote")
      ) {
        named.push(
          ...namedAttributionsIn(document.file, index, text, byName, keyed),
        );
      }
    }
  }

  const items = brackets.flatMap((b) =>
    b.state === "unlinked" ? [] : b.items,
  );
  const count = <T>(all: T[], when: (value: T) => boolean) =>
    all.filter(when).length;
  const result: AuthorDateResult = {
    profile: PROFILE,
    lists,
    files: documents.map((d) => ({
      file: d.file,
      lists: count(lists, (l) => l.file === d.file),
    })),
    brackets,
    unpaired,
    namedAttributions: named,
    counts: {
      examined,
      linked: count(brackets, (b) => b.state === "linked"),
      unresolved: count(brackets, (b) => b.state === "unresolved"),
      unlinked: count(brackets, (b) => b.state === "unlinked"),
      unlinkedByReason: Object.fromEntries(
        UNLINKED_REASONS.map((r) => [
          r,
          count(brackets, (b) => b.state === "unlinked" && b.reason === r),
        ]),
      ) as Record<UnlinkedReason, number>,
      items: {
        linked: count(items, (i) => i.state === "linked"),
        unresolved: count(items, (i) => i.state === "unresolved"),
        unresolvedByReason: Object.fromEntries(
          UNRESOLVED_REASONS.map((r) => [
            r,
            count(items, (i) => i.state === "unresolved" && i.reason === r),
          ]),
        ) as Record<UnresolvedReason, number>,
      },
      kept: {
        brackets: count(
          brackets,
          (b) => b.state !== "unlinked" && b.kept !== undefined,
        ),
        partsWithYear: brackets
          .flatMap((b) => (b.state === "unlinked" ? [] : (b.kept ?? [])))
          .filter((k) => k.year).length,
      },
    },
  };
  checkAccount(result, examined);
  return result;
}
