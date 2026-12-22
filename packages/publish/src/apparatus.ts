import { literal } from "./blocks.ts";

const lit = (text: string): string => `#${literal(text)};`;

export const APPARATUS = [
  "#let stemma-page(at) = numbering(at.page-numbering(), ..counter(page).at(at))",
  "#let stemma-mark(name) = [#metadata(none)#label(name)]",
  '#let stemma-head(title) = [#state("stemma-head", none).update(title)#metadata(none)<stemma-opening>]',
  '#let stemma-running-head = context {\n  let page = here().page()\n  let title = state("stemma-head", none).get()\n  if title != none and not query(<stemma-opening>).any(m => m.location().page() == page) {\n    align(center, text(size: 8.5pt, title))\n  }\n}',
  "#let stemma-contents-line(level, name, title) = context {\n  let at = locate(label(name))\n  block(width: 100%, above: if level == 1 { 0.8em } else { 0.45em }, below: 0em, inset: (left: (level - 1) * 1.2em))[#set par(first-line-indent: 0pt, justify: false)\n#link(at)[#title] #box(width: 1fr, repeat[#h(0.2em).#h(0.2em)]) #link(at, stemma-page(at))]\n}",
  "#let stemma-index-pages(names) = context {\n  let seen = ()\n  let made = ()\n  for at in names.map(name => locate(label(name))).sorted(key: at => at.page()) {\n    let shown = stemma-page(at)\n    if shown not in seen {\n      seen.push(shown)\n      made.push(link(at, shown))\n    }\n  }\n  made.join(\", \")\n}",
  "#let stemma-index-line(depth, term, names) = block(width: 100%, above: 0.45em, below: 0em, inset: (left: depth * 1.2em))[#set par(first-line-indent: 0pt, hanging-indent: 1.5em, justify: false)\n#term#if names.len() > 0 [, #stemma-index-pages(names)]]",
];

export interface ContentsEntry {
  level: number;
  mark: string;
  title: string;
}

export const contentsLines = (entries: ContentsEntry[]): string[] =>
  entries.map((e) => `#stemma-contents-line(${e.level}, ${literal(e.mark)}, [${e.title}])`);

export interface IndexUse {
  term: string;
  sub?: string;
  sort?: string;
  index?: string;
  mark: string;
}

export const sortKey = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ordered = (a: [string, string], b: [string, string]): number => compare(a[0], b[0]) || compare(a[1], b[1]);

export interface Index {
  name?: string;
  heading: string;
  terms: { term: string; marks: string[]; subs: { sub: string; marks: string[] }[] }[];
}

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
