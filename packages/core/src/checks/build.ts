import { type Corpus, digest } from "@stemma/records";
import { result, sortResults } from "../findings.ts";
import type { BuildFacts, Evidence, ReportBody, Result } from "../report.ts";
import { label } from "../run.ts";
import { annotate } from "../annotations.ts";
import { cited } from "./cited.ts";
import { figureEvidence, figureLocus } from "./images.ts";
import type { Figure } from "../figures.ts";

export const BUILD_CHECKS = [
  "build.archival_pdf", "build.chapter_left_out", "build.missing_character", "build.print_pdf", "build.uncommitted", "build.unconverted", "cite.format",
  "image.font", "image.placement", "image.vector", "package.leak",
] as const;

export interface NoArchivalPdf { reason: "tool_limit" | "cmyk_picture"; why: string; figures: string[] }

export const archivalResults = (missing: NoArchivalPdf | undefined): Result[] => (!missing ? [] : [result({
  check: "build.archival_pdf", outcome: "fail", reason: missing.reason, subject: "project", locus: "archival-pdf",
  evidence: [
    { name: "problem", class: "metadata", value: missing.why },
    ...listed("figure", missing.figures),
  ],
})]);

export const printResults = (missing: { reason: "bleed_not_understood" | "tool_limit"; why: string } | undefined): Result[] => (!missing ? [] : [result({
  check: "build.print_pdf", outcome: "fail", reason: missing.reason, subject: "project", locus: "print-pdf",
  evidence: [{ name: "problem", class: "metadata", value: missing.why }],
})]);

const LISTED = 20;

const listed = (name: string, values: string[]): Evidence[] => [
  ...values.slice(0, LISTED).map((value) => ({ name, class: "location" as const, value })),
  ...(values.length > LISTED ? [{ name: `more_${name}`, class: "metadata" as const, value: String(values.length - LISTED) }] : []),
];

export interface MissingCharacter {
  character: string;
  pages: number[];
  places: { path: string; line: number; text: string }[];
}

const codePoint = (character: string): string => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

export function missingCharacterResults(missing: MissingCharacter[], unnamed: number[]): Result[] {
  const check = "build.missing_character";
  if (missing.length === 0 && unnamed.length === 0) return [result({ check, outcome: "pass", subject: "project", locus: "characters" })];
  const pages = (of: number[]) => (of.length === 0 ? [{ name: "pdf_page", class: "location" as const, value: "not determined" }] : listed("pdf_page", of.map(String)));
  return [
    ...missing.map((one) => result({
      check, outcome: "fail", reason: "no_glyph", subject: "project",
      locus: `characters#${codePoint(one.character)}#${digest(one.places.map((p) => [p.path, p.text]))}`,
      keyedFrom: one.places.map((p) => p.text),
      evidence: [
        { name: "character", class: "manuscript", value: `${codePoint(one.character)} (${one.character})` },
        ...pages(one.pages),
        ...(one.places.length === 0
          ? [{ name: "manuscript_position", class: "location" as const, value: "on no chapter line: the text comes from a record or the citation formatter" }]
          : listed("manuscript_position", one.places.map((p) => `${p.path}, line ${p.line}`))),
      ],
    })),
    ...(unnamed.length === 0 ? [] : [result({
      check, outcome: "fail", reason: "not_identified", subject: "project", locus: "characters#not-identified", evidence: pages(unnamed),
    })]),
  ];
}

export interface UnconvertedBlock { path: string; line: number; chapter: string; id?: string; text: string }

export const unconvertedResults = (blocks: UnconvertedBlock[]): Result[] => blocks.map((block) => result({
  check: "build.unconverted", outcome: "fail", reason: "printed_as_written", subject: block.path,
  locus: `${block.chapter}#${block.id ?? ""}#${digest(block.text)}`,
  keyedFrom: [block.text],
  evidence: [
    { name: "manuscript_position", class: "location", value: `${block.path}, line ${block.line}` },
    ...(block.id === undefined ? [] : [{ name: "block", class: "location" as const, value: block.id }]),
  ],
}));

export interface LeftOutChapter { path: string; chapter: string }

export const leftOutResults = (chapters: LeftOutChapter[]): Result[] => chapters.map((one) => result({
  check: "build.chapter_left_out", outcome: "fail", reason: "record_retired", subject: one.path, locus: one.chapter,
  evidence: [{ name: "chapter_file", class: "location", value: one.path }, { name: "chapter_record", class: "location", value: one.chapter }],
}));

export type CiteFormatReason =
  | "no_source" | "unbound" | "reserved_text" | "version_differs" | "number_differs" | "quotation_not_generated";

export interface CiteFormatProblem {
  reason: CiteFormatReason;
  at?: { path: string; citation: number };
  key: string;
  problem: string;
  source?: string;
}

export function citeFormatResults(corpus: Corpus, problems: CiteFormatProblem[]): Result[] {
  const check = "cite.format";
  if (problems.length === 0) return [result({ check, outcome: "pass", subject: "project", locus: "formatting" })];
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
  return [...new Map(results.map((r) => [r.finding_key, r])).values()];
}

export type PlacementReason =
  | "no_image_record" | "file_not_read" | "file_differs" | "format_not_placed" | "no_converter" | "conversion_failed" | "typesetter_refused";

export interface UnplacedFigure { figure: Figure; reason: PlacementReason; why: string; file?: string }

export const placementResults = (unplaced: UnplacedFigure[]): Result[] => unplaced.map(({ figure, reason, why, file }) => result({
  check: "image.placement", outcome: "fail", reason, subject: figure.path, locus: figureLocus(figure),
  evidence: [
    ...figureEvidence(figure),
    ...(file === undefined ? [] : [{ name: "image_file", class: "location" as const, value: file }]),
    { name: "problem", class: "metadata", value: why },
  ],
}));

export interface VectorFinding {
  figure: Figure;
  file?: string;
  check: "image.vector" | "image.font";
  outcome: "pass" | "fail" | "unverifiable";
  reason?: "content_changes" | "font_may_differ" | "font_not_embedded" | "not_inspected";
  detail?: string;
}

export const vectorResults = (found: VectorFinding[]): Result[] => found.map(({ figure, file, check, outcome, reason, detail }) => result({
  check, outcome, ...(reason ? { reason } : {}), subject: figure.path, locus: figureLocus(figure),
  evidence: [
    ...figureEvidence(figure),
    ...(file === undefined ? [] : [{ name: "image_file", class: "location" as const, value: file }]),
    ...(detail === undefined ? [] : [{ name: "found", class: "metadata" as const, value: detail }]),
  ],
}));

export const carriedMetadataResults = (carried: { output: string; kinds: string[] }[]): Result[] => carried.map(({ output, kinds }) => result({
  check: "image.metadata", outcome: "fail", reason: "carried_into_pdf", subject: "project", locus: `built#${output}`,
  evidence: [
    { name: "output", class: "location", value: output },
    { name: "metadata_found", class: "metadata", value: `${kinds.join("; ")}. The values are not repeated.` },
  ],
}));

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

export function buildBody(corpus: Corpus, checked: ReportBody, mode: "draft" | "camera-ready" | "reviewer", added: Result[], facts: BuildFacts): ReportBody {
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
