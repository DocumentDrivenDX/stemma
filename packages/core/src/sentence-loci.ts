// How a sentence is named, and which claims the marks give it (CONTRACT-002 B,
// "Reading records"; CONTRACT-006 H). `record trace` and the typeset pages read
// both from here, so that a sentence on a page and one traced are the same.
import type { Chapter, Citation } from "@stemma/manuscript";

/** One locus for each of a chapter's sentences: `<chapter id>#<12 digits of its digest>#<n>`, `n` counting equal sentences from 0. */
export function sentenceLoci(chapter: Chapter): string[] {
  const seen = new Map<string, number>();
  return chapter.sentences.map((sentence) => {
    const n = seen.get(sentence.sha256) ?? 0;
    seen.set(sentence.sha256, n + 1);
    return `${chapter.id}#${sentence.sha256.slice(0, 12)}#${n}`;
  });
}

/**
 * For each sentence, the claims of each claim mark that holds words of it, or
 * holds one of its citations: a citation may lie in a mark that holds no word
 * of its sentence, as one in a note does. Nothing else links a sentence to a
 * claim.
 */
export function sentenceClaims(chapter: Chapter): string[][] {
  const held = new Map<number, string[]>();
  for (const span of chapter.claims) {
    for (const n of span.sentences) held.set(n, [...held.get(n) ?? [], ...span.ids]);
  }
  const around = new Map<Citation, string[]>();
  for (const span of chapter.claims) {
    for (const c of span.citations) around.set(c, [...around.get(c) ?? [], ...span.ids]);
  }
  return chapter.sentences.map((sentence, n) => [...new Set([...held.get(n) ?? [], ...sentence.citations.flatMap((c) => around.get(c) ?? [])])]);
}
