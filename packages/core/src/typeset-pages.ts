
export const SENTENCES_SCHEMA = "stemma.sentences/0";

export const LINKED_PDF = "linked.pdf";
export const SENTENCES_FILE = "stemma.sentences.json";

export type PageKind = "draft" | "camera-ready";
export const PAGE_KINDS: readonly PageKind[] = ["draft", "camera-ready"];

export type PageSource = "preview" | PageKind;
export const PAGE_SOURCES: readonly PageSource[] = ["preview", ...PAGE_KINDS];

export interface Parity {
  state: "cannot_tell" | "differs";
  reasons: string[];
}

export interface PageRegion { page: number; left: number; top: number; width: number; height: number }

export interface SentenceOnPages {
  locus: string;
  chapter: string;
  sentence: string;
  claims: string[];
  citations: { key: string; locator?: { label: string; value: string } }[];
  regions: PageRegion[];
}

export interface PageComparison {
  state: "same_lines" | "differs";
  pages_differing: number[];
}

export function recordedComparisonWords(comparison: PageComparison): string {
  const differing = comparison.pages_differing;
  const recorded = comparison.state === "same_lines"
    ? "that each of its pages holds the same lines of text at the same heights as that page of book.pdf"
    : `that its lines differ from book.pdf's on page(s) ${differing.slice(0, 20).join(", ")}${differing.length > 20 ? " and more" : ""}, which would mean those pages are not the printed ones`;
  return `The build recorded ${recorded}. Such a comparison looks only at the lines of text and their heights: not where along a line a word stands, not pictures, and not how a page looks. Stemma has not repeated it here.`;
}

export function comparisonWords(comparison: PageComparison): string {
  const looked = "Only the lines of text and their heights are compared: not where along a line a word stands, not pictures, and not how a page looks.";
  const differing = comparison.pages_differing;
  return comparison.state === "same_lines"
    ? `Each of its pages holds the same lines of text at the same heights as that page of book.pdf. ${looked}`
    : `Its lines differ from book.pdf's on page(s) ${differing.slice(0, 20).join(", ")}${differing.length > 20 ? " and more" : ""}, so those pages are not the printed ones. ${looked}`;
}

export interface SentencePages {
  schema: typeof SENTENCES_SCHEMA;
  mode: PageKind;
  data_identity: string;
  stemma: string;
  typst: string;
  linked_pdf: { file: typeof LINKED_PDF; sha256: string };
  pages: { width: number; height: number }[];
  comparison: PageComparison;
  loci: SentenceOnPages[];
}

export const MOST_PAGES = 20_000;
const MOST_LOCI = 1_000_000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length <= 2000;
const digest = (value: unknown): boolean => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const share = (value: unknown): boolean => typeof value === "number" && value >= 0 && value <= 1;
const list = (value: unknown, most: number, each: (one: unknown) => boolean): boolean => Array.isArray(value) && value.length <= most && value.every(each);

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
  preview?: { parity: Parity; problems: string[] };
};

export type PagesAnswer =
  | ReadyPages
  | { state: "compiling"; kind: "preview"; seconds: number }
  | { state: "unavailable"; kind: PageSource; reason: string; why: string };

export const unavailablePages = (kind: PageSource, reason: string, why: string): PagesAnswer => ({ state: "unavailable", kind, reason, why });

export function pagesAnswer(kind: PageSource, made: SentencePages): ReadyPages {
  return {
    state: "ready", kind, pdf_sha256: made.linked_pdf.sha256, pages: made.pages, comparison: made.comparison, typst: made.typst,
    regions: Object.fromEntries(made.loci.map((l) => [l.locus, l.regions])),
  };
}
