// What every string of a reviewer output passes through (FR-46; CONTRACT-002
// E1; CONTRACT-005 E). A reviewer package leaves the author's machine, so each
// string is treated as one that will be public.
import { type Corpus, isLocalPath, unsafeText } from "@stemma/records";
import { guardedEntries, recordedRestricted, WITHHELD_VALUE } from "./checks/restricted.ts";
import { type RestrictedMatcher, restrictedMatcher, type RestrictedRead } from "./restricted-match.ts";
import { SourceGuard } from "./source-guard.ts";

export const PATH_WITHHELD = "(withheld: it holds a path on a computer, or a key or password)";
export const EMAIL_WITHHELD = "[email address withheld]";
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

  constructor(corpus: Corpus, store: RestrictedRead) {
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
    return value.replace(EMAIL, () => {
      this.withheld.emails++;
      return EMAIL_WITHHELD;
    });
  }

  /** Words a person or model wrote, which can also copy a source. */
  prose(value: string): string {
    const kept = this.meta(value);
    if (kept === WITHHELD_VALUE || kept === PATH_WITHHELD) return kept;
    const { text, count } = this.guard.withhold(kept);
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
