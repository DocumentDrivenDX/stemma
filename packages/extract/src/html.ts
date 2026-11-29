// HTML and XHTML: roles come from elements, which state them (basis "markup").
// Page markers the source carries make pages; otherwise there are no pages.
import { type Block, encodeText, inline, pairedCells, SITE_FURNITURE } from "@stemma/records";
import { headingAnchors } from "./anchors.ts";
import { type Furniture, furnitureText, type PageRules, siteFurniture } from "./furniture.ts";
import { type Element, elements, find, localName, textOf, tree } from "./markup.ts";
import { type Converted, type Identity, PartBuilder, block, chosenRules, cleanText, textBlock } from "./model.ts";
import { holds, laysOutCode, LINE_ELEMENTS, LOST, pipeRows, preText, type Reading, rowsOf } from "./preformatted.ts";

const SKIP = new Set(["script", "style", "noscript", "template", "head", "iframe", "object", "svg", "form", "button", "select"]);
const CONTAINERS = new Set(["#root", "html", "body", "div", "section", "article", "main", "header", "footer", "aside", "nav", "figure", "ul", "ol", "dl"]);
const BLOCKS: Record<string, string> = {
  p: "paragraph", blockquote: "blockquote", li: "list-item", dt: "paragraph", dd: "paragraph", pre: "paragraph",
  figcaption: "caption", caption: "caption",
};

const tokensOf = (value: string | undefined): string[] => (value ?? "").split(/\s+/).filter(Boolean);
const has = (e: Element, attr: string, ...values: string[]) => tokensOf(e.attrs[attr]).some((t) => values.includes(t));

const isBoilerplate = (e: Element) => /^pg-(header|footer|machine-header)$/.test(e.attrs.id ?? "") || has(e, "class", "pg-boilerplate", "pgheader", "pgfooter");
const isPageMarker = (e: Element) =>
  has(e, "epub:type", "pagebreak") || e.attrs.role === "doc-pagebreak" || has(e, "class", "pagenum", "pageno", "page-number");
// DocBook gives a note and the link to it the class "footnote", as do other
// generators. A link of that class to a place in the page points at a note.
const isFootnoteLink = (e: Element) => e.name === "a" && has(e, "class", "footnote") && (e.attrs.href ?? "").startsWith("#");
/** DocBook's marker: such a link around a superscript of the same class. */
const isDocBookNoteRef = (e: Element) => isFootnoteLink(e) && [...elements(e)].some((c) => c.name === "sup" && has(c, "class", "footnote"));
const isNoteBody = (e: Element) => !isFootnoteLink(e) &&
  (has(e, "epub:type", "footnote", "endnote", "rearnote") || e.attrs.role === "doc-footnote" || e.attrs.role === "doc-endnote" ||
    has(e, "class", "footnote", "footnote-item"));
/** kramdown's marker: the superscript has the role, and holds the link. */
const isKramdownNoteRef = (e: Element) => e.name === "sup" && e.attrs.role === "doc-noteref" && find(e, "a").length > 0;
const isNoteRef = (e: Element) => isDocBookNoteRef(e) || isKramdownNoteRef(e) ||
  (e.name === "a" && (has(e, "epub:type", "noteref") || e.attrs.role === "doc-noteref" || has(e, "class", "footnote-ref", "fnanchor", "noteref")));

const markerLabel = (e: Element): string => {
  const stated = e.attrs.title ?? e.attrs["aria-label"] ?? textOf(e);
  return stated.replace(/[[\]{}()]/g, " ").replace(/\b(?:pg|page|p)\b\.?/gi, " ").trim();
};

const squeeze = (text: string) => text.replace(/[ \t\n\r\f]+/g, " ");
/** A marker as printed, and its label without the brackets around it. */
const marker = (e: Element) => {
  const text = squeeze(textOf(e)).trim();
  return { text, label: text.replace(/^\[|\]$/g, "") };
};

/** For each place in the document that markers link to, the first such marker's label. */
function markedPlaces(document: Element): Map<string, string> {
  const places = new Map<string, string>();
  for (const e of elements(document)) {
    if (!isNoteRef(e)) continue;
    const href = (e.name === "a" ? e : find(e, "a")[0])?.attrs.href ?? "";
    const { label } = marker(e);
    if (href.startsWith("#") && label && !places.has(href.slice(1))) places.set(href.slice(1), label);
  }
  return places;
}

/** What rules version 3 does that the rules before it do not. Absent, a page is read as before. */
export interface Exact {
  /** What could not be kept as the page shows it. */
  lost: Set<string>;
  /** The rest of the site around the page's content. */
  furniture: Furniture;
  /** Furniture met inside a block, to be written after it. */
  held: Element[];
}

/**
 * The text of an element with note markers marked, and page markers reported as
 * they pass. In a table cell, an element that starts a line is on its own line,
 * so that what joins them can be reported.
 */
function phrase(node: Element, onPage: (label: string) => void, figures: Block[], exact?: Exact, cell = false): string {
  let out = "";
  for (const child of node.children) {
    if (typeof child === "string") out += encodeText(squeeze(cleanText(child)));
    else if (SKIP.has(child.name)) continue;
    else if (exact?.furniture.elements.has(child)) exact.held.push(child);
    else if (child.name === "br") out += "\n";
    else if (child.name === "img") figures.push(figureOf(child));
    else if (isPageMarker(child)) onPage(markerLabel(child));
    else if (isNoteRef(child)) {
      const { text, label } = marker(child);
      out += inline("fnref", { label }, encodeText(text));
    } else {
      if (exact && child.name === "pre") exact.lost.add(LOST.flattened);
      if (exact && cell && child.name === "table") exact.lost.add(LOST.nested);
      const inner = phrase(child, onPage, figures, exact, cell);
      out += cell && LINE_ELEMENTS.has(child.name) ? `\n${inner}\n` : inner;
    }
  }
  return out;
}

const figureOf = (image: Element): Block => {
  const alt = squeeze(cleanText(image.attrs.alt ?? "")).trim();
  return textBlock("figure", alt ? `Image with the alternative text: ${alt}` : "Image with no alternative text.", { by: "software:stemma-convert", basis: "markup" });
};

const tidy = (content: string) => content.split("\n").map((l) => l.trim()).join("\n").trim();

/** Walks one document into the builder. */
export function walkHtml(document: Element, builder: PartBuilder, exact?: Exact): void {
  let loose: string[] = [];
  let figures: Block[] = [];
  const marked = markedPlaces(document);
  const anchorOf = exact ? headingAnchors(document) : undefined;
  const pending: string[] = [];
  const onPage = (label: string) => {
    if (label) pending.push(label);
  };
  const breakNow = () => {
    for (const label of pending.splice(0)) builder.pageBreak(label);
  };
  const emit = (content: Block, plain?: string) => {
    if (content.role === "heading") builder.heading(content, plain!);
    else builder.add(content);
    for (const figure of figures.splice(0)) builder.add(figure);
    drain();
  };
  const flush = (role: string) => {
    const content = tidy(loose.join(""));
    loose = [];
    if (content) emit(block(role, content, { basis: "markup" }));
    breakNow();
    drain();
  };
  const emitNote = (note: Element) => {
    const text = tidy(phrase(note, onPage, figures, exact));
    // The number the note prints, else its marker's, else the text of a link in it.
    const first = /^\[?([0-9]{1,4}|[*†‡§])\]?[.:)]?\s/.exec(text)?.[1] ?? marked.get(note.attrs.id ?? "") ?? find(note, "a").map((a) => squeeze(textOf(a)).trim().replace(/^\[|\]$/g, "")).find(Boolean);
    emit(block("footnote", text, { ...(first ? { label: first } : {}), basis: "markup" }));
  };
  /** Keeps one piece of site furniture, marked, and reads any note of the content that stands in it. */
  const keep = (node: Element) => {
    const furniture = exact!.furniture;
    if (furniture.notes.has(node)) return emitNote(node);
    const notes: Element[] = [];
    const text = furnitureText(node, furniture, (e) => SKIP.has(e.name), (note) => notes.push(note));
    if (text) builder.add(block("boilerplate", text, { basis: SITE_FURNITURE }));
    for (const note of notes) emitNote(note);
  };
  const drain = () => {
    for (const node of exact?.held.splice(0) ?? []) keep(node);
  };
  const reading: Reading = {
    skipped: (e) => SKIP.has(e.name),
    pageMarker: (e) => {
      if (!isPageMarker(e)) return false;
      onPage(markerLabel(e));
      return true;
    },
    noteLabel: (e) => (isNoteRef(e) ? marker(e).label : undefined),
    image: (e) => figures.push(figureOf(e)),
  };
  const emitCaptions = (table: Element) => {
    for (const caption of find(table, "caption")) emit(block("caption", tidy(phrase(caption, onPage, figures, exact)), { basis: "markup" }));
  };
  /** The elements whose layout must not be run into the text around them. */
  const hasLayout = (e: Element) => exact !== undefined && holds(e, "pre", "table");
  const walk = (node: Element, role: string) => {
    const around = exact?.furniture.outside.has(node) === true;
    for (const child of node.children) {
      if (typeof child === "string") {
        if (around) keep({ name: "#text", attrs: {}, children: [child] });
        else if (child.trim() !== "" || loose.length > 0) loose.push(encodeText(squeeze(cleanText(child))));
        continue;
      }
      if (SKIP.has(child.name)) continue;
      if (exact?.furniture.elements.has(child)) {
        flush(role);
        keep(child);
      } else if (exact?.furniture.outside.has(child)) {
        // Whatever it is, an element around the content only holds it.
        flush(role);
        walk(child, role);
        flush(role);
      } else if (isBoilerplate(child)) {
        flush(role);
        const text = tidy(phrase(child, () => {}, [], exact));
        if (text) emit(block("boilerplate", text, { basis: "markup" }));
      } else if (isPageMarker(child)) {
        flush(role);
        onPage(markerLabel(child));
        breakNow();
      } else if (isNoteBody(child)) {
        flush(role);
        emitNote(child);
      } else if (/^h[1-6]$/.test(child.name)) {
        flush(role);
        const content = tidy(phrase(child, onPage, figures, exact));
        breakNow();
        const anchor = anchorOf?.(child);
        if (content) emit(block("heading", content, { level: child.name.slice(1), basis: "markup", ...(anchor ? { anchor } : {}) }), squeeze(ownText(child, exact)).trim());
        else drain();
      } else if (exact && child.name === "pre") {
        flush(role);
        const content = preText(child, reading, exact.lost);
        if (content.trim() !== "") emit(block("preformatted", content, { basis: "markup" }));
        breakNow();
      } else if (exact && child.name === "table" && laysOutCode(child)) {
        flush(role);
        exact.lost.add(LOST.layout);
        emitCaptions(child);
        for (const cell of rowsOf(child)[0]!.cells) {
          walk(cell, role);
          flush(role);
        }
      } else if (child.name === "table") {
        flush(role);
        emitCaptions(child);
        const rows = exact ? pipeRows(child, (c) => phrase(c, onPage, figures, exact, true), exact.lost)
          : find(child, "tr").map((tr) => `| ${tr.children.filter((c): c is Element => typeof c !== "string" && (c.name === "td" || c.name === "th"))
            .map((c) => tidy(phrase(c, onPage, figures)).replace(/\n/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`).join("\n");
        emit(block("table", rows, { basis: "markup", ...(exact ? pairedCells(rows) : {}) }));
        breakNow();
      } else if (Object.hasOwn(BLOCKS, child.name)) {
        flush(role);
        const mine = BLOCKS[child.name]!;
        // A quotation or list item that holds paragraphs keeps its own role.
        if ([...elements(child)].some((e) => Object.hasOwn(BLOCKS, e.name)) || hasLayout(child)) {
          walk(child, mine);
          flush(mine);
        } else {
          loose.push(phrase(child, onPage, figures, exact));
          flush(mine === "paragraph" ? role : mine);
        }
      } else if (CONTAINERS.has(child.name)) {
        flush(role);
        walk(child, role);
        flush(role);
      } else if (child.name === "img") figures.push(figureOf(child));
      else if (child.name === "br") loose.push("\n");
      else if (isNoteRef(child) || (!hasLayout(child) && (child.name === "a" || child.name === "sup" || child.name === "span" || child.name === "em" || child.name === "i" || child.name === "b" || child.name === "strong"))) {
        loose.push(phrase({ name: "#inline", attrs: {}, children: [child] }, onPage, figures, exact));
      } else walk(child, role);
    }
  };
  walk(document, "paragraph");
  flush("paragraph");
  for (const figure of figures.splice(0)) builder.add(figure);
}

/** An element's text without the site furniture inside it. */
const ownText = (node: Element, exact?: Exact): string =>
  node.children.map((c) => (typeof c === "string" ? c : exact?.furniture.elements.has(c) ? "" : ownText(c, exact))).join("");

/** Whether any page marker the converter reads names a page. One inside site furniture is not read. */
const marksPages = (node: Element, furniture?: Furniture): boolean => node.children.some((c) =>
  typeof c !== "string" && !furniture?.elements.has(c) && ((isPageMarker(c) && markerLabel(c) !== "") || marksPages(c, furniture)));

export const hasPageMarkers = (document: Element): boolean => marksPages(document);

const pageRules: PageRules = {
  skipped: (e) => SKIP.has(e.name),
  noteBody: isNoteBody,
  noteRef: isNoteRef,
  noteTarget: (e) => {
    if (!isNoteRef(e)) return undefined;
    const href = (e.name === "a" ? e : find(e, "a")[0])?.attrs.href ?? "";
    return href.startsWith("#") ? href.slice(1) : undefined;
  },
};

/** What the conversion says about the rest of the site. */
function furnitureNote(furniture: Furniture): string {
  if (furniture.content) {
    return `Everything outside the page's one \`${furniture.content}\` element, and its menus, sidebars, banners and footers, is kept and marked as site furniture, which never matches a quotation. Check that nothing of the page's own is marked.`;
  }
  return "The page does not say with one `main` element, or one `article` element that holds most of its text, where its content is, so only what is marked as navigation, a sidebar, a banner or a footer is marked as site furniture. The rest stays source text, undetermined: it may hold parts of the site.";
}

function htmlIdentity(document: Element): Identity {
  const meta = new Map<string, string[]>();
  for (const element of find(document, "meta")) {
    const name = (element.attrs.name ?? element.attrs.property ?? "").toLowerCase();
    if (name && element.attrs.content) meta.set(name, [...(meta.get(name) ?? []), squeeze(element.attrs.content).trim()]);
  }
  const first = (...names: string[]) => names.map((n) => meta.get(n)?.[0]).find(Boolean);
  const title = first("citation_title", "dc.title", "dcterms.title", "og:title") ?? (squeeze(find(document, "title").map(textOf)[0] ?? "").trim() || undefined);
  const contributors = ["citation_author", "dc.creator", "dcterms.creator", "author"].map((n) => meta.get(n)).find(Boolean);
  const doi = first("citation_doi", "dc.identifier.doi");
  const issued = first("citation_publication_date", "dc.date", "dcterms.date");
  const venue = first("citation_journal_title");
  const publisher = first("citation_publisher", "dc.publisher");
  const found: Identity = {
    ...(title ? { title } : {}), ...(contributors ? { contributors } : {}), ...(issued ? { issued } : {}),
    ...(venue ? { venue } : {}), ...(publisher ? { publisher } : {}), ...(doi ? { identifiers: [{ scheme: "doi", value: doi }] } : {}),
  };
  return Object.keys(found).length > 0 ? { ...found, basis: "the document's title and meta elements" } : {};
}

/** `version` is the recorded one, for text being made again; new text gets the current rules. */
export function convertHtml(source: string, version?: string): Converted {
  const rules = chosenRules(version);
  const document = tree(source, true);
  const exact: Exact | undefined = rules.exact ? { lost: new Set(), furniture: siteFurniture(document, pageRules), held: [] } : undefined;
  const builder = new PartBuilder(marksPages(document, exact?.furniture));
  walkHtml(document, builder, exact);
  const built = builder.build(exact && !exact.furniture.content ? ["site-furniture"] : []);
  return {
    ...built, coverage: "all", identity: htmlIdentity(document), method: "markup", tools: [rules.tool],
    notes: [
      "Images are described by their alternative text; scripts, styles and linked files were neither run nor fetched.",
      ...(exact ? [furnitureNote(exact.furniture)] : []),
      ...(exact && exact.lost.size > 0 ? [`Not kept as the page shows it: ${[...exact.lost].join("; ")}.`] : []),
    ],
  };
}

export { localName };
