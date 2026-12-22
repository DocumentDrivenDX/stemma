import { type Corpus, EMAIL_WITHHELD, isLocalPath, isObject, isRetired, unsafeText } from "@stemma/records";
import { guardedEntries, recordedRestricted, WITHHELD_VALUE } from "./checks/restricted.ts";
import { type RestrictedMatcher, restrictedMatcher, type RestrictedRead } from "./restricted-match.ts";
import { SourceGuard } from "./source-guard.ts";

export const PATH_WITHHELD = "(withheld: it holds a path on a computer, or a key or password)";
export { EMAIL_WITHHELD };
export const WORDS_WITHHELD = "(withheld: recorded words are not sent to a reviewer)";

export const EXCERPT_LIMIT: number | undefined = undefined;

export type Redacted = { redacted: true };

export function excerptOf(value: string): string | Redacted {
  return EXCERPT_LIMIT !== undefined && [...value].length <= EXCERPT_LIMIT ? value : { redacted: true };
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const HOME_PATH = /(?:^|[\s"'`([{<=,;:|])~[\w.-]*[\\/][^\s]/;

export const holdsLocalPath = (value: string): boolean => unsafeText(value) !== undefined || isLocalPath(value) || HOME_PATH.test(value);

export interface Withheld { source_text: number; paths: number; restricted: number; emails: number }

export function maskEmails(value: string): { text: string; count: number } {
  let count = 0;
  const text = value.replace(EMAIL, () => {
    count++;
    return EMAIL_WITHHELD;
  });
  return { text, count };
}

export const BIBLIOGRAPHY_FIELDS = new Set([
  "archive", "archive-place", "chapter-number", "collection-number", "collection-title", "container-title", "container-title-short", "edition",
  "event", "event-place", "genre", "issue", "medium", "number", "number-of-pages", "number-of-volumes", "page", "publisher", "publisher-place",
  "title-short", "version", "volume", "volume-title",
]);

export function catalogueWords(corpus: Corpus): string[] {
  return corpus.records.flatMap((f) => {
    const d = f.data;
    if (!d || isRetired(d)) return [];
    if (d.kind === "source") {
      const bib = Array.isArray(d.bib) ? d.bib.filter((b) => isObject(b) && BIBLIOGRAPHY_FIELDS.has(String(b.name).toLowerCase())) : [];
      return stringsOf([d.title ?? null, d.contributions ?? null, bib]);
    }
    if (d.kind === "agent") return stringsOf([d.name ?? null, d.variants ?? null]);
    return d.kind === "chapter" && typeof d.title === "string" ? [d.title] : [];
  });
}

export function reviewerMatcher(corpus: Corpus, store: RestrictedRead): RestrictedMatcher {
  return restrictedMatcher([...guardedEntries(corpus, store), ...recordedRestricted(corpus).entries]);
}

export class ReviewerScrub {
  readonly guard: SourceGuard;
  readonly matcher: RestrictedMatcher;
  readonly withheld: Withheld = { source_text: 0, paths: 0, restricted: 0, emails: 0 };

  private readonly catalogue: string[];

  constructor(corpus: Corpus, store: RestrictedRead) {
    this.catalogue = catalogueWords(corpus);
    this.guard = new SourceGuard(corpus);
    this.matcher = reviewerMatcher(corpus, store);
  }

  meta(value: string): string {
    if (holdsLocalPath(value)) {
      this.withheld.paths++;
      return PATH_WITHHELD;
    }
    if (!this.matcher.empty && this.matcher.touches(value)) {
      this.withheld.restricted++;
      return WITHHELD_VALUE;
    }
    const masked = maskEmails(value);
    this.withheld.emails += masked.count;
    return masked.text;
  }

  prose(value: string): string {
    const kept = this.meta(value);
    if (kept === WITHHELD_VALUE || kept === PATH_WITHHELD) return kept;
    const { text, count } = this.guard.withhold(kept, this.catalogue);
    this.withheld.source_text += count;
    return text;
  }
}

export function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const one of value) stringsOf(one, out);
  else if (typeof value === "object" && value !== null) for (const one of Object.values(value)) stringsOf(one, out);
  return out;
}
