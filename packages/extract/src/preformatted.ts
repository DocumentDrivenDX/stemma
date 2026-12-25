import { encodeText, escapeCell, inline, trimLines } from "@stemma/records";
import { type Element, elements, textOf } from "./markup.ts";
import { cleanText } from "./model.ts";

export const LOST = {
  control: "control characters in preformatted text, other than tabs and line ends, are written as spaces",
  image: "an image inside preformatted text is described after the block, not in its place",
  flattened: "preformatted text inside a heading, a caption, a note or a table cell has its line breaks and spacing collapsed",
  cellLines: "line breaks within a table cell are written as spaces",
  nested: "a table inside a table cell has its rows and cells run together",
  merged: "a cell that spans several rows or columns appears once, so the cells after it may not line up under their headings",
  headers: "header cells below a table's first rows, such as row headings, are not marked as headers",
  dashes: "a table row that holds only dashes or colons reads as layout and is left out of the text",
  layout: "a one-row table without header cells that holds preformatted text was read as its cells, one after another",
};

export const LINE_ELEMENTS = new Set([
  "address", "article", "aside", "blockquote", "caption", "dd", "div", "dl", "dt", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tr", "ul",
]);

export const holds = (node: Element, ...names: string[]): boolean => [...elements(node)].some((e) => names.includes(e.name));

export interface Reading {
  skipped: (e: Element) => boolean;
  pageMarker: (e: Element) => boolean;
  noteLabel: (e: Element) => string | undefined;
  image: (e: Element) => void;
}

export function preText(node: Element, reading: Reading, lost: Set<string>): string {
  let out = "";
  let ended = false;
  const add = (text: string) => {
    if (text === "") return;
    if (ended && !text.startsWith("\n")) out += "\n";
    ended = false;
    out += text;
  };
  const walk = (parent: Element) => {
    for (const child of parent.children) {
      if (typeof child === "string") {
        if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(child.replace(/\r\n?/g, "\n"))) lost.add(LOST.control);
        add(encodeText(cleanText(child)));
        continue;
      }
      if (reading.skipped(child) || reading.pageMarker(child)) continue;
      const label = reading.noteLabel(child);
      if (child.name === "br") add("\n");
      else if (child.name === "img") {
        reading.image(child);
        lost.add(LOST.image);
      } else if (label !== undefined) add(inline("fnref", { label }, encodeText(cleanText(textOf(child)))));
      else if (LINE_ELEMENTS.has(child.name)) {
        if (out !== "" && !out.endsWith("\n")) add("\n");
        walk(child);
        ended = true;
      } else walk(child);
    }
  };
  walk(node);
  return trimLines(out);
}

const cellsOf = (row: Element): Element[] => row.children.filter((c): c is Element => typeof c !== "string" && (c.name === "td" || c.name === "th"));

export function rowsOf(table: Element, inHead = false): { cells: Element[]; head: boolean }[] {
  return table.children.flatMap((child) => {
    if (typeof child === "string" || child.name === "table") return [];
    if (child.name !== "tr") return rowsOf(child, inHead || child.name === "thead");
    const cells = cellsOf(child);
    return cells.length > 0 ? [{ cells, head: inHead }] : [];
  });
}

export function laysOutCode(table: Element): boolean {
  const rows = rowsOf(table);
  return rows.length === 1 && !rows[0]!.head && rows[0]!.cells.every((c) => c.name === "td") && rows[0]!.cells.some((c) => holds(c, "pre"));
}

export function pipeRows(table: Element, cellText: (cell: Element) => string, lost: Set<string>): string {
  const rows = rowsOf(table);
  let heading = 0;
  while (heading < rows.length && (rows[heading]!.head || rows[heading]!.cells.every((c) => c.name === "th"))) heading++;
  return rows.flatMap((row, at) => {
    const cells = row.cells.map((cell) => {
      if (Number(cell.attrs.colspan) > 1 || Number(cell.attrs.rowspan) > 1) lost.add(LOST.merged);
      if (at >= heading && cell.name === "th") lost.add(LOST.headers);
      const lines = cellText(cell).split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1) lost.add(LOST.cellLines);
      return escapeCell(lines.join(" "));
    });
    const line = `| ${cells.join(" | ")} |`;
    if (line.includes("-") && /^[\s|:-]+$/.test(line)) lost.add(LOST.dashes);
    return at === heading - 1 ? [line, `|${" --- |".repeat(cells.length)}`] : [line];
  }).join("\n");
}
