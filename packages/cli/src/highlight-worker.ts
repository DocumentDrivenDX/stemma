import { type PdfPageRead, PdfUnreadable, readPdfPages, readPdfTexts } from "../../extract/src/index.ts";
import { locateOnPage } from "../../extract/src/pdf-highlight.ts";
import { noHighlight } from "../../core/src/highlight.ts";
import { embeddedPictureMetadata } from "../../core/src/images.ts";
import type { HighlightWork } from "../../server/src/highlighter.ts";
import { guard } from "./memory-guard.ts";
import type { FactsReply, FactsWork, FigureReply, FigureWork, ReadEnd, ReadPages, ReadWork, TextsReply, TextsWork } from "./pdf-reading.ts";
import { PdfFactsRefused, readPdfFacts } from "../../extract/src/pdf-facts.ts";
import { readPdfFigure } from "../../extract/src/pdf-figure.ts";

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

async function texts(work: TextsWork): Promise<TextsReply> {
  try {
    await guard(work.memory);
    await loadQuietly();
    const metadata = embeddedPictureMetadata(work.bytes, true);
    try {
      return { metadata, texts: await readPdfTexts(work.bytes, work.limits) };
    } catch (error) {
      if (error instanceof PdfUnreadable) return { metadata, problem: error.problem };
      throw error;
    }
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
}

async function figure(work: FigureWork): Promise<FigureReply> {
  try {
    await guard(work.memory);
    await loadQuietly();
    return { figure: await readPdfFigure(work.bytes) };
  } catch (error) {
    if (error instanceof PdfUnreadable) return { problem: error.problem };
    return { failed: error instanceof Error ? error.message : String(error) };
  }
}

type Work = HighlightWork | ReadWork | FactsWork | TextsWork | FigureWork;

function answer(work: Work) {
  if ("job" in work) return work.job === "facts" ? facts(work) : work.job === "texts" ? texts(work) : figure(work);
  return "limits" in work ? whole(work) : page(work);
}

const page = (work: HighlightWork) => guard(work.memory)
  .then(() => locateOnPage(work.bytes, work.target))
  .catch(() => noHighlight("failed"));

process.on("disconnect", () => process.exit(0));
process.once("message", (work: Work) => {
  void answer(work).then((reply) => process.send!(reply));
});
