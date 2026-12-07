// number.present (CONTRACT-002 C; SD-007 BR-719): a figure written in digits in
// a cited sentence, outside its quotation and locator, is in the cited source's
// text. The citation's own page pin is a locator. A pass shows presence only,
// not what the figure counts. A number that is marked as a version, a section
// or standard number, or another identifier is left out, and the report lists it.
import { type Corpus, groupedByKey, idOf, isObject, type LoadedFile } from "@stemma/records";
import { result } from "../findings.ts";
import { SourceTexts } from "../matching/texts.ts";
import type { Evidence, LeftOutNumber, Result } from "../report.ts";
import { activeWhere, once } from "../corpus-index.ts";
import { cited, type CitingSentence, type Use } from "./cited.ts";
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

const present = (text: string, figure: string): boolean => {
  const bare = figure.replace(/%$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const percent = figure.endsWith("%") ? "\\s?(?:%|per\\s?cent)" : "";
  return new RegExp(`(?<![\\d]|\\d[.,])${bare}(?![\\d]|[.,]\\d)${percent}`, "iu").test(text);
};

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

interface Cite { use: Use; figures: string[]; leftOut: LeftOut[]; several: boolean }

/** Each source a sentence with figures cites, once: citations of one source are one. */
function figureCitations(corpus: Corpus, texts: SourceTexts): Cite[] {
  return sentenceNumbers(corpus, texts).flatMap(({ sentence, numbers: { figures, leftOut } }) => {
    if (figures.length === 0) return [];
    const seen = new Set<unknown>();
    return sentence.uses.flatMap((use) => {
      if (use.matches.length !== 1) return [];
      if (seen.has(idOf(use.matches[0]!))) return [];
      seen.add(idOf(use.matches[0]!));
      return [{ use, figures, leftOut, several: sentence.several }];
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
  return groupedByKey(figureCitations(corpus, texts), ({ use }) => idOf(use.matches[0]!)!, ({ use, figures, leftOut, several }) => {
    const source = idOf(use.matches[0]!)!;
    const { views, unusable } = texts.of(source);
    const missing = figures.filter((f) => !views.some((v) => present(v.streams.main.text, f) || present(v.streams.notes.text, f)));
    const outcome = several || views.length === 0 || (missing.length > 0 && unusable > 0) ? "unverifiable" : missing.length > 0 ? "fail" : "pass";
    const reason = several ? "several_citations" : outcome === "unverifiable" ? "text_unavailable" : outcome === "fail" ? "figure_absent" : undefined;
    const evidence: Evidence[] = [
      ...use.where,
      { name: "key", class: "metadata", value: use.key ?? String(use.matches[0]!.data!.citation_key ?? source) },
      { name: "figures", class: "manuscript", value: figures.join(", ") },
      ...(outcome === "fail" ? [{ name: "not_found", class: "manuscript" as const, value: missing.join(", ") }] : []),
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
