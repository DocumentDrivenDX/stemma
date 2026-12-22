import { type Element, elements, textOf } from "./markup.ts";

const WRAPPERS = new Set(["div", "section", "article", "hgroup", "header"]);
const PERMALINK = /^[#¶§🔗]?$/u;
const LONGEST = 200;

const usable = (value: string | undefined): value is string =>
  value !== undefined && value !== "" && value.length <= LONGEST && !/[\s\u0000-\u001f\u007f]/.test(value);

export function headingAnchors(document: Element): (heading: Element) => string | undefined {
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
  const before = (node: Element, parent: Element): string | undefined => {
    for (let at = parent.children.indexOf(node) - 1; at >= 0; at--) {
      const sibling = parent.children[at]!;
      if (blank(sibling)) continue;
      return typeof sibling !== "string" && sibling.name === "a" && textOf(sibling).trim() === "" ? own(sibling) : undefined;
    }
    return undefined;
  };
  const wraps = (parent: Element, node: Element): boolean => WRAPPERS.has(parent.name) &&
    parent.children.slice(0, parent.children.indexOf(node)).every((c) => (typeof c === "string" ? c.trim() === "" : textOf(c).trim() === ""));
  const beside = (heading: Element): Set<Element> => {
    const near = new Set<Element>();
    for (let node = heading, parent = parents.get(node); parent; node = parent, parent = parents.get(node)) {
      const previous = parent.children.slice(0, parent.children.indexOf(node)).filter((c) => !blank(c)).at(-1);
      if (previous !== undefined && typeof previous !== "string") near.add(previous);
      if (!wraps(parent, node)) break;
      near.add(parent);
    }
    return near;
  };
  return (heading) => {
    const mine = own(heading);
    if (mine) return mine;
    for (const inner of elements(heading)) {
      const name = own(inner);
      if (name) return name;
    }
    const near = beside(heading);
    for (const link of elements(heading)) {
      const href = link.name === "a" ? (link.attrs.href ?? "") : "";
      const target = href.startsWith("#") && usable(href.slice(1)) ? targets.get(href.slice(1)) : undefined;
      if (target && near.has(target) && PERMALINK.test(textOf(link).trim())) return href.slice(1);
    }
    for (let node = heading, parent = parents.get(node); parent; node = parent, parent = parents.get(node)) {
      const marked = before(node, parent);
      if (marked) return marked;
      if (!wraps(parent, node)) return undefined;
      const name = own(parent);
      if (name) return name;
    }
    return undefined;
  };
}
