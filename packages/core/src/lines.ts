// Places in text kept line for line, as a file from a code repository is
// (FR-100; CONTRACT-007 H, "Lines"). A line's number is its number in the file.
// Such a text has one part, and its main stream is the file's lines joined by
// line feeds.
import type { TextView } from "./matching/texts.ts";
import { InvalidInput } from "./operations.ts";

const feeds = (text: string): number => {
  let n = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) n++;
  return n;
};

/** The last line number the text holds. */
export const lastLine = (view: TextView): number => view.firstLine! + feeds(view.streams.main.text);

/** The numbers of the lines that a span of the main stream has characters of. */
export function linesOf(view: TextView, start: number, end: number): { first: number; last: number } {
  const text = view.streams.main.text;
  const first = view.firstLine! + feeds(text.slice(0, start));
  // The line feed that ends a span belongs to the line it ends.
  return { first, last: first + feeds(text.slice(start, Math.max(start, end - 1))) };
}

/** Whole lines `first` to `last` as a span of the main stream. Blank lines at the range's own edges are left out. */
export function lineSpan(view: TextView, first: number, last: number): { start: number; end: number } {
  const lines = view.streams.main.text.split("\n");
  const [from, to] = [view.firstLine!, view.firstLine! + lines.length - 1];
  if (last < first) throw new InvalidInput("The range of lines ends before it starts.");
  if (first < from || last > to) throw new InvalidInput(`The text holds lines ${from} to ${to} of the file, and the range ${first}-${last} goes outside them.`);
  let [a, b] = [first - from, last - from];
  const blank = (i: number) => !/\S/u.test(lines[i]!);
  while (a <= b && blank(a)) a++;
  while (b >= a && blank(b)) b--;
  if (a > b) throw new InvalidInput(`Lines ${first} to ${last} are blank, so there is nothing to copy.`);
  const start = lines.slice(0, a).reduce((n, line) => n + line.length + 1, 0);
  return { start, end: lines.slice(a, b + 1).reduce((n, line) => n + line.length + 1, start) - 1 };
}

/** `txt-…/lines:12-18`, or one line, `txt-…/lines:12`. Undefined for any other address. */
export function parseLineAddress(address: string): { text: string; first: number; last: number } | undefined {
  const found = /^([^/]+)\/lines:([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?$/.exec(address);
  return found ? { text: found[1]!, first: Number(found[2]), last: Number(found[3] ?? found[2]) } : undefined;
}
