// quote.self (CONTRACT-002 C; SD-007 BR-718): words attributed to a source that
// are the words of a claim recorded as the book's own. Both are compared under
// `quote-fold/0`, so a pass says only that no such claim holds these words as
// they stand. It reads claim records, not what the source says: quote.present
// does that.
import { type Corpus, idOf, type LoadedFile } from "@stemma/records";
import { once } from "../corpus-index.ts";
import { result } from "../findings.ts";
import { findQuotation, fold, FOLD_WORDS, type Folded, foldQuotation, QUOTE_PROFILE } from "../matching/quote-fold.ts";
import type { Evidence, Result } from "../report.ts";
import { active } from "./bibliography.ts";
import { cited } from "./cited.ts";

const CHECK = "quote.self";

/** Shorter quotations give no result: a few shared words show nothing (BR-718). Words are counted between spaces. */
export const OWN_CLAIM_WORDS = 8;

const wordsIn = (text: string): number => text.split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** Whether a claim is the book's own argument. An unset `own` counts as own for the thesis only (CONTRACT-001 G). */
const isOwn = (claim: LoadedFile): boolean => claim.data!.own === true || (claim.data!.own === undefined && claim.data!.role === "thesis");

const ownClaims = (corpus: Corpus): { claim: LoadedFile; text: Folded }[] => once(corpus, "own claims, folded", () =>
  active(corpus, "claim").filter((claim) => isOwn(claim) && typeof claim.data!.text === "string")
    // The claim's own hyphens are never joined: its text is not a stored page with split lines.
    .map((claim) => ({ claim, text: fold(String(claim.data!.text), "quotation") })));

const unreadClaims = (corpus: Corpus): string[] => corpus.records
  .filter((f) => (f.state === "unreadable" || f.state === "version_unsupported") && f.path.startsWith("records/claims/"))
  .map((f) => f.path);

export function ownClaimResults(corpus: Corpus): Result[] {
  const own = ownClaims(corpus);
  const unread = unreadClaims(corpus);
  // With no claim of the book's own, there is nothing a quotation could repeat.
  if (own.length === 0 && unread.length === 0) return [];
  return cited(corpus).quoted.flatMap(({ use, text, locus }) => {
    if (use.key === "?" || wordsIn(foldQuotation(text).text) < OWN_CLAIM_WORDS) return [];
    const found = own.flatMap(({ claim, text: stored }) => {
      const match = findQuotation(stored, text);
      return match ? [{ claim, match }] : [];
    });
    const outcome = found.length > 0 ? "fail" : unread.length > 0 ? "unverifiable" : "pass";
    const source = use.matches.length === 1 ? idOf(use.matches[0]!) : undefined;
    const folds = [...new Set(found.flatMap((f) => f.match.folds))].sort();
    const evidence: Evidence[] = [
      ...use.where,
      ...(use.key === undefined ? [] : [{ name: "key", class: "metadata" as const, value: use.key }]),
      { name: "cited_text", class: "manuscript", value: text },
      { name: "profile", class: "metadata", value: QUOTE_PROFILE },
      ...(folds.length > 0 ? [{ name: "differences_allowed", class: "metadata" as const, value: folds.map((f) => FOLD_WORDS[f]).join("; ") }] : []),
      ...found.flatMap(({ claim }): Evidence[] => [
        { name: "own_claim", class: "location", value: `${idOf(claim) ?? claim.path} in ${claim.path}` },
        { name: "claim_text", class: "manuscript", value: String(claim.data!.text) },
      ]),
      ...(outcome === "unverifiable" ? unread.map((path): Evidence => ({ name: "cannot_be_read", class: "location", value: path })) : []),
    ];
    return [result({
      check: CHECK, outcome, ...(outcome === "pass" ? {} : { reason: outcome === "fail" ? "own_claim" : "record_unreadable" }),
      subject: use.subject, locus: `${locus}#own`, ...(source ? { source } : {}), evidence,
      ...(use.item ? { item: use.item } : {}), ...(use.sentence ? { sentence: use.sentence } : {}),
    })];
  });
}
