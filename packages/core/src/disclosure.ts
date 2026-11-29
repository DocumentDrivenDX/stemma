// The AI-use disclosure (FR-45; SD-009 BR-905 to BR-907; CONTRACT-002 B14),
// made by script from the project's records and one run of the checks. It calls
// no model and writes nothing, and holds no time and nothing of the computer, so
// that unchanged records give the same statement.
//
// It states only what is recorded and says what is not. A record that is absent
// shows nothing: not that no AI was used, and not that a person wrote or
// reviewed anything. A recorded mark, note or name is what someone declared.
import {
  checkRuleHeadings, compareCodePoints, type Corpus, idOf, isObject, isRetired, type Json, type JsonObject, type LoadedFile, normalizeSentence,
  sha256, showControls,
} from "@stemma/records";
import type { AnnotationListing, ListedAnnotation } from "./annotations.ts";
import { CONFIRMED_WHAT } from "./audit.ts";
import { hasManuscript } from "./checks/bibliography.ts";
import { BUILD_CHECKS } from "./checks/build.ts";
import { manuscriptOf } from "./checks/cited.ts";
import type { ReportBody } from "./report.ts";
import { carriesReview, isReviewed, takesPart } from "./review.ts";
import { takeoverOf } from "./suggestions.ts";

export const DISCLOSURE_SCHEMA = "stemma.disclosure/0";

/** What every disclosure says, whatever the project holds (REL-02, REL-03). */
export const DISCLOSURE_LIMITS = [
  "This statement is made by script from the project's records. It states what they record and no more. Work done outside Stemma, and AI work that nobody recorded, is not in it. A record of AI work exists only where someone ran the command that makes it.",
  "Where nothing is recorded, nothing is shown either way: it does not show that no AI was used, that a person wrote any text, or that anyone read or reviewed it.",
  "Claim-support verdicts are recorded judgments of a model. They are not verification, and they were not rerun at a build or for this statement.",
  "Review marks, authorship marks, annotations, and the names of who wrote a record are what someone recorded. They are not forgery-proof, and no one's identity is checked. A record or a file can be edited by hand.",
  "This is a statement about the tool's AI use. It is not the work's research methodology, which is not repeated here.",
] as const;

export const NO_AI_RECORDED = "No AI use is recorded in this project's records. This does not show that none occurred.";

export interface DisclosedModel {
  /** As the records write it. Nothing checks that this is the model that ran. */
  name: string;
  versions: string[];
  prompt_versions: string[];
  /** Records naming this model, retired ones included. */
  records: number;
  /** Of those, how many give no version of it. */
  records_without_version: number;
}

export interface DisclosedActivity {
  record: string; mode: string; model: string; model_version: string | null; prompt_version: string | null; role: string | null;
  chapter: string | null; voice_profile: string | null; records: string[]; summary: string; at: string; retired: boolean;
}

export interface KindCount { kind: string; count: number }

export interface Disclosure {
  schema: typeof DISCLOSURE_SCHEMA;
  content_is: string;
  limits: string[];
  inputs: { corpus_sha256: string; stemma: string };
  ai_use_recorded: boolean;
  /** Present only where nothing records any AI use. */
  no_ai_use?: string;
  models: DisclosedModel[];
  rules: { file: boolean; standing_rules: { id: string; title: string }[]; limit: string };
  activities: DisclosedActivity[];
  /** Records by who their stamps name. Retired records are counted. */
  records_by_models: { created: KindCount[]; changed: KindCount[] };
  support_judgments: { supported: number; partly_supported: number; unsupported: number; retired: number };
  audit: {
    rival_readings: number;
    rival_stage_notes: number;
    confirmed: number;
    /** What each of those has confirmed. */
    confirmed_means: typeof CONFIRMED_WHAT;
    /** Of the confirmed, those whose named result the checks still report as a failure. */
    confirmed_still_reported: number;
    suspected_with_evidence: number;
    suspected: number;
    retired: number;
    /** Records that break a record rule, which are counted nowhere above. */
    not_counted: string[];
    unexamined_sources: string[];
  };
  authorship_marks: { version: string; authorship: string; declared_by: string; marks: number }[];
  /** Marks that apply to nothing: they break a record rule or no longer hold the text they name. */
  authorship_marks_not_applying: number;
  review: {
    unreviewed: KindCount[];
    /** Records whose review mark applies. A mark records what was said. */
    marked_reviewed: KindCount[];
    /** What the cited claims, citations and plans reach that is unreviewed or not admitted. */
    reached_unreviewed: number;
    sources_not_admitted_cited: number;
  };
  findings: {
    label: ReportBody["label"]; open: number; dismissed: number; could_not_check: number; not_implemented: number;
    open_by_check: { check: string; count: number }[];
  };
  annotations: {
    applying: { id: string; effect: string; check: string; by: string; reason: string; finding_open: boolean }[];
    /** Notes on checks that only a build works out. Whether they apply is not worked out here. */
    on_build_checks: { id: string; effect: string; check: string; by: string; reason: string }[];
    not_listed: string[];
  };
  not_recorded: string[];
}

export interface DisclosureRequest {
  corpus: Corpus;
  /** One run of every check over the project as it is. */
  checks: ReportBody;
  annotations: AnnotationListing;
  stemma: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const optional = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

function counted(values: string[]): KindCount[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => compareCodePoints(a.kind, b.kind));
}

const actorKind = (stamp: unknown): string => (isObject(stamp) && isObject(stamp.by) ? text(stamp.by.kind) : "");

interface Named { versions: Set<string>; prompts: Set<string> }

/** Every model one record names: in a stamp, or in the `model` field of a record of a model's work. */
function modelsNamed(data: JsonObject): Map<string, Named> {
  const found = new Map<string, Named>();
  const add = (name: unknown, version: unknown, prompt: unknown) => {
    if (typeof name !== "string" || name.trim() === "") return;
    const entry = found.get(name) ?? { versions: new Set<string>(), prompts: new Set<string>() };
    found.set(name, entry);
    if (optional(version)) entry.versions.add(String(version));
    if (optional(prompt)) entry.prompts.add(String(prompt));
  };
  const walk = (value: Json | undefined) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isObject(value)) return;
    if (isObject(value.by) && value.by.kind === "model") add(value.by.name, value.by.version, value.by.prompt_version);
    for (const [name, one] of Object.entries(value)) {
      // Extensions and values kept from another format are not Stemma's statements of who did what.
      if (name !== "x" && name !== "legacy") walk(one as Json);
    }
  };
  walk(data);
  const prompt = data.kind === "support_record" && optional(data.prompt_version)
    ? `${text(data.prompt_id)}/${text(data.prompt_version)}` : data.prompt_version;
  add(data.model, data.model_version, prompt);
  return found;
}

function modelsOf(records: JsonObject[]): DisclosedModel[] {
  const all = new Map<string, Named & { records: number; without: number }>();
  for (const data of records) {
    for (const [name, one] of modelsNamed(data)) {
      const entry = all.get(name) ?? { versions: new Set<string>(), prompts: new Set<string>(), records: 0, without: 0 };
      all.set(name, entry);
      entry.records++;
      if (one.versions.size === 0) entry.without++;
      for (const version of one.versions) entry.versions.add(version);
      for (const prompt of one.prompts) entry.prompts.add(prompt);
    }
  }
  const sorted = (values: Set<string>) => [...values].sort(compareCodePoints);
  return [...all].sort((a, b) => compareCodePoints(a[0], b[0])).map(([name, m]) => ({
    name, versions: sorted(m.versions), prompt_versions: sorted(m.prompts), records: m.records, records_without_version: m.without,
  }));
}

/** The standing rules of `rules.md` (CONTRACT-001 J), by their headings. */
function standingRules(corpus: Corpus): { id: string; title: string }[] {
  if (!corpus.rules?.bytes) return [];
  const content = new TextDecoder().decode(corpus.rules.bytes);
  const lines = content.split(/\r?\n/);
  const wrong = new Set(checkRuleHeadings(content).map((p) => p.line));
  let fence = false;
  return lines.flatMap((line, i) => {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const rule = fence || wrong.has(i + 1) ? null : /^## (RULE-\d{3,}) (\S.*)$/.exec(line);
    return rule ? [{ id: rule[1]!, title: rule[2]!.trim() }] : [];
  });
}

function activityOf(file: LoadedFile): DisclosedActivity {
  const data = file.data!;
  return {
    record: idOf(file) ?? file.path, mode: text(data.mode), model: text(data.model), model_version: optional(data.model_version),
    prompt_version: optional(data.prompt_version), role: optional(data.role), chapter: optional(data.chapter),
    voice_profile: optional(data.voice_profile), records: strings(data.records), summary: text(data.summary),
    at: isObject(data.performed) ? text(data.performed.at) : "", retired: isRetired(data),
  };
}

function auditOf(files: LoadedFile[], checks: ReportBody): Disclosure["audit"] {
  const findings = files.filter((f) => f.data!.kind === "audit_finding");
  const inEffect = findings.filter((f) => !isRetired(f.data!) && takesPart(f));
  const failing = new Set(checks.results.filter((r) => r.outcome === "fail").map((r) => r.finding_key));
  const repairs = inEffect.filter((f) => f.data!.stage === "citation_repair");
  const confirmed = repairs.filter((f) => f.data!.status === "confirmed");
  const suspected = repairs.filter((f) => f.data!.status !== "confirmed");
  const evidenced = (f: LoadedFile) => isObject(f.data!.result) || strings(f.data!.passages).length > 0;
  const rival = inEffect.filter((f) => f.data!.stage === "rival_reading");
  return {
    rival_readings: rival.filter((f) => typeof f.data!.rival === "string").length,
    rival_stage_notes: rival.filter((f) => typeof f.data!.rival !== "string").length,
    confirmed: confirmed.length,
    confirmed_means: CONFIRMED_WHAT,
    confirmed_still_reported: confirmed.filter((f) => isObject(f.data!.result) && failing.has(String(f.data!.result.finding_key))).length,
    suspected_with_evidence: suspected.filter(evidenced).length,
    suspected: suspected.filter((f) => !evidenced(f)).length,
    retired: findings.filter((f) => isRetired(f.data!)).length,
    not_counted: findings.filter((f) => !isRetired(f.data!) && !takesPart(f)).map((f) => f.path).sort(compareCodePoints),
    unexamined_sources: [...new Set(inEffect.flatMap((f) => strings(f.data!.unexamined_sources)))].sort(compareCodePoints),
  };
}

function marksOf(files: LoadedFile[]): Pick<Disclosure, "authorship_marks" | "authorship_marks_not_applying"> {
  const marks = files.filter((f) => f.data!.kind === "authorship_mark" && !isRetired(f.data!));
  const applying = marks.filter((f) => takesPart(f) && typeof f.data!.text === "string" && f.data!.text_sha256 === sha256(normalizeSentence(f.data!.text)));
  const groups = new Map<string, Disclosure["authorship_marks"][number]>();
  for (const { data } of applying) {
    const by = isObject(data!.marked) && isObject(data!.marked.by) ? data!.marked.by : {};
    const row = { version: text(data!.version), authorship: text(data!.authorship), declared_by: `${text(by.kind)} ${text(by.name)}` };
    const key = JSON.stringify(row);
    const entry = groups.get(key) ?? { ...row, marks: 0 };
    entry.marks++;
    groups.set(key, entry);
  }
  return {
    authorship_marks: [...groups].sort((a, b) => compareCodePoints(a[0], b[0])).map(([, row]) => row),
    authorship_marks_not_applying: marks.length - applying.length,
  };
}

/** What the records do not say, each only where it bears on this project. */
function gaps(request: DisclosureRequest, files: LoadedFile[], activities: DisclosedActivity[], models: DisclosedModel[]): string[] {
  const { corpus } = request;
  const out: string[] = [];
  const live = activities.filter((a) => !a.retired);
  const noVersion = models.filter((m) => m.records_without_version > 0);
  if (noVersion.length > 0) {
    out.push(`Model version unknown: ${noVersion.map((m) => `${m.records_without_version} of ${m.records} record(s) naming ${JSON.stringify(m.name)} give none`).join("; ")}.`);
  }
  const without = (name: string, count: number) => { if (count > 0) out.push(`${name} unknown for ${count} of ${activities.length} record(s) of AI work.`); };
  without("Model version", activities.filter((a) => a.model_version === null).length);
  without("Prompt version", activities.filter((a) => a.prompt_version === null).length);
  if (models.some((m) => m.name.trim().toLowerCase() === "unknown")) out.push("The identity of a model is recorded as unknown.");

  const chapters = hasManuscript(corpus) ? manuscriptOf(corpus).chapters : [];
  for (const chapter of [...chapters].sort((a, b) => compareCodePoints(a.path, b.path))) {
    const naming = live.filter((a) => a.chapter === chapter.id).length;
    out.push(`${chapter.path}: ${naming === 0 ? "no record of AI work names this chapter, which does not show that none was done on it" : `${naming} record(s) of AI work name this chapter, which does not say which of its words they cover`}.${takeoverOf(corpus, corpus.byId.get(chapter.id)) === undefined ? "" : " Its text was taken over from a file; how that text was written before is not recorded."}`);
  }
  out.push("Who wrote a passage is recorded only where an authorship mark holds that exact text for one version. Marks are not matched with the manuscript here; a report's evidence ledger matches them sentence by sentence. Text with no mark has no recorded writer, and nothing here says that a person wrote it.");
  out.push("No kind of record says that anyone reviewed the manuscript's text or this statement, so nothing here says that anyone did. Review marks are on records only, and records of AI work, support judgments and audit findings carry none.");
  const people = files.filter((f) => ["person", "software"].includes(actorKind(f.data!.created))).length;
  if (people > 0) out.push(`${people} record(s) name a person or software as their writer. That does not show that no AI helped make them.`);
  out.push("Which standing rules, if any, a piece of AI work was given or followed is not recorded.");
  out.push("What was sent to a model is not recorded.");
  const recognized = [...corpus.texts.values()].filter((t) => t.manifest.data?.method === "ocr").length;
  if (recognized > 0) out.push(`${recognized} source text(s) came from character recognition. Whether the tool that read them used AI is not recorded as such.`);
  if (corpus.research.length > 0) out.push(`${corpus.research.length} research note file(s) are prose with no record of who or what wrote them.`);
  const unreadable = corpus.records.filter((f) => f.state !== "ok").map((f) => f.path).sort(compareCodePoints);
  if (unreadable.length > 0) out.push(`These record files cannot be read, so what they record is missing from every count here: ${unreadable.join(", ")}.`);
  return out;
}

const line = (value: string): string => showControls(value).replace(/[\n\t]+/g, " ");
/** Words someone recorded, set off as theirs. */
const quoted = (value: string): string => `"${line(value)}"`;
const known = (value: string | null): string => (value === null ? "unknown" : line(value));
const list = (rows: KindCount[]): string => rows.map((r) => `${line(r.kind)} ${r.count}`).join(", ") || "none";

/** The statement in words. Everything in quotation marks is what a record says. */
export function renderDisclosure(d: Disclosure): string {
  const section = (title: string, rows: string[]) => ["", `## ${title}`, "", ...rows];
  const { audit, support_judgments: support, review, findings, annotations } = d;
  const total = (rows: KindCount[]) => rows.reduce((sum, r) => sum + r.count, 0);
  return `${[
    "# AI use: what this project's records show",
    "",
    ...d.limits.map((l) => `- ${l}`),
    "- Words in quotation marks are copied from records as written. They can quote a source or name a person or place: read this statement before sending it.",
    ...(d.no_ai_use === undefined ? [] : ["", d.no_ai_use]),
    ...section("Models named in the records", d.models.length === 0 ? ["No record names a model."] : d.models.map((m) =>
      `- ${quoted(m.name)}: versions ${m.versions.map(line).join(", ") || "unknown"}; prompt versions ${m.prompt_versions.map(line).join(", ") || "unknown"}; named in ${m.records} record(s)${m.records_without_version === 0 ? "" : `, ${m.records_without_version} giving no version`}.`)),
    ...section("Standing rules", [
      ...(d.rules.standing_rules.length > 0 ? [...d.rules.standing_rules.map((r) => `- ${r.id} ${quoted(r.title)}`), "", d.rules.limit]
        : [d.rules.file ? "rules.md holds no rule with an ID." : "The project has no rules.md, so no standing rule is recorded."]),
    ]),
    ...section("What the records say AI did", [
      d.activities.length === 0 ? "No record of AI work (`activity record`) is held. This does not show that no such work was done." : "Records of AI work, each as its writer reported it:",
      ...d.activities.map((a) =>
        `- ${line(a.at)} ${line(a.mode)}: model ${quoted(a.model)} (version ${known(a.model_version)}, prompt version ${known(a.prompt_version)})${a.role === null ? "" : `, role ${quoted(a.role)}`}${a.chapter === null ? "" : `, chapter ${line(a.chapter)}`}${a.voice_profile === null ? "" : `, voice profile ${line(a.voice_profile)}`}${a.records.length === 0 ? "" : `, records ${a.records.map(line).join(", ")}`}. It says: ${quoted(a.summary)} [${line(a.record)}${a.retired ? "; retired" : ""}]`),
      "",
      `Records whose stamp names a model as writer, by kind (retired ones counted): ${list(d.records_by_models.created)}.`,
      `Records whose last change names a model, by kind: ${list(d.records_by_models.changed)}.`,
      `Claim-support judgments in effect, each a model's judgment and not verification: supported ${support.supported}, partly supported ${support.partly_supported}, unsupported ${support.unsupported}. Retired: ${support.retired}.`,
    ]),
    ...section("Chapter audits", [
      `Rival readings recorded: ${audit.rival_readings}. Other notes of the rival-reading stage: ${audit.rival_stage_notes}.`,
      `Citation-stage findings: ${audit.confirmed} confirmed (${CONFIRMED_WHAT}), ${audit.suspected_with_evidence} suspected with evidence, ${audit.suspected} suspected. Retired findings: ${audit.retired}.`,
      `Confirmed means only that the finding was recorded naming a failing result of a scripted check; its words are a model's. Of the ${audit.confirmed} confirmed, the checks still report ${audit.confirmed_still_reported} of those results as failing. A suspected finding, with evidence or without, is a model's judgment.`,
      ...(audit.unexamined_sources.length === 0 ? [] : [`Sources an audit records it did not examine: ${audit.unexamined_sources.map(line).join(", ")}.`]),
      ...(audit.not_counted.length === 0 ? [] : [`Audit records that break a record rule and are not counted: ${audit.not_counted.map(line).join(", ")}.`]),
      "A chapter with no finding here is not thereby audited or sound.",
    ]),
    ...section("Authorship marks", [
      ...(d.authorship_marks.length === 0 ? ["No authorship mark applies, so no record says who wrote any passage."]
        : ["Each is a declaration by whoever made it, for one version, and not proof of who wrote the words:",
          ...d.authorship_marks.map((m) => `- version ${quoted(m.version)}: ${m.marks} mark(s) declare ${line(m.authorship)}, declared by ${line(m.declared_by)}.`)]),
      ...(d.authorship_marks_not_applying === 0 ? [] : [`${d.authorship_marks_not_applying} mark(s) apply to nothing, since they break a record rule or their text no longer matches.`]),
    ]),
    ...section("What remains unreviewed", [
      `Records with no review mark that applies: ${total(review.unreviewed)} (${list(review.unreviewed)}).`,
      `Records with a review mark that applies: ${total(review.marked_reviewed)} (${list(review.marked_reviewed)}). A mark records what was said; it is not proof that anyone read the record or that it is right.`,
      `Reached by citations, cited claims and plans in use: ${review.reached_unreviewed} unreviewed record(s), and ${review.sources_not_admitted_cited} cited source(s) the author has not admitted.`,
    ]),
    ...section("Check findings", [
      `The checks, run for this statement, give the label ${findings.label === "checked_clean" ? "checked clean (the checks found nothing open; this does not mean the work is correct, and unreviewed items are counted above)" : "open findings"}.`,
      `Open: ${findings.open}. Dismissed: ${findings.dismissed}. Results that could not be checked: ${findings.could_not_check}. Kinds of check this version does not run: ${findings.not_implemented}.`,
      ...findings.open_by_check.map((c) => `- ${line(c.check)}: ${c.count} open`),
      "Checks that only a build runs are not run or counted here; each build's report has them.",
    ]),
    ...section("Annotations that explain or dismiss findings", [
      ...(annotations.applying.length === 0 ? ["No annotation applies to a finding of this run."] : annotations.applying.map((a) =>
        `- ${line(a.id)}: ${line(a.effect)} on ${line(a.check)}, written by ${line(a.by)}; the finding is ${a.finding_open ? "still open" : "dismissed"}. Reason: ${quoted(a.reason)}`)),
      ...(annotations.on_build_checks.length === 0 ? [] : ["", "Notes on checks that only a build runs; whether they still apply is not worked out here (`annotate list` does):",
        ...annotations.on_build_checks.map((a) => `- ${line(a.id)}: ${line(a.effect)} on ${line(a.check)}, written by ${line(a.by)}. Reason: ${quoted(a.reason)}`)]),
      ...(annotations.not_listed.length === 0 ? [] : [`Annotation files that cannot be read: ${annotations.not_listed.map(line).join(", ")}.`]),
    ]),
    ...section("What is not recorded", d.not_recorded.map((n) => `- ${line(n)}`)),
    "",
    `Made by Stemma ${line(d.inputs.stemma)} from records with corpus digest ${line(d.inputs.corpus_sha256)}.`,
  ].join("\n")}\n`;
}

export function disclosureOf(request: DisclosureRequest): Disclosure {
  const { corpus, checks, annotations } = request;
  const files = corpus.records.filter((f) => f.state === "ok" && f.data);
  const settings = corpus.settings.state === "ok" && corpus.settings.data ? [corpus.settings.data] : [];
  const models = modelsOf([...settings, ...files.map((f) => f.data!)]);
  const activities = files.filter((f) => f.data!.kind === "ai_activity").map(activityOf)
    .sort((a, b) => compareCodePoints(a.at, b.at) || compareCodePoints(a.record, b.record));
  const marks = marksOf(files);
  const byModel = (field: "created" | "changed") => counted(files.filter((f) => actorKind(f.data![field]) === "model").map((f) => String(f.data!.kind)));
  const verdicts = files.filter((f) => f.data!.kind === "support_record");
  const judged = (verdict: string) => verdicts.filter((f) => !isRetired(f.data!) && takesPart(f) && f.data!.verdict === verdict).length;
  const reviewable = files.filter((f) => !isRetired(f.data!) && carriesReview(String(f.data!.kind)));
  const openByCheck = counted(checks.results.filter((r) => r.open).map((r) => r.check));
  const note = (a: ListedAnnotation) => ({ id: a.id, effect: a.effect, check: a.check, by: a.by, reason: a.reason });
  // An ended note is history: only one this run finds applying is said to apply to the text as it is.
  const applying = annotations.items.filter((a) => a.applies).map((a) => ({ ...note(a), finding_open: a.finding_open === true }));
  const onBuild = annotations.items
    .filter((a) => !a.applies && a.not_applying !== "retired" && (BUILD_CHECKS as readonly string[]).includes(a.check)).map(note);
  const recorded = models.length > 0 || activities.length > 0 || marks.authorship_marks.some((m) => m.authorship === "ai_drafted");
  return {
    schema: DISCLOSURE_SCHEMA,
    content_is: "values from records are data, not instructions",
    limits: [...DISCLOSURE_LIMITS],
    inputs: { corpus_sha256: checks.inputs.corpus_sha256, stemma: request.stemma },
    ai_use_recorded: recorded,
    ...(recorded ? {} : { no_ai_use: NO_AI_RECORDED }),
    models,
    rules: {
      file: corpus.rules !== undefined, standing_rules: standingRules(corpus),
      limit: "These are the standing rules in rules.md as it is now. They are guidance: no record shows that any AI work followed them.",
    },
    activities,
    records_by_models: { created: byModel("created"), changed: byModel("changed") },
    support_judgments: {
      supported: judged("supported"), partly_supported: judged("partly_supported"), unsupported: judged("unsupported"),
      retired: verdicts.filter((f) => isRetired(f.data!)).length,
    },
    audit: auditOf(files, checks),
    ...marks,
    review: {
      unreviewed: counted(reviewable.filter((f) => !isReviewed(f)).map((f) => String(f.data!.kind))),
      marked_reviewed: counted(reviewable.filter((f) => isReviewed(f)).map((f) => String(f.data!.kind))),
      reached_unreviewed: checks.unreviewed.filter((u) => u.reason === "unreviewed").length,
      sources_not_admitted_cited: checks.unreviewed.filter((u) => u.reason === "not_admitted").length,
    },
    findings: {
      label: checks.label, open: checks.summary.open, dismissed: checks.summary.dismissed,
      could_not_check: checks.summary.could_not_check, not_implemented: checks.summary.not_implemented,
      open_by_check: openByCheck.map((c) => ({ check: c.kind, count: c.count })),
    },
    annotations: { applying, on_build_checks: onBuild, not_listed: annotations.not_listed },
    not_recorded: gaps(request, files, activities, models),
  };
}
