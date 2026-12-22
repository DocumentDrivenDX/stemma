import type { Chapter, Citation } from "@stemma/manuscript";

export function sentenceLoci(chapter: Chapter): string[] {
  const seen = new Map<string, number>();
  return chapter.sentences.map((sentence) => {
    const n = seen.get(sentence.sha256) ?? 0;
    seen.set(sentence.sha256, n + 1);
    return `${chapter.id}#${sentence.sha256.slice(0, 12)}#${n}`;
  });
}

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
