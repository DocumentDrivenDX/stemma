// What every string of a reviewer output passes through (FR-46; CONTRACT-002
// E1; CONTRACT-005 E). A reviewer package leaves the author's machine, so each
// string is treated as one that will be public.
import { type Corpus, EMAIL_WITHHELD, isLocalPath, isObject, isRetired, unsafeText } from "@stemma/records";
import { guardedEntries, recordedRestricted, WITHHELD_VALUE } from "./checks/restricted.ts";
import { type RestrictedMatcher, restrictedMatcher, type RestrictedRead } from "./restricted-match.ts";
import { SourceGuard } from "./source-guard.ts";

export const PATH_WITHHELD = "(withheld: it holds a path on a computer, or a key or password)";
export { EMAIL_WITHHELD };
export const WORDS_WITHHELD = "(withheld: recorded words are not sent to a reviewer)";

/**
 * How long an excerpt of source text a reviewer output may keep, in characters
 * (FR-46; CONTRACT-002 E1). The owner has not set it, so there is none and no
 * excerpt is kept. Setting it is the one change that would keep short ones.
 */
export const EXCERPT_LIMIT: number | undefined = undefined;

export type Redacted = { redacted: true };

/** A value that is source text, as a reviewer output may hold it. */
export function excerptOf(value: string): string | Redacted {
  return EXCERPT_LIMIT !== undefined && [...value].length <= EXCERPT_LIMIT ? value : { redacted: true };
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
/** A home directory written from `~`, which names a person's own files. */
const HOME_PATH = /(?:^|[\s"'`([{<=,;:|])~[\w.-]*[\\/][^\s]/;

export const holdsLocalPath = (value: string): boolean => unsafeText(value) !== undefined || isLocalPath(value) || HOME_PATH.test(value);

export interface Withheld { source_text: number; paths: number; restricted: number; emails: number }

/** The text with each email address in it replaced, and how many were. */
export function maskEmails(value: string): { text: string; count: number } {
  let count = 0;
  const text = value.replace(EMAIL, () => {
    count++;
    return EMAIL_WITHHELD;
  });
  return { text, count };
}

/** The bibliography fields that say where a work was published. Others, an abstract among them, can hold the work's own words. */
export const BIBLIOGRAPHY_FIELDS = new Set([
  "archive", "archive-place", "chapter-number", "collection-number", "collection-title", "container-title", "container-title-short", "edition",
  "event", "event-place", "genre", "issue", "medium", "number", "number-of-pages", "number-of-volumes", "page", "publisher", "publisher-place",
  "title-short", "version", "volume", "volume-title",
]);

/** Catalogue facts, which a reviewer output shows as recorded though a source states them too: titles, names, where it was published. */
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

/**
 * What can be compared for restricted values: the store's entries, and what
 * restricted records in the project still hold, so that a value is looked for
 * even where the store is absent.
 */
export function reviewerMatcher(corpus: Corpus, store: RestrictedRead): RestrictedMatcher {
  return restrictedMatcher([...guardedEntries(corpus, store), ...recordedRestricted(corpus).entries]);
}

export class ReviewerScrub {
  readonly guard: SourceGuard;
  readonly matcher: RestrictedMatcher;
  /** How often something was withheld from a string that was otherwise kept or replaced. */
  readonly withheld: Withheld = { source_text: 0, paths: 0, restricted: 0, emails: 0 };

  /** Titles and other catalogue facts, which a claim may name in full though a source states them too. */
  private readonly catalogue: string[];

  constructor(corpus: Corpus, store: RestrictedRead) {
    this.catalogue = catalogueWords(corpus);
    this.guard = new SourceGuard(corpus);
    this.matcher = reviewerMatcher(corpus, store);
  }

  /** Names, titles, locators and codes: no path, key, restricted value or email address. */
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

  /** Words a person or model wrote, which can also copy a source. */
  prose(value: string): string {
    const kept = this.meta(value);
    if (kept === WITHHELD_VALUE || kept === PATH_WITHHELD) return kept;
    const { text, count } = this.guard.withhold(kept, this.catalogue);
    this.withheld.source_text += count;
    return text;
  }
}

/** Every string a value holds, so that source text is read once for all of them. */
export function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const one of value) stringsOf(one, out);
  else if (typeof value === "object" && value !== null) for (const one of Object.values(value)) stringsOf(one, out);
  return out;
}
