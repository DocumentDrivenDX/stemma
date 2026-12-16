// claim.inactive, cite.unlinked and draft.marked (CONTRACT-002 C; CONTRACT-006
// C and D): which citations are linked to claims, and what the claim spans and
// needs-a-source marks of a manuscript show. None reads what a sentence says.
// Without a manuscript, only cite.unlinked has something to read: the records.
import { type Corpus, idOf, isObject, isRetired, type LoadedFile, sha256 } from "@stemma/records";
import type { Chapter, Position } from "@stemma/manuscript";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { active, hasManuscript } from "./bibliography.ts";
import { cited, manuscriptOf, positionOf } from "./cited.ts";
import { itemOf } from "./records.ts";

const chaptersOf = (corpus: Corpus): Chapter[] => (hasManuscript(corpus) ? manuscriptOf(corpus).chapters : []);

/**
 * A marked passage's own place: its words, and its position among equal ones in
 * its chapter, so that edits elsewhere keep it and changed words do not.
 */
function placed<T extends Position & { text: string }>(chapter: Chapter, marks: T[], name: string): { mark: T; locus: string }[] {
  const seen = new Map<string, number>();
  return marks.map((mark) => {
    const digest = sha256(mark.text);
    const n = seen.get(digest) ?? 0;
    seen.set(digest, n + 1);
    return { mark, locus: `${chapter.id}#${name}#${digest}#${n}` };
  });
}

/** The sentence a mark begins in, which a note on its finding binds to. */
function sentenceOf(chapter: Chapter, index: number | undefined): { text: string; sha256: string } | undefined {
  const sentence = index === undefined ? undefined : chapter.sentences[index];
  return sentence && sentence.text !== "" ? { text: sentence.text, sha256: sentence.sha256 } : undefined;
}

const markedAt = (chapter: Chapter, mark: Position & { text: string }): Evidence[] =>
  [positionOf(chapter.path, mark), { name: "marked_text", class: "manuscript", value: mark.text }];

/** Text linked to a retired claim. A claim ID that names no claim is record.valid's finding. */
export function inactiveClaimResults(corpus: Corpus): Result[] {
  const live = new Set(active(corpus, "claim").map(idOf));
  return chaptersOf(corpus).flatMap((chapter) => placed(chapter, chapter.claims, "claim").flatMap(({ mark, locus }) => {
    const sentence = sentenceOf(chapter, mark.sentence);
    return [...new Set(mark.ids)].flatMap((id) => {
      const claim: LoadedFile | undefined = corpus.byId.get(id);
      const retired = !live.has(id) && claim?.data?.kind === "claim" && isRetired(claim.data);
      if (!live.has(id) && !retired) return [];
      const why = retired && isObject(claim!.data!.retired) ? claim!.data!.retired : undefined;
      const evidence: Evidence[] = [
        ...markedAt(chapter, mark),
        { name: "points_at", class: "location", value: id },
        ...(retired && typeof claim!.data!.text === "string" ? [{ name: "claim_text", class: "manuscript" as const, value: claim!.data!.text }] : []),
        ...(typeof why?.reason === "string" ? [{ name: "retired_because", class: "metadata" as const, value: why.reason }] : []),
        ...(typeof why?.replaced_by === "string" ? [{ name: "replaced_by", class: "location" as const, value: why.replaced_by }] : []),
      ];
      return [result({
        check: "claim.inactive", outcome: retired ? "fail" : "pass", ...(retired ? { reason: "claim_retired" } : {}),
        subject: chapter.path, locus: `${locus}#${id}`, evidence, keyedFrom: [mark.text],
        ...(sentence ? { sentence } : retired ? { item: itemOf(claim!) } : {}),
      })];
    });
  }));
}

/** The one line a report's coverage summary gives all unlinked citations, in each way a project holds them. */
const UNLINKED_IN_CHAPTERS = "citations linked to no recorded claim, listed for information (to link one, put its words and the citation in a claim mark naming the claim, as in [words [@key]]{.claim ids=\"clm-…\"})";
const UNLINKED_IN_RECORDS = "citation records linked to no recorded claim, listed for information (a citation record names the claims it is cited for in `claims`)";

/**
 * Citations linked to no claim (FR-53): in a manuscript, those no claim span
 * encloses, and without one, citation records naming no claim. They are listed
 * as coverage, never as something wrong: a citation need not bear on a recorded
 * claim. A span whose claims are retired still encloses its citations, and
 * claim.inactive reports it. A key of `?` is cite.key's alone.
 */
export function unlinkedCitationResults(corpus: Corpus): Result[] {
  return cited(corpus).uses.filter((use) => use.key !== "?").map((use) => {
    const linked = use.claims.length > 0;
    const source = use.matches.length === 1 ? idOf(use.matches[0]!) : undefined;
    const key = use.key ?? (typeof use.matches[0]?.data?.citation_key === "string" ? use.matches[0].data.citation_key : undefined);
    return result({
      check: "cite.unlinked", outcome: linked ? "pass" : "unverifiable", ...(linked ? {} : { reason: "no_claim", coverage: true }),
      subject: use.subject, locus: `${use.locus}#claim-link`, ...(source ? { source } : {}),
      evidence: [
        ...use.where, ...(key === undefined ? [] : [{ name: "key", class: "metadata" as const, value: key }]),
        linked ? { name: "claims", class: "location", value: use.claims.join(", ") }
          : { name: "coverage", class: "metadata", value: use.written ? UNLINKED_IN_CHAPTERS : UNLINKED_IN_RECORDS },
      ],
      ...(use.sentence ? { sentence: use.sentence } : use.item ? { item: use.item } : {}),
    });
  });
}

/** Passages marked as needing a source: each needs a citation with a key and a locator in the span itself, or in a note whose marker lies in it or in a sentence it overlaps (SD-016 slice 8). */
export function markedPassageResults(corpus: Corpus): Result[] {
  return chaptersOf(corpus).flatMap((chapter) => placed(chapter, chapter.needsSource, "needs-source").map(({ mark, locus }) => {
    const sentence = sentenceOf(chapter, mark.sentence);
    return result({
      check: "draft.marked", outcome: mark.sourced ? "pass" : "fail", ...(mark.sourced ? {} : { reason: "no_key_and_locator" }),
      subject: chapter.path, locus, keyedFrom: [mark.text], evidence: markedAt(chapter, mark), ...(sentence ? { sentence } : {}),
    });
  }));
}
