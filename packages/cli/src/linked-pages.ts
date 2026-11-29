// The linked rendering (CONTRACT-006 H): the same book typeset again with a link
// around each sentence's words, where those links lie on its pages, and how its
// lines compare with the PDF made without them. The pinned pdf.js reads both
// PDFs, which the pinned Typst has just written.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LINKED_PDF, manuscriptOf, MOST_PAGES, type PageComparison, type PageKind, type PageRegion, sentenceClaims, sentenceLoci, SENTENCES_SCHEMA,
  type SentenceOnPages, type SentencePages,
} from "@stemma/core";
import { assetDirectory, openPdf } from "@stemma/extract";
import { type Book, compileTypst, SENTENCE_LINK, TYPST_VERSION } from "@stemma/publish";
import { type Corpus, isLocalPath, sha256 } from "@stemma/records";
import { quietly } from "./figure-images.ts";

interface ReadPage {
  width: number;
  height: number;
  /** Each line of the page's text with its height, its white space left out. */
  lines: string[];
  /** The linked sentences' numbers, with where each piece of their links lies. */
  links: { sentence: number; region: Omit<PageRegion, "page"> }[];
}

const share = (part: number, whole: number): number => Math.round(Math.min(1, Math.max(0, part / whole)) * 100_000) / 100_000;

function linesOf(items: unknown[]): string[] {
  const lines = new Map<number, [number, string][]>();
  for (const item of items as { str?: string; transform?: number[] }[]) {
    if (item.str === undefined || item.str.trim() === "") continue;
    // Heights to the half point.
    const at = Math.round(item.transform![5]! * 2) / 2;
    lines.set(at, [...lines.get(at) ?? [], [item.transform![4]!, item.str]]);
  }
  return [...lines].sort((a, b) => b[0] - a[0]).map(([at, held]) => `${at} ${held.sort((a, b) => a[0] - b[0]).map(([, str]) => str).join("").replace(/\s+/g, "")}`);
}

async function readPages(path: string): Promise<ReadPage[]> {
  return quietly(async () => {
    const { task } = await openPdf(new Uint8Array(readFileSync(path)), assetDirectory(), true);
    try {
      const document = await task.promise;
      if (document.numPages > MOST_PAGES) throw new Error(`The PDF has more than ${MOST_PAGES} pages, which is more than the explorer shows.`);
      const pages: ReadPage[] = [];
      for (let number = 1; number <= document.numPages; number++) {
        const page = await document.getPage(number);
        const view = page.getViewport({ scale: 1 });
        const links: ReadPage["links"] = [];
        for (const annotation of await page.getAnnotations() as { url?: string; unsafeUrl?: string; rect: number[]; quadPoints?: ArrayLike<number> | null }[]) {
          const address = annotation.unsafeUrl ?? annotation.url;
          if (!address?.startsWith(SENTENCE_LINK)) continue;
          const sentence = Number(address.slice(SENTENCE_LINK.length));
          // A link broken over lines may be one annotation with a quadrilateral for each line.
          const quads = annotation.quadPoints && annotation.quadPoints.length >= 8 ? annotation.quadPoints : undefined;
          const boxes = quads
            ? Array.from({ length: Math.floor(quads.length / 8) }, (_, i) => {
              const xs = [0, 2, 4, 6].map((k) => quads[i * 8 + k]!);
              const ys = [1, 3, 5, 7].map((k) => quads[i * 8 + k]!);
              return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            })
            : [annotation.rect];
          for (const box of boxes) {
            const [a, b] = view.convertToViewportPoint(box[0]!, box[1]!) as [number, number];
            const [c, d] = view.convertToViewportPoint(box[2]!, box[3]!) as [number, number];
            const left = share(Math.min(a, c), view.width);
            const top = share(Math.min(b, d), view.height);
            links.push({ sentence, region: { left, top, width: share(Math.abs(c - a), view.width), height: share(Math.abs(d - b), view.height) } });
          }
        }
        pages.push({ width: view.width, height: view.height, lines: linesOf((await page.getTextContent()).items), links });
        page.cleanup();
      }
      return pages;
    } finally {
      await task.destroy();
    }
  });
}

export function comparePages(linked: string[][], print: string[][]): PageComparison {
  const differing: number[] = [];
  for (let i = 0; i < Math.max(linked.length, print.length); i++) {
    if (JSON.stringify(linked[i]) !== JSON.stringify(print[i])) differing.push(i + 1);
  }
  return { state: differing.length === 0 ? "same_lines" : "differs", pages_differing: differing };
}

/**
 * Typesets the linked rendering of a book into `staging`, where the book's own
 * `book.pdf` and the copies of its images already are, and gives the map of its
 * sentences. `linked` is the same book built with links.
 */
export async function linkedPages(
  corpus: Corpus, linked: Book, mode: PageKind, made: { dataIdentity: string; version: string }, typst: string, staging: string,
): Promise<SentencePages> {
  const source = join(staging, "linked.typ");
  writeFileSync(source, linked.typ);
  try {
    compileTypst(typst, staging, source, join(staging, LINKED_PDF), linked.fonts.system);
  } finally {
    rmSync(source, { force: true });
  }
  const pages = await readPages(join(staging, LINKED_PDF));
  const print = await readPages(join(staging, "book.pdf"));

  const regions = new Map<number, PageRegion[]>();
  pages.forEach((page, i) => {
    for (const link of page.links) {
      const held = regions.get(link.sentence);
      const region = { page: i + 1, ...link.region };
      if (held) held.push(region);
      else regions.set(link.sentence, [region]);
    }
  });
  const numbers = new Map(linked.sentences.map((s, n) => [`${s.chapter} ${s.sentence}`, n]));
  const loci: SentenceOnPages[] = manuscriptOf(corpus).chapters.filter((c) => linked.chapterPaths.includes(c.path)).flatMap((chapter) => {
    const names = sentenceLoci(chapter);
    const claims = sentenceClaims(chapter);
    return chapter.sentences.map((sentence, n): SentenceOnPages => {
      const number = numbers.get(`${chapter.id} ${n}`);
      return {
        locus: names[n]!, chapter: chapter.id, sentence: sentence.sha256, claims: claims[n]!,
        citations: sentence.citations.map((c) => ({
          key: isLocalPath(c.key) ? "a withheld value" : c.key,
          ...(c.locator && !isLocalPath(c.locator.value) ? { locator: { label: c.locator.label, value: c.locator.value } } : {}),
        })),
        regions: (number === undefined ? undefined : regions.get(number)) ?? [],
      };
    });
  });
  return {
    schema: SENTENCES_SCHEMA, mode, data_identity: made.dataIdentity, stemma: made.version, typst: TYPST_VERSION,
    linked_pdf: { file: LINKED_PDF, sha256: sha256(readFileSync(join(staging, LINKED_PDF))) },
    pages: pages.map((p) => ({ width: p.width, height: p.height })),
    comparison: comparePages(pages.map((p) => p.lines), print.map((p) => p.lines)),
    loci,
  };
}
