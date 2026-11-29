// The parts of a book that are made from the chapters rather than written in
// them (CONTRACT-006 G, "Book layout"): contents, running heads, page numbers
// and indexes. Typst finds the page numbers; the words and the order of an index
// are worked out here, so that they do not depend on the typesetter's sorting.
// As in book.ts, every string from a chapter reaches Typst as a string literal,
// and the only names Typst is given as labels are made here.
import { literal } from "./blocks.ts";

const lit = (text: string): string => `#${literal(text)};`;

/** The Typst definitions that page numbers, contents lines, running heads and index lines use. */
export const APPARATUS = [
  // A page's number as that page prints it: roman before the body, where the book restarts its numbers.
  "#let stemma-page(at) = numbering(at.page-numbering(), ..counter(page).at(at))",
  // An invisible place a contents line or an index entry can name.
  "#let stemma-mark(name) = [#metadata(none)#label(name)]",
  '#let stemma-head(title) = [#state("stemma-head", none).update(title)#metadata(none)<stemma-opening>]',
  // No running head on a page that opens a chapter, and none before the first one.
  '#let stemma-running-head = context {\n  let page = here().page()\n  let title = state("stemma-head", none).get()\n  if title != none and not query(<stemma-opening>).any(m => m.location().page() == page) {\n    align(center, text(size: 8.5pt, title))\n  }\n}',
  "#let stemma-contents-line(level, name, title) = context {\n  let at = locate(label(name))\n  block(width: 100%, above: if level == 1 { 0.8em } else { 0.45em }, below: 0em, inset: (left: (level - 1) * 1.2em))[#set par(first-line-indent: 0pt, justify: false)\n#link(at)[#title] #box(width: 1fr, repeat[#h(0.2em).#h(0.2em)]) #link(at, stemma-page(at))]\n}",
  "#let stemma-index-pages(names) = context {\n  let seen = ()\n  let made = ()\n  for at in names.map(name => locate(label(name))).sorted(key: at => at.page()) {\n    let shown = stemma-page(at)\n    if shown not in seen {\n      seen.push(shown)\n      made.push(link(at, shown))\n    }\n  }\n  made.join(\", \")\n}",
  "#let stemma-index-line(depth, term, names) = block(width: 100%, above: 0.45em, below: 0em, inset: (left: depth * 1.2em))[#set par(first-line-indent: 0pt, hanging-indent: 1.5em, justify: false)\n#term#if names.len() > 0 [, #stemma-index-pages(names)]]",
];

export interface ContentsEntry {
  level: number;
  /** The mark's name, made by the build. */
  mark: string;
  /** The heading's words as Typst markup: no note, citation or index entry among them. */
  title: string;
}

export const contentsLines = (entries: ContentsEntry[]): string[] =>
  entries.map((e) => `#stemma-contents-line(${e.level}, ${literal(e.mark)}, [${e.title}])`);

export interface IndexUse {
  term: string;
  sub?: string;
  sort?: string;
  /** The name of the index it belongs to. Absent for the unnamed one. */
  index?: string;
  /** The name of the mark where it stands. */
  mark: string;
}

/**
 * What an index is ordered by: letters without their accents and without case,
 * punctuation at the start left aside. A letter that Unicode does not take apart,
 * such as "ø", sorts after "z", which an entry's `sort` can change. The same on
 * every computer.
 */
export const sortKey = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ordered = (a: [string, string], b: [string, string]): number => compare(a[0], b[0]) || compare(a[1], b[1]);

export interface Index {
  name?: string;
  heading: string;
  /** In the order printed. `marks` are where the term stands with no sub-entry. */
  terms: { term: string; marks: string[]; subs: { sub: string; marks: string[] }[] }[];
}

/** The indexes the entries ask for, the unnamed one first, and the terms whose entries disagree on how to sort them. */
export function indexesOf(uses: IndexUse[]): { indexes: Index[]; disagree: string[] } {
  const disagree = new Set<string>();
  const made = new Map<string | undefined, Map<string, { sort?: string; marks: string[]; subs: Map<string, string[]> }>>();
  for (const use of uses) {
    let terms = made.get(use.index);
    if (!terms) made.set(use.index, terms = new Map());
    let term = terms.get(use.term);
    if (!term) terms.set(use.term, term = { marks: [], subs: new Map() });
    if (use.sort !== undefined) {
      if (term.sort === undefined) term.sort = use.sort;
      else if (term.sort !== use.sort) disagree.add(use.term);
    }
    if (use.sub === undefined) term.marks.push(use.mark);
    else term.subs.set(use.sub, [...term.subs.get(use.sub) ?? [], use.mark]);
  }
  // `sort` puts undefined last whatever the comparison says, so the unnamed index is put first apart.
  const names = [...(made.has(undefined) ? [undefined] : []), ...[...made.keys()].filter((name) => name !== undefined).sort(compare)];
  const indexes = names.map((name): Index => ({
    ...(name === undefined ? {} : { name }),
    heading: name === undefined ? "Index" : `Index: ${name}`,
    terms: [...made.get(name)!].map(([term, held]) => ({ key: [sortKey(held.sort ?? term), term] as [string, string], term, held }))
      .sort((a, b) => ordered(a.key, b.key))
      .map(({ term, held }) => ({
        term, marks: held.marks,
        subs: [...held.subs].sort((a, b) => ordered([sortKey(a[0]), a[0]], [sortKey(b[0]), b[0]])).map(([sub, marks]) => ({ sub, marks })),
      })),
  }));
  return { indexes, disagree: [...disagree] };
}

const array = (names: string[]): string => `(${names.map((n) => `${literal(n)},`).join(" ")})`;

export const indexLines = (index: Index): string[] => index.terms.flatMap((t) => [
  `#stemma-index-line(0, [${lit(t.term)}], ${array(t.marks)})`,
  ...t.subs.map((s) => `#stemma-index-line(1, [${lit(s.sub)}], ${array(s.marks)})`),
]);
