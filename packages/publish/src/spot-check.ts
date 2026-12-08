// Spot-check working PDF generator (CONTRACT-002 B; SEC-010).
// Every string from records or source text passes through `literal()` so no
// project text ever becomes Typst markup. Highlight boxes come only from
// Stemma's SHA-256-verified PDF highlighter (CONTRACT-005 M).
import { ESTIMATE_METHODS, type Highlight, type HighlightBox } from "@stemma/core";
import { literal } from "./blocks.ts";

export interface SpotCheckPage {
  index: number;
  label?: string;
  /** File written inside the temporary Typst work directory, when the original is held and embeddable. */
  asset?: { file: string; kind: "pdf" | "image"; page?: number };
  /** Plain-language reason when no original page is embedded. */
  original_why?: string;
  original_state: "pdf" | "image" | "not_held" | "changed" | "physical" | "unsupported_type" | "no_page_mapping" | "too_large";
  highlight: Highlight;
  /** Converted source text fallback/context (shown beside or when the original is unavailable). */
  before?: string;
  quoted?: string;
  after?: string;
}

export interface SpotCheckItem {
  id: string;
  kind: "citation" | "passage";
  work: string;
  locator?: string;
  sentence?: string;
  quotation?: string;
  view_state: string;
  view_why: string;
  pages: SpotCheckPage[];
}

export interface SpotCheckDocumentOptions {
  note?: string;
  stemmaVersion: string;
}

const pct = (n: number): string => `${(Math.max(0, Math.min(1, n)) * 100).toFixed(3)}%`;

function boxOverlays(boxes: HighlightBox[], estimated: boolean): string[] {
  const fill = estimated ? "rgb(30, 100, 210, 48)" : "rgb(255, 224, 66, 92)";
  const stroke = estimated
    ? `(paint: rgb(24, 84, 180), thickness: 0.9pt, dash: "dashed")`
    : `0.7pt + rgb(180, 120, 0)`;
  return boxes.map((b) =>
    `  #place(top + left, dx: ${pct(b.left)}, dy: ${pct(b.top)}, rect(width: ${pct(b.width)}, height: ${pct(b.height)}, fill: ${fill}, stroke: ${stroke}))`,
  );
}

function pageSection(page: SpotCheckPage): string {
  const lines: string[] = [];
  const labelText = page.label ? `Page ${page.label} (index ${page.index})` : `Part index ${page.index}`;
  lines.push(`#text(weight: "bold", size: 9.5pt)[${literal(labelText)}]`);
  lines.push(`#v(3pt)`);

  if (page.asset) {
    if (page.highlight.state === "boxes") {
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: rgb(255, 248, 214), stroke: 0.6pt + rgb(196, 154, 24))[`,
        `  #text(size: 8.5pt, weight: "bold")[Exact highlight] #text(size: 8.5pt)[— placed from the PDF's drawing operators after verifying the original's SHA-256. Confirm the passage on the page below.]`,
        `]`,
      );
    } else if (page.highlight.state === "estimate") {
      const detail = ESTIMATE_METHODS[page.highlight.method];
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: rgb(232, 242, 255), stroke: (paint: rgb(42, 102, 184), thickness: 0.7pt, dash: "dashed"))[`,
        `  #text(size: 8.5pt, weight: "bold")[ESTIMATE ON A SCAN] #text(size: 8.5pt)[— dashed boxes come from the PDF's hidden recognition text; nothing verifies that they lie on the printed words. ${literal(detail)}]`,
        `]`,
      );
    } else {
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: luma(244), stroke: 0.5pt + luma(180))[`,
        `  #text(size: 8.5pt, weight: "bold")[Original page shown unhighlighted] #text(size: 8.5pt)[— ${literal(page.highlight.why)}]`,
        `]`,
      );
    }
    lines.push(`#v(5pt)`);
    const imageCall = page.asset.kind === "pdf"
      ? `image(${literal(page.asset.file)}, page: ${page.asset.page ?? 1}, width: 100%)`
      : `image(${literal(page.asset.file)}, width: 100%)`;
    const overlays = page.highlight.state === "boxes"
      ? boxOverlays(page.highlight.boxes, false)
      : page.highlight.state === "estimate"
        ? boxOverlays(page.highlight.boxes, true)
        : [];
    lines.push(
      `#align(center)[`,
      `  #block(width: 78%, stroke: 0.6pt + luma(160), clip: true)[`,
      `    #box(width: 100%)[`,
      `      #${imageCall}`,
      ...overlays,
      `    ]`,
      `  ]`,
      `]`,
    );
  } else {
    lines.push(
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: rgb(255, 241, 232), stroke: 0.6pt + rgb(196, 100, 40))[`,
      `  #text(size: 8.5pt, weight: "bold")[Original page not embedded (${literal(page.original_state)})] #text(size: 8.5pt)[— ${literal(page.original_why ?? "The recorded original could not be read.")}]`,
      `]`,
    );
    if (page.quoted || page.before || page.after) {
      lines.push(
        `#v(5pt)`,
        `#block(width: 100%, inset: 8pt, radius: 3pt, fill: luma(248), stroke: 0.4pt + luma(200))[`,
        `  #text(size: 8pt, fill: luma(90))[Converted source text (not a reading of the page):]`,
        `  #parbreak()`,
        `  #text(size: 9pt)[${literal(page.before ?? "")}#highlight(fill: rgb(255, 232, 128))[#strong[${literal(page.quoted ?? "")}]]${literal(page.after ?? "")}]`,
        `]`,
      );
    }
  }
  return lines.join("\n");
}

/** Generates a complete, self-contained Typst source for the spot-check working PDF. */
export function spotCheckTypst(items: SpotCheckItem[], options: SpotCheckDocumentOptions): string {
  const lines: string[] = [
    `#set page(paper: "us-letter", margin: (x: 0.55in, y: 0.55in), footer: align(right, text(size: 8pt, fill: luma(110))[Stemma ${literal(options.stemmaVersion)} spot-check packet — author working copy — page #context counter(page).display() of #context counter(page).final().first()]))`,
    `#set text(size: 9.5pt, lang: "en")`,
    `#block(width: 100%, inset: 9pt, radius: 3pt, fill: rgb(253, 236, 234), stroke: 0.8pt + rgb(180, 50, 40))[`,
    `  #text(weight: "bold", size: 10pt, fill: rgb(140, 28, 22))[AUTHOR WORKING PACKET — SPOT-CHECK ONLY (NOT FOR DISTRIBUTION)]`,
    `  #linebreak()`,
    `  #text(size: 8.5pt)[This packet embeds original source pages for ${items.length} item(s) so you can confirm passages directly on the page before revising. Highlights come only from Stemma's SHA-256-verified PDF reader; scan estimates are drawn dashed and are not verified against the page image. Do not share without checking source rights.]`,
    `]`,
  ];

  if (options.note) {
    lines.push(
      `#v(6pt)`,
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: luma(246), stroke: 0.5pt + luma(185))[`,
      `  #text(weight: "bold", size: 8.5pt)[Author / checking note: ]#text(size: 8.5pt)[${literal(options.note)}]`,
      `]`,
    );
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (i > 0) lines.push(`#pagebreak()`);
    else lines.push(`#v(8pt)`);

    const heading = `Item ${i + 1} of ${items.length} — ${item.id} (${item.kind})`;
    lines.push(
      `#text(weight: "bold", size: 12pt)[${literal(heading)}]`,
      `#v(3pt)`,
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: luma(249), stroke: 0.5pt + luma(205))[`,
      `  #text(size: 8.5pt)[#strong[Source: ]${literal(item.work)}${item.locator ? ` — #strong[Cited: ]${literal(item.locator)}` : ""}]`,
    );
    if (item.sentence) {
      lines.push(`  #linebreak()`, `  #text(size: 8.5pt)[#strong[Chapter sentence: ]${literal(item.sentence)}]`);
    }
    if (item.quotation) {
      lines.push(`  #linebreak()`, `  #text(size: 8.5pt)[#strong[Passage / quotation: ]${literal(item.quotation)}]`);
    }
    lines.push(`]`, `#v(6pt)`);

    if (item.pages.length === 0) {
      lines.push(
        `#block(width: 100%, inset: 7pt, radius: 3pt, fill: rgb(255, 241, 232), stroke: 0.6pt + rgb(196, 100, 40))[`,
        `  #text(size: 8.5pt)[#strong[No source page available (${literal(item.view_state)}): ]${literal(item.view_why)}]`,
        `]`,
      );
    } else {
      for (let p = 0; p < item.pages.length; p++) {
        if (p > 0) lines.push(`#pagebreak()`);
        lines.push(pageSection(item.pages[p]!));
      }
    }
  }

  return `${lines.join("\n")}\n`;
}
