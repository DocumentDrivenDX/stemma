// The checks that only a build can run (CONTRACT-002 C and F): whether the
// citation processor could format every citation as the records give it, whether
// every figure was placed, and whether what was built is what git holds. None of
// them stops a build.
import type { Corpus } from "@stemma/records";
import { result, sortResults } from "../findings.ts";
import type { ReportBody, Result } from "../report.ts";
import { label } from "../run.ts";
import { annotate } from "../annotations.ts";
import { cited } from "./cited.ts";

/** The check IDs a build adds to those of `check`. */
export const BUILD_CHECKS = ["build.uncommitted", "cite.format", "image.placement"] as const;

export type CiteFormatReason =
  | "no_source" | "unbound" | "reserved_text" | "version_differs" | "number_differs" | "quotation_not_generated";

export interface CiteFormatProblem {
  reason: CiteFormatReason;
  /** The citation: the chapter file and its place among the chapter's citations. Absent for a listed bibliography key. */
  at?: { path: string; citation: number };
  key: string;
  /** What exactly is wrong, from structured values only: never source or manuscript text. */
  problem: string;
  source?: string;
}

/** `cite.format`: one result for each problem, or one pass for a build with none. */
export function citeFormatResults(corpus: Corpus, problems: CiteFormatProblem[]): Result[] {
  const check = "cite.format";
  if (problems.length === 0) return [result({ check, outcome: "pass", subject: "project", locus: "formatting" })];
  // The uses of a chapter file stand in the order of its citations.
  const uses = new Map<string, ReturnType<typeof cited>["uses"]>();
  for (const use of cited(corpus).uses) {
    if (!use.written) continue;
    const held = uses.get(use.path);
    if (held) held.push(use);
    else uses.set(use.path, [use]);
  }
  const results = problems.map((one) => {
    const use = one.at ? uses.get(one.at.path)?.[one.at.citation] : undefined;
    return result({
      check, outcome: "fail", reason: one.reason,
      subject: use?.subject ?? "project",
      locus: `${use?.locus ?? `bibliography_include#${one.key}`}#format#${one.reason}`,
      ...(one.source === undefined ? {} : { source: one.source }),
      evidence: [
        ...(use?.where ?? []), { name: "key", class: "manuscript", value: one.key },
        { name: "problem", class: "metadata", value: one.problem },
      ],
      ...(use?.sentence ? { sentence: use.sentence } : {}),
    });
  });
  // One cause met twice at one place is one finding.
  return [...new Map(results.map((r) => [r.finding_key, r])).values()];
}

export interface UnplacedFigure { path: string; line: number; column: number; chapter: string; id: string }

/** `image.placement`: each figure a build could not place. This version places none. */
export const placementResults = (figures: UnplacedFigure[]): Result[] => figures.map((figure) => result({
  check: "image.placement", outcome: "fail", reason: "not_placed", subject: figure.path, locus: `${figure.chapter}#${figure.id}`,
  evidence: [
    { name: "manuscript_position", class: "location", value: `${figure.path}, line ${figure.line}, column ${figure.column}` },
    { name: "figure", class: "location", value: figure.id },
  ],
}));

/** `build.uncommitted`, from what git said (FR-39). */
export function uncommittedResults(tree: { available: boolean; commit?: string; changed: string[] }): Result[] {
  const check = "build.uncommitted";
  const of = (outcome: Result["outcome"], reason: string | undefined, evidence: Result["evidence"]) => [result({
    check, outcome, ...(reason ? { reason } : {}), subject: "project", locus: "working-tree", evidence,
  })];
  if (!tree.available) return of("unverifiable", "git_unavailable", []);
  const shown = tree.changed.slice(0, 20).map((path) => ({ name: "file", class: "location" as const, value: path }));
  const more = tree.changed.length > shown.length
    ? [{ name: "more_files", class: "metadata" as const, value: String(tree.changed.length - shown.length) }] : [];
  if (tree.commit === undefined) return of("fail", "no_commit", [...shown, ...more]);
  if (tree.changed.length > 0) return of("fail", "uncommitted_changes", [{ name: "commit", class: "metadata", value: tree.commit }, ...shown, ...more]);
  return of("pass", undefined, [{ name: "commit", class: "metadata", value: tree.commit }]);
}

/** What a build says of itself beside its results. */
export interface BuildFacts {
  citation_style: { id: string; placement: "notes"; stated?: string };
  /** BR-810: Chicago stays unverified until an approved example set passes. */
  style_status: "unverified";
  /** What the PDF does not keep, changes, or leaves out, in plain words. */
  notes: string[];
}

/**
 * The report of a build: every scripted check as it stands now with what only a
 * build checks, the notes that apply to those too, and the one label rule.
 */
export function buildBody(corpus: Corpus, checked: ReportBody, mode: "draft" | "camera-ready", added: Result[], facts: BuildFacts): ReportBody {
  const ran = new Set(added.map((r) => r.check));
  const results = sortResults([...checked.results, ...annotate(corpus, added)]);
  const notRun = checked.not_run.filter((n) => !ran.has(n.check));
  const count = (test: (r: Result) => boolean) => results.filter(test).length;
  return {
    ...checked, mode, results, not_run: notRun, build: facts,
    label: label(results, notRun),
    summary: {
      ...checked.summary,
      pass: count((r) => r.outcome === "pass"),
      fail: count((r) => r.outcome === "fail"),
      unverifiable: count((r) => r.outcome === "unverifiable"),
      open: count((r) => r.open),
      dismissed: count((r) => !r.open && r.annotations.some((a) => a.effect === "dismiss")),
      confirmed: count((r) => r.confirmed_by !== undefined),
      could_not_check: count((r) => r.outcome === "unverifiable"),
      not_implemented: notRun.filter((n) => n.reason === "not_implemented").length,
    },
  };
}
