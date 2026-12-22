// (CONTRACT-003 I, "List entries"; SD-015 BR-1531). Entries are taken from a
import type { Row } from "./pdf-rows.ts";

const SAME = 2;
const SAME_SIZE = 0.1;
const REACH = 3;

export interface Separation {
  starts: boolean[];
}

export interface NotSeparable { row: Pick<Row, "page" | "text">; rule: string }

export const reachesMargin = (row: Row, farthest: number): boolean => row.right >= farthest - REACH * row.size;

interface Group { rows: number[]; positions: number[] }

export function separate(rows: Row[], farthest: number, entire = true): Separation | NotSeparable {
  const first = rows[0];
  if (!first) return { starts: [] };
  const odd = rows.find((r) => Math.abs(r.size - first.size) > SAME_SIZE);
  if (odd) return { row: odd, rule: "it is set in another size than the list's first line" };

  const groups = new Map<string, Group>();
  let apart: number | undefined;
  for (const [i, row] of rows.entries()) {
    const key = `${row.page} ${row.column}`;
    const group = groups.get(key) ?? { rows: [], positions: [] };
    groups.set(key, group);
    group.rows.push(i);
    if (!group.positions.some((p) => Math.abs(p - row.left) <= SAME)) group.positions.push(row.left);
    if (group.positions.length > 2) return { row, rule: "it stands at a third left position on its page" };
    if (group.positions.length === 2) {
      const [low, high] = [...group.positions].sort((a, b) => a - b) as [number, number];
      apart ??= high - low;
      if (Math.abs(high - low - apart) > SAME) return { row, rule: "it is indented by another amount than the entries on earlier pages" };
    }
  }
  const pairs = [...groups.values()].filter((g) => g.positions.length === 2).map((g) => [...g.positions].sort((a, b) => a - b) as [number, number]);
  if (pairs.length === 0 && entire) {
    return { row: rows[1] ?? first, rule: "no line of the list is indented under an entry, as a hanging indent is" };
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
      const entry = pairs.some(([e]) => Math.abs(e - left) <= SAME);
      const rest = pairs.some(([, c]) => Math.abs(c - left) <= SAME);
      if (entry === rest) return { row: rows[i]!, rule: "whether it begins an entry cannot be told from its position" };
      starts[i] = entry;
    }
  }
  if (!starts[0]) return { row: first, rule: "the list begins with an indented line" };
  for (let i = 2; i < rows.length; i++) {
    if ([i - 2, i - 1, i].every((n) => starts[n] && reachesMargin(rows[n]!, farthest))) {
      return { row: rows[i - 2]!, rule: "three lines in a row begin at the entry position and reach the right margin, as running prose does" };
    }
  }
  return { starts };
}

export const stopsUnfinished = (text: string): boolean => /(?:[,&‐‑­-]|(?<![\p{L}])and)$/u.test(text);

export const mayRunOn = (before: Row, farthest: number): boolean =>
  stopsUnfinished(before.text) || (reachesMargin(before, farthest) && !/[.?!]["'”’»)\]]*$/u.test(before.text));
