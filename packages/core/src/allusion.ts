// The allusion matcher of SD-016 slice 4 (section 2 rule 8): how a bare sentence that alludes to a claim's
// wording is found, and the quoted-text normalisation every context field rides through (`quotedText` with its
// `CONTROLS` regex). It stands on its own so a check registered in `run.ts` can import it without pulling in
// `support-context.ts`, which imports `ledger.ts`, which imports `run.ts` (SD-016 section 6, slice 4a2): this
// module imports neither of those two, only the record and manuscript readers it needs. Behaviour is unchanged
// from where the matcher lived: `support-context.ts` imports it from here and re-exports `quotedText`, so the
// public core export and intake's `context-hints` import stay as they were.
import { type Corpus, idOf, isObject } from "@stemma/records";
import { manuscriptOf } from "./manuscript-reader.ts";
import { activeRecords } from "./corpus-index.ts";
import { sentenceLoci } from "./sentence-loci.ts";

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

/** The words of one text as SD-016 section 3 reads them for an allusion: quoted text first, then lowercase,
 * NFC already folded by `quotedText`, punctuation and symbols stripped to spaces, white space collapsed. */
const wordsOf = (text: string): string[] =>
  quotedText(text).toLowerCase().replace(/[\p{P}\p{S}]/gu, " ").split(/\s+/u).filter((word) => word !== "");

/** One allusive sentence found for a claim (SD-016 section 2 rule 8, slice 4): its words as quoted, and how they matched. */
interface Allusion {
  text: string;
  locus: string;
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
export function findAllusion(corpus: Corpus, claim: string): Allusion | undefined {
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
      best = { text: held, locus: sentenceLoci(chapter)[index]!, match };
    });
  }
  return best;
}
