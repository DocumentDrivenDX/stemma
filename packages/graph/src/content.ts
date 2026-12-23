import { canonicalPieces, collectGarbage, sha256OfPieces } from "@stemma/records";

export type Content = Uint8Array[];

const PIECE = 1 << 20;

export const bytesOfText = (text: string): Uint8Array => Buffer.from(text, "utf8");

export function jsonContent(value: unknown): Content {
  const out: Content = [];
  let held = "";
  const take = () => {
    const piece = bytesOfText(held.replaceAll("<", "\\u003c"));
    out.push(piece);
    held = "";
    collectGarbage(4 * piece.length);
  };
  for (const piece of canonicalPieces(value)) {
    held += piece;
    if (held.length >= PIECE) take();
  }
  if (held !== "") take();
  return out;
}

export const contentDigest = (content: Content): string => sha256OfPieces(content);

export const contentSize = (content: Content): number => content.reduce((n, piece) => n + piece.length, 0);

export const contentText = (content: Content): string => Buffer.concat(content).toString("utf8");

export interface ExportFile {
  name: string;
  content: Content;
  readonly text: string;
}

export const exportFile = (name: string, content: Content): ExportFile => ({ name, content, get text() { return contentText(content); } });
