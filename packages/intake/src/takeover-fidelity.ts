// What the Stemma copy kept of a manuscript's layout, and what it did not
// (CONTRACT-006 F). What was kept is counted from the written chapter as the
// reader reads it back. Each thing not kept is named with its places.
import type { Chapter, Node, Style, Written } from "@stemma/manuscript";
import type { ChapterPlan, Layout } from "./takeover-chapter.ts";
import type { Place, WordReading, WordUnkeptKind } from "./word-reading.ts";

export interface Carried {
  italic: number;
  bold: number;
  /** Stretches of text marked right-to-left, with their language where the file gives it. */
  right_to_left: number;
  block_quotes: number;
  list_items: number;
}

export function carried(read: Chapter): Carried {
  const out: Carried = {
    italic: 0,
    bold: 0,
    right_to_left: 0,
    block_quotes: 0,
    list_items: 0,
  };
  for (const event of read.blocks.flatMap((b) => b.inline)) {
    if (event.type !== "open") continue;
    if (event.format.type === "emphasis") out.italic++;
    else if (event.format.type === "strong") out.bold++;
    else if (event.format.dir === "rtl") out.right_to_left++;
  }
  const count = (node: Node, quoted: boolean): void => {
    if (node.type === "quote") {
      if (!quoted) out.block_quotes++;
      for (const child of node.children) count(child, true);
    } else if (node.type === "list") {
      out.list_items += node.items.length;
      for (const child of node.items.flat()) count(child, quoted);
    }
  };
  for (const node of [...read.body, ...read.notes.flatMap((n) => n.children)])
    count(node, false);
  return out;
}

const UNKEPT: Record<WordUnkeptKind, string> = {
  underline: "underlining",
  strikethrough: "strikethrough: the struck text is written as ordinary text",
  superscript: "superscript: the text is written on the line",
  subscript: "subscript: the text is written on the line",
  small_capitals: "small capitals",
  all_capitals: "all capitals set as formatting: the text is written as typed",
  highlighting: "highlighting",
  roman_in_italic: "roman text set off inside an italic style",
  unbold_in_bold: "text without bold set off inside a bold style",
  link: "links: the words are written, the targets are not",
};

const STYLES: Record<Style, string> = {
  emphasis: "italic",
  strong: "bold",
  language: "right-to-left direction",
};

/** One line for each kind of thing not kept, with every place it was. */
export function layoutLosses(request: {
  reading: Pick<WordReading, "document" | "unkept">;
  found: Layout;
  planned: ChapterPlan;
  written: Written;
  position: (paragraph: number, start?: number, end?: number) => string;
  place: (place: Place) => string;
}): string[] {
  const { reading, found, planned, position } = request;
  const paragraphs = reading.document.paragraphs;
  const kinds = new Map<string, string[]>();
  const lose = (kind: string, at: string) =>
    kinds.set(kind, [...(kinds.get(kind) ?? []), at]);
  // A reference list is carried as sources, whose records hold no formatting; the coverage says so.
  const listed = (paragraph: number | undefined) =>
    paragraph !== undefined && found.listed.has(paragraph);

  for (const one of reading.unkept) {
    if (listed(one.place.paragraph)) continue;
    lose(
      UNKEPT[one.kind],
      `${request.place(one.place)}${one.detail === undefined ? "" : ` to ${one.detail}`}`,
    );
  }
  for (const one of request.written.unwritten) {
    lose(
      `${STYLES[one.style]} that the markup cannot mark where it stands`,
      `${position(one.from!)}: "${one.text}"`,
    );
  }
  for (const one of planned.lost.replaced) {
    lose(
      "italic, bold, or direction inside text that became a citation marker",
      position(one.paragraph, one.start, one.end),
    );
  }
  const detached = new Set([...found.detached].flatMap((n) => n.paragraphs));
  for (const [index, paragraph] of paragraphs.entries()) {
    if (listed(index)) continue;
    if (
      paragraph.styles &&
      (paragraph.location === "table" || detached.has(index))
    ) {
      lose(
        "italic, bold, or direction in text kept unconverted",
        position(index),
      );
    }
    if (paragraph.location === "caption") {
      lose(
        "captions' role: each is written as an ordinary paragraph, since the markup has a caption only inside a figure or table block",
        position(index),
      );
    }
  }
  for (const one of planned.lost.listLabels) {
    lose(
      "list numbers in another form than 1. or 1), written as plain numbers",
      `${position(one.paragraph)}, Word's form ${one.label}`,
    );
  }
  for (const one of planned.lost.listDelimiters) {
    lose(
      "list numbers followed by another mark than in Word, so that two lists side by side stay apart",
      `${position(one.paragraph)}, Word's ${one.number}${one.from} written as ${one.number}${one.to}`,
    );
  }
  for (const paragraph of planned.lost.listDepths)
    lose(
      "list items written at a shallower depth than Word shows",
      position(paragraph),
    );
  return [...kinds].map(
    ([kind, places]) => `${kind}: ${places.length} (${places.join("; ")})`,
  );
}
