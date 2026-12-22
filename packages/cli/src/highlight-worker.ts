import { type PdfPageRead, PdfUnreadable, readPdfPages } from "../../extract/src/index.ts";
import { locateOnPage } from "../../extract/src/pdf-highlight.ts";
import { noHighlight } from "../../core/src/highlight.ts";
import type { HighlightWork } from "../../server/src/highlighter.ts";
import { guard } from "./memory-guard.ts";
import type { FactsReply, FactsWork, ReadEnd, ReadPages, ReadWork } from "./pdf-reading.ts";
import { PdfFactsRefused, readPdfFacts } from "../../extract/src/pdf-facts.ts";

async function loadQuietly(): Promise<void> {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  } finally {
    Object.assign(console, { log, warn });
  }
}

const BATCH = 50;

async function whole(work: ReadWork): Promise<ReadEnd> {
  try {
    const bound = await guard(work.memory);
    if (work.loadedBefore) await loadQuietly();
    let pages: PdfPageRead[] = [];
    const rest = await readPdfPages(work.bytes, work.limits, (page, pieces) => {
      pages.push(page);
      if (work.held_per_piece) bound(Math.max(1, work.memory - pieces * work.held_per_piece));
      if (pages.length >= BATCH) {
        process.send!({ pages } satisfies ReadPages);
        pages = [];
      }
    });
    if (pages.length > 0) process.send!({ pages } satisfies ReadPages);
    return { rest };
  } catch (error) {
    if (error instanceof PdfUnreadable) return { problem: error.problem };
    return { failed: error instanceof Error ? error.message : String(error) };
  }
}

async function facts(work: FactsWork): Promise<FactsReply> {
  try {
    await guard(work.memory);
    await loadQuietly();
    return { facts: await readPdfFacts(work.bytes, work.limits) };
  } catch (error) {
    if (error instanceof PdfFactsRefused) return { problem: error.problem };
    return { failed: error instanceof Error ? error.message : String(error) };
  }
}

const page = (work: HighlightWork) => guard(work.memory)
  .then(() => locateOnPage(work.bytes, work.target))
  .catch(() => noHighlight("failed"));

process.on("disconnect", () => process.exit(0));
process.once("message", (work: HighlightWork | ReadWork | FactsWork) => {
  void ("job" in work ? facts(work) : "limits" in work ? whole(work) : page(work)).then((answer) => process.send!(answer));
});
