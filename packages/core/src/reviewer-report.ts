// The check report and the disclosure as a reviewer package holds them
// (CONTRACT-002 E1 and B14; FR-45, FR-46). Both are made field by field from
// what may leave the project, so a field added to a report is not in a package
// until it is added here.
import { type Disclosure, renderDisclosure } from "./disclosure.ts";
import { excerptOf, type Redacted, type ReviewerScrub, stringsOf, WORDS_WITHHELD } from "./reviewer-scrub.ts";
import type { BuildFacts } from "./checks/build.ts";
import type { Outcome, ReportBody, Result, Summary } from "./report.ts";
import { type Coverage, coverageWords } from "./verification.ts";
import { printable } from "./render.ts";

/** A finding that could point a reader to a restricted site keeps only its check, its outcome and a count. */
const POINTING = new Set(["restricted.leak", "coordinate.stray"]);
const pointing = (r: Result): boolean => POINTING.has(r.check) || r.withheld === true;

/** What the packaged report and the package say of themselves. */
export const PACKAGE_STATEMENTS = [
  "A reviewer cannot rerun these checks from this package: it does not hold the project's source files or records in full.",
  "Source text is not in this package's report, explorer file or disclosure, not even short excerpts. Where the report quoted it, or quoted the manuscript, or showed a sentence, it says the value is redacted. A missing quotation is withheld material, not missing evidence.",
  "The PDF is the book as a build typesets it, with whatever it quotes, the quotations a build puts in its notes from the author's passages among them.",
  "The search for copied source text compares letters and digits. It does not find a paraphrase, a translation, a changed copy, words in a picture, or a copy shorter than about eight words that is not between quotation marks and that no record captured.",
  "No search shows that nothing gives away a restricted site. Place names, descriptions, pictures and unmarked sites are not caught.",
  "Support verdicts are recorded model judgments, not verification. Review marks, annotations and names are records of what someone said, not proof.",
] as const;

export const RESTRICTED_WARNING = "This package can disclose the position of a restricted site: a check found text that may give one away, or could not compare with the stored values. Where it is, is not said here.";

export interface PackagedEvidence { name: string; class: string; value: string | Redacted }

export interface PackagedResult {
  check: string;
  outcome: Outcome;
  reason_code?: string;
  subject: string;
  source?: string;
  sentence?: Redacted;
  evidence: PackagedEvidence[];
  fixes: string[];
  rules: string[];
  message: string;
  why: string;
  suggestions: string[];
  annotations: { id: string; effect: string; by: string; reason: Redacted }[];
  coverage_only?: boolean;
  confirmed?: true;
  open: boolean;
}

export interface PackagedReport {
  schema: "stemma.check-report/0";
  body: {
    mode: "reviewer";
    scope: "all";
    redaction: "reviewer";
    inputs: { corpus_sha256: string };
    tools: Record<string, string>;
    results: PackagedResult[];
    /** Findings that keep only their check, outcome and count. */
    withheld_results: { check: string; outcome: Outcome; open: boolean; count: number }[];
    not_run: ReportBody["not_run"];
    verification: { text: string; method: string; coverage: string }[];
    unreviewed: { record: string; kind: string; reason: string; locations: string[] }[];
    takeover_open_items: number;
    build?: { citation_style: BuildFacts["citation_style"]; style_status: BuildFacts["style_status"] };
    label: ReportBody["label"];
    summary: Summary;
    statements: string[];
    warnings: string[];
  };
}

/** A name that says who did something is cut to what kind of actor it was: a person, a model or software. */
export function actorKindOnly(by: string): string {
  const kind = /^\s*(person|model|software)\b/.exec(by)?.[1];
  return kind ?? "someone";
}

/** The files whose names Stemma gives. */
const NAMED_BY_STEMMA = /^(records\/[a-z-]+\/[a-z]{3}-[0-9a-z]{8,40}\.json|manuscript\/chp-[0-9a-z]{8,40}\.md|sources\/[a-z0-9-]+(\/(source\.md|(pages|sections)\/[ps]\d+\.md))?|stemma\.json|rules\.md|report\/(report\.json|template\.md)|book\.pdf)$/;
/** A value that is, as a whole or at its start, a file or folder of the project. */
const A_FILE = /^(records|sources|manuscript|research|report|build)\/|^[^\n]*\/[^\n/]*\.[A-Za-z0-9]{1,8}$|^\S+\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/**
 * Where a finding is. Any other file has a name its author gave it, which can
 * say anything, and the file is not in the package: only that is said.
 */
function place(value: string, scrub: ReviewerScrub): string {
  if (value.startsWith("research/")) return "a research note (not in this package)";
  if (A_FILE.test(value) && !NAMED_BY_STEMMA.test(value)) return "a file of the project (name withheld)";
  return scrub.meta(value);
}

/**
 * The evidence whose value a packaged report shows, by class. Each is an ID, a
 * file of the project, a count, a code or a catalogue fact. Every other value is
 * redacted, one a check adds later too: some are sentences that name who wrote a
 * record, quote a note, or give a file's own name.
 */
const SHOWN_EVIDENCE: Record<string, ReadonlySet<string>> = {
  location: new Set([
    "block", "changed_record", "chapter_file", "chapter_record", "citation_file", "claim_file", "claims", "comparison_file", "construct",
    "construct_file", "field", "figure", "file", "held_by", "held_by_retired_source", "image_record", "line", "lookup_file", "origin_source",
    "output", "own_claim", "passage", "pdf_page", "position", "positions", "record_file", "removed_citation", "replaced_by", "source_file",
    "source_text", "upstream_file", "retired_source_file",
  ]),
  metadata: new Set([
    "commit", "compared", "count", "differences_allowed", "effective_ppi", "extent", "form", "identifier", "kinds", "label", "labelled",
    "labels", "length", "match", "metadata_found", "more_files", "original_sha256", "pages_without_a_label", "parts", "pixels", "placed_size",
    "profile", "text_method", "threshold_ppi", "title_in_record", "year_in_record", "year_of_volume", "source_files_with_no_text",
  ]),
};

function packagedEvidence(found: Result["evidence"][number], scrub: ReviewerScrub): PackagedEvidence {
  const shown = SHOWN_EVIDENCE[found.class]?.has(found.name) === true;
  const value = !shown ? (found.class === "source_text" ? excerptOf(found.value) : { redacted: true as const })
    : found.class === "location" ? place(found.value, scrub) : scrub.prose(found.value);
  return { name: found.name, class: found.class, value };
}

function packagedResult(r: Result, scrub: ReviewerScrub): PackagedResult {
  return {
    check: r.check, outcome: r.outcome,
    ...(r.reason_code === undefined ? {} : { reason_code: r.reason_code }),
    subject: place(r.subject, scrub),
    ...(r.source === undefined ? {} : { source: scrub.meta(r.source) }),
    ...(r.sentence === undefined ? {} : { sentence: { redacted: true } as const }),
    evidence: r.evidence.map((e) => packagedEvidence(e, scrub)),
    fixes: [...r.fixes], rules: r.rules.map((rule) => scrub.meta(rule)),
    // Fixed template words, which hold no source or manuscript text.
    message: r.message, why: r.why, suggestions: [...r.suggestions],
    annotations: r.annotations.map((a) => ({ id: scrub.meta(a.id), effect: a.effect, by: actorKindOnly(a.by), reason: { redacted: true } })),
    ...(r.coverage_only ? { coverage_only: true } : {}),
    ...(r.confirmed_by === undefined ? {} : { confirmed: true as const }),
    open: r.open,
  };
}

function coverage(c: Coverage, scrub: ReviewerScrub): PackagedReport["body"]["verification"][number] {
  return { text: scrub.meta(c.text), method: scrub.meta(c.method), coverage: scrub.meta(coverageWords(c)) };
}

/** Reads source text once for every string the report and disclosure hold. */
export function prepareScrub(scrub: ReviewerScrub, ...values: unknown[]): void {
  scrub.guard.prepare(stringsOf(values));
}

export function packagedReport(body: ReportBody, scrub: ReviewerScrub, warnings: string[]): PackagedReport {
  const counts = new Map<string, PackagedReport["body"]["withheld_results"][number]>();
  for (const r of body.results.filter(pointing)) {
    const key = `${r.check}\0${r.outcome}\0${String(r.open)}`;
    const held = counts.get(key) ?? { check: r.check, outcome: r.outcome, open: r.open, count: 0 };
    held.count++;
    counts.set(key, held);
  }
  const takeover = body.takeover?.groups.reduce((sum, g) => sum + g.count, 0) ?? 0;
  return {
    schema: "stemma.check-report/0",
    body: {
      mode: "reviewer", scope: "all", redaction: "reviewer",
      inputs: { corpus_sha256: body.inputs.corpus_sha256 },
      tools: Object.fromEntries(Object.entries(body.tools).map(([name, version]) => [name, scrub.meta(version)])),
      results: body.results.filter((r) => !pointing(r)).map((r) => packagedResult(r, scrub)),
      withheld_results: [...counts.keys()].sort().map((key) => counts.get(key)!),
      not_run: body.not_run,
      verification: body.verification.map((c) => coverage(c, scrub)),
      unreviewed: body.unreviewed.map((u) => ({ record: scrub.meta(u.record), kind: u.kind, reason: u.reason, locations: u.locations.map((l) => place(l, scrub)) })),
      takeover_open_items: takeover,
      ...(body.build ? { build: { citation_style: { id: scrub.meta(body.build.citation_style.id), placement: body.build.citation_style.placement }, style_status: body.build.style_status } } : {}),
      label: body.label, summary: body.summary,
      statements: [...PACKAGE_STATEMENTS], warnings,
    },
  };
}

const shownValue = (value: string | Redacted): string => (typeof value === "string" ? printable(value) : "(redacted)");

/** The packaged report in words, made only from the packaged report. */
export function renderPackagedReport({ body }: PackagedReport): string {
  const open = body.results.filter((r) => r.open);
  const lines = [
    "CHECK REPORT, REVIEWER COPY",
    "",
    ...body.warnings.flatMap((w) => [`WARNING: ${w}`, ""]),
    body.label === "checked_clean"
      ? "Label: CHECKED CLEAN. The checks found nothing open. This does not mean the work is correct."
      : `Label: OPEN FINDINGS (${body.summary.open} open, ${body.summary.not_implemented} kind(s) of check not run). The work is not checked clean.`,
    `${body.unreviewed.length} cited item(s) are unreviewed or not admitted.`,
    "",
    ...body.statements.map((s) => `- ${s}`),
    "",
    "Open findings:",
    ...(open.length === 0 && !body.withheld_results.some((w) => w.open) ? ["  none"] : []),
    ...open.flatMap((r, i) => [
      "", `${i + 1}. ${r.outcome === "fail" ? "PROBLEM" : "COULD NOT CHECK"}: ${r.message}  [${r.check}]`,
      `   Why it matters: ${r.why}`, `   - ${printable(r.subject)}`,
      ...(r.sentence ? ["       sentence: (redacted)"] : []),
      ...r.evidence.map((e) => `       ${e.name.replaceAll("_", " ")}: ${shownValue(e.value)}`),
      ...r.annotations.map((a) => `       ${a.effect === "dismiss" ? "dismissed" : "explained"} by a ${a.by} (${a.id}); the reason is redacted`),
    ]),
    ...body.withheld_results.filter((w) => w.open).map((w) => `\n${w.check}: ${w.count} result(s), ${w.outcome}. Nothing more is said of them here.`),
  ];
  const settled = body.results.filter((r) => !r.open);
  lines.push("", `Results not open: ${settled.length}, ${settled.filter((r) => r.annotations.some((a) => a.effect === "dismiss")).length} of them dismissed by a note. Each is listed in report.json.`);
  for (const r of settled.filter((one) => one.annotations.length > 0)) {
    lines.push(`- ${r.check} on ${printable(r.subject)}: ${r.annotations.map((a) => `${a.effect === "dismiss" ? "dismissed" : "explained"} by a ${a.by}; the reason is redacted`).join("; ")}`);
  }
  if (body.verification.length > 0) lines.push("", "Source files, and how far each was compared and reviewed:", ...body.verification.map((v) => `- ${v.text} (${v.method}): ${v.coverage}`));
  return `${lines.join("\n")}\n`;
}

const UNREADABLE_PREFIX = "These record files cannot be read";

/** The disclosure with every recorded word withheld, names of people cut to their kind, and the rest scrubbed. */
export function packagedDisclosure(d: Disclosure, scrub: ReviewerScrub): Disclosure {
  const one = (value: string): string => scrub.meta(value);
  const maybe = (value: string | null): string | null => (value === null ? null : one(value));
  const shownNote = <T extends { id: string; effect: string; check: string; by: string; reason: string }>(a: T): T =>
    ({ ...a, id: one(a.id), by: actorKindOnly(a.by), reason: WORDS_WITHHELD });
  return {
    schema: d.schema, content_is: d.content_is, limits: [...d.limits], inputs: d.inputs, ai_use_recorded: d.ai_use_recorded,
    ...(d.no_ai_use === undefined ? {} : { no_ai_use: d.no_ai_use }),
    models: d.models.map((m) => ({
      name: scrub.prose(m.name), versions: m.versions.map(one), prompt_versions: m.prompt_versions.map(one),
      records: m.records, records_without_version: m.records_without_version,
    })),
    rules: { file: d.rules.file, standing_rules: d.rules.standing_rules.map((r) => ({ id: one(r.id), title: WORDS_WITHHELD })), limit: d.rules.limit },
    activities: d.activities.map((a) => ({
      record: one(a.record), mode: scrub.prose(a.mode), model: scrub.prose(a.model), model_version: maybe(a.model_version), prompt_version: maybe(a.prompt_version),
      role: a.role === null ? null : WORDS_WITHHELD, chapter: maybe(a.chapter), voice_profile: maybe(a.voice_profile), records: a.records.map(one),
      summary: WORDS_WITHHELD, at: one(a.at), retired: a.retired,
    })),
    records_by_models: d.records_by_models,
    support_judgments: d.support_judgments,
    // A file that cannot be read has whatever name someone gave it, so only how many there are is said.
    audit: { ...d.audit, not_counted: d.audit.not_counted.map(() => "a record file (name withheld)"), unexamined_sources: d.audit.unexamined_sources.map((s) => scrub.prose(s)) },
    authorship_marks: d.authorship_marks.map((m) => ({ version: scrub.prose(m.version), authorship: one(m.authorship), declared_by: actorKindOnly(m.declared_by), marks: m.marks })),
    authorship_marks_not_applying: d.authorship_marks_not_applying,
    review: d.review,
    findings: d.findings,
    annotations: {
      // A note on a finding that points at a coordinate would point there too.
      applying: d.annotations.applying.filter((a) => !POINTING.has(a.check)).map(shownNote),
      on_build_checks: d.annotations.on_build_checks.filter((a) => !POINTING.has(a.check)).map(shownNote),
      not_listed: d.annotations.not_listed.map(() => "an annotation file (name withheld)"),
    },
    not_recorded: d.not_recorded.map((n) => (n.startsWith(UNREADABLE_PREFIX)
      ? "Some record files cannot be read, so what they record is missing from every count here. Their names are withheld."
      : scrub.prose(n))),
  };
}

export function renderPackagedDisclosure(d: Disclosure): string {
  return `${[
    "REVIEWER COPY. Recorded words (summaries, roles, reasons and rule titles) are withheld, and people and software are named only by kind.",
    "A reviewer cannot recompute this statement from the package.", "",
    renderDisclosure(d),
  ].join("\n")}`;
}
