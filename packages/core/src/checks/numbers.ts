import { type Corpus, groupedByKey, idOf, isObject, type JsonObject, type LoadedFile } from "@stemma/records";
import { result } from "../findings.ts";
import { type StreamName, type TextView, placeOf, SourceTexts } from "../matching/texts.ts";
import type { Evidence, LeftOutNumber, Result } from "../report.ts";
import { activeWhere, once } from "../corpus-index.ts";
import { cited, type CitingSentence, type Use } from "./cited.ts";
import { citedPages, citesUnlisted } from "./locators.ts";
import { AFTER_LIST_NUMBER, type LeftOut, LEFT_OUT_WORDS, leftOutOf, type Occurrence, type SourceNames } from "./identifier-numbers.ts";

const FIGURE = /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)*(?:\s?%)?/gu;

const PIN = /(?<=(?:1[5-9]|20)\d\d[a-z]?\s*[,:;]\s*)(\d+(?:\s*[-\u2013\u2014]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-\u2013\u2014]\s*\d+)?)*)(?=\s*(?:\)|;|\.(?!\d)|\[|,\s*(?:citing|see)\b|$))/gi;

function pinKey(span: string): string | undefined {
  const text = span.trim().replace(/[\u2013\u2014]/g, "-").replace(/\s/g, "");
  if (!/^(\d+(?:-\d+)?)(?:,\d+(?:-\d+)?)*$/.test(text)) return undefined;
  const parts = text.split(",").map((part) => {
    const [rawFirst, rawLast] = part.split("-");
    const first = Number(rawFirst);
    if (rawLast === undefined) return `${first}-${first}`;
    let last = Number(rawLast);
    if (rawLast.length < rawFirst!.length) {
      const prefix = rawFirst!.slice(0, rawFirst!.length - rawLast.length);
      last = Number(prefix + rawLast);
      if (last < first) last = Number(String(Number(prefix) + 1) + rawLast);
    }
    return last < first ? undefined : `${first}-${last}`;
  });
  return parts.some((part) => part === undefined) ? undefined : parts.join(",");
}

function stripLocatorPins(text: string, locators: string[]): string {
  const keys = new Set(locators.flatMap((locator) => {
    const key = pinKey(locator);
    return key === undefined ? [] : [key];
  }));
  if (keys.size === 0) return text;
  return text.replace(PIN, (span) => {
    const key = pinKey(span);
    return key !== undefined && keys.has(key) ? " _ " : span;
  });
}

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const MONTH_NUMBER = "(?:0?[1-9]|1[0-2])";
const MONTH_AFTER = new RegExp(`^\\s?${MONTH}\\b`);
const ISO_DATE = "\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])";
const SLASH_DATE = `(?:${MONTH_NUMBER}/${DAY}|${DAY}/${MONTH_NUMBER})/\\d{4}`;
const NUMERIC_DATE = `(?:${ISO_DATE}|${SLASH_DATE})`;
const DATES = [
  new RegExp(`(?<![\\p{L}\\p{N}.,/–-])${DAY}\\s*[-–]\\s*${DAY}\\s?${MONTH}\\b`, "gu"),
  new RegExp(`(?<![\\d/-]|\\d[.,]|\\d[/–-]+)${NUMERIC_DATE}(?:–${NUMERIC_DATE})?(?![\\d/-]|[.,]\\d|[/–-]+\\d)`, "gu"),
];
const MONTH_DAYS = ["", `\\s*[-–]\\s*${DAY}`].map((rangeEnd) =>
  new RegExp(`(?<![\\p{L}\\p{N}])([Oo][Nn]\\s+)?${MONTH}\\s+${DAY}${rangeEnd}(?![\\d/]|[.,:]\\d|\\s?%|[-–]+\\d)`, "gu"));
const PUNCTUATION_OR_ARTICLE = /^(?:\s*[.,;:!?)\]»…](?!\d)|\s+-+\s|\s*-+\s*$|\s+(?:the|an?)\b)/i;
const DATE_GOES_ON = new RegExp(`^(?:\\s*-\\s*${MONTH}\\b|\\s+(?:1[5-9]|20)\\d\\d\\b(?![.,]\\d))`);

interface Span { start: number; end: number }

function datesIn(text: string): Span[] {
  const monthFirst = MONTH_DAYS.flatMap((days) => [...text.matchAll(days)]).filter((m) => {
    const after = text.slice(m.index + m[0].length);
    return m[1] !== undefined || AFTER_LIST_NUMBER.test(after) || PUNCTUATION_OR_ARTICLE.test(after) || DATE_GOES_ON.test(after);
  });
  return [...DATES.flatMap((date) => [...text.matchAll(date)]), ...monthFirst].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

function withoutQuoted(sentence: string, quotations: string[]): string {
  const spans: Span[] = [...sentence.matchAll(/“[^”]*”|"[^"]*"/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  for (const quotation of quotations.filter((q) => q !== "")) {
    for (let at = sentence.indexOf(quotation); at >= 0; at = sentence.indexOf(quotation, at + 1)) spans.push({ start: at, end: at + quotation.length });
  }
  let text = "", end = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.start >= end) text += `${sentence.slice(end, span.start)} _ `;
    end = Math.max(end, span.end);
  }
  return text + sentence.slice(end);
}

export interface SentenceNumbers {
  figures: string[];
  leftOut: LeftOut[];
}

export function readNumbers(sentence: string, quotations: string[] = [], locators: string[] = [], sources: SourceNames[] = []): SentenceNumbers {
  let text = withoutQuoted(sentence, quotations);
  for (const locator of [...locators].sort((a, b) => b.length - a.length)) {
    const body = locator.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\u2013\u2014-]/g, "[-\\u2013\\u2014]");
    text = text.replace(new RegExp(`\\b(?:pp?\\.|pages?|chapters?|ch\\.|paragraphs?)\\s*${body}(?!\\d)`, "gi"), " _ ");
  }
  text = stripLocatorPins(text, locators);
  const dates = datesIn(text);
  const found: Occurrence[] = [...text.matchAll(FIGURE)].flatMap((m) => {
    const after = text.slice(m.index + m[0].length);
    const figure = m[0].replace(/\s/g, "");
    if (/^(st|nd|rd|th)\b/i.test(after) || /^(1[5-9]|20)\d\d$/.test(figure)) return [];
    const start = m.index, end = start + m[0].length;
    if (MONTH_AFTER.test(after) || dates.some((date) => date.start <= start && end <= date.end)) return [];
    return [{ figure, start, end }];
  });
  const marked = leftOutOf(text, found, sources);
  const figures = [...new Set(found.flatMap((o, i) => (marked.has(i) ? [] : [o.figure])))];
  const leftOut = new Map<string, LeftOut>();
  found.forEach((o, i) => {
    const rule = marked.get(i);
    if (rule && !figures.includes(o.figure) && !leftOut.has(o.figure)) leftOut.set(o.figure, { figure: o.figure, rule });
  });
  return { figures, leftOut: [...leftOut.values()] };
}

export const figuresIn = (sentence: string, quotations?: string[], locator?: string): string[] =>
  readNumbers(sentence, quotations, locator === undefined ? [] : [locator]).figures;

const figurePattern = (figure: string): string => {
  const bare = figure.replace(/%$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const percent = figure.endsWith("%") ? "\\s?(?:%|per\\s?cent)" : "";
  return `(?<![\\d]|\\d[.,])${bare}(?![\\d]|[.,]\\d)${percent}`;
};

export const CURRENCY_TOKENS = new Set([
  "AED", "AFN", "ALL", "AMD", "ANG", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD",
  "BDT", "BGN", "BHD", "BIF", "BMD", "BND", "BOB", "BOV", "BRL", "BSD", "BTN", "BWP",
  "BYN", "BZD", "CAD", "CDF", "CHE", "CHF", "CHW", "CLF", "CLP", "CNY", "COP", "COU",
  "COV", "CRC", "CUP", "CVE", "CZK", "DJF", "DKK", "DOP", "DZD", "EGP", "ERN", "ETB",
  "EUR", "FJD", "FKP", "GBP", "GEL", "GHS", "GIP", "GMD", "GNF", "GTQ", "GYD", "HKD",
  "HNL", "HRK", "HTG", "HUF", "IDR", "ILS", "INR", "IQD", "IRR", "ISK", "JMD", "JOD",
  "JPY", "KES", "KGS", "KHR", "KMF", "KPW", "KRW", "KWD", "KYD", "KZT", "LAK", "LBP", "LKR",
  "LRD", "LSL", "LYD", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU", "MUR",
  "MVR", "MWK", "MXN", "MXV", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD",
  "OMR", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "PYG", "QAR", "RON", "RSD", "RUB",
  "RWF", "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP",
  "STN", "SVC", "SYP", "SZL", "THB", "TJS", "TMT", "TND", "TOP", "TRY", "TTD", "TWD",
  "TZS", "UAH", "UGX", "USD", "USN", "UYI", "UYU", "UYW", "UZS", "VED", "VES", "VND", "VUV",
  "WST", "XAD", "XAF", "XAG", "XAU", "XBA", "XBB", "XBC", "XBD", "XCD", "XCG", "XDR",
  "XOF", "XPD", "XPF", "XPT", "XSU", "XTS", "XUA", "XXX", "YER", "ZAR", "ZMW", "ZWG",
  "ZWL", "Rs",
]);
const SCRIPT_LETTER = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{M}]/u;

function countsAsFigure(text: string, start: number): boolean {
  let i = start;
  while (i > 0 && SCRIPT_LETTER.test(text[i - 1]!)) i -= 1;
  return i === start || CURRENCY_TOKENS.has(text.slice(i, start));
}

const present = (text: string, figure: string): boolean =>
  [...text.matchAll(new RegExp(figurePattern(figure), "giu"))].some((m) => countsAsFigure(text, m.index!));

const hitsOf = (view: TextView, stream: StreamName, figure: string): { start: number; end: number }[] =>
  [...view.streams[stream].text.matchAll(new RegExp(figurePattern(figure), "giu"))]
    .filter((m) => countsAsFigure(view.streams[stream].text, m.index!))
    .map((m) => ({ start: m.index!, end: m.index! + m[0].length }));

function pageReading(views: readonly TextView[], locators: readonly (JsonObject | undefined)[], figure: string): { verdict: "on_page" | "off_page"; places: string[] } | undefined {
  if (locators.some((locator) => citesUnlisted(locator))) return undefined;
  const cited = locators.flatMap((locator) => citedPages(locator) ?? []);
  if (cited.length === 0) return undefined;
  const wanted = new Set(cited.map((page) => page.toLowerCase()));
  const mapped = new Set(views.flatMap((v) => v.paged ? v.parts.flatMap((p) => p.label === undefined ? [] : [p.label.toLowerCase()]) : []));
  if ([...wanted].some((page) => !mapped.has(page))) return undefined;
  const places = new Set<string>();
  let placed = false;
  for (const view of views) {
    for (const stream of ["main", "notes"] as const) {
      for (const { start, end } of hitsOf(view, stream, figure)) {
        const parts = view.partsOf(stream, start, end).flatMap((i) => { const part = view.part(i); return part === undefined ? [] : [part]; });
        if (parts.length === 0 || parts.some((p) => p.label === undefined)) continue;
        placed = true;
        for (const part of parts) places.add(placeOf(view, part.index));
        if (parts.some((p) => wanted.has(p.label!.toLowerCase()))) return { verdict: "on_page", places: [...places] };
      }
    }
  }
  return placed ? { verdict: "off_page", places: [...places] } : undefined;
}

const str = (value: unknown): string[] => (typeof value === "string" && value !== "" ? [value] : []);
const valueOf = (field: unknown): string[] => (isObject(field) ? str(field.value) : []);

function namesOf(corpus: Corpus, texts: SourceTexts, source: LoadedFile): SourceNames {
  const data = source.data!;
  const bib = (Array.isArray(data.bib) ? data.bib.filter(isObject) : [])
    .filter((b) => b.name === "container-title" || b.name === "title-short").flatMap((b) => valueOf(b.value));
  const id = idOf(source)!;
  const captured = [...activeWhere(corpus, "upstream", "source", id)].flatMap((u) => str(u.data!.version));
  const converted = texts.idsOf(id).flatMap((text) => {
    const original = corpus.texts.get(text)!.manifest.data!.original;
    return isObject(original) ? str(original.version) : [];
  });
  return { names: [...valueOf(data.title), ...bib], versions: [...new Set([...captured, ...converted])] };
}

function sentenceNumbers(corpus: Corpus, texts: SourceTexts): { sentence: CitingSentence; numbers: SentenceNumbers }[] {
  return once(corpus, "sentence numbers", () => cited(corpus).sentences.flatMap((sentence) => {
    const named = sentence.uses.flatMap((u) => (u.matches.length === 1 ? [u.matches[0]!] : []));
    if (named.length === 0 || !/\d/.test(sentence.text)) return [];
    const sources = named.map((source) => namesOf(corpus, texts, source));
    return [{ sentence, numbers: readNumbers(sentence.text, sentence.quotations, sentence.locators, sources) }];
  }));
}

interface Cite { uses: Use[]; figures: string[]; leftOut: LeftOut[]; several: boolean }

function figureCitations(corpus: Corpus, texts: SourceTexts): Cite[] {
  return sentenceNumbers(corpus, texts).flatMap(({ sentence, numbers: { figures, leftOut } }) => {
    if (figures.length === 0) return [];
    const seen = new Map<unknown, Cite>();
    return sentence.uses.flatMap((use) => {
      if (use.matches.length !== 1) return [];
      const id = idOf(use.matches[0]!);
      const existing = seen.get(id);
      if (existing) { existing.uses.push(use); return []; }
      const cite = { uses: [use], figures, leftOut, several: sentence.several };
      seen.set(id, cite);
      return [cite];
    });
  });
}

export function numbersLeftOut(corpus: Corpus, texts = new SourceTexts(corpus)): LeftOutNumber[] {
  return sentenceNumbers(corpus, texts).flatMap(({ sentence, numbers }) => {
    const use = sentence.uses.find((u) => u.matches.length === 1)!;
    const where = use.where.find((e) => e.class === "location")!.value;
    return numbers.leftOut.map(({ figure, rule }) => ({ subject: use.subject, where, number: figure, rule }));
  });
}

export function numberResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  return groupedByKey(figureCitations(corpus, texts), ({ uses }) => idOf(uses[0]!.matches[0]!)!, ({ uses, figures, leftOut, several }) => {
    const use = uses[0]!;
    const places = new Map(uses.map(({ where }) => [where[0]!.value, where[0]!]));
    places.delete(use.where[0]!.value);
    const source = idOf(use.matches[0]!)!;
    const { views, unusable } = texts.of(source);
    const missing = figures.filter((f) => !views.some((v) => present(v.streams.main.text, f) || present(v.streams.notes.text, f)));
    const misplaced = missing.length === 0 ? figures.flatMap((f) => { const reading = pageReading(views, uses.map((u) => u.locator), f); return reading?.verdict === "off_page" ? [{ figure: f, places: reading.places }] : []; }) : [];
    const outcome = several || views.length === 0 || (missing.length > 0 && unusable > 0) ? "unverifiable"
      : missing.length > 0 || misplaced.length > 0 ? "fail" : "pass";
    const reason = several ? "several_citations" : outcome === "unverifiable" ? "text_unavailable"
      : outcome === "fail" ? (missing.length > 0 ? "figure_absent" : "figure_on_wrong_page") : undefined;
    const evidence: Evidence[] = [
      ...use.where, ...places.values(),
      { name: "key", class: "metadata", value: use.key ?? String(use.matches[0]!.data!.citation_key ?? source) },
      { name: "figures", class: "manuscript", value: figures.join(", ") },
      ...(outcome === "fail" && missing.length > 0 ? [{ name: "not_found", class: "manuscript" as const, value: missing.join(", ") }] : []),
      ...(misplaced.length > 0 ? [
        { name: "wrong_page", class: "manuscript" as const, value: misplaced.map((m) => m.figure).join(", ") },
        { name: "found_on", class: "location" as const, value: [...new Set(misplaced.flatMap((m) => m.places))].join("; ") },
      ] : []),
      ...(leftOut.length > 0 ? [{ name: "left_out", class: "manuscript" as const, value: leftOut.map((l) => `${l.figure}: ${LEFT_OUT_WORDS[l.rule]}`).join("; ") }] : []),
      ...views.map((v): Evidence => ({ name: "source_text", class: "location", value: v.loaded.manifest.path })),
    ];
    if (several) evidence.push({ name: "coverage", class: "metadata", value: "figures in sentences that cite more than one source were not attributed to one" });
    return result({
      check: "number.present", outcome, ...(reason ? { reason } : {}), subject: use.subject, locus: `${use.locus}#figures`, source, evidence,
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}), coverage: several,
    });
  });
}
