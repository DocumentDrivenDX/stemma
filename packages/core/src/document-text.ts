// The text a document of the documents view shows, and where its passages are
// marked in it (CONTRACT-005 O). The served page has a source file's whole text
// from the server; the offline page has only the source views, so it shows the
// stretches of text around each passage that they hold, joined where they meet.
// A passage is marked only where its own view says `highlighted` and gives the
// very words that stand at its address: nothing is found by searching the text.
import type { SourceView } from "./source-view.ts";
import type { DocumentPassage } from "./evidence-documents.ts";

/** A passage marked in a run, by UTF-16 offsets into the run's text. */
export interface RunMark { passage: string; from: number; to: number }
export interface TextRun { text: string; marks: RunMark[] }
/** Text of the part that is not shown: before the first run, between two, or after the last. */
export interface TextGap { gap: "before" | "between" | "after" }

export interface DocumentPart {
  index: number;
  stream: "main" | "notes";
  /** "printed page 89 (index 106)", "section 2 "Title"", and so on. */
  place: string;
  runs: (TextRun | TextGap)[];
}

export interface DocumentText {
  /** The source file. */
  text: string;
  /** The whole text of every part shown, or only what the source views hold of it. */
  whole: boolean;
  paged?: boolean;
  parts: DocumentPart[];
  /** Parts not given, to keep the answer within its size. */
  parts_left_out?: number;
}

/** A passage's own view, when it may be marked: of that passage, highlighted, with a segment for each piece of its address. */
export function markable(passage: DocumentPassage, view: SourceView | undefined): boolean {
  return view !== undefined && view.kind === "passage" && view.id === passage.id && view.state === "highlighted"
    && view.segments.length === passage.anchor.length && view.segments.every((s, k) => s.index === passage.anchor[k]!.index && s.stream === passage.anchor[k]!.stream);
}

interface Window { start: number; chars: string[]; marks: { passage: string; from: number; to: number }[]; trimmedBefore: boolean; trimmedAfter: boolean }

/** UTF-16 offsets of a run's marks, from code point offsets. */
function run(window: Window): TextRun {
  const units = [0];
  for (const c of window.chars) units.push(units.at(-1)! + c.length);
  return { text: window.chars.join(""), marks: window.marks.map((m) => ({ passage: m.passage, from: units[m.from]!, to: units[m.to]! })) };
}

/**
 * What the source views hold of one source file's text: for each part a
 * passage lies on, the stretch each view gives, joined where two meet and
 * agree. `views` holds the views that have been loaded, by passage ID.
 */
export function excerptText(text: string, passages: DocumentPassage[], views: ReadonlyMap<string, SourceView | undefined>): DocumentText {
  const byPart = new Map<string, { index: number; stream: "main" | "notes"; place: string; windows: Window[] }>();
  let paged: boolean | undefined;
  for (const passage of passages) {
    const found = views.get(passage.id);
    if (passage.text !== text || !markable(passage, found)) continue;
    const view = found!;
    paged ??= view.source_text?.paged;
    view.segments.forEach((s, k) => {
      const anchor = passage.anchor[k]!;
      const before = [...s.before];
      const quoted = [...s.quoted];
      const chars = [...before, ...quoted, ...s.after];
      const key = `${s.stream}\0${s.index}`;
      const part = byPart.get(key) ?? { index: s.index, stream: s.stream, place: s.place, windows: [] };
      part.windows.push({
        start: anchor.start - before.length, chars, marks: [{ passage: passage.id, from: before.length, to: before.length + quoted.length }],
        trimmedBefore: s.trimmed_before === true, trimmedAfter: s.trimmed_after === true,
      });
      byPart.set(key, part);
    });
  }
  const parts = [...byPart.values()].sort((a, b) => (a.stream === b.stream ? a.index - b.index : a.stream === "main" ? -1 : 1)).map((part): DocumentPart => {
    const windows = part.windows.sort((a, b) => a.start - b.start);
    const joined: Window[] = [];
    for (const next of windows) {
      const last = joined.at(-1);
      const end = last ? last.start + last.chars.length : -1;
      const overlap = last ? end - next.start : -1;
      // Two stretches of one part join only where the text they share is the same.
      const agree = last !== undefined && overlap >= 0 && last.chars.slice(next.start - last.start).join("") === next.chars.slice(0, overlap).join("");
      if (!last || !agree) {
        joined.push({ ...next, marks: [...next.marks] });
        continue;
      }
      const shift = next.start - last.start;
      last.marks.push(...next.marks.map((m) => ({ passage: m.passage, from: m.from + shift, to: m.to + shift })));
      if (next.start + next.chars.length > end) {
        last.chars.push(...next.chars.slice(overlap));
        last.trimmedAfter = next.trimmedAfter;
      }
    }
    const runs: (TextRun | TextGap)[] = [];
    joined.forEach((w, i) => {
      if (i === 0 && w.trimmedBefore) runs.push({ gap: "before" });
      if (i > 0) runs.push({ gap: "between" });
      runs.push(run(w));
      if (i === joined.length - 1 && w.trimmedAfter) runs.push({ gap: "after" });
    });
    return { index: part.index, stream: part.stream, place: part.place, runs };
  });
  return { text, whole: false, ...(paged === undefined ? {} : { paged }), parts };
}
