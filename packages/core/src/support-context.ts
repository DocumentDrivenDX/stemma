// The context bundle a support judge sees around its citation (SD-016 slice 1):
// the manuscript sentence holding the citation, up to two whole sentences on
// each side within the same paragraph, the heading chain of the enclosing
// section, and the neighbours list its shape fixes. Manuscript text and heading
// titles are data, not instructions: they travel as JSON strings only, with
// control characters stripped (CONTRACT-002 H; SD-016 section 2 rule 3). A
// verdict comes only from the passage text; this context decides which claim and
// which reference is being judged. Slice 3b detects the `explicit` and `named` neighbours;
// the rest of the kind enum stays fixed now, and its kinds arrive as hints.
// Slice 2 adds the ledger fields: the row's status, its open findings as codes and ids only, and the place
// result (SD-016 section 2), attached from `ledger.ts`. No extract, no foreign passage id, no free text.
// Slice 3b fills the `explicit` and `named` neighbours from the manuscript sentences and the source
// records alone (SD-016 section 3); core still never imports intake, and the remaining kinds arrive as hints.
// Slice 4 implements rule 8 (SD-016 section 2): a pair cited nowhere shows its judge the one bare sentence that
// alludes to the claim instead of `not_cited`, and an `allusion` neighbour carries how the wording matched.
import { canonical, citationKeys, idOf, isObject, type Corpus, type JsonObject, type LoadedFile, sha256 } from "@stemma/records";
import { type Chapter, type Citation, type Sentence } from "@stemma/manuscript";
import { cited, manuscriptOf, type Use } from "./checks/cited.ts";
import { active, sourcesByKey } from "./checks/bibliography.ts";
import { foldName } from "./checks/metadata.ts";
import { activeRecords } from "./corpus-index.ts";
import { isAttributionVerb } from "./attribution-verbs.ts";
import { ledgerFactsForUse, type LedgerFacts } from "./ledger.ts";

/** The closed enum of neighbour kinds (SD-016 section 2, section 3). Fixed in slice 1; detection comes later. */
export const NEIGHBOUR_KINDS = ["explicit", "ibid", "pronoun", "named", "allusion"] as const;
export type NeighbourKind = (typeof NEIGHBOUR_KINDS)[number];

/** One other reference in `before`, `sentence` or `after`, nearest first. */
export interface Neighbour {
  kind: NeighbourKind;
  /** The citation key, where one is known. */
  key?: string;
  locator?: JsonObject;
  /** The claim ID this neighbour points at, where one is known. */
  claim?: string;
  /** An `ibid` whose referent cannot be told apart stands `ambiguous`, and `candidates` lists every eligible
   * predecessor source, nearest first (SD-016 section 3). */
  ambiguous?: boolean;
  /** The candidate keys of an ambiguous `ibid`, nearest first. */
  candidates?: string[];
  /** What a `pronoun` attribution points at; `null` when no antecedent could be recovered (SD-016 section 3). */
  antecedent?: string | null;
  /** How an `allusion` matches the claim's wording (SD-016 section 3, slice 4): `exact` when the two are equal after
   * normalization, `near` when both hold at least 6 words and their word sets reach Jaccard 0.8. Set only on an
   * `allusion`, and only when rule 8 gives the allusive sentence as the context. */
  match?: "exact" | "near";
}

/** One neighbour intake classified and handed to core instead of core detecting it itself (SD-016 section 3):
 * an `ibid`, resolved or ambiguous, and a `pronoun` attribution with no recoverable antecedent. Core never
 * imports or runs intake: `prepareContext` takes an optional list of these hints (default none) and folds each
 * into the bundle's neighbours, so with none given the `ibid` and `pronoun` kinds are simply absent. Slices 3d
 * and 3e fill the list; slice 3c builds the plumbing around it. */
export interface NeighbourHint extends Neighbour {
  kind: "ibid" | "pronoun";
}

/** The surrounding context of one citation (SD-016 section 2). Every text field is quoted author text. */
export interface SupportContext {
  /** The manuscript sentence holding the citation, as read now, at most 600 code points. */
  sentence: string;
  /** Up to 2 whole sentences before it, same paragraph only, cut at a sentence edge, at most 400 code points. */
  before: string;
  /** Up to 2 whole sentences after it, as `before`. */
  after: string;
  /** The heading chain of the enclosing section, titles only, at most 4 headings of 120 code points each. */
  section: string[];
  /** Other references in `before`, `sentence` or `after`, nearest first, at most 4. Slice 3b fills `explicit` and `named`; the other kinds arrive as hints (slice 3c), except `allusion`, which rule 8 detects for a claim cited nowhere (slice 4). */
  neighbours: Neighbour[];
  /** What the ledger knows about this citation when it was prepared (SD-016 slice 2): status, open finding
   * codes and ids, and the place result. Codes and ids only, capped at `CONTEXT_BOUNDS.ledgerFindings`, so no
   * extract, no foreign passage id and no restricted value rides along (rule 4). Null only when the corpus
   * holds no ledger row for the citation. */
  ledger?: LedgerFacts | null;
  /** Digest of the canonical JSON of the fields above but `ledger`, to catch a `prepare` -> `record` race
   * (FR-54; SD-016 section 2 rule 5). The ledger stays out of it (the review of 1d9968aa): recording mutates the
   * ledger, so a bundle prepared before an earlier recording must still record even though its words never moved. */
  context_sha256: string;
}

/** Why `prepare` gave no context (SD-016 section 2 rules 2 and 8). */
export type ContextOmitted = "not_cited" | "sentence_too_long" | "bundle_too_large";

/**
 * The bounds of section 2, a constant tied to prompt version 2 (slice 5b adds
 * `skills/stemma/prompts/support/2.md`). "Characters" means Unicode code points
 * after NFC. The two bundle caps measure the pretty-printed canonical JSON of
 * the fields, `context_sha256` excluded.
 */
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

/**
 * Control characters, kept out of every text field: \t and \n aside, nothing below U+0020 and nothing in U+007F-U+009F.
 * It also strips the line separators U+2028 and U+2029, the bidi overrides U+202A-U+202E and isolates U+2066-U+2069,
 * and the zero-width characters U+200B and U+2060, which would otherwise ride along invisible. U+200C (ZWNJ) and
 * U+200D (ZWJ) are kept: they are meaningful in Persian, Indic scripts and emoji sequences.
 */
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069]/gu;

/**
 * Quoted author text as the bundle holds it: \r\n and \r become \n first, so the text shown and the text hashed
 * agree; then control characters go; then NFC, so a combining mark joins what is left of the word even if a
 * control character stood between them ("e", BEL, combining acute becomes "é").
 */
export const quotedText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(CONTROLS, "").normalize("NFC");

const codePoints = (text: string): number => [...text].length;

/** Truncates to whole code points, for a heading title, which is not a sentence and may be cut. */
const truncate = (text: string, limit: number): string => (codePoints(text) <= limit ? text : [...text].slice(0, limit).join(""));

/** What the bundle measures against its caps: the canonical JSON of the fields, in code points and UTF-8 bytes. */
function sizeOf(fields: Omit<SupportContext, "context_sha256">): { codePoints: number; bytes: number } {
  const json = canonical(fields);
  return { codePoints: codePoints(json), bytes: new TextEncoder().encode(json).length };
}

const withinBounds = ({ codePoints: cps, bytes }: { codePoints: number; bytes: number }): boolean =>
  cps <= CONTEXT_BOUNDS.bundleCodePoints && bytes <= CONTEXT_BOUNDS.bundleBytes;

/** The bundle's digest: the canonical JSON of every field but `ledger` (the review of 1d9968aa). Recording
 * mutates the ledger, so a bundle prepared before an earlier recording must still record even though the words
 * around its citation never moved. The ledger facts ride inside the bundle and print; only the digest leaves
 * them out, and the record-time comparison in `support.ts` covers the words alone for the same reason. */
const digestOf = (fields: ContextFields): string => {
  const { ledger: _ledger, ...rest } = fields;
  return sha256(canonical(rest));
};

/** Keeps the nearest whole sentences of one side, up to the side cap, in the order given (nearest first):
 * never cuts one mid-way, drops the furthest when the cap bites. `before` and `after` join them with spaces
 * in reading order, and the neighbour scan walks exactly these sentences, so neighbours ride only on the
 * sentences the bundle shows. */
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

/** The heading chain of the block a sentence lies in: the innermost title of every level, outermost first. */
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

/** The neighbour cap of SD-016 section 2: at most 4, nearest first. */
const NEIGHBOUR_MAX = 4;

/** Word tokens for whole-word name matching, read as the intake matcher of slice 3a reads them. */
const WORD_TOKENS = /[\p{L}\p{N}'’\-]+/gu;
const POSSESSIVE = /(?<=.)['’]s$|(?<=s)['’]$/u;

/** Whether a word stands capitalized, as SD-016 section 3 asks of a family name (`Wood`, not `wood`). */
const capitalised = (word: string): boolean => /^\p{Lu}/u.test(word);

/** How many letters a folded form holds; a family of fewer than three letters is no attribution. */
const lettersOf = (folded: string): number => (folded.match(/\p{L}/gu) ?? []).length;

interface Token {
  word: string;
  start: number;
}

/** Every word token of `text`, with where each stands, possessives stripped as slice 3a strips them. */
function tokens(text: string): Token[] {
  return [...text.matchAll(WORD_TOKENS)].map((m) => ({ word: m[0].replace(POSSESSIVE, ""), start: m.index }));
}

/** Folded family names and citation keys of every source record in effect, to the sources they name (SD-016 section 3). */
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

/** Where each citation of one sentence stands within `sentence.text`: the block text offset its cluster wrote
 * at, counted through the same white-space collapse `normalizeSentence` applies to the sentence's slice, so a
 * bracket compares as a character of the text the named tokens read. Citations the block holds no event for,
 * like a citation-only note's carried at its marker, come back absent and the caller falls back to line and
 * column. */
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
  // Walk the sentence's slice of the block text and stamp each citation with the count of normalized
  // characters before it: a white-space run collapses into one space once something was emitted, and a run
  // at the front drops, as `normalizeSentence` trims.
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

/**
 * The `explicit` and `named` neighbours of one citation (SD-016 section 3, slice 3b), from the manuscript
 * sentences and the source records only: the other keyed citations of the shown sentences — the held sentence
 * and the sentences the sides display, never the rest of the block — keys resolved by `sourcesByKey()`; and
 * the capitalized family names of source records used as attribution with no bracket, under the same
 * capitalization rule and the same verb list (the shared `attribution-verbs.ts`, which intake's matcher of
 * slice 3a imports) as that matcher. Unbound (`?`) citations are ibid and pronoun territory and arrive as
 * hints in slice 3c. Ordered nearest sentence first, then position, then id (section 2 rules 2 and 6). A
 * family mentioned in several shown sentences rides once, at its nearest mention: the sort puts the nearest
 * stand first and the dedupe keeps the first stand of each family. Capped at `NEIGHBOUR_MAX`.
 */
function detectNeighbours(corpus: Corpus, chapter: Chapter, use: Use, shownBefore: Sentence[], held: Sentence, shownAfter: Sentence[], heldAt: number): Neighbour[] {
  const byKey = sourcesByKey(corpus);
  const names = listedNames(corpus);
  // The citation being prepared is identified by its manuscript position, so a twin occurrence of the same
  // key and locator in the held sentence stands as a neighbour while this very one does not.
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
    // The tie-break reads both kinds at one unit — characters of the sentence text, the frame the named
    // tokens stand in (the review of 1d9968aa: `ordinal` counted equal occurrences, not place, so an explicit
    // neighbour always stood ahead of a bare name written before it in the same sentence). Each citation
    // takes the offset its cluster wrote at in the block text, walked through the same white-space collapse
    // `normalizeSentence` applies, so a bracket and a bare name compare as characters of one text and a
    // wrapped paragraph keeps reading order (the review of 7bc4deff: whole-line strides put a bracket on a
    // later line behind names written after it). Citations the block holds no event for fall back to line
    // and column, assuming no source line reaches 100,000 characters.
    const along = (line: number, column: number): number =>
      line === sentence.line ? column - sentence.column : (line - sentence.line) * 100_000 + column;
    const places = sentencePlaces(chapter, sentence);
    // The keyed citations of this sentence and the sources they name, for the named rule below.
    const namedHere = new Set<string>();
    for (const cite of sentence.citations) {
      if (cite.key === "?") continue;
      for (const s of byKey.get(cite.key) ?? []) namedHere.add(idOf(s)!);
      if (isPrepared(cite)) continue;
      const claim = chapter.claims.find((span) => span.citations.includes(cite))?.ids[0];
      // A key and a locator ride into the bundle as text a model reads, so they pass through `quotedText` like
      // every other author field, cut to `neighbourField` code points (the review of 1d9968aa: control and bidi
      // characters must not reach a prompt from a citation record). Truncation keeps the bundle small enough that
      // the fit check still passes, so a wild locator degrades instead of costing the context.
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
      // As in slice 3a: the sentence's first word attributes only behind an attribution verb.
      if (tokenIndex === 0 && !isAttributionVerb(foldName(words[1]?.word ?? ""))) continue;
      // A keyed citation in the sentence already naming the source drops the bare name.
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

/** Folds the hints into the detected neighbours (SD-016 section 3, slice 3c): each hint joins the list as its
 * own entry behind the detected ones, which carry positions, and a hint repeating a kept neighbour of the same
 * kind and key drops out. Core classifies nothing here; the list stays capped at `NEIGHBOUR_MAX`, nearest first. */
function withHints(detected: Neighbour[], hints: readonly NeighbourHint[]): Neighbour[] {
  const kept = [...detected];
  for (const hint of hints) {
    if (kept.length >= NEIGHBOUR_MAX) break;
    if (kept.some((n) => n.kind === hint.kind && n.key === hint.key)) continue;
    kept.push(hint);
  }
  return kept;
}

/** The words of one text as SD-016 section 3 reads them for an allusion: quoted text first, then lowercase,
 * NFC already folded by `quotedText`, punctuation and symbols stripped to spaces, white space collapsed. */
const wordsOf = (text: string): string[] =>
  quotedText(text).toLowerCase().replace(/[\p{P}\p{S}]/gu, " ").split(/\s+/u).filter((word) => word !== "");

/** One allusive sentence found for a claim (SD-016 section 2 rule 8, slice 4): its words as quoted, and how they matched. */
interface Allusion {
  text: string;
  match: "exact" | "near";
}

/** How one candidate sentence matches the claim's wording: `exact` when equal after normalization, `near` when both
 * hold at least 6 words and their word sets reach Jaccard 0.8 (compared as fifths, so no float decides), null below. */
function allusionMatch(wanted: string[], got: string[]): "exact" | "near" | null {
  if (got.length === wanted.length && got.every((word, i) => word === wanted[i])) return "exact";
  if (wanted.length < 6 || got.length < 6) return null;
  const kept = new Set(wanted);
  const seen = new Set<string>();
  let shared = 0;
  for (const word of got) if (kept.has(word) && !seen.has(word)) { seen.add(word); shared++; }
  // Repeated words count once on each side: the union is set sizes, not list lengths, so a claim or a sentence
  // that repeats a word ("the tide rose and the water rose over the weir") is not scored under its true Jaccard
  // and missed (the review of 1d9968aa).
  const union = kept.size + new Set(got).size - shared;
  return shared * 5 >= union * 4 ? "near" : null;
}

/**
 * The nearest bare sentence that alludes to the claim (SD-016 section 2 rule 8, slice 4), from the manuscript
 * sentences alone: a sentence stands bare when it holds no citation and is not one of the claim's own marked
 * spans, which carry the claim's markup rather than allude to it. The claim's wording comes from its record.
 * Reading order decides ties: chapters in file order, sentences in position. No match gives undefined.
 */
function findAllusion(corpus: Corpus, claim: string): Allusion | undefined {
  const record = activeRecords(corpus, "claim").find((file) => idOf(file) === claim);
  const text = record !== undefined && isObject(record.data) && typeof record.data.text === "string" ? record.data.text : "";
  if (text.trim() === "") return undefined;
  const wanted = wordsOf(text);
  if (wanted.length === 0) return undefined;
  let best: Allusion | undefined;
  let bestRank = 2; // exact beats near; nothing beats exact
  for (const chapter of manuscriptOf(corpus).chapters) {
    const own = new Set<number>();
    for (const span of chapter.claims) if (span.ids.includes(claim)) for (const index of span.sentences) own.add(index);
    chapter.sentences.forEach((sentence, index) => {
      if (own.has(index) || sentence.citations.length > 0) return;
      const held = quotedText(sentence.text);
      if (held.trim() === "") return;
      const match = allusionMatch(wanted, wordsOf(sentence.text));
      if (match === null) return;
      const rank = match === "exact" ? 0 : 1;
      if (rank >= bestRank) return;
      bestRank = rank;
      best = { text: held, match };
    });
  }
  return best;
}

/** The result of one preparation: a context, or none and the reason. */
export interface PreparedContext {
  context: SupportContext | null;
  /** Why there is no context, when there is none (SD-016 section 2 rules 2 and 8). */
  context_omitted?: ContextOmitted;
}

/** The fields of a context, before its digest. What `fit` takes and gives. */
export type ContextFields = Omit<SupportContext, "context_sha256">;

/**
 * Degrades `fields`, never fails (SD-016 section 2 rule 2): while the bundle is over its caps it drops
 * `section`, then `after`, then `before`, then neighbours beyond the nearest 2, stopping at the first step
 * that leaves it within both caps. It hands back the degraded fields, or null when even the last step leaves
 * them over, which `prepareContext` reports as `bundle_too_large`.
 */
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

/**
 * The context for one claim's citation, from the records and manuscript as they
 * are. It degrades, never fails: over a cap it drops `section`, then `after`,
 * then `before`, then neighbours beyond the nearest 2, and gives up with
 * `bundle_too_large` only if what remains still exceeds the caps. A sentence
 * over 600 code points gives `sentence_too_long`; a pair cited nowhere gives
 * `not_cited`, unless a bare sentence alludes to the claim's wording, which then
 * becomes the context with the allusion as its one neighbour (rule 8, slice 4).
 * The ledger fields ride along as codes and ids only (slice 2).
 * `hints` are the neighbour hints intake classifies and hands over (SD-016 section 3, slice 3c); core runs no
 * classifier itself, and with none given the `ibid` and `pronoun` kinds are absent. Same inputs, same bytes.
 */
export function prepareContext(corpus: Corpus, claim: string, hints: readonly NeighbourHint[] = []): PreparedContext {
  const uses = cited(corpus).uses.filter((use) => use.claims.includes(claim));
  const use = uses.find((candidate) => candidate.sentence !== undefined && quotedText(candidate.sentence.text).trim() !== "");
  if (!use?.sentence) {
    // Rule 8 (SD-016 section 2, slice 4): a pair cited nowhere still shows its judge the one bare sentence that
    // alludes to the claim's wording — the allusive sentence as `sentence`, the allusion as its one neighbour,
    // no sides and no heading chain, and no ledger row because no citation holds one. This is what lets
    // paraphrase-05b's claim, standing bare in its chapter, reach its judge with its allusion.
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
    // The citation carries the index of its sentence in the chapter, so a sentence repeated under another
    // heading is found at the occurrence this citation marks; the digest-or-text search is the fallback.
    const carried = use.sentenceAt === undefined ? undefined : chapter?.sentences[use.sentenceAt];
    const at = carried && carried.sha256 === use.sentence!.sha256 ? use.sentenceAt!
      : chapter?.sentences.findIndex((one) => one.sha256 === use.sentence!.sha256 || one.text === use.sentence!.text) ?? -1;
    if (chapter && at >= 0) {
      const held = chapter.sentences[at]!;
      const nearby = chapter.sentences.filter((one) => one.block === held.block && one.text !== "").sort((a, b) => a.start - b.start);
      const place = nearby.indexOf(held);
      if (place >= 0) {
        // The sides hold whole sentences nearest first, cut at a sentence edge and at the side cap (section 2).
        const shownBefore = sideSentences(nearby.slice(Math.max(0, place - CONTEXT_BOUNDS.perSide), place).reverse());
        const shownAfter = sideSentences(nearby.slice(place + 1, place + 1 + CONTEXT_BOUNDS.perSide));
        // `before` reads outward from the claim in reading order; the scan walks both sides nearest first.
        before = [...shownBefore].reverse().map((one) => quotedText(one.text)).join(" ");
        after = shownAfter.map((one) => quotedText(one.text)).join(" ");
        // Slice 3b: the explicit and named neighbours of this citation, from the manuscript and the records alone.
        // They scan only these shown sentences, never the rest of the block (section 2: neighbours live in
        // `before`, `sentence` or `after`).
        neighbours = detectNeighbours(corpus, chapter, use, shownBefore, held, shownAfter, chapter.sentences.indexOf(held));
      }
      section = headingChain(chapter.blocks, held.block);
    }
  }
  // Slice 3c: the hints intake hands over (`ibid` and `pronoun`) fold in behind the detected neighbours, each
  // riding into the bundle as its own entry; with none given those two kinds are absent (SD-016 section 3).
  neighbours = withHints(neighbours, hints);

  // Degrading, not failing (SD-016 section 2 rule 2): `fit` drops in this order while the bundle is over its caps.
  // Slice 2: the ledger's own view of this citation rides along as codes and ids only, capped at
  // CONTEXT_BOUNDS.ledgerFindings (SD-016 section 2 rule 4). The version labels the report only; the facts
  // do not depend on it. No restricted store travels here, and none would change anything: the facts are a
  // row's status, finding codes and place result, all structural strings the withheld values of a store never
  // touch, so no restricted value can ride along with or without one (rule 4).
  const facts = ledgerFactsForUse(corpus, use, "support-context");
  const ledger = facts === null ? null : { ...facts, findings: facts.findings.slice(0, CONTEXT_BOUNDS.ledgerFindings) };
  const fitted = fit({ sentence, before, after, section, neighbours, ledger });
  if (!fitted.context) return { context: null, context_omitted: "bundle_too_large" };

  // The digest covers every field but the ledger (`digestOf`), so a changed ledger row leaves it standing.
  return { context: { ...fitted.context, context_sha256: digestOf(fitted.context) } };
}

/**
 * Renders quoted author text inside a markdown fence the text cannot close:
 * every run of the fence character is escaped, so no line of the text stands as
 * a closing fence (SD-016 section 2 rule 3). The prompt of slice 5b uses it.
 */
export function escapeFenceRuns(text: string, fenceChar = "`"): string {
  const escaped = fenceChar.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return text.replace(new RegExp(`${escaped}+`, "gu"), (run) => `\\${run}`);
}