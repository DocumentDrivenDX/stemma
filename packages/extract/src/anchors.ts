// A heading's own anchor in an HTML page: the one the page's markup gives it, so
// that a link can open the page there (CONTRACT-007 I; FR-101). None is made up.
import { type Element, elements, textOf } from "./markup.ts";

/** The elements that wrap one section and may carry its anchor. */
const WRAPPERS = new Set(["div", "section", "article", "hgroup", "header"]);
/** The text of a link a page puts beside a heading to point at it. */
const PERMALINK = /^[#¶§🔗]?$/u;
const LONGEST = 200;

const usable = (value: string | undefined): value is string =>
  value !== undefined && value !== "" && value.length <= LONGEST && !/[\s\u0000-\u001f\u007f]/.test(value);

/** Looks up headings' anchors in one document. */
export function headingAnchors(document: Element): (heading: Element) => string | undefined {
  /** The first element each name opens: a repeated one would open the wrong place. */
  const targets = new Map<string, Element>();
  const parents = new Map<Element, Element>();
  const all = [...elements(document)];
  for (const e of all) {
    for (const name of [e.attrs.id, e.name === "a" ? e.attrs.name : undefined]) if (name && !targets.has(name)) targets.set(name, e);
    for (const child of e.children) if (typeof child !== "string") parents.set(child, e);
  }
  const own = (e: Element): string | undefined =>
    [e.attrs.id, e.name === "a" ? e.attrs.name : undefined].find((name): name is string => usable(name) && targets.get(name) === e);
  const blank = (child: Element | string): boolean => typeof child === "string" && child.trim() === "";
  /** An empty `a` element just before `node`, as older pages mark a place. */
  const before = (node: Element, parent: Element): string | undefined => {
    for (let at = parent.children.indexOf(node) - 1; at >= 0; at--) {
      const sibling = parent.children[at]!;
      if (blank(sibling)) continue;
      return typeof sibling !== "string" && sibling.name === "a" && textOf(sibling).trim() === "" ? own(sibling) : undefined;
    }
    return undefined;
  };
  return (heading) => {
    const mine = own(heading);
    if (mine) return mine;
    for (const inner of elements(heading)) {
      const name = own(inner);
      if (name) return name;
    }
    for (const link of elements(heading)) {
      const href = link.name === "a" ? (link.attrs.href ?? "") : "";
      if (href.startsWith("#") && usable(href.slice(1)) && targets.has(href.slice(1)) && PERMALINK.test(textOf(link).trim())) return href.slice(1);
    }
    // A wrapper's anchor is the heading's where no text stands in it before the heading.
    for (let node = heading, parent = parents.get(node); parent; node = parent, parent = parents.get(node)) {
      const marked = before(node, parent);
      if (marked) return marked;
      const earlier = parent.children.slice(0, parent.children.indexOf(node));
      if (!WRAPPERS.has(parent.name) || earlier.some((c) => (typeof c === "string" ? c.trim() !== "" : textOf(c).trim() !== ""))) return undefined;
      const name = own(parent);
      if (name) return name;
    }
    return undefined;
  };
}
