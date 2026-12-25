import { type Corpus, idOf, isObject, isRetired, type JsonObject, type LoadedFile, sha256 } from "@stemma/records";
import { type Chapter, type Citation, type Position, type Quotation } from "@stemma/manuscript";
import type { Evidence, Result } from "../report.ts";
import { grouped, once } from "../corpus-index.ts";
import { manuscriptOf } from "../manuscript-reader.ts";
import { active, hasManuscript, resolveCitations, sourcesByKey } from "./bibliography.ts";
import { itemOf, subjectOf } from "./records.ts";

export { manuscriptOf } from "../manuscript-reader.ts";

const TEXT_FILE = /\.(?:md|markdown|mdown|mkd|mdx|qmd|rmd|txt|text|tex|docx|doc|odt|rtf|html|htm)$/i;
export const holdsText = (path: string): boolean => TEXT_FILE.test(path);

export function unreadManuscript(corpus: Corpus): string[] {
  const { problems, unread } = manuscriptOf(corpus);
  return [...problems.map((p) => p.path), ...unread.filter(holdsText)];
}

export function citedForCertain(corpus: Corpus): Use[] {
  const { uses } = cited(corpus);
  return hasManuscript(corpus) && unreadManuscript(corpus).length > 0 ? uses.filter((use) => use.written) : uses;
}

function chapterOf(data: JsonObject): string | undefined {
  for (const field of [data.chapter, data.document_position]) {
    const found = typeof field === "string" ? /\bchp-[0-9a-z]+/.exec(field)?.[0] : undefined;
    if (found) return found;
  }
  return undefined;
}

export interface Use {
  subject: string;
  locus: string;
  key?: string;
  matches: LoadedFile[];
  locator?: JsonObject;
  sentence?: { text: string; sha256: string };
  sentenceAt?: number;
  item?: Result["item"];
  path: string;
  where: Evidence[];
  record?: LoadedFile;
  written: boolean;
  claims: string[];
}

export interface QuotedUse {
  use: Use;
  text: string;
  locus: string;
  keptHyphens?: string[];
}

export interface Unattributed {
  subject: string;
  locus: string;
  text: string;
  where: Evidence[];
  sentence?: { text: string; sha256: string };
}

export interface CitingSentence {
  uses: Use[];
  text: string;
  quotations: string[];
  locators: string[];
  several: boolean;
}

interface Cited {
  uses: Use[];
  quoted: QuotedUse[];
  unattributed: Unattributed[];
  sentences: CitingSentence[];
}

const at = (name: string, value: string): Evidence => ({ name, class: "location", value });

export const positionOf = (path: string, place: Position): Evidence =>
  at("manuscript_position", `${path}, line ${place.line}, column ${place.column}`);

const sentenceIn = (data: JsonObject) => isObject(data.sentence) && typeof data.sentence.text === "string" && typeof data.sentence.sha256 === "string"
  ? { text: data.sentence.text, sha256: data.sentence.sha256 } : undefined;

function citingSentence(uses: Use[], text: string, quotations: string[]): CitingSentence {
  const named = new Set(uses.map((u) => (u.matches.length === 1 ? idOf(u.matches[0]!)! : `key ${u.key}`)));
  return { uses, text, quotations, several: named.size > 1, locators: uses.flatMap((u) => (u.locator ? [String(u.locator.value)] : [])) };
}

function fromRecords(corpus: Corpus, out: Cited, skip: (citation: LoadedFile) => boolean = () => false): Cited {
  const uses: Use[] = [];
  for (const { citation, key, matches } of resolveCitations(corpus)) {
    if (skip(citation)) continue;
    const data = citation.data!;
    const sentence = sentenceIn(data);
    const claims = Array.isArray(data.claims) ? data.claims.map(String) : [];
    const use: Use = {
      subject: subjectOf(citation), locus: idOf(citation) ?? citation.path, matches,
      path: citation.path, where: [at("citation_file", citation.path)],
      record: citation, written: false, claims, item: itemOf(citation),
      ...(key !== undefined ? { key } : {}), ...(isObject(data.locator) ? { locator: data.locator } : {}), ...(sentence ? { sentence } : {}),
    };
    uses.push(use);
    out.uses.push(use);
    if (typeof data.quotation === "string") out.quoted.push({ use, text: data.quotation, locus: use.locus });
  }
  const together = grouped(uses, (use) => {
    const data = use.record!.data!;
    const { sentence } = data;
    return isObject(sentence) && typeof sentence.text === "string"
      ? [JSON.stringify([data.document ?? null, chapterOf(data) ?? null, sentence.text])] : [];
  });
  for (const group of together.values()) {
    const { text } = group[0]!.record!.data!.sentence as { text: string };
    out.sentences.push(citingSentence(group, text, group.flatMap((use) => {
      const { quotation } = use.record!.data!;
      return typeof quotation === "string" ? [quotation] : [];
    })));
  }
  return out;
}

function ordinals(): (parts: string[]) => string {
  const seen = new Map<string, number>();
  return (parts) => {
    const key = JSON.stringify(parts);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return JSON.stringify([...parts, n]);
  };
}

export function keptHyphensOf(corpus: Corpus, chapter: string): string[] | undefined {
  const created = corpus.byId.get(chapter)?.data?.created;
  if (!isObject(created) || typeof created.import !== "string") return undefined;
  const words = corpus.byId.get(created.import)?.data?.kept_hyphen_words;
  return Array.isArray(words) && words.length > 0 ? words.map(String) : undefined;
}

function fromChapter(corpus: Corpus, chapter: Chapter, sources: (key: string) => LoadedFile[], out: Cited): void {
  const next = ordinals();
  const nextQuotation = ordinals();
  const claimsAround = new Map<Citation, string[]>();
  for (const span of chapter.claims) {
    for (const citation of span.citations) claimsAround.set(citation, [...new Set([...claimsAround.get(citation) ?? [], ...span.ids])]);
  }
  const sentenceOf = (index: number | undefined) => {
    const sentence = index === undefined ? undefined : chapter.sentences[index];
    return sentence && sentence.text !== "" ? { text: sentence.text, sha256: sentence.sha256 } : undefined;
  };
  const shown = (sentence: { text: string } | undefined): Evidence[] =>
    sentence ? [{ name: "sentence", class: "manuscript", value: sentence.text }] : [];

  const used = new Map<Citation, Use>();
  const bySentence = new Map<number, Use[]>();
  for (const citation of chapter.citations) {
    const sentence = sentenceOf(citation.sentence);
    const { key, id, locator } = citation;
    const counted = next([chapter.sentences[citation.sentence]!.sha256, key, locator?.label ?? "", locator?.value ?? ""]);
    const named = id === undefined ? undefined : corpus.byId.get(id);
    const record = named?.data?.kind === "citation" ? named : undefined;
    const use: Use = {
      subject: id ?? chapter.path, locus: id ?? `${chapter.id}#${counted}`, key, matches: key === "?" ? [] : sources(key),
      path: chapter.path, where: [positionOf(chapter.path, citation), ...shown(sentence)], written: true, claims: claimsAround.get(citation) ?? [],
      ...(locator ? { locator: { label: locator.label, value: locator.value } } : {}), ...(sentence ? { sentence } : {}),
      ...(citation.sentence === undefined ? {} : { sentenceAt: citation.sentence }),
      ...(record ? { record } : {}),
    };
    used.set(citation, use);
    out.uses.push(use);
    const together = bySentence.get(citation.sentence);
    if (together) together.push(use);
    else bySentence.set(citation.sentence, [use]);
  }

  const keptHyphens = keptHyphensOf(corpus, chapter.id);
  const words = new Map<number, Quotation[]>();
  const blocks: string[] = [];
  for (const quotation of chapter.quotations) {
    if (quotation.form === "block") blocks.push(quotation.text);
    else if (quotation.sentence !== undefined) words.set(quotation.sentence, [...words.get(quotation.sentence) ?? [], quotation]);
    if (quotation.text === "") continue;
    const use = quotation.citation ? used.get(quotation.citation) : undefined;
    const digest = sha256(quotation.text);
    if (use) {
      out.quoted.push({ use: { ...use, where: [positionOf(chapter.path, quotation), ...shown(use.sentence)] }, text: quotation.text,
        locus: `${use.locus}#${nextQuotation([use.locus, digest])}`, ...(keptHyphens ? { keptHyphens } : {}) });
    } else {
      const sentence = sentenceOf(quotation.sentence);
      out.unattributed.push({
        subject: chapter.path, text: quotation.text, ...(sentence ? { sentence } : {}),
        locus: `${chapter.id}#${nextQuotation([sentence?.sha256 ?? "", digest])}`,
        where: [positionOf(chapter.path, quotation), ...shown(sentence)],
      });
    }
  }

  for (const [index, uses] of bySentence) {
    const sentence = chapter.sentences[index]!;
    if (chapter.blocks[sentence.block]!.quoted && blocks.some((b) => b.includes(sentence.text.replace(/^["“]|["”]$/g, "")))) continue;
    let text = sentence.text;
    for (const quotation of words.get(index) ?? []) text = text.split(quotation.text).join(" ");
    out.sentences.push(citingSentence(uses, text, []));
  }
}

export const liveRecord = (use: Use): JsonObject | undefined =>
  use.record?.data && !isRetired(use.record.data) ? use.record.data : undefined;

export const cited = (corpus: Corpus): Cited => once(corpus, "cited", () => {
  const out: Cited = { uses: [], quoted: [], unattributed: [], sentences: [] };
  if (!hasManuscript(corpus)) return fromRecords(corpus, out);
  const byKey = sourcesByKey(corpus);
  const { chapters } = manuscriptOf(corpus);
  for (const chapter of chapters) fromChapter(corpus, chapter, (key) => byKey.get(key) ?? [], out);
  const unread = unreadManuscript(corpus).length > 0;
  const named = new Set(chapters.flatMap((c) => c.citations.flatMap((x) => (x.id === undefined ? [] : [x.id]))));
  const read = new Set(chapters.map((c) => c.id));
  const elsewhere = (citation: LoadedFile) => typeof citation.data!.document === "string";
  if (unread || active(corpus, "citation").some(elsewhere)) {
    fromRecords(corpus, out, (citation) => !elsewhere(citation)
      && (!unread || named.has(idOf(citation)!) || read.has(chapterOf(citation.data!) ?? "")));
  }
  return out;
});
