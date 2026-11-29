// Typeset pages and their sentence links (CONTRACT-006 H; CONTRACT-005 J, M
// "Typeset pages"; FR-65). A linked rendering is a second PDF with a link around
// each sentence's words. Where those links lie on its pages is all a map here
// says; which claims a sentence states is read from the files as they are now.
// This is browser-safe: the served page imports it.

export const SENTENCES_SCHEMA = "stemma.sentences/0";

/** The files a build writes beside its PDF for the explorer's pages. */
export const LINKED_PDF = "linked.pdf";
export const SENTENCES_FILE = "stemma.sentences.json";

/** A build's mode, which names the folder its pages are in. */
export type PageKind = "draft" | "camera-ready";
export const PAGE_KINDS: readonly PageKind[] = ["draft", "camera-ready"];

/** What the served page can ask for: a preview of the files as they are now, or a build's pages. The first is the one it opens on. */
export type PageSource = "preview" | PageKind;
export const PAGE_SOURCES: readonly PageSource[] = ["preview", ...PAGE_KINDS];

/**
 * Whether a preview's pages are those a build would print. There is no state for
 * "they match": Stemma has no tested comparison that could show it
 * (SD-012, BR-1206).
 */
export interface Parity {
  state: "cannot_tell" | "differs";
  /** For `differs`, what is known to differ. */
  reasons: string[];
}

/** A stretch of one page, as shares of its width and height from its top left corner. */
export interface PageRegion { page: number; left: number; top: number; width: number; height: number }

export interface SentenceOnPages {
  /** As `record trace` names it. */
  locus: string;
  chapter: string;
  /** The sentence's digest. */
  sentence: string;
  claims: string[];
  citations: { key: string; locator?: { label: string; value: string } }[];
  /** One for each piece of its words on a page, in the order the PDF holds them. Empty when none was found. */
  regions: PageRegion[];
}

/**
 * How the linked rendering compares with the PDF made without links. Lines of
 * text and their heights are compared, and nothing else: not where along a line
 * a word stands, not a picture, and not how a page looks.
 */
export interface PageComparison {
  state: "same_lines" | "differs";
  /** Page numbers from 1 whose lines differ, a page one of them lacks included. */
  pages_differing: number[];
}

/**
 * The same comparison as a file in a build's folder states it. Anything may have
 * written that file, so these are the build's record and no finding of the reader's.
 */
export function recordedComparisonWords(comparison: PageComparison): string {
  const differing = comparison.pages_differing;
  const recorded = comparison.state === "same_lines"
    ? "that each of its pages holds the same lines of text at the same heights as that page of book.pdf"
    : `that its lines differ from book.pdf's on page(s) ${differing.slice(0, 20).join(", ")}${differing.length > 20 ? " and more" : ""}, which would mean those pages are not the printed ones`;
  return `The build recorded ${recorded}. Such a comparison looks only at the lines of text and their heights: not where along a line a word stands, not pictures, and not how a page looks. Stemma has not repeated it here.`;
}

/** What the comparison found, in words, and what it does not look at. */
export function comparisonWords(comparison: PageComparison): string {
  const looked = "Only the lines of text and their heights are compared: not where along a line a word stands, not pictures, and not how a page looks.";
  const differing = comparison.pages_differing;
  return comparison.state === "same_lines"
    ? `Each of its pages holds the same lines of text at the same heights as that page of book.pdf. ${looked}`
    : `Its lines differ from book.pdf's on page(s) ${differing.slice(0, 20).join(", ")}${differing.length > 20 ? " and more" : ""}, so those pages are not the printed ones. ${looked}`;
}

/** `stemma.sentences.json` as a build writes it. */
export interface SentencePages {
  schema: typeof SENTENCES_SCHEMA;
  mode: PageKind;
  /** The data identity of the records and chapter files it was typeset from (CONTRACT-005 J). */
  data_identity: string;
  stemma: string;
  typst: string;
  linked_pdf: { file: typeof LINKED_PDF; sha256: string };
  /** Each page's width and height in points. */
  pages: { width: number; height: number }[];
  comparison: PageComparison;
  loci: SentenceOnPages[];
}

/** Most pages and sentences a map may hold, so that a file from outside cannot make the page hang. */
export const MOST_PAGES = 20_000;
const MOST_LOCI = 1_000_000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length <= 2000;
const digest = (value: unknown): boolean => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const share = (value: unknown): boolean => typeof value === "number" && value >= 0 && value <= 1;
const list = (value: unknown, most: number, each: (one: unknown) => boolean): boolean => Array.isArray(value) && value.length <= most && value.every(each);

/**
 * The map in a file of a project, which anything may have written: it is taken
 * only when it has the whole shape, and every region lies on one of its pages.
 */
export function sentencePagesOf(value: unknown): SentencePages | undefined {
  if (!isObject(value) || value.schema !== SENTENCES_SCHEMA || !PAGE_KINDS.includes(value.mode as PageKind)) return undefined;
  if (!digest(value.data_identity) || !text(value.stemma) || !text(value.typst)) return undefined;
  const { linked_pdf, pages, comparison, loci } = value;
  if (!isObject(linked_pdf) || linked_pdf.file !== LINKED_PDF || !digest(linked_pdf.sha256)) return undefined;
  const size = (one: unknown) => isObject(one) && typeof one.width === "number" && one.width > 0 && typeof one.height === "number" && one.height > 0;
  if (!list(pages, MOST_PAGES, size)) return undefined;
  const count = (pages as unknown[]).length;
  const numbered = (one: unknown) => Number.isInteger(one) && (one as number) >= 1;
  if (!isObject(comparison) || (comparison.state !== "same_lines" && comparison.state !== "differs") || !list(comparison.pages_differing, MOST_PAGES, numbered)) return undefined;
  const region = (one: unknown) => isObject(one) && numbered(one.page) && (one.page as number) <= count
    && share(one.left) && share(one.top) && share(one.width) && share(one.height);
  const cited = (one: unknown) => isObject(one) && text(one.key)
    && (one.locator === undefined || (isObject(one.locator) && text(one.locator.label) && text(one.locator.value)));
  const sentence = (one: unknown) => isObject(one) && text(one.locus) && text(one.chapter) && digest(one.sentence)
    && list(one.claims, 1000, text) && list(one.citations, 1000, cited) && list(one.regions, 10_000, region);
  return list(loci, MOST_LOCI, sentence) ? value as unknown as SentencePages : undefined;
}

export type ReadyPages = {
  state: "ready"; kind: PageSource; pdf_sha256: string; pages: SentencePages["pages"]; comparison: PageComparison; typst: string;
  regions: Record<string, PageRegion[]>;
  /** Only for a preview: how it stands to print, and what typesetting it found. */
  preview?: { parity: Parity; problems: string[] };
};

/** What the local server answers when the page asks for one kind of pages (CONTRACT-005 M, "Typeset pages"). */
export type PagesAnswer =
  | ReadyPages
  | { state: "compiling"; kind: "preview"; seconds: number }
  | { state: "unavailable"; kind: PageSource; reason: string; why: string };

export const unavailablePages = (kind: PageSource, reason: string, why: string): PagesAnswer => ({ state: "unavailable", kind, reason, why });

/** What the page is told of a map: where each sentence lies, and nothing of what it states. */
export function pagesAnswer(kind: PageSource, made: SentencePages): ReadyPages {
  return {
    state: "ready", kind, pdf_sha256: made.linked_pdf.sha256, pages: made.pages, comparison: made.comparison, typst: made.typst,
    regions: Object.fromEntries(made.loci.map((l) => [l.locus, l.regions])),
  };
}
