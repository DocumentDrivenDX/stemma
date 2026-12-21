// Regressions for two audit findings of 2026-12-21: `quote.page` judges every
// occurrence of a quotation (CONTRACT-002 D) and tries a PDF's hyphen-stripped
// reading only where the words were not found as printed; and a kept HTTP status
// keeps only the start of its body instead of buffering all of it (SEC-013).
// Every source, address and word here is invented, and nothing uses the network.
import { describe, expect, test } from "bun:test";
import { canonical, type Corpus, loadCorpus } from "@stemma/records";
import { SourceTexts, runChecks } from "@stemma/core";
import { fetchBytes } from "@stemma/workspace";
import { occurrences } from "../packages/core/src/checks/quotes.ts";
import { content, project, type Page, VOLUME } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const bytes = (text: string) => new TextEncoder().encode(text);

/** A corpus over the given pages with one chapter quoting `chapter`. */
function corpus(chapter: string, pages: Page[]): Corpus {
  const made = content(project({ records: [], pages }));
  made.settings = { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", format: 0, project_id: "sourceviewtest" })) };
  made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

describe("quote.page judges every occurrence (CONTRACT-002 D)", () => {
  test("a quotation whose first fifty occurrences stand elsewhere still passes on the cited page", async () => {
    const sentence = "The reef grows slowly.";
    const pages: Page[] = [
      { label: "1", blocks: [{ role: "paragraph", content: Array.from({ length: 50 }, () => sentence).join(" ") }] },
      { label: "2", blocks: [{ role: "paragraph", content: sentence }] },
    ];
    const c = corpus(`# A chapter\n\nOne survey holds "${sentence}"[@volume1850 page="2"]\n`, pages);
    const body = runChecks(c, {}).body;
    const page = body.results.find((r) => r.check === "quote.page")!;
    expect(page.outcome).toBe("pass");
    expect(page.reason_code).toBeUndefined();
  });

  test("judging many occurrences stays linear in the text, not quadratic in the hits", () => {
    const sentence = "The reef grows slowly.";
    const repeat = 4000;
    const pages: Page[] = [{ label: "1", blocks: [{ role: "paragraph", content: Array.from({ length: repeat }, () => sentence).join(" ") }] }];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    // Warm the fold so only the search's scans are counted.
    for (const view of views) for (const stream of ["main", "notes"] as const) view.folded(stream);
    const real = String.prototype.indexOf;
    let scans = 0;
    String.prototype.indexOf = function (this: string, ...args: Parameters<String["indexOf"]>) {
      scans++;
      return real.apply(this, args);
    };
    let found;
    try {
      found = occurrences(views, sentence);
    } finally {
      String.prototype.indexOf = real;
    }
    expect(found).toHaveLength(repeat);
    // One pass over the places, not one pass per occurrence: a handful of scans per hit at most.
    expect(scans).toBeLessThan(repeat * 3 + 50);
  });
});

describe("quote.page reads a kept hyphen only where the words are not found as printed", () => {
  test("a printed match stops the search, so a hyphen-stripped hit on another page is not counted", () => {
    const pages: Page[] = [
      { label: "5", blocks: [{ role: "paragraph", content: "the well-known fact that reefs grow" }] },
      { label: "12", blocks: [{ role: "paragraph", content: "the wellknown fact that reefs grow" }] },
    ];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    const found = occurrences(views, "the well-known fact that reefs grow", ["well-|known"]);
    const labels = found.flatMap((o) => o.view.partsOf(o.stream, o.start, o.end).map((i) => o.view.part(i)?.label));
    // The words stand as printed on page 5, so the hyphen-stripped reading of page 12 is never tried.
    expect(labels).toEqual(["5"]);
  });

  test("a quotation nowhere as printed is still read without the hyphen the PDF kept", () => {
    const pages: Page[] = [{ label: "12", blocks: [{ role: "paragraph", content: "the wellknown fact that reefs grow" }] }];
    const c = corpus("", pages);
    const views = new SourceTexts(c).of(VOLUME).views;
    const found = occurrences(views, "the well-known fact that reefs grow", ["well-|known"]);
    expect(found).toHaveLength(1);
  });
});

describe("a kept HTTP status keeps only the start of its body (SEC-013)", () => {
  const realFetch = globalThis.fetch;
  test("a 404 with an endless body answers with 4096 bytes and reads no more of it", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        // Any reader that goes past the kept start is caught: only the start may be read.
        if (++pulled > 8) controller.error(new Error("the body was read past the kept start"));
        else controller.enqueue(new Uint8Array(1024).fill(pulled));
      },
    });
    globalThis.fetch = (async () => new Response(body, { status: 404 })) as unknown as typeof fetch;
    try {
      const got = await fetchBytes("https://203.0.113.7/reef.html", "stemma/test");
      expect(got.status).toBe(404);
      expect([...got.bytes]).toHaveLength(4096);
      expect(got.bytes[0]).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a 404 with a small body keeps what it has", async () => {
    globalThis.fetch = (async () => new Response("gone", { status: 404 })) as unknown as typeof fetch;
    try {
      const got = await fetchBytes("https://203.0.113.7/reef.html", "stemma/test");
      expect(got.status).toBe(404);
      expect(new TextDecoder().decode(got.bytes)).toBe("gone");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});