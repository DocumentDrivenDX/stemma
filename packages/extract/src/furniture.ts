// A web page's own content and the rest of the site, told apart by what the
// page's markup states, under rules version 3 (CONTRACT-007 I; FR-103). A class
// name never counts. The rest is kept and marked; nothing here drops text.
import { encodeText } from "@stemma/records";
import { type Element, elements } from "./markup.ts";
import { cleanText } from "./model.ts";
import { LINE_ELEMENTS } from "./preformatted.ts";

/** What the converter's other rules say about an element. */
export interface PageRules {
  skipped: (e: Element) => boolean;
  noteBody: (e: Element) => boolean;
  noteRef: (e: Element) => boolean;
  /** The place in the page a note marker links to; undefined when the element is no marker. */
  noteTarget: (e: Element) => string | undefined;
}

export interface Furniture {
  /** Each element that is site furniture, with all it holds. */
  elements: Set<Element>;
  /** The elements around the page's content: their own text is furniture too. */
  outside: Set<Element>;
  /** Notes the content's markers link to: notes wherever they stand. */
  notes: Set<Element>;
  /** The one element that holds the page's content; undefined when the page states none. */
  content?: string;
}

const LANDMARKS = ["navigation", "banner", "complementary", "contentinfo"];
/** Inside one of these, a `header` or `footer` is not the page's own. */
const SECTIONING = new Set(["article", "aside", "main", "nav", "section"]);

const marksFurniture = (e: Element, sectioned: boolean): boolean =>
  e.name === "nav" || e.name === "aside" || (e.attrs.role ?? "").split(/\s+/).some((r) => LANDMARKS.includes(r))
  || ((e.name === "header" || e.name === "footer") && !sectioned);

export function siteFurniture(document: Element, rules: PageRules): Furniture {
  const marked = new Set<Element>();
  const mains: Element[][] = [];
  const articles: Element[][] = [];
  const find = (node: Element, around: Element[], sectioned: boolean, inArticle: boolean) => {
    for (const child of node.children) {
      // A note and a note's marker are read whole, so nothing inside one is the page's content or its furniture.
      if (typeof child === "string" || rules.skipped(child) || rules.noteBody(child) || rules.noteRef(child)) continue;
      if (marksFurniture(child, sectioned)) {
        marked.add(child);
        continue;
      }
      const path = [...around, node];
      if (child.name === "main") mains.push([...path, child]);
      if (child.name === "article" && !inArticle) articles.push([...path, child]);
      find(child, path, sectioned || SECTIONING.has(child.name), inArticle || child.name === "article");
    }
  };
  find(document, [], false, false);

  /** How many characters other than white space an element holds that are not marked. */
  const textLength = (node: Element): number => node.children.reduce<number>((sum, c) =>
    sum + (typeof c === "string" ? c.replace(/\s+/g, "").length : rules.skipped(c) || marked.has(c) ? 0 : textLength(c)), 0);
  const holdsText = (node: Element): boolean => textLength(node) > 0;
  // An `article` is any self-contained piece, a teaser or a reader's comment as
  // well as a page's own text. Alone it counts only where it holds most of the
  // page's text and no heading or paragraph of the page comes before it.
  const standsForPage = (path: Element[]): boolean => {
    const article = path.at(-1)!;
    let preceded = false;
    /** Reads in page order up to the article, and says whether it was reached. */
    const reach = (node: Element): boolean => node.children.some((c) => {
      if (c === article) return true;
      if (typeof c === "string" || rules.skipped(c) || marked.has(c)) return false;
      if (!path.includes(c) && /^(?:p|h[1-6])$/.test(c.name) && holdsText(c)) preceded = true;
      return reach(c);
    });
    reach(document);
    return !preceded && textLength(article) * 2 > textLength(document);
  };
  // One `main`, which states that it holds the page's content. With no `main`,
  // one `article` that is not inside another and stands for the page.
  const one = mains.length === 1 ? mains[0] : mains.length === 0 && articles.length === 1 && standsForPage(articles[0]!) ? articles[0] : undefined;
  const content = one && holdsText(one.at(-1)!) ? one.at(-1)! : undefined;
  const outside = new Set<Element>(content ? one!.slice(0, -1) : []);
  for (const node of outside) {
    for (const child of node.children) if (typeof child !== "string" && child !== content && !outside.has(child) && !rules.skipped(child)) marked.add(child);
  }
  // A page whose every word would be furniture is one these rules cannot settle.
  if (!content && !holdsText(document)) return { elements: new Set(), outside: new Set(), notes: new Set() };

  const targets = new Set<string>();
  const mark = (node: Element) => {
    for (const child of node.children) {
      if (typeof child === "string" || marked.has(child) || rules.skipped(child)) continue;
      const target = rules.noteTarget(child);
      if (target) targets.add(target);
      mark(child);
    }
  };
  mark(content ?? document);
  const notes = new Set([...elements(document)].filter((e) => rules.noteBody(e) && [e, ...elements(e)].some((x) => targets.has(x.attrs.id ?? ""))));
  return { elements: marked, outside, notes, ...(content ? { content: content.name } : {}) };
}

/** The text of one piece of furniture, a line for each line a browser would start. Notes are handed on. */
export function furnitureText(node: Element, furniture: Furniture, skipped: (e: Element) => boolean, onNote: (note: Element) => void): string {
  let out = "";
  const walk = (parent: Element) => {
    for (const child of parent.children) {
      if (typeof child === "string") out += encodeText(cleanText(child).replace(/[ \t\n\f]+/g, " "));
      else if (skipped(child)) continue;
      else if (furniture.notes.has(child)) onNote(child);
      else if (child.name === "br") out += "\n";
      else if (LINE_ELEMENTS.has(child.name)) {
        out += "\n";
        walk(child);
        out += "\n";
      } else walk(child);
    }
  };
  walk(node);
  return out.split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}
