// A tool's edit of one chapter file (CONTRACT-006 F; SD-015, Manuscript
// writer). It replaces stretches of the file's bytes and leaves every other byte
// as it is: nothing is re-written from the parsed model. It writes no file; the
// caller writes what it returns in its own atomic write.
import { sha256, type SourceFile } from "@stemma/records";
import { type CitationItem, readCluster } from "./attributes.ts";
import type { Manuscript, Position } from "./model.ts";

/** A citation cluster as it stands in a chapter file's text, by string offsets. */
export interface ClusterPlace {
  start: number;
  /** The offset after its `]`. */
  end: number;
  items: { start: number; end: number; item: CitationItem }[];
}

/**
 * The cluster that begins at a citation's line and column in the file's text as
 * it is, CRLF kept. Undefined where the text there does not read as a cluster,
 * as when a line of a block quote or a list divides it.
 */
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

/** The byte offset of a string offset, for an edit of the file's bytes. */
export const byteOffset = (text: string, offset: number): number => new TextEncoder().encode(text.slice(0, offset)).length;

/** Replaces the bytes from `start` up to `end`, as they were read, with `text`. */
export interface SpanEdit { start: number; end: number; text: string }

export type EditRefusal =
  /** The file is not the bytes that were read. */
  | "manuscript_changed"
  /** An edit lies outside the file, overlaps another, or divides a character or a line end. */
  | "edit_range"
  /** The file did not read before the edit, or would not read after it. */
  | "edit_unreadable";

export type Edited = { ok: true; bytes: Uint8Array } | { ok: false; reason: EditRefusal };

export const chapterDigest = (bytes: Uint8Array): string => sha256(bytes);

/** Whether `at` falls inside a UTF-8 character or between a CR and its LF. */
const divides = (bytes: Uint8Array, at: number): boolean =>
  at > 0 && at < bytes.length && ((bytes[at]! & 0xc0) === 0x80 || (bytes[at] === 0x0a && bytes[at - 1] === 0x0d));

/**
 * Applies edits to one chapter file. `read` is the digest (`chapterDigest`) of
 * the bytes the edits were worked out from, and `current` the file as it is now.
 * `reader` is the manuscript reader that checks use.
 */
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
