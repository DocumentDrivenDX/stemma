import { type Corpus, idOf, isObject } from "@stemma/records";
import { manuscriptOf } from "./manuscript-reader.ts";
import { activeRecords } from "./corpus-index.ts";
import { sentenceLoci } from "./sentence-loci.ts";

const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069]/gu;

export const quotedText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(CONTROLS, "").normalize("NFC");

const wordsOf = (text: string): string[] =>
  quotedText(text).toLowerCase().replace(/[\p{P}\p{S}]/gu, " ").split(/\s+/u).filter((word) => word !== "");

interface Allusion {
  text: string;
  locus: string;
  match: "exact" | "near";
}

function allusionMatch(wanted: string[], got: string[]): "exact" | "near" | null {
  if (got.length === wanted.length && got.every((word, i) => word === wanted[i])) return "exact";
  if (wanted.length < 6 || got.length < 6) return null;
  const kept = new Set(wanted);
  const seen = new Set<string>();
  let shared = 0;
  for (const word of got) if (kept.has(word) && !seen.has(word)) { seen.add(word); shared++; }
  const union = kept.size + new Set(got).size - shared;
  return shared * 5 >= union * 4 ? "near" : null;
}

export function findAllusion(corpus: Corpus, claim: string): Allusion | undefined {
  const record = activeRecords(corpus, "claim").find((file) => idOf(file) === claim);
  const text = record !== undefined && isObject(record.data) && typeof record.data.text === "string" ? record.data.text : "";
  if (text.trim() === "") return undefined;
  const wanted = wordsOf(text);
  if (wanted.length === 0) return undefined;
  let best: Allusion | undefined;
  let bestRank = 2;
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
