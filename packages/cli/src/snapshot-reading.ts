// What a snapshot answers for the typeset pages (CONTRACT-005 M, "Typeset
// pages"): the chapter files' sentences and `record trace`'s own answers. The
// build of a snapshot lets the project go, so the project is read again the
// first time either is asked for, and only a project that is still the
// snapshot's data answers. A project whose pages are never opened pays nothing.
import { documentFileText, SourceTexts } from "@stemma/core";
import { dataIdentity, inspect, listedSentences, trace } from "@stemma/graph";
import type { Reading, TextReading } from "@stemma/server";
import type { Corpus } from "@stemma/records";

/**
 * A source file's whole text for the documents view (CONTRACT-005 O). As for
 * the typeset pages, the project is read again the first time a text is asked
 * for, and only a project that is still the snapshot's data answers.
 */
export function snapshotTexts(read: () => Corpus, identity: string): TextReading {
  let held: { texts: SourceTexts; corpus: Corpus } | undefined;
  let current: boolean | undefined;
  return {
    text(id, passages, viewOf) {
      if (current === undefined) {
        const corpus = read();
        current = dataIdentity(corpus).data_identity === identity;
        if (current) held = { corpus, texts: new SourceTexts(corpus) };
      }
      if (!current || !held) return undefined;
      return documentFileText(held.corpus, id, passages, viewOf, undefined, held.texts) ?? null;
    },
  };
}

export function snapshotReading(read: () => Corpus, identity: string): Reading {
  let held: { corpus: Corpus; made: ReturnType<typeof inspect> } | undefined;
  let sentences: unknown[] | undefined;
  const load = () => {
    if (held) return held;
    const corpus = read();
    if (dataIdentity(corpus).data_identity !== identity) return undefined;
    return (held = { corpus, made: inspect(corpus, { states: true }) });
  };
  return {
    sentences() {
      const found = load();
      return found && { sentences: (sentences ??= listedSentences(found.corpus)) };
    },
    trace(from) {
      const found = load();
      return found && { trace: trace(found.corpus, found.made, from) ?? null };
    },
  };
}
