// What a reader's marks do to the reference lists (CONTRACT-003 I, "What the
// matcher does with the marks"; SD-015 BR-1529 to BR-1532). A mark only ever
// removes or withholds: it can make an entry unread or a list incomplete. A
// document with no marks, as every Word document is, comes through unchanged.
import type { Document } from "./document.ts";
import {
  type Entry,
  readEntry,
  type ReferenceList,
  type UnreadReason,
} from "./lists.ts";

/** The text with the hyphens at these marks removed. A mark is the offset just after its hyphen. */
export function dehyphenate(text: string, marks: number[]): string {
  const removed = new Set(marks.map((m) => m - 1));
  let out = "";
  for (let i = 0; i < text.length; i++) if (!removed.has(i)) out += text[i];
  return out;
}

/** An entry's reading, without what only says where it stands. */
const readingOf = (text: string): string => JSON.stringify(readEntry(text));

function unread(entry: Entry, why: UnreadReason, couldBe: string[]): Entry {
  const { paragraph, asFound, flags } = entry;
  return {
    status: "unread",
    why,
    paragraph,
    asFound,
    flags,
    couldBe: couldBe.join(" "),
  };
}

function markEntries(document: Document, entries: Entry[]): Entry[] {
  const at = (i: number) => document.paragraphs[entries[i]!.paragraph]!;
  const hyphens = (i: number) => at(i).hyphens ?? [];
  const without = (i: number) => dehyphenate(at(i).text, hyphens(i));
  return entries.map((entry, i) => {
    const near = [i - 1, i, i + 1].filter((n) => n >= 0 && n < entries.length);
    // Where an unread entry's text is searched, both readings of every hyphen near it are searched too.
    const both = near.some((n) => hyphens(n).length > 0);
    const searched = [
      entry.couldBe,
      ...(both
        ? [without(i), ...(i > 0 ? [`${without(i - 1)} ${without(i)}`] : [])]
        : []),
    ];
    if ((at(i).seams?.length ?? 0) > 0) {
      return unread(entry, "uncertain_boundary", [
        ...searched,
        near.map((n) => entries[n]!.asFound).join(" "),
        ...(both ? [near.map(without).join(" ")] : []),
      ]);
    }
    if (
      entry.status === "read" &&
      hyphens(i).length > 0 &&
      readingOf(at(i).text) !== readingOf(without(i))
    ) {
      return unread(entry, "uncertain_hyphen", searched);
    }
    return entry.status === "unread" && both
      ? { ...entry, couldBe: searched.join(" ") }
      : entry;
  });
}

/** Whether an unread page lies between the first paragraph the list serves and the page after its last line, that page included. */
function reachesUnreadPage(document: Document, list: ReferenceList): boolean {
  const unreadPages = document.unreadPages ?? [];
  if (unreadPages.length === 0) return false;
  const body = (from: number, to: number) =>
    document.paragraphs.slice(from, to).filter((p) => p.location === "body");
  const first = body(
    Math.min(list.serves.from, list.start),
    document.paragraphs.length,
  )[0]?.lines?.[0]?.page;
  const last = Math.max(
    ...body(list.start, list.end).flatMap((p) =>
      (p.lines ?? []).map((l) => l.page),
    ),
  );
  // Where the pages cannot be told, any unread page may be one of them.
  if (first === undefined || !Number.isFinite(last)) return true;
  return unreadPages.some((page) => page >= first && page <= last + 1);
}

const hasMarks = (document: Document): boolean =>
  (document.unreadPages?.length ?? 0) > 0 ||
  (document.unseparatedLists?.length ?? 0) > 0 ||
  document.paragraphs.some(
    (p) => (p.seams?.length ?? 0) > 0 || (p.hyphens?.length ?? 0) > 0,
  );

/**
 * A file's lists as its marks leave them. `lists` are those read with no regard
 * to the marks, and are what comes back for a document that has none.
 */
export function markLists(
  document: Document,
  lists: ReferenceList[],
): ReferenceList[] {
  if (!hasMarks(document)) return lists;
  return lists.map((list) => {
    const all = markEntries(document, [...list.entries, ...list.after]);
    const incomplete =
      list.unseparatedTo !== undefined
        ? "not_separable"
        : reachesUnreadPage(document, list)
          ? "unread_page"
          : undefined;
    return {
      ...list,
      entries: all.slice(0, list.entries.length),
      after: all.slice(list.entries.length),
      ...(incomplete ? { incomplete } : {}),
    };
  });
}
