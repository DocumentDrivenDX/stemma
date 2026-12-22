// Whether the layout of a reference list in a PDF shows where each entry begins
// (CONTRACT-003 I, "List entries"; SD-015 BR-1531). Entries are taken from a
// list only when its layout separates every one of them.
import type { Row } from "./pdf-rows.ts";

const SAME = 2;
const SAME_SIZE = 0.1;
/** A line reaches the margin when it ends within this many text sizes of the farthest right end of any line of text. */
const REACH = 3;

export interface Separation {
  /** For each of the list's lines, whether an entry begins with it. */
  starts: boolean[];
}

/** The first line that breaks the rule, and which rule. */
export interface NotSeparable {
  row: Pick<Row, "page" | "text">;
  rule: string;
}

/** Whether a line ends near the right margin, as a line of running text that wraps does. */
export const reachesMargin = (row: Row, farthest: number): boolean =>
  row.right >= farthest - REACH * row.size;

interface Group {
  rows: number[];
  positions: number[];
}

/**
 * `rows` are a list's lines in reading order, and `farthest` is the farthest
 * right end of any line of text in the file. With `entire` false, only what must
 * hold of any part of such a list is asked: it need show no continuation line.
 */
export function separate(
  rows: Row[],
  farthest: number,
  entire = true,
): Separation | NotSeparable {
  const first = rows[0];
  if (!first) return { starts: [] };
  const odd = rows.find((r) => Math.abs(r.size - first.size) > SAME_SIZE);
  if (odd)
    return {
      row: odd,
      rule: "it is set in another size than the list's first line",
    };

  // The two positions may shift together from page to page, so each page, and each of its columns, is looked at by itself.
  const groups = new Map<string, Group>();
  let apart: number | undefined;
  for (const [i, row] of rows.entries()) {
    const key = `${row.page} ${row.column}`;
    const group = groups.get(key) ?? { rows: [], positions: [] };
    groups.set(key, group);
    group.rows.push(i);
    if (!group.positions.some((p) => Math.abs(p - row.left) <= SAME))
      group.positions.push(row.left);
    if (group.positions.length > 2)
      return { row, rule: "it stands at a third left position on its page" };
    if (group.positions.length === 2) {
      const [low, high] = [...group.positions].sort((a, b) => a - b) as [
        number,
        number,
      ];
      apart ??= high - low;
      if (Math.abs(high - low - apart) > SAME)
        return {
          row,
          rule: "it is indented by another amount than the entries on earlier pages",
        };
    }
  }
  const pairs = [...groups.values()]
    .filter((g) => g.positions.length === 2)
    .map((g) => [...g.positions].sort((a, b) => a - b) as [number, number]);
  if (pairs.length === 0 && entire) {
    return {
      row: rows[1] ?? first,
      rule: "no line of the list is indented under an entry, as a hanging indent is",
    };
  }

  const starts: boolean[] = rows.map(() => true);
  for (const group of groups.values()) {
    const low = Math.min(...group.positions);
    for (const i of group.rows) {
      const left = rows[i]!.left;
      if (group.positions.length === 2) {
        starts[i] = Math.abs(left - low) <= SAME;
        continue;
      }
      if (pairs.length === 0) continue;
      // A page whose lines stand at one position is read by the pages that show both.
      const entry = pairs.some(([e]) => Math.abs(e - left) <= SAME);
      const rest = pairs.some(([, c]) => Math.abs(c - left) <= SAME);
      if (entry === rest)
        return {
          row: rows[i]!,
          rule: "whether it begins an entry cannot be told from its position",
        };
      starts[i] = entry;
    }
  }
  if (!starts[0])
    return { row: first, rule: "the list begins with an indented line" };
  for (let i = 2; i < rows.length; i++) {
    if (
      [i - 2, i - 1, i].every(
        (n) => starts[n] && reachesMargin(rows[n]!, farthest),
      )
    ) {
      return {
        row: rows[i - 2]!,
        rule: "three lines in a row begin at the entry position and reach the right margin, as running prose does",
      };
    }
  }
  return { starts };
}

/** Whether text stops at a comma, a joining word, or a hyphen, which no sentence or entry ends with. */
export const stopsUnfinished = (text: string): boolean =>
  /(?:[,&‐‑­-]|(?<![\p{L}])and)$/u.test(text);

/**
 * Whether the text on the two sides of an entry's beginning may belong
 * together, however the lines are indented: a line that stops unfinished, or
 * that reaches the margin with no sentence end.
 */
export const mayRunOn = (before: Row, farthest: number): boolean =>
  stopsUnfinished(before.text) ||
  (reachesMargin(before, farthest) && !/[.?!]["'”’»)\]]*$/u.test(before.text));
