// number.present (CONTRACT-002 C; SD-007 BR-719): a figure written in digits in
// a cited sentence, outside its quotation and locator, is in the cited source's
// text. The citation's own page pin is a locator. A figure the source holds only
// on pages the citation does not name fails the cited page; where the locator
// names no page those files carry, cites an element that cannot be listed into
// pages, or the spans lie on unlabelled pages, a pass shows presence only, not
// what the figure counts. A number that is marked as a version, a section or
// standard number, or another identifier is left out, and the report lists it.
import { type Corpus, groupedByKey, idOf, isObject, type JsonObject, type LoadedFile } from "@stemma/records";
import { result } from "../findings.ts";
import { type StreamName, type TextView, placeOf, SourceTexts } from "../matching/texts.ts";
import type { Evidence, LeftOutNumber, Result } from "../report.ts";
import { activeWhere, once } from "../corpus-index.ts";
import { cited, type CitingSentence, type Use } from "./cited.ts";
import { citedPages, citesUnlisted } from "./locators.ts";
import { type LeftOut, LEFT_OUT_WORDS, leftOutOf, type Occurrence, type SourceNames } from "./identifier-numbers.ts";

const FIGURE = /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)*(?:\s?%)?/gu;

/**
 * A citation pin after its year: `(Author 2024b, 236)`, `1986, 18–25)`, or
 * `2001, 213-89 [VERIFY]`. A number followed by an ordinary word is not a pin,
 * so "in 1850, 37 houses" stays a figure.
 */
const PIN = /(?<=(?:1[5-9]|20)\d\d[a-z]?\s*[,:;]\s*)(\d+(?:\s*[-\u2013\u2014]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-\u2013\u2014]\s*\d+)?)*)(?=\s*(?:\)|;|\.(?!\d)|\[|,\s*(?:citing|see)\b|$))/gi;

/** A page pin in one form, with dashes folded and an abbreviated end expanded (`143-75` is `143-175`). */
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

/** Takes the citation's own page pin out of the sentence. The same number elsewhere stays. */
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

export interface SentenceNumbers {
  figures: string[];
  /** The numbers left out as identifiers that the sentence writes nowhere as a figure. */
  leftOut: LeftOut[];
}

/**
 * The digit-written numbers of a sentence, outside its quotations and the
 * locators written out in it. Four-digit years, dates and ordinals are not
 * figures (assumption). `sources` are what the sentence's cited sources call
 * themselves.
 */
export function readNumbers(sentence: string, quotation?: string, locators: string[] = [], sources: SourceNames[] = []): SentenceNumbers {
  // What is taken out leaves a mark, so that no word comes to stand before a number it did not.
  let text = sentence.replace(/“[^”]*”|"[^"]*"/g, " _ ");
  if (quotation) text = text.split(quotation).join(" _ ");
  for (const locator of locators) {
    const body = locator.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\u2013\u2014-]/g, "[-\\u2013\\u2014]");
    text = text.replace(new RegExp(`\\b(?:pp?\\.|pages?|chapters?|ch\\.|paragraphs?)\\s*${body}`, "gi"), " _ ");
  }
  text = stripLocatorPins(text, locators);
  const found: Occurrence[] = [...text.matchAll(FIGURE)].flatMap((m) => {
    const after = text.slice(m.index + m[0].length);
    const figure = m[0].replace(/\s/g, "");
    if (/^(st|nd|rd|th)\b/i.test(after) || /^(1[5-9]|20)\d\d$/.test(figure)) return [];
    // A date written with its day, month or range of years is not a figure.
    if (/^\s?(January|February|March|April|May|June|July|August|September|October|November|December)\b/.test(after)) return [];
    return [{ figure, start: m.index, end: m.index + m[0].length }];
  });
  const marked = leftOutOf(text, found, sources);
  const figures = [...new Set(found.flatMap((o, i) => (marked.has(i) ? [] : [o.figure])))];
  const leftOut = new Map<string, LeftOut>();
  found.forEach((o, i) => {
    const rule = marked.get(i);
    // A number written once as an identifier and once on its own is still looked for.
    if (rule && !figures.includes(o.figure) && !leftOut.has(o.figure)) leftOut.set(o.figure, { figure: o.figure, rule });
  });
  return { figures, leftOut: [...leftOut.values()] };
}

/** The figures that are looked for, where nothing is known of the cited source. */
export const figuresIn = (sentence: string, quotation?: string, locator?: string): string[] =>
  readNumbers(sentence, quotation, locator === undefined ? [] : [locator]).figures;

/** The pattern of one figure's occurrences, shared by the presence test and the placement reading. */
const figurePattern = (figure: string): string => {
  const bare = figure.replace(/%$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const percent = figure.endsWith("%") ? "\\s?(?:%|per\\s?cent)" : "";
  return `(?<![\\d]|\\d[.,])${bare}(?![\\d]|[.,]\\d)${percent}`;
};

/**
 * The whole ISO 4217 in uppercase codes—current and withdrawn, because a source may still write a
 * withdrawn code beside a figure—and `Rs`: the whole letter runs that may stand directly before a
 * figure. Exported for the test that keeps the list complete.
 */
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
// A combining mark joins the run, so an accented letter split into its base letter and accent (as
// decomposed text writes it) stands against a figure as the whole letter does.
const SCRIPT_LETTER = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{M}]/u;

/**
 * Whether an occurrence at `start` counts as the figure: no Latin, Greek or Cyrillic letter stands
 * directly before it, unless the whole run of such letters there is a known currency code or
 * abbreviation (`USD37`, `Rs37`). An accented letter written decomposed bars the figure as the whole
 * letter does. Letters of other scripts do not bar it (`約37人`), and letters after
 * the figure keep their old behaviour (`37km`, `37a`).
 */
function countsAsFigure(text: string, start: number): boolean {
  let i = start;
  while (i > 0 && SCRIPT_LETTER.test(text[i - 1]!)) i -= 1;
  return i === start || CURRENCY_TOKENS.has(text.slice(i, start));
}

const present = (text: string, figure: string): boolean =>
  [...text.matchAll(new RegExp(figurePattern(figure), "giu"))].some((m) => countsAsFigure(text, m.index!));

/** Where a figure occurs in one stream of one view, as offsets into that stream's text. */
const hitsOf = (view: TextView, stream: StreamName, figure: string): { start: number; end: number }[] =>
  [...view.streams[stream].text.matchAll(new RegExp(figurePattern(figure), "giu"))]
    .filter((m) => countsAsFigure(view.streams[stream].text, m.index!))
    .map((m) => ({ start: m.index!, end: m.index! + m[0].length }));

/**
 * Whether a figure's occurrences sit on a page the locator cites, and where they were found. Undefined
 * when locating says nothing new: the locator names no page these files carry, any cited element it
 * cannot list into pages, or every occurrence lies on an unlabelled page. Presence alone stands then,
 * as before.
 */
function pageReading(views: readonly TextView[], locators: readonly (JsonObject | undefined)[], figure: string): { verdict: "on_page" | "off_page"; places: string[] } | undefined {
  // A range or other element that cannot be listed into pages may hold the figure, so nothing is ruled out.
  if (locators.some((locator) => citesUnlisted(locator))) return undefined;
  const cited = locators.flatMap((locator) => citedPages(locator) ?? []);
  if (cited.length === 0) return undefined;
  const wanted = new Set(cited.map((page) => page.toLowerCase()));
  const mapped = new Set(views.flatMap((v) => v.paged ? v.parts.flatMap((p) => p.label === undefined ? [] : [p.label.toLowerCase()]) : []));
  // A cited page these files do not carry leaves open the possibility that it holds the figure.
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

/** What a source calls itself: its titles, and the versions recorded for what was captured. */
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

/** The numbers of each citing sentence that names a source, read with what its sources call themselves. */
function sentenceNumbers(corpus: Corpus, texts: SourceTexts): { sentence: CitingSentence; numbers: SentenceNumbers }[] {
  return once(corpus, "sentence numbers", () => cited(corpus).sentences.flatMap((sentence) => {
    const named = sentence.uses.flatMap((u) => (u.matches.length === 1 ? [u.matches[0]!] : []));
    if (named.length === 0 || !/\d/.test(sentence.text)) return [];
    const sources = named.map((source) => namesOf(corpus, texts, source));
    return [{ sentence, numbers: readNumbers(sentence.text, sentence.quotation, sentence.locators, sources) }];
  }));
}

interface Cite { use: Use; locators: (JsonObject | undefined)[]; figures: string[]; leftOut: LeftOut[]; several: boolean }

/** Each source a sentence with figures cites, once: citations of one source are one. */
function figureCitations(corpus: Corpus, texts: SourceTexts): Cite[] {
  return sentenceNumbers(corpus, texts).flatMap(({ sentence, numbers: { figures, leftOut } }) => {
    if (figures.length === 0) return [];
    const seen = new Map<unknown, Cite>();
    return sentence.uses.flatMap((use) => {
      if (use.matches.length !== 1) return [];
      const id = idOf(use.matches[0]!);
      const existing = seen.get(id);
      if (existing) { existing.locators.push(use.locator); return []; }
      const cite = { use, locators: [use.locator], figures, leftOut, several: sentence.several };
      seen.set(id, cite);
      return [cite];
    });
  });
}

/** The numbers in citing sentences that were not looked for, and why, for the report to list. */
export function numbersLeftOut(corpus: Corpus, texts = new SourceTexts(corpus)): LeftOutNumber[] {
  return sentenceNumbers(corpus, texts).flatMap(({ sentence, numbers }) => {
    const use = sentence.uses.find((u) => u.matches.length === 1)!;
    const where = use.where.find((e) => e.class === "location")!.value;
    return numbers.leftOut.map(({ figure, rule }) => ({ subject: use.subject, where, number: figure, rule }));
  });
}

export function numberResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  return groupedByKey(figureCitations(corpus, texts), ({ use }) => idOf(use.matches[0]!)!, ({ use, locators, figures, leftOut, several }) => {
    const source = idOf(use.matches[0]!)!;
    const { views, unusable } = texts.of(source);
    const missing = figures.filter((f) => !views.some((v) => present(v.streams.main.text, f) || present(v.streams.notes.text, f)));
    // Nothing missing: a figure the source holds only on pages the citation does not name is a finding
    // of its own. Where locating cannot say, presence alone stands, and the pass is what it was.
    const misplaced = missing.length === 0 ? figures.flatMap((f) => { const reading = pageReading(views, locators, f); return reading?.verdict === "off_page" ? [{ figure: f, places: reading.places }] : []; }) : [];
    const outcome = several || views.length === 0 || (missing.length > 0 && unusable > 0) ? "unverifiable"
      : missing.length > 0 || misplaced.length > 0 ? "fail" : "pass";
    const reason = several ? "several_citations" : outcome === "unverifiable" ? "text_unavailable"
      : outcome === "fail" ? (missing.length > 0 ? "figure_absent" : "figure_on_wrong_page") : undefined;
    const evidence: Evidence[] = [
      ...use.where,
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
    // A sentence with several citations shows nothing wrong: which holds the figure is simply not told.
    if (several) evidence.push({ name: "coverage", class: "metadata", value: "figures in sentences that cite more than one source were not attributed to one" });
    return result({
      check: "number.present", outcome, ...(reason ? { reason } : {}), subject: use.subject, locus: `${use.locus}#figures`, source, evidence,
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}), coverage: several,
    });
  });
}
