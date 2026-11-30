// A source file's whole text for the served documents view (CONTRACT-005 O),
// read from the project's files, with each passage marked where its own view
// says `highlighted` and its address gives exactly the words that view quotes.
import type { Corpus } from "@stemma/records";
import type { DocumentPart, DocumentText } from "./document-text.ts";
import { markable } from "./document-text.ts";
import type { DocumentPassage } from "./evidence-documents.ts";
import { placeOf, slicePoints, SourceTexts } from "./matching/texts.ts";
import type { SourceView } from "./source-view.ts";

/** The most UTF-16 units of text one answer gives; parts past it are counted, not given. */
export const MOST_DOCUMENT_UNITS = 3_000_000;

export function documentFileText(
  corpus: Corpus, text: string, passages: DocumentPassage[], viewOf: (passage: string) => SourceView | undefined, most = MOST_DOCUMENT_UNITS,
  texts: SourceTexts = new SourceTexts(corpus),
): DocumentText | undefined {
  const view = texts.view(text);
  if (!view) return undefined;
  const parts: DocumentPart[] = [];
  let used = 0;
  let left = 0;
  const marking = passages.filter((p) => p.text === text).flatMap((p) => {
    const own = viewOf(p.id);
    return markable(p, own) ? [{ passage: p, view: own! }] : [];
  });
  for (const stream of ["main", "notes"] as const) {
    for (const part of view.parts) {
      const words = part.streams[stream];
      if (!words) continue;
      if (used + words.length > most) {
        left++;
        continue;
      }
      used += words.length;
      const marks = marking.flatMap(({ passage, view: own }) => passage.anchor.flatMap((a, k) => {
        if (a.index !== part.index || a.stream !== stream) return [];
        const from = slicePoints(words, 0, a.start).length;
        const quoted = own.segments[k]!.quoted;
        return words.startsWith(quoted, from) && quoted.length > 0 ? [{ passage: passage.id, from, to: from + quoted.length }] : [];
      }));
      parts.push({ index: part.index, stream, place: `${stream === "notes" ? "notes on " : ""}${placeOf(view, part.index)}`, runs: [{ text: words, marks }] });
    }
  }
  return { text, whole: true, paged: view.paged, parts, ...(left > 0 ? { parts_left_out: left } : {}) };
}
