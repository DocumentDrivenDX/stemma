// Record states for the graph export (CONTRACT-005 J, `stemma.states/0`). Only
// states that can be computed from the files the data identity covers (record
// files, stemma.json, rules.md, source files and manuscript files) are given.
// A record with no state has not been shown to be clear of anything.
import { compareCodePoints, type Corpus, idOf, isObject, isRetired, type LoadedFile } from "@stemma/records";
import { annotate } from "./annotations.ts";
import { sortResults } from "./findings.ts";
import { SourceTexts } from "./matching/texts.ts";
import type { Result } from "./report.ts";
import { isReviewed } from "./review.ts";
import { guarded, IMPLEMENTED_CHECKS, unreviewedItems } from "./run.ts";

export type RecordState = "unreviewed" | "retired_link" | "support_missing" | "support_stale" | "support_unsupported" | "annotated" | "open_finding";

export const COMPUTED_STATES: RecordState[] = [
  "unreviewed", "retired_link", "annotated", "open_finding", "support_missing", "support_stale", "support_unsupported",
];
export const NOT_COMPUTED_STATES: RecordState[] = [];

/**
 * The state a `support.current` result gives its claim, whether or not a note
 * dismisses it. A verdict of partly supported has no state of its own: calling
 * it unsupported would misreport it, so it shows as an open finding and in the
 * claim's support record.
 */
const SUPPORT_STATES: Record<string, RecordState> = {
  missing: "support_missing", passage_changed: "support_missing", stale: "support_stale",
  unsupported: "support_unsupported", no_source_passage: "support_unsupported",
};

/**
 * The checks behind `open_finding` and `annotated`: each reads nothing but what
 * the data identity covers, and not the tools on this machine or a saved
 * catalogue lookup.
 */
export const STATE_CHECKS = [
  "record.valid", "source.held", "source.pages", "source.labels", "source.footnotes", "source.changed",
  "cite.key", "bib.uncited", "quote.present", "quote.page", "locator.extent", "number.present", "claim.complete",
  "claim.inactive", "cite.unlinked", "draft.marked", "quote.self", "support.current",
  "construct.complete", "construct.credit",
];

/** The other checks this version runs, with why their findings give no state. */
export const CHECKS_WITHOUT_STATE: Record<string, string> = {
  "project.binary": "reads which files git holds",
  "source.original": "depends on the versions of the conversion tools",
  "meta.source": "reads saved catalogue lookups",
  "meta.resolver": "reads saved catalogue lookups",
  "id.resolves": "reads saved catalogue lookups",
  "coordinate.stray": "reads research notes",
  "catalog.incomplete": "reads the checkout and its git history",
  "catalog.revert_resurrected": "reads git history",
  "record.clash": "reports the versions of records withheld from the explorer",
  "restricted.leak": "reads the restricted store outside the project, which nothing made from records reads",
};

export interface RecordStates {
  /** States by record ID, for records that are not retired; each list is sorted. */
  records: Map<string, RecordState[]>;
  computed: RecordState[];
  not_computed: RecordState[];
  checks: string[];
  /** Checks whose findings give no state: left out by design, or failed in this run. */
  checks_left_out: { check: string; why: string }[];
}

/** A chapter file is named by its record's ID (CONTRACT-006 A). */
const CHAPTER_FILE = /^manuscript\/(chp-[0-9a-z]+)\.md(?=$|, line )/;

/**
 * The chapter a finding is in, for one about a place in a chapter file that no
 * record in effect stands for: its subject is the file, or a citation ID with no
 * record, and its evidence says where in the file it is.
 */
function chapterOf(corpus: Corpus, found: Result, live: (file: LoadedFile) => boolean): string | undefined {
  const places = [found.subject, ...found.evidence.filter((e) => e.name === "manuscript_position").map((e) => e.value)];
  const id = places.map((place) => CHAPTER_FILE.exec(place)?.[1]).find((named) => named !== undefined);
  const file = id === undefined ? undefined : corpus.byId.get(id);
  return file && live(file) && file.data!.kind === "chapter" ? id : undefined;
}

/**
 * The record a finding is about: its subject or bound record, or the source file
 * a part belongs to; and failing those, the record of the chapter it is in.
 */
function recordOf(corpus: Corpus, found: Result, byPath: Map<string, string>, live: (file: LoadedFile) => boolean): string | undefined {
  const named = [found.subject, found.item?.record].find((id) => {
    const file = id === undefined ? undefined : corpus.byId.get(id);
    return file !== undefined && live(file);
  });
  return named ?? byPath.get(found.subject) ?? byPath.get(found.subject.replace(/^(sources\/[^/]+)\/.*$/, "$1/source.md"))
    ?? chapterOf(corpus, found, live);
}

export function recordStates(corpus: Corpus): RecordStates {
  const found = new Map<string, Set<RecordState>>();
  const live = (file: LoadedFile) => file.state === "ok" && file.data !== undefined && !isRetired(file.data) && idOf(file) !== undefined;
  const add = (id: string, state: RecordState) => {
    const file = corpus.byId.get(id);
    if (file && live(file)) found.set(id, (found.get(id) ?? new Set()).add(state));
  };

  for (const item of unreviewedItems(corpus)) add(item.record, "unreviewed");
  for (const file of corpus.records.filter(live)) {
    const id = idOf(file)!;
    if (isObject(file.data!.review) && !isReviewed(file)) add(id, "unreviewed");
    const retired = file.references.some((r) => {
      if (/^\/(legacy|retired)\//.test(r.field)) return false;
      const target = corpus.byId.get(r.id);
      return target?.data !== undefined && isRetired(target.data);
    });
    if (retired) add(id, "retired_link");
  }

  const context = { texts: new SourceTexts(corpus), tools: {} };
  const left = Object.entries(CHECKS_WITHOUT_STATE)
    .filter(([check]) => corpus.catalog || (!check.startsWith("catalog.") && check !== "record.clash"))
    .map(([check, why]) => ({ check, why }));
  const ran: string[] = [];
  const results = STATE_CHECKS.flatMap((check) => {
    const errors: string[] = [];
    const out = guarded(check, corpus, (c) => IMPLEMENTED_CHECKS[check]!(c, context), errors);
    if (errors.length > 0) {
      left.push({ check, why: "failed to run, which is a Stemma defect" });
      return [];
    }
    ran.push(check);
    return out;
  });
  const byPath = new Map(corpus.records.filter(live).map((f) => [f.path, idOf(f)!]));
  for (const result of annotate(corpus, sortResults(results))) {
    const record = recordOf(corpus, result, byPath, live);
    if (record === undefined) continue;
    if (result.open) add(record, "open_finding");
    if (result.annotations.length > 0) add(record, "annotated");
    const support = result.check === "support.current" ? SUPPORT_STATES[result.reason_code ?? ""] : undefined;
    if (support) add(record, support);
  }

  return {
    records: new Map([...found].sort(([a], [b]) => compareCodePoints(a, b)).map(([id, states]) => [id, [...states].sort()])),
    computed: [...COMPUTED_STATES],
    not_computed: [...NOT_COMPUTED_STATES],
    checks: ran,
    checks_left_out: left.sort((a, b) => compareCodePoints(a.check, b.check)),
  };
}
