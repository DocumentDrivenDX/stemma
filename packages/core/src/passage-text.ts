import { isObject, type JsonObject } from "@stemma/records";
import { type StreamName, type TextView, type SourceTexts, slicePoints } from "./matching/texts.ts";
import type { Anchor } from "./matching/texts.ts";

/** The text a passage's address names now, or why it cannot be read. */
export function textAt(texts: SourceTexts, passage: JsonObject):
  { state: "ok"; view: TextView; stream: StreamName; text: string; indexes: number[] } | { state: "unavailable" } | { state: "changed"; index: number } {
  const view = texts.view(String(passage.text));
  const anchor = (Array.isArray(passage.anchor) ? passage.anchor.filter(isObject) : []) as unknown as Anchor[];
  if (!view || anchor.length === 0) return { state: "unavailable" };
  const pieces: string[] = [];
  for (const a of anchor) {
    const part = view.part(a.index);
    if (!part || part.digest !== a.page_sha256) return { state: "changed", index: a.index };
    pieces.push(slicePoints(part.streams[a.stream], a.start, a.end));
  }
  return { state: "ok", view, stream: anchor[0]!.stream, text: pieces.join("\n"), indexes: anchor.map((a) => a.index) };
}
