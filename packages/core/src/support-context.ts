import { canonical, citationKeys, idOf, isObject, type Corpus, type JsonObject, type LoadedFile, sha256 } from "@stemma/records";
import { type Chapter, type Citation, type Sentence } from "@stemma/manuscript";
import { cited, manuscriptOf, type Use } from "./checks/cited.ts";
import { active, sourcesByKey } from "./checks/bibliography.ts";
import { foldName } from "./checks/metadata.ts";
import { isAttributionVerb } from "./attribution-verbs.ts";
import { ledgerFactsForUse, type LedgerFacts } from "./ledger.ts";
import { findAllusion, quotedText } from "./allusion.ts";

export { quotedText };

export const NEIGHBOUR_KINDS = ["explicit", "ibid", "pronoun", "named", "allusion"] as const;
export type NeighbourKind = (typeof NEIGHBOUR_KINDS)[number];

export interface Neighbour {
  kind: NeighbourKind;
  key?: string;
  locator?: JsonObject;
  claim?: string;
  ambiguous?: boolean;
  candidates?: string[];
  antecedent?: string | null;
  match?: "exact" | "near";
}

export interface NeighbourHint extends Neighbour {
  kind: "ibid" | "pronoun";
}

export interface SupportContext {
  sentence: string;
  before: string;
  after: string;
  section: string[];
  neighbours: Neighbour[];
  ledger?: LedgerFacts | null;
  context_sha256: string;
}

export type ContextOmitted = "not_cited" | "sentence_too_long" | "bundle_too_large";

export const CONTEXT_BOUNDS = {
  sentence: 600,
  side: 400,
  perSide: 2,
  headings: 4,
  headingTitle: 120,
  neighbourField: 120,
  bundleCodePoints: 3000,
  bundleBytes: 12000,
  ledgerFindings: 8,
} as const;

const codePoints = (text: string): number => [...text].length;

const truncate = (text: string, limit: number): string => (codePoints(text) <= limit ? text : [...text].slice(0, limit).join(""));

function sizeOf(fields: Omit<SupportContext, "context_sha256">): { codePoints: number; bytes: number } {
  const json = canonical(fields);
  return { codePoints: codePoints(json), bytes: new TextEncoder().encode(json).length };
}

const withinBounds = ({ codePoints: cps, bytes }: { codePoints: number; bytes: number }): boolean =>
  cps <= CONTEXT_BOUNDS.bundleCodePoints && bytes <= CONTEXT_BOUNDS.bundleBytes;

const digestOf = (fields: ContextFields): string => {
  const { ledger: _ledger, ...rest } = fields;
  return sha256(canonical(rest));
};

export function sideSentences(nearestFirst: Sentence[]): Sentence[] {
  const kept: Sentence[] = [];
  let length = 0;
  for (const sentence of nearestFirst.slice(0, CONTEXT_BOUNDS.perSide)) {
    const text = quotedText(sentence.text);
    if (text === "") continue;
    const needed = kept.length === 0 ? codePoints(text) : length + 1 + codePoints(text);
    if (needed > CONTEXT_BOUNDS.side) break;
    kept.push(sentence);
    length = needed;
  }
  return kept;
}

function headingChain(chapterBlocks: { kind: string; level?: number; text: string }[], before: number): string[] {
  const titles = new Map<number, string>();
  for (let i = 0; i < before && i < chapterBlocks.length; i++) {
    const block = chapterBlocks[i]!;
    if (block.kind !== "heading" || block.level === undefined) continue;
    titles.set(block.level, truncate(quotedText(block.text), CONTEXT_BOUNDS.headingTitle));
    for (const level of [...titles.keys()]) if (level > block.level!) titles.delete(level);
  }
  return [...titles.entries()].sort((a, b) => a[0] - b[0]).map(([, title]) => title).slice(-CONTEXT_BOUNDS.headings);
}

const NEIGHBOUR_MAX = 4;

const WORD_TOKENS = /[\p{L}\p{N}'’\-]+/gu;
const POSSESSIVE = /(?<=.)['’]s$|(?<=s)['’]$/u;

const capitalised = (word: string): boolean => /^\p{Lu}/u.test(word);

const lettersOf = (folded: string): number => (folded.match(/\p{L}/gu) ?? []).length;

interface Token {
  word: string;
  start: number;
}

function tokens(text: string): Token[] {
  return [...text.matchAll(WORD_TOKENS)].map((m) => ({ word: m[0].replace(POSSESSIVE, ""), start: m.index }));
}

function listedNames(corpus: Corpus): Map<string, LoadedFile[]> {
  const byName = new Map<string, LoadedFile[]>();
  const add = (name: string, s: LoadedFile): void => {
    const folded = foldName(name);
    if (lettersOf(folded) < 3) return;
    const held = byName.get(folded) ?? [];
    if (!held.includes(s)) held.push(s);
    byName.set(folded, held);
  };
  for (const s of active(corpus, "source")) {
    const data = s.data!;
    for (const c of Array.isArray(data.contributions) ? data.contributions : []) {
      if (!isObject(c) || !isObject(c.as_printed)) continue;
      const family = c.as_printed.family;
      if (typeof family === "string" && family !== "") add(family, s);
    }
    for (const key of citationKeys(data)) add(key, s);
  }
  return byName;
}

function sentencePlaces(chapter: Chapter, sentence: Sentence): Map<Citation, number> {
  const block = chapter.blocks[sentence.block];
  const wrote = new Map<Citation, number>();
  for (const event of block?.inline ?? []) {
    if (event.type !== "citations") continue;
    for (const n of event.citations) {
      const cite = chapter.citations[n];
      if (cite !== undefined) wrote.set(cite, event.offset);
    }
  }
  const stops = sentence.citations.flatMap((cite) => {
    const at = wrote.get(cite);
    return at === undefined ? [] : [[cite, at] as const];
  }).sort((a, b) => a[1] - b[1]);
  const places = new Map<Citation, number>();
  if (stops.length === 0 || block === undefined) return places;
  let raw = Math.max(sentence.start, 0);
  let norm = 0;
  let pending = false;
  let started = false;
  for (const [cite, stop] of stops) {
    while (raw < stop && raw < sentence.end && raw < block.text.length) {
      const c = block.text[raw]!;
      raw += 1;
      if (/\s/u.test(c)) { pending = true; continue; }
      if (pending && started) norm += 1;
      pending = false;
      norm += 1;
      started = true;
    }
    places.set(cite, norm);
  }
  return places;
}

function detectNeighbours(corpus: Corpus, chapter: Chapter, use: Use, shownBefore: Sentence[], held: Sentence, shownAfter: Sentence[], heldAt: number): Neighbour[] {
  const byKey = sourcesByKey(corpus);
  const names = listedNames(corpus);
  const pos = /, line (\d+), column (\d+)$/.exec(use.where.find((ev) => ev.name === "manuscript_position")?.value ?? "");
  const isPrepared = (cite: Citation): boolean => cite.key === use.key
    && (cite.locator?.value ?? "") === (use.locator?.value ?? "")
    && cite.sentence === heldAt
    && (pos === null || (cite.line === Number(pos[1]) && cite.column === Number(pos[2])));
  const scan: { sentence: Sentence; distance: number }[] = [
    ...shownBefore.map((sentence, i) => ({ sentence, distance: i + 1 })),
    { sentence: held, distance: 0 },
    ...shownAfter.map((sentence, i) => ({ sentence, distance: i + 1 })),
  ];
  const found: { neighbour: Neighbour; family?: string; distance: number; order: number; at: number }[] = [];
  for (const { sentence, distance } of scan) {
    const along = (line: number, column: number): number =>
      line === sentence.line ? column - sentence.column : (line - sentence.line) * 100_000 + column;
    const places = sentencePlaces(chapter, sentence);
    const namedHere = new Set<string>();
    for (const cite of sentence.citations) {
      if (cite.key === "?") continue;
      for (const s of byKey.get(cite.key) ?? []) namedHere.add(idOf(s)!);
      if (isPrepared(cite)) continue;
      const claim = chapter.claims.find((span) => span.citations.includes(cite))?.ids[0];
      const field = (text: string): string => truncate(quotedText(text), CONTEXT_BOUNDS.neighbourField);
      found.push({
        neighbour: {
          kind: "explicit", key: field(cite.key),
          ...(cite.locator ? { locator: { label: field(cite.locator.label), value: field(cite.locator.value) } } : {}),
          ...(claim === undefined ? {} : { claim }),
        },
        distance, order: sentence.start, at: places.get(cite) ?? along(cite.line, cite.column),
      });
    }
    const words = tokens(sentence.text);
    for (const [tokenIndex, tok] of words.entries()) {
      if (!capitalised(tok.word)) continue;
      const folded = foldName(tok.word);
      if (lettersOf(folded) < 3) continue;
      const sources = names.get(folded);
      if (!sources) continue;
      if (tokenIndex === 0 && !isAttributionVerb(foldName(words[1]?.word ?? ""))) continue;
      if (sources.some((s) => namedHere.has(idOf(s)!))) continue;
      const key = sources.length === 1 ? citationKeys(sources[0]!.data!)[0] : undefined;
      found.push({ neighbour: { kind: "named", ...(key === undefined ? {} : { key }) }, family: folded, distance, order: sentence.start, at: tok.start });
    }
  }
  const sorted = found.sort((a, b) => a.distance - b.distance || a.order - b.order || a.at - b.at);
  const kept: Neighbour[] = [];
  const seenFamilies = new Set<string>();
  for (const entry of sorted) {
    if (entry.family !== undefined) {
      if (seenFamilies.has(entry.family)) continue;
      seenFamilies.add(entry.family);
    }
    if (kept.length >= NEIGHBOUR_MAX) break;
    kept.push(entry.neighbour);
  }
  return kept;
}

function withHints(detected: Neighbour[], hints: readonly NeighbourHint[]): Neighbour[] {
  const kept = [...detected];
  for (const hint of hints) {
    if (kept.length >= NEIGHBOUR_MAX) break;
    if (kept.some((n) => n.kind === hint.kind && n.key === hint.key)) continue;
    kept.push(hint);
  }
  return kept;
}

export interface PreparedContext {
  context: SupportContext | null;
  context_omitted?: ContextOmitted;
}

export type ContextFields = Omit<SupportContext, "context_sha256">;

export function fit(fields: ContextFields): { context: ContextFields | null; context_omitted?: "bundle_too_large" } {
  let current: ContextFields = { ...fields, section: [...fields.section], neighbours: [...fields.neighbours] };
  const steps: ((f: ContextFields) => void)[] = [
    (f) => { f.section = []; },
    (f) => { f.after = ""; },
    (f) => { f.before = ""; },
    (f) => { f.neighbours = f.neighbours.slice(0, 2); },
  ];
  for (const step of steps) {
    if (withinBounds(sizeOf(current))) break;
    step(current);
  }
  return withinBounds(sizeOf(current)) ? { context: current } : { context: null, context_omitted: "bundle_too_large" };
}

export function prepareContext(corpus: Corpus, claim: string, hints: readonly NeighbourHint[] = []): PreparedContext {
  const uses = cited(corpus).uses.filter((use) => use.claims.includes(claim));
  const use = uses.find((candidate) => candidate.sentence !== undefined && quotedText(candidate.sentence.text).trim() !== "");
  if (!use?.sentence) {
    const allusion = findAllusion(corpus, claim);
    if (!allusion) return { context: null, context_omitted: "not_cited" };
    if (codePoints(allusion.text) > CONTEXT_BOUNDS.sentence) return { context: null, context_omitted: "sentence_too_long" };
    const fitted = fit({ sentence: allusion.text, before: "", after: "", section: [], neighbours: [{ kind: "allusion", match: allusion.match }] });
    if (!fitted.context) return { context: null, context_omitted: "bundle_too_large" };
    return { context: { ...fitted.context, context_sha256: digestOf(fitted.context) } };
  }
  const sentence = quotedText(use.sentence.text);
  if (codePoints(sentence) > CONTEXT_BOUNDS.sentence) return { context: null, context_omitted: "sentence_too_long" };

  let before = "";
  let after = "";
  let section: string[] = [];
  let neighbours: Neighbour[] = [];
  if (use.written) {
    const chapter = manuscriptOf(corpus).chapters.find((one) => one.path === use.path);
    const carried = use.sentenceAt === undefined ? undefined : chapter?.sentences[use.sentenceAt];
    const at = carried && carried.sha256 === use.sentence!.sha256 ? use.sentenceAt!
      : chapter?.sentences.findIndex((one) => one.sha256 === use.sentence!.sha256 || one.text === use.sentence!.text) ?? -1;
    if (chapter && at >= 0) {
      const held = chapter.sentences[at]!;
      const nearby = chapter.sentences.filter((one) => one.block === held.block && one.text !== "").sort((a, b) => a.start - b.start);
      const place = nearby.indexOf(held);
      if (place >= 0) {
        const shownBefore = sideSentences(nearby.slice(Math.max(0, place - CONTEXT_BOUNDS.perSide), place).reverse());
        const shownAfter = sideSentences(nearby.slice(place + 1, place + 1 + CONTEXT_BOUNDS.perSide));
        before = [...shownBefore].reverse().map((one) => quotedText(one.text)).join(" ");
        after = shownAfter.map((one) => quotedText(one.text)).join(" ");
        neighbours = detectNeighbours(corpus, chapter, use, shownBefore, held, shownAfter, chapter.sentences.indexOf(held));
      }
      section = headingChain(chapter.blocks, held.block);
    }
  }
  neighbours = withHints(neighbours, hints);

  const facts = ledgerFactsForUse(corpus, use, "support-context");
  const ledger = facts === null ? null : { ...facts, findings: facts.findings.slice(0, CONTEXT_BOUNDS.ledgerFindings) };
  const fitted = fit({ sentence, before, after, section, neighbours, ledger });
  if (!fitted.context) return { context: null, context_omitted: "bundle_too_large" };

  return { context: { ...fitted.context, context_sha256: digestOf(fitted.context) } };
}

export function escapeFenceRuns(text: string, fenceChar = "`"): string {
  const escaped = fenceChar.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return text.replace(new RegExp(`${escaped}+`, "gu"), (run) => `\\${run}`);
}