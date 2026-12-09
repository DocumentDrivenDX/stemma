// Spot-check working PDF generator (CONTRACT-002 B; SEC-010).
// Every string from records or source text passes through `lit()` (`#"..."`) so
// no project text ever becomes Typst markup or code. Highlight boxes come only
// from Stemma's SHA-256-verified PDF highlighter (CONTRACT-005 M).
import { ESTIMATE_METHODS, type Highlight, type HighlightBox } from "@stemma/core";
import { literal } from "./blocks.ts";

export interface SpotCheckPage {
  index: number;
  label?: string;
  /** Source text record ID used to resolve this page. */
  source_text?: string;
  /** File written inside the temporary Typst work directory, when the original is held and embeddable. */
  asset?: { file: string; kind: "pdf" | "image"; page?: number };
  /** Plain-language reason when no original page is embedded. */
  original_why?: string;
  original_state: "pdf" | "image" | "not_held" | "changed" | "physical" | "unsupported_type" | "no_page_mapping" | "too_large" | "unreadable";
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
  /** Requested printed pages that could not be found in the chosen source file. */
  missing_pages?: string[];
  pages: SpotCheckPage[];
}

export interface SpotCheckDocumentOptions {
  note?: string;
  stemmaVersion: string;
}

/** Emits a Typst string literal in markup context so no project character is parsed as Typst markup or code (SEC-010). */
const lit = (value: string): string => `#${literal(value)};`;

const ratio = (n: number): string => Math.max(0, Math.min(1, n)).toFixed(6);

function boxOverlays(boxes: HighlightBox[], estimated: boolean): string[] {
  if (estimated) {
    // CONTRACT-005 M: dashed outline with no tint, outside the area it marks.
    const stroke = `(paint: rgb(24, 84, 180), thickness: 0.9pt, dash: "dashed")`;
    return boxes.map((b) =>
      `      place(top + left, dx: calc.max(0pt, w * ${ratio(b.left)} - 1pt), dy: calc.max(0pt, h * ${ratio(b.top)} - 1pt), rect(width: w * ${ratio(b.width)} + 2pt, height: h * ${ratio(b.height)} + 2pt, fill: none, stroke: ${stroke}))`,
    );
  }
  const fill = `rgb(255, 224, 66, 92)`;
  const stroke = `0.7pt + rgb(180, 120, 0)`;
  return boxes.map((b) =>
    `      place(top + left, dx: w * ${ratio(b.left)}, dy: h * ${ratio(b.top)}, rect(width: w * ${ratio(b.width)}, height: h * ${ratio(b.height)}, fill: ${fill}, stroke: ${stroke}))`,
  );
}

function pageSection(page: SpotCheckPage): string {
  const lines: string[] = [];
  const labelText = [
    page.label ? `Page ${page.label} (index ${page.index})` : `Part index ${page.index}`,
    page.source_text ? `— source file ${page.source_text}` : "",
  ].filter(Boolean).join(" ");
  lines.push(`#text(weight: "bold", size: 9.5pt)[${lit(labelText)}]`);
  lines.push(`#v(3pt)`);

  if (page.asset) {
    if (page.highlight.state === "boxes") {
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: rgb(255, 248, 214), stroke: 0.6pt + rgb(196, 154, 24))[`,
        `  #text(size: 8.5pt, weight: "bold")[Exact highlight] #text(size: 8.5pt)[— placed from the PDF's drawing operators after verifying the original's SHA-256. Stemma cannot tell whether the printed shapes are those letters, and unlike the browser explorer this PDF packet does not inspect drawn pixels under each box. Confirm the passage on the page below.]`,
        `]`,
      );
    } else if (page.highlight.state === "estimate") {
      const detail = ESTIMATE_METHODS[page.highlight.method];
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: rgb(232, 242, 255), stroke: (paint: rgb(42, 102, 184), thickness: 0.7pt, dash: "dashed"))[`,
        `  #text(size: 8.5pt, weight: "bold")[ESTIMATE ON A SCAN] #text(size: 8.5pt)[— dashed outlines (no tint) come from the PDF's hidden recognition text; nothing verifies that they lie on the printed words. ${lit(detail)}]`,
        `]`,
      );
    } else {
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: luma(244), stroke: 0.5pt + luma(180))[`,
        `  #text(size: 8.5pt, weight: "bold")[Original page shown unhighlighted] #text(size: 8.5pt)[— ${lit(page.highlight.why)}]`,
        `]`,
      );
    }
    lines.push(`#v(5pt)`);
    const rawImage = page.asset.kind === "pdf"
      ? `image(${literal(page.asset.file)}, page: ${page.asset.page ?? 1})`
      : `image(${literal(page.asset.file)})`;
    const sizedImage = page.asset.kind === "pdf"
      ? `image(${literal(page.asset.file)}, page: ${page.asset.page ?? 1}, width: w, height: h)`
      : `image(${literal(page.asset.file)}, width: w, height: h)`;
    const overlays = page.highlight.state === "boxes"
      ? boxOverlays(page.highlight.boxes, false)
      : page.highlight.state === "estimate"
        ? boxOverlays(page.highlight.boxes, true)
        : [];
    // Measure the intrinsic image size and fit within both available width and height so boxes
    // align accurately on letter, CropBox, landscape, and tall pages without cropping.
    lines.push(
      `#layout(avail => {`,
      `  let sz = measure(${rawImage})`,
      `  let max_h = if avail.height == auto { 8.2in } else { calc.max(1in, avail.height - 4pt) }`,
      `  let scale = calc.min(avail.width / sz.width, max_h / sz.height)`,
      `  let w = sz.width * scale`,
      `  let h = sz.height * scale`,
      `  align(center, block(width: w, height: h, stroke: 0.6pt + luma(160), clip: true, {`,
      `    place(top + left, ${sizedImage})`,
      ...overlays,
      `  }))`,
      `})`,
    );
  } else {
    lines.push(
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: rgb(255, 241, 232), stroke: 0.6pt + rgb(196, 100, 40))[`,
      `  #text(size: 8.5pt, weight: "bold")[Original page not embedded (${lit(page.original_state)})] #text(size: 8.5pt)[— ${lit(page.original_why ?? "The recorded original could not be read.")}]`,
      `]`,
    );
    if (page.quoted || page.before || page.after) {
      lines.push(
        `#v(5pt)`,
        `#block(width: 100%, inset: 8pt, radius: 3pt, fill: luma(248), stroke: 0.4pt + luma(200))[`,
        `  #text(size: 8pt, fill: luma(90))[Converted source text (not a reading of the page):]`,
        `  #parbreak()`,
        `  #text(size: 9pt)[${lit(page.before ?? "")}${page.quoted ? `#highlight(fill: rgb(255, 232, 128))[#strong[${lit(page.quoted)}]]` : ""}${lit(page.after ?? "")}]`,
        `]`,
      );
    }
  }
  return lines.join("\n");
}

/** Generates a complete, self-contained Typst source for the spot-check working PDF. */
export function spotCheckTypst(items: SpotCheckItem[], options: SpotCheckDocumentOptions): string {
  const lines: string[] = [
    `#set page(paper: "us-letter", margin: (x: 0.55in, y: 0.55in), footer: align(right, text(size: 8pt, fill: luma(110))[Stemma ${lit(options.stemmaVersion)} spot-check packet — author working copy — page #context counter(page).display() of #context counter(page).final().first()]))`,
    `#set text(size: 9.5pt, lang: "en")`,
    `#block(width: 100%, inset: 9pt, radius: 3pt, fill: rgb(253, 236, 234), stroke: 0.8pt + rgb(180, 50, 40))[`,
    `  #text(weight: "bold", size: 10pt, fill: rgb(140, 28, 22))[AUTHOR WORKING PACKET — SPOT-CHECK ONLY (NOT FOR DISTRIBUTION)]`,
    `  #linebreak()`,
    `  #text(size: 8.5pt)[This packet embeds original source pages for ${items.length} item(s) so you can confirm passages directly on the page before revising. Original pages can show restricted positions, personal download stamps, or copyrighted material. Keep this working file on your own computer and do not share it without checking source rights and sensitive locations. Highlights come only from Stemma's SHA-256-verified PDF reader; scan estimates are dashed outlines and are not verified against the page image.]`,
    `]`,
  ];

  if (options.note) {
    lines.push(
      `#v(6pt)`,
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: luma(246), stroke: 0.5pt + luma(185))[`,
      `  #text(weight: "bold", size: 8.5pt)[Author / checking note: ]#text(size: 8.5pt)[${lit(options.note)}]`,
      `]`,
    );
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (i > 0) lines.push(`#pagebreak()`);
    else lines.push(`#v(8pt)`);

    const heading = `Item ${i + 1} of ${items.length} — ${item.id} (${item.kind})`;
    lines.push(
      `#text(weight: "bold", size: 12pt)[${lit(heading)}]`,
      `#v(3pt)`,
      `#block(width: 100%, inset: 7pt, radius: 3pt, fill: luma(249), stroke: 0.5pt + luma(205))[`,
      `  #text(size: 8.5pt)[#strong[Source: ]${lit(item.work)}${item.locator ? ` — #strong[Cited: ]${lit(item.locator)}` : ""}]`,
    );
    if (item.sentence) {
      lines.push(`  #linebreak()`, `  #text(size: 8.5pt)[#strong[Chapter sentence: ]${lit(item.sentence)}]`);
    }
    if (item.quotation) {
      lines.push(`  #linebreak()`, `  #text(size: 8.5pt)[#strong[Passage / quotation: ]${lit(item.quotation)}]`);
    }
    lines.push(`]`, `#v(5pt)`);

    // Always show why an item is not highlighted (e.g., citation_differs, changed, retired), even when fallback pages are shown.
    if (item.view_state !== "highlighted") {
      lines.push(
        `#block(width: 100%, inset: 7pt, radius: 3pt, fill: rgb(255, 241, 232), stroke: 0.6pt + rgb(196, 100, 40))[`,
        `  #text(size: 8.5pt)[#strong[Not highlighted (${lit(item.view_state)}): ]${lit(item.view_why)}]`,
        `]`,
        `#v(5pt)`,
      );
    }

    if (item.missing_pages && item.missing_pages.length > 0) {
      lines.push(
        `#block(width: 100%, inset: 6pt, radius: 3pt, fill: rgb(255, 248, 214), stroke: 0.5pt + rgb(196, 154, 24))[`,
        `  #text(size: 8.5pt)[#strong[Cited pages not found in the chosen source file: ]${lit(item.missing_pages.join(", "))}]`,
        `]`,
        `#v(5pt)`,
      );
    }

    if (item.pages.length > 0) {
      for (let p = 0; p < item.pages.length; p++) {
        if (p > 0) lines.push(`#pagebreak()`);
        lines.push(pageSection(item.pages[p]!));
      }
    }
  }

  return `${lines.join("\n")}\n`;
}
