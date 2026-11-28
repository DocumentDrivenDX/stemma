// claim.inactive, cite.unlinked and draft.marked (CONTRACT-002 C; CONTRACT-006
// C and D): what the claim spans and needs-a-source marks of a manuscript show.
// Each reads only what the one manuscript reader gives; none reads what a
// sentence says. Without a manuscript there is nothing for them to read.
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
        subject: chapter.path, locus: `${locus}#${id}`, evidence,
        ...(sentence ? { sentence } : retired ? { item: itemOf(claim!) } : {}),
      })];
    });
  }));
}

/**
 * Citations that no claim span encloses. A span whose claims are retired still
 * encloses them, and claim.inactive reports it. A key of `?` is cite.key's alone.
 */
export function unlinkedCitationResults(corpus: Corpus): Result[] {
  if (!hasManuscript(corpus)) return [];
  return cited(corpus).uses.filter((use) => use.key !== "?").map((use) => {
    const linked = use.claims.length > 0;
    const source = use.matches.length === 1 ? idOf(use.matches[0]!) : undefined;
    return result({
      check: "cite.unlinked", outcome: linked ? "pass" : "fail", ...(linked ? {} : { reason: "no_claim" }),
      subject: use.subject, locus: `${use.locus}#claim-link`, ...(source ? { source } : {}),
      evidence: [
        ...use.where, { name: "key", class: "metadata", value: use.key! },
        ...(linked ? [{ name: "claims", class: "location" as const, value: use.claims.join(", ") }] : []),
      ],
      ...(use.sentence ? { sentence: use.sentence } : {}),
    });
  });
}

/** Passages marked as needing a source: each needs a citation with a key and a locator in it or in its sentence. */
export function markedPassageResults(corpus: Corpus): Result[] {
  return chaptersOf(corpus).flatMap((chapter) => placed(chapter, chapter.needsSource, "needs-source").map(({ mark, locus }) => {
    const sentence = sentenceOf(chapter, mark.sentence);
    return result({
      check: "draft.marked", outcome: mark.sourced ? "pass" : "fail", ...(mark.sourced ? {} : { reason: "no_key_and_locator" }),
      subject: chapter.path, locus, evidence: markedAt(chapter, mark), ...(sentence ? { sentence } : {}),
    });
  }));
}
