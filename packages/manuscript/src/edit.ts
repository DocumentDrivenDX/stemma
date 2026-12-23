import { sha256, type SourceFile } from "@stemma/records";
import { type CitationItem, readCluster } from "./attributes.ts";
import type { Manuscript, Position } from "./model.ts";

export interface ClusterPlace {
  start: number;
  end: number;
  items: { start: number; end: number; item: CitationItem }[];
}

export function clusterAt(text: string, at: Position): ClusterPlace | undefined {
  let from = 0;
  for (let line = 1; line < at.line; line++) {
    const next = text.indexOf("\n", from);
    if (next < 0) return undefined;
    from = next + 1;
  }
  const start = from + at.column - 1;
  if (text[start] !== "[" || text[start + 1] !== "@") return undefined;
  try {
    const { items, end, places } = readCluster(text, start, at);
    return { start, end, items: items.map((item, n) => ({ ...places[n]!, item })) };
  } catch {
    return undefined;
  }
}

export const byteOffset = (text: string, offset: number): number => new TextEncoder().encode(text.slice(0, offset)).length;

export interface SpanEdit { start: number; end: number; text: string }

export type EditRefusal =
  | "manuscript_changed"
  | "edit_range"
  | "edit_unreadable";

export type Edited = { ok: true; bytes: Uint8Array } | { ok: false; reason: EditRefusal };

export const chapterDigest = (bytes: Uint8Array): string => sha256(bytes);

const divides = (bytes: Uint8Array, at: number): boolean =>
  at > 0 && at < bytes.length && ((bytes[at]! & 0xc0) === 0x80 || (bytes[at] === 0x0a && bytes[at - 1] === 0x0d));

export function editChapter(
  path: string, current: Uint8Array, read: string, edits: SpanEdit[], reader: (files: SourceFile[]) => Manuscript,
): Edited {
  if (chapterDigest(current) !== read) return { ok: false, reason: "manuscript_changed" };
  const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const bad = ordered.some((e, n) => !Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < 0 || e.end < e.start ||
    e.end > current.length || divides(current, e.start) || divides(current, e.end) || !e.text.isWellFormed() ||
    (n > 0 && (e.start < ordered[n - 1]!.end || e.start === ordered[n - 1]!.start)));
  if (bad) return { ok: false, reason: "edit_range" };

  const parts: Uint8Array[] = [];
  let from = 0;
  for (const edit of ordered) {
    parts.push(current.subarray(from, edit.start), new TextEncoder().encode(edit.text));
    from = edit.end;
  }
  parts.push(current.subarray(from));
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  parts.reduce((at, part) => (bytes.set(part, at), at + part.length), 0);
  const reads = (content: Uint8Array) => reader([{ path, bytes: content }]).chapters.length === 1;
  return reads(current) && reads(bytes) ? { ok: true, bytes } : { ok: false, reason: "edit_unreadable" };
}
