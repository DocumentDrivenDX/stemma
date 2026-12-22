import type { TextView } from "./matching/texts.ts";
import { InvalidInput } from "./errors.ts";

const feeds = (text: string): number => {
  let n = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) n++;
  return n;
};

export const lastLine = (view: TextView): number => view.firstLine! + feeds(view.streams.main.text);

export function linesOf(view: TextView, start: number, end: number): { first: number; last: number } {
  const text = view.streams.main.text;
  const first = view.firstLine! + feeds(text.slice(0, start));
  return { first, last: first + feeds(text.slice(start, Math.max(start, end - 1))) };
}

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

export function parseLineAddress(address: string): { text: string; first: number; last: number } | undefined {
  const found = /^([^/]+)\/lines:([1-9]\d{0,8})(?:-([1-9]\d{0,8}))?$/.exec(address);
  return found ? { text: found[1]!, first: Number(found[2]), last: Number(found[3] ?? found[2]) } : undefined;
}
