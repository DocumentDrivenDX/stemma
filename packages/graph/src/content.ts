// What an export file holds: its bytes in pieces of UTF-8. A large export's
// files are never held as strings, each of which would be copied again to fill
// the page, to take its digest and to write it.
import { createHash } from "node:crypto";
import { canonicalPieces, collectGarbage } from "@stemma/records";

export type Content = Uint8Array[];

/** About how many characters go into one piece. */
const PIECE = 1 << 20;

export const bytesOfText = (text: string): Uint8Array => Buffer.from(text, "utf8");

/**
 * The bytes of `jsonText(value)` in pieces. A `<` only occurs inside JSON
 * strings, where its escape is the same character, so nothing in the bytes can
 * end a script element.
 */
export function jsonContent(value: unknown): Content {
  const out: Content = [];
  let held = "";
  const take = () => {
    const piece = bytesOfText(held.replaceAll("<", "\\u003c"));
    out.push(piece);
    held = "";
    // Making a piece leaves several times its size behind.
    collectGarbage(4 * piece.length);
  };
  for (const piece of canonicalPieces(value)) {
    held += piece;
    if (held.length >= PIECE) take();
  }
  if (held !== "") take();
  return out;
}

export function contentDigest(content: Content): string {
  const hash = createHash("sha256");
  for (const piece of content) hash.update(piece);
  return hash.digest("hex");
}

export const contentSize = (content: Content): number => content.reduce((n, piece) => n + piece.length, 0);

export const contentText = (content: Content): string => Buffer.concat(content).toString("utf8");

export interface ExportFile {
  name: string;
  content: Content;
  /** The content as one string, joined each time it is asked for. */
  readonly text: string;
}

export const exportFile = (name: string, content: Content): ExportFile => ({ name, content, get text() { return contentText(content); } });
