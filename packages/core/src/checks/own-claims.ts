import { type Corpus, idOf, type LoadedFile } from "@stemma/records";
import { doubleQuotes } from "@stemma/manuscript";
import { once } from "../corpus-index.ts";
import { result } from "../findings.ts";
import { findQuotation, fold, FOLD_WORDS, type Folded, type Found, foldQuotation, QUOTE_PROFILE } from "../matching/quote-fold.ts";
import type { Evidence, Result } from "../report.ts";
import { active } from "./bibliography.ts";
import { cited, type QuotedUse } from "./cited.ts";

const CHECK = "quote.self";

export const OWN_CLAIM_WORDS = 8;

const wordsIn = (text: string): number => text.split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

const isOwn = (claim: LoadedFile): boolean => claim.data!.own === true || (claim.data!.own === undefined && claim.data!.role === "thesis");

function ownWords(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const pair of doubleQuotes(text).pairs) {
    if (pair.start >= from) out.push(text.slice(from, pair.start));
    from = Math.max(from, pair.end);
  }
  out.push(text.slice(from));
  return out.filter((stretch) => stretch.trim() !== "");
}

const ownClaims = (corpus: Corpus): { claim: LoadedFile; stretches: Folded[] }[] => once(corpus, "own claims, folded", () =>
  active(corpus, "claim").filter((claim) => isOwn(claim) && typeof claim.data!.text === "string")
    .map((claim) => ({ claim, stretches: ownWords(String(claim.data!.text)).map((stretch) => fold(stretch, "quotation")) })));

const unreadClaims = (corpus: Corpus): string[] => corpus.records
  .filter((f) => (f.state === "unreadable" || f.state === "version_unsupported") && f.path.startsWith("records/claims/"))
  .map((f) => f.path);

const otherFirstCase = (quotation: string): string => quotation.replace(/\p{L}/u, (letter) => {
  const lower = letter.toLowerCase();
  return letter === lower ? letter.toUpperCase() : lower;
});

interface Sought { candidate: string; words: string; firstLetter: boolean }

function readingsOf(quotation: string): Sought[] {
  const other = otherFirstCase(quotation);
  return (other === quotation ? [quotation] : [quotation, other])
    .map((candidate) => ({ candidate, words: foldQuotation(candidate).text, firstLetter: candidate !== quotation }));
}

function held(stretches: Folded[], readings: Sought[]): { match: Found; firstLetter: boolean } | undefined {
  for (const { candidate, words, firstLetter } of readings) {
    for (const stretch of stretches) {
      const match = stretch.text.includes(words) ? findQuotation(stretch, candidate) : undefined;
      if (match) return { match, firstLetter };
    }
  }
  return undefined;
}

const compared = (corpus: Corpus): QuotedUse[] => cited(corpus).quoted
  .filter(({ use, text }) => use.key !== "?" && wordsIn(foldQuotation(text).text) >= OWN_CLAIM_WORDS);

export function ownClaimResults(corpus: Corpus): Result[] {
  const own = ownClaims(corpus);
  const unread = unreadClaims(corpus);
  if (own.length === 0 && unread.length === 0) return [];
  let uncompared = 0;
  const results = compared(corpus).flatMap(({ use, text, locus }) => {
    const readings = readingsOf(text);
    const found = own.flatMap(({ claim, stretches }) => {
      const at = held(stretches, readings);
      return at ? [{ claim, ...at }] : [];
    });
    if (found.length === 0 && unread.length > 0) {
      uncompared++;
      return [];
    }
    const outcome = found.length > 0 ? "fail" : "pass";
    const source = use.matches.length === 1 ? idOf(use.matches[0]!) : undefined;
    const allowed = [...new Set([
      ...found.flatMap((f) => f.match.folds).sort().map((f) => FOLD_WORDS[f]),
      ...(found.some((f) => f.firstLetter) ? ["the case of the first letter"] : []),
    ])];
    const evidence: Evidence[] = [
      ...use.where,
      ...(use.key === undefined ? [] : [{ name: "key", class: "metadata" as const, value: use.key }]),
      { name: "cited_text", class: "manuscript", value: text },
      { name: "profile", class: "metadata", value: QUOTE_PROFILE },
      ...(allowed.length > 0 ? [{ name: "differences_allowed", class: "metadata" as const, value: allowed.join("; ") }] : []),
      ...found.flatMap(({ claim }): Evidence[] => [
        { name: "own_claim", class: "location", value: `${idOf(claim) ?? claim.path} in ${claim.path}` },
        { name: "claim_text", class: "manuscript", value: String(claim.data!.text) },
      ]),
    ];
    return [result({
      check: CHECK, outcome, ...(outcome === "pass" ? {} : { reason: "own_claim" }),
      subject: use.subject, locus: `${locus}#own`, keyedFrom: [text], ...(source ? { source } : {}), evidence,
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}),
    })];
  });
  if (uncompared === 0) return results;
  return [...results, result({
    check: CHECK, outcome: "unverifiable", reason: "record_unreadable", subject: "project", locus: "unread claims",
    evidence: [
      ...unread.map((path): Evidence => ({ name: "cannot_be_read", class: "location", value: path })),
      { name: "quotations_not_fully_compared", class: "metadata", value: String(uncompared) },
    ],
  })];
}
