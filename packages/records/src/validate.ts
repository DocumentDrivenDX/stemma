// CONTRACT-001 shape and the rules this version enforces. Problems carry codes
// and field paths only, never record values.
import { CSL_TYPES, isBibVariable, isDateVariable, LOCATOR_TERMS } from "./csl-terms.ts";
import { locationProblems, type PlaceProblem } from "./geo.ts";
import { type Json, type JsonObject, normalizeSentence, sha256 } from "./json.ts";
import { commentTextProblem, EMAIL_WITHHELD, reviewerProblem } from "./comment-file.ts";
import { isRecordId, KINDS, recordPath } from "./kinds.ts";
import { badLocations, hasCredentials } from "./locations.ts";
import { isLocalPath, unsafeText } from "./local-path.ts";
import { isImagePath } from "./image-path.ts";
import { isDocumentPath, isDocumentPattern } from "./documents.ts";
import { untraceableVersion } from "./versions.ts";
import { findVerbatim } from "./verbatim.ts";
import { badRepositoryFields } from "./repository.ts";
import type { PageProblem } from "./pages.ts";
import type { FormatProblem } from "./sourcefile.ts";
import { type FieldSpec, KIND_TYPES, REFERENCES, TYPES } from "./schema.generated.ts";

export type ProblemCode =
  | "not_an_object" | "missing_field" | "wrong_type" | "not_a_list" | "value_not_allowed" | "bad_time"
  | "bad_digest" | "bad_id" | "unknown_kind" | "bad_citation_key" | "duplicate_citation_key" | "duplicate_id"
  | "bad_link_id" | "bad_figure_id" | "duplicate_name" | "sentence_digest_mismatch" | "text_digest_mismatch" | "sentence_not_normalized" | "unknown_field"
  | "wrong_location" | "stray_file" | "reference_missing" | "reference_wrong_kind" | "null_value"
  | "number_not_integer" | "bad_size" | "bad_original" | "bad_page_label" | "bad_part" | "model_verification"
  | "response_digest_mismatch" | "bad_address" | "bad_binding" | "bad_location" | "note_without_passage"
  | "unknown_csl_type" | "unknown_csl_variable" | "unknown_csl_date" | "unknown_locator_term" | "untraceable_version" | "bad_repository_file"
  | PlaceProblem
  | "origin_not_candidate" | "bad_site" | "bad_limit_date" | "limit_dates_reversed" | "decision_not_by_person" | "bad_comment" |"choice_not_by_person" | "choice_digests_differ" | "admission_differs" | "bad_date" | "bad_path" | "secret_in_address" | "activity_not_by_model" | "finding_not_by_model" | "confirmed_without_result" | "bad_guidance_id" | ArgumentProblemCode | SupportProblemCode | FormatProblem | PageProblem;

/** Rules for `inference` and `construct` records, beside those they share with others. */
export type ArgumentProblemCode = "repeated_entry" | "concludes_on_premise" | "wrong_conclusion_kind" | "relates_to_itself";

export type SupportProblemCode =
  | "support_not_separate" | "support_quote_not_in_passage" | "support_problem_on_supported" | "support_not_by_model" | "empty_value";

export interface Problem {
  /**
   * Only `record_invalid` leaves a record out of what is made from records. A
   * name CSL does not have, and an admission that differs from its decisions,
   * are reported and the record still takes part.
   */
  reason: "record_invalid" | "record_misplaced" | "reference_dangling" | "unknown_field" | "csl_term" | "admission_disagrees";
  code: ProblemCode;
  field: string;
  /** A record ID or file path the problem points at. */
  target?: string;
}

export interface Reference { field: string; id: string; allowed: string[] }

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const invalid = (code: ProblemCode, field: string): Problem => ({ reason: "record_invalid", code, field });
const unnamed = (code: ProblemCode, field: string): Problem => ({ reason: "csl_term", code, field });

/** The value types whose `label` is a CSL locator term. */
const LOCATOR_TYPES = new Set(["Locator", "Extent"]);

const TIME = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function checkScalar(value: Json, spec: FieldSpec, name: string, field: string, problems: Problem[]): void {
  const type = spec.type as string;
  const ok =
    type === "boolean" ? typeof value === "boolean"
    : type === "integer" ? Number.isSafeInteger(value)
    : typeof value === "string";
  if (!ok) problems.push(invalid("wrong_type", field));
  else if (type === "date-time" && !TIME.test(value as string)) problems.push(invalid("bad_time", field));
  else if (spec.values && !spec.values.includes(value as string)) problems.push(invalid("value_not_allowed", field));
  else if (/sha256$/.test(name) && !/^[0-9a-f]{64}$/.test(value as string)) problems.push(invalid("bad_digest", field));
}

/**
 * Check one object against a schema type and collect its references.
 * `refPath` is the CONTRACT-001 relationship name, `<kind>.<field path>`.
 */
export function checkShape(
  typeName: string, value: Json, field: string, refPath: string,
  problems: Problem[], references: Reference[],
): void {
  if (!isObject(value)) {
    problems.push(invalid("not_an_object", field));
    return;
  }
  const fields = TYPES[typeName]!;
  if (LOCATOR_TYPES.has(typeName) && typeof value.label === "string" && !LOCATOR_TERMS.has(value.label)) {
    problems.push(unnamed("unknown_locator_term", `${field}/label`));
  }
  for (const [name, spec] of Object.entries(fields)) {
    if (spec.required && !Object.hasOwn(value, name)) problems.push(invalid("missing_field", `${field}/${name}`));
  }
  for (const [name, item] of Object.entries(value)) {
    const at = `${field}/${name}`;
    const spec = Object.hasOwn(fields, name) ? fields[name]! : undefined;
    if (!spec) {
      if (name !== "x") problems.push({ reason: "unknown_field", code: "unknown_field", field: at });
      continue;
    }
    if (item === null) continue; // reported by the parser
    if (spec.many && !Array.isArray(item)) {
      problems.push(invalid("not_a_list", at));
      continue;
    }
    const path = `${refPath}.${name}`;
    const items = spec.many ? (item as Json[]).map((v, i) => [v, `${at}/${i}`] as const) : [[item, at] as const];
    for (const [one, where] of items) {
      if (typeof spec.type === "object") {
        checkShape(spec.type.value, one, where, path, problems, references);
        continue;
      }
      checkScalar(one, spec, name, where, problems);
      const allowed = Object.hasOwn(REFERENCES, path) ? REFERENCES[path] : undefined;
      if (allowed && typeof one === "string") references.push({ field: where, id: one, allowed });
    }
  }
}

const CITATION_KEY = /^[A-Za-z0-9_]([A-Za-z0-9_:.-]{0,126}[A-Za-z0-9_])?$/;

/** Whether this is written as a citation key (CONTRACT-001 C). */
export const isCitationKey = (key: string): boolean => CITATION_KEY.test(key);

function duplicates(list: Json | undefined, property: string, field: string, problems: Problem[]): void {
  if (!Array.isArray(list)) return;
  const seen = new Set<string>();
  list.forEach((item, i) => {
    const name = isObject(item) ? item[property] : undefined;
    if (typeof name !== "string") return;
    if (seen.has(name)) problems.push(invalid("duplicate_name", `${field}/${i}/${property}`));
    seen.add(name);
  });
}

/** A source's type, variable names and locator term are CSL's (CONTRACT-001 G; FR-12). */
function cslRules(record: JsonObject, problems: Problem[]): void {
  const { type } = record;
  if (typeof type === "string" && !CSL_TYPES.has(type)) {
    // A library import keeps a type that has no CSL counterpart as given, in lowercase (SD-003), and its report says so.
    const kept = Array.isArray(record.legacy) && record.legacy.some((e) => isObject(e) && typeof e.native_type === "string"
      && e.native_type.trim().toLowerCase() === type.toLowerCase());
    if (!kept) problems.push(unnamed("unknown_csl_type", "/type"));
  }
  for (const [list, property, known, code] of [
    ["bib", "name", isBibVariable, "unknown_csl_variable"], ["dates", "variable", isDateVariable, "unknown_csl_date"],
  ] as const) {
    const entries = record[list];
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry, i) => {
      const name = isObject(entry) ? entry[property] : undefined;
      if (typeof name === "string" && !known(name)) problems.push(unnamed(code, `/${list}/${i}/${property}`));
    });
  }
  if (typeof record.locator_label === "string" && !LOCATOR_TERMS.has(record.locator_label)) {
    problems.push(unnamed("unknown_locator_term", "/locator_label"));
  }
}

/**
 * What one claim-support answer has to be, whoever states it (CONTRACT-001 G):
 * `support record` refuses an answer that is not, and a record that is not
 * breaks a rule. Fields of the wrong type are the schema's.
 */
export function supportVerdictProblems(record: JsonObject, passageText: unknown): { code: SupportProblemCode; field: string }[] {
  const out: { code: SupportProblemCode; field: string }[] = [];
  // The statement is the caller's own; nothing can show that it is so. A record without it is not saved (FR-52).
  if (record.separate_context === false) out.push({ code: "support_not_separate", field: "/separate_context" });
  if (typeof record.model === "string" && record.model.trim() === "") out.push({ code: "empty_value", field: "/model" });
  if (typeof record.quoted === "string") {
    if (record.quoted.trim() === "") out.push({ code: "empty_value", field: "/quoted" });
    // Only white space and Unicode spelling may differ: a copied no-break space is not visible to the one copying (findVerbatim).
    else if (typeof passageText === "string" && !findVerbatim(passageText, record.quoted)) {
      out.push({ code: "support_quote_not_in_passage", field: "/quoted" });
    }
  }
  // A verdict of full support that also names a fault says two things at once, and would read as a pass.
  if (record.verdict === "supported" && Array.isArray(record.problems) && record.problems.length > 0) {
    out.push({ code: "support_problem_on_supported", field: "/problems" });
  }
  return out;
}

function supportRules(record: JsonObject, problems: Problem[]): void {
  for (const [digestName, textName] of [["claim_sha256", "claim_text"], ["passage_sha256", "passage_text"]] as const) {
    const text = record[textName];
    const stated = record[digestName];
    if (typeof text === "string" && typeof stated === "string" && sha256(text) !== stated) {
      problems.push(invalid("text_digest_mismatch", `/${digestName}`));
    }
  }
  // FR-54: a record without the source's digests cannot be told current from stale.
  if (!Array.isArray(record.page_sha256) || record.page_sha256.length === 0) problems.push(invalid("missing_field", "/page_sha256"));
  for (const name of ["prompt_id", "prompt_version"] as const) {
    if (record[name] === "") problems.push(invalid("empty_value", `/${name}`));
  }
  // The verdict is a model's answer, and the stamp says so.
  if (isObject(record.checked) && isObject(record.checked.by) && typeof record.checked.by.kind === "string" && record.checked.by.kind !== "model") {
    problems.push(invalid("support_not_by_model", "/checked/by/kind"));
  }
  for (const { code, field } of supportVerdictProblems(record, record.passage_text)) problems.push(invalid(code, field));
}

const blank = (value: Json | undefined): boolean => typeof value === "string" && value.trim() === "";

/** A reference listed twice in one list. */
function repeated(list: Json | undefined, field: string, problems: Problem[]): void {
  if (!Array.isArray(list)) return;
  list.forEach((value, i) => {
    if (typeof value === "string" && list.indexOf(value) < i) problems.push(invalid("repeated_entry", `${field}/${i}`));
  });
}

/** Each owned link entry has a link ID of its own. */
function linkIds(entries: Json | undefined, field: string, problems: Problem[]): void {
  duplicates(entries, "lid", field, problems);
  if (!Array.isArray(entries)) return;
  entries.forEach((entry, i) => {
    if (isObject(entry) && typeof entry.lid === "string" && !/^[0-9a-z]{1,32}$/.test(entry.lid)) {
      problems.push(invalid("bad_link_id", `${field}/${i}/lid`));
    }
  });
}

/**
 * CONTRACT-001 F: a relation between claims has premises and concludes on a
 * claim, or, when it undercuts, on another relation. Whether the ID names a
 * record of that kind is read from its prefix; whether the record exists is the
 * reference rules'. A conclusion of any other kind is theirs too.
 */
function inferenceRules(record: JsonObject, problems: Problem[]): void {
  const { premises, conclusion, relation } = record;
  if (Array.isArray(premises) && premises.length === 0) problems.push(invalid("empty_value", "/premises"));
  repeated(premises, "/premises", problems);
  if (blank(record.warrant)) problems.push(invalid("empty_value", "/warrant"));
  if (typeof conclusion !== "string") return;
  if (conclusion === record.id || (Array.isArray(premises) && premises.includes(conclusion))) {
    problems.push(invalid("concludes_on_premise", "/conclusion"));
  }
  const kind = isRecordId("claim", conclusion) ? "claim" : isRecordId("inference", conclusion) ? "inference" : undefined;
  if (kind !== undefined && (relation === "undercuts" ? kind !== "inference" : (relation === "supports" || relation === "attacks") && kind !== "claim")) {
    problems.push(invalid("wrong_conclusion_kind", "/conclusion"));
  }
  if (Array.isArray(premises) && typeof record.id === "string" && premises.includes(record.id)) {
    problems.push(invalid("concludes_on_premise", "/premises"));
  }
}

/**
 * CONTRACT-001 G. What a construct still lacks (ownership, a definition, a
 * borrowed one's source) breaks no rule: `construct.complete` reports it, so
 * that the entry stays in the register meanwhile.
 */
function constructRules(record: JsonObject, problems: Problem[]): void {
  if (isObject(record.label) && blank(record.label.value)) problems.push(invalid("empty_value", "/label/value"));
  repeated(record.originators, "/originators", problems);
  repeated(record.chapters, "/chapters", problems);
  linkIds(record.relations, "/relations", problems);
  if (!Array.isArray(record.relations)) return;
  record.relations.forEach((entry, i) => {
    if (!isObject(entry)) return;
    if (blank(entry.type)) problems.push(invalid("empty_value", `/relations/${i}/type`));
    if (entry.target !== undefined && entry.target === record.id) problems.push(invalid("relates_to_itself", `/relations/${i}/target`));
  });
}

/** A day that exists, written YYYY-MM-DD. */
export function isCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}


/**
 * The changelog, errata, decision log and registers, and their entries
 * (CONTRACT-001 G, "Governing records"). A record with no entry is sound, and so
 * is an entry with no date.
 */
function governingRules(record: JsonObject, problems: Problem[]): void {
  if (record.kind === "governing_record") {
    if (blank(record.name)) problems.push(invalid("empty_value", "/name"));
    const { path } = record;
    if (typeof path === "string" && (path === "" || path.includes("\\") || path.startsWith("/") || path.split("/").includes("..") || isLocalPath(path, true))) {
      problems.push(invalid("bad_path", "/path"));
    }
  }
  if (record.kind === "governing_entry") {
    if (blank(record.text)) problems.push(invalid("empty_value", "/text"));
    if (typeof record.date === "string" && !isCalendarDate(record.date)) problems.push(invalid("bad_date", "/date"));
  }
}

/** What a voice profile's guidance entry is named by (CONTRACT-002 B7). */
export const isGuidanceId = (id: string): boolean => id.length <= 40 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id);

/** A project's extension of a voice profile, and the examples behind a change to it (CONTRACT-001 G). */
function voiceRules(record: JsonObject, problems: Problem[]): void {
  if (record.kind === "voice_example" && blank(record.text)) problems.push(invalid("empty_value", "/text"));
  if (record.kind !== "voice_profile" || !Array.isArray(record.entries)) return;
  duplicates(record.entries, "lid", "/entries", problems);
  record.entries.forEach((entry, i) => {
    if (!isObject(entry)) return;
    if (blank(entry.text)) problems.push(invalid("empty_value", `/entries/${i}/text`));
    for (const name of ["lid", "overrides"] as const) {
      const id = entry[name];
      if (typeof id === "string" && !isGuidanceId(id)) problems.push(invalid("bad_guidance_id", `/entries/${i}/${name}`));
    }
  });
}

/** What each round choice has to name, so that it says what was decided on what (CONTRACT-001 G, "Takeover rounds"). */
const CHOICE_NEEDS: Record<string, string[][]> = {
  // A removal takes a citation out of the text, or a listed source off the bibliography list.
  remove: [["citation", "previous_source"]],
  repoint: [["citation"], ["new_source", "previous_source"]],
  replace: [["citation"], ["previous_source"], ["new_source"]],
  bind: [["item"], ["new_source"]],
  close: [["item"]],
  restore_text: [["citation"]],
};

/** A choice is the author's, names what it decided on, and gives one claim digest for each claim where it gives any. */
function choiceRules(record: JsonObject, problems: Problem[]): void {
  const needs = typeof record.action === "string" && Object.hasOwn(CHOICE_NEEDS, record.action) ? CHOICE_NEEDS[record.action]! : [];
  for (const oneOf of needs) {
    if (oneOf.every((name) => record[name] === undefined)) problems.push(invalid("missing_field", `/${oneOf[0]}`));
  }
  if (isObject(record.chosen) && isObject(record.chosen.by) && ["model", "software"].includes(String(record.chosen.by.kind))) {
    problems.push(invalid("choice_not_by_person", "/chosen/by/kind"));
  }
  const digests = record.claim_sha256;
  if (Array.isArray(digests) && digests.length !== (Array.isArray(record.claims) ? record.claims.length : 0)) {
    problems.push(invalid("choice_digests_differ", "/claim_sha256"));
  }
}

/** A site as a search limit names it: a host name alone, with no scheme, path, port or user. */
export const isSiteName = (site: string): boolean =>
  site.length <= 253 && /^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]*\p{L}[\p{L}\p{N}-]*$/u.test(site);

/** A day that exists, or a year alone: what a search's date limit is written as. */
export const isYearOrDate = (value: string): boolean => /^\d{4}$/.test(value) || isCalendarDate(value);

/**
 * A search and what it found (CONTRACT-001 G, "Searches"). Text that says where
 * something is holds no path on anyone's computer and no user name or password.
 * A search that found nothing, records no limit or ran nowhere is sound.
 */
function searchRules(record: JsonObject, problems: Problem[]): void {
  if (blank(record.query)) problems.push(invalid("empty_value", "/query"));
  repeated(record.candidates, "/candidates", problems);
  /** Free text, or with `location` a field that says where something is. A project may be public. */
  const safe = (value: Json | undefined, field: string, location = false) => {
    if (typeof value !== "string") return;
    const why = unsafeText(value, location);
    if (why === "local_path") problems.push(invalid("bad_path", field));
    else if (why === "credentials" || (location && hasCredentials(value))) problems.push(invalid("bad_location", field));
    else if (why === "secret_parameter") problems.push(invalid("secret_in_address", field));
  };
  const place = (value: Json | undefined, field: string) => {
    if (typeof value !== "string") return;
    if (blank(value)) problems.push(invalid("empty_value", field));
    else safe(value, field, true);
  };
  for (const name of ["query", "tool", "limits", "gaps"] as const) safe(record[name], `/${name}`);
  for (const name of ["languages", "periods", "regions"] as const) {
    const values = record[name];
    if (Array.isArray(values)) values.forEach((value, i) => safe(value, `/${name}/${i}`));
  }
  if (Array.isArray(record.locations)) record.locations.forEach((entry, i) => { if (isObject(entry)) place(entry.name, `/locations/${i}/name`); });
  const candidates = Array.isArray(record.candidates) ? record.candidates : [];
  if (Array.isArray(record.candidate_origins)) {
    record.candidate_origins.forEach((entry, i) => {
      if (!isObject(entry)) return;
      place(entry.location, `/candidate_origins/${i}/location`);
      if (typeof entry.source === "string" && !candidates.includes(entry.source)) {
        problems.push(invalid("origin_not_candidate", `/candidate_origins/${i}/source`));
      }
    });
  }
  const { bounds } = record;
  if (!isObject(bounds)) return;
  for (const name of ["sites", "excluded_sites"] as const) {
    const list = bounds[name];
    if (Array.isArray(list)) list.forEach((site, i) => { if (typeof site === "string" && !isSiteName(site)) problems.push(invalid("bad_site", `/bounds/${name}/${i}`)); });
  }
  const { from, to } = bounds;
  for (const [name, value] of [["from", from], ["to", to]] as const) {
    if (typeof value === "string" && !isYearOrDate(value)) problems.push(invalid("bad_limit_date", `/bounds/${name}`));
  }
  // A year stands for all of it, so a limit from a day of a year to that year is in order.
  if (typeof from === "string" && typeof to === "string" && isYearOrDate(from) && isYearOrDate(to) && from.slice(0, Math.min(from.length, to.length)) > to.slice(0, Math.min(from.length, to.length))) {
    problems.push(invalid("limit_dates_reversed", "/bounds/to"));
  }
  if (Array.isArray(bounds.source_types)) {
    bounds.source_types.forEach((type, i) => { if (typeof type === "string" && !CSL_TYPES.has(type)) problems.push(unnamed("unknown_csl_type", `/bounds/source_types/${i}`)); });
  }
}

/** An outline or a chapter specification, and a record of AI work (CONTRACT-001 G, "Plans and AI activity"). */
function compositionRules(record: JsonObject, problems: Problem[]): void {
  if (record.kind === "plan") {
    if (blank(record.body)) problems.push(invalid("empty_value", "/body"));
    if (record.plan_type === "chapter_spec" && record.chapter === undefined) problems.push(invalid("missing_field", "/chapter"));
    if (record.plan_type === "outline" && record.chapter !== undefined) problems.push(invalid("value_not_allowed", "/chapter"));
    for (const name of ["claims", "constructs", "methods"] as const) repeated(record[name], `/${name}`, problems);
  }
  if (record.kind === "ai_activity") {
    for (const name of ["mode", "model", "summary"] as const) if (blank(record[name])) problems.push(invalid("empty_value", `/${name}`));
    repeated(record.records, "/records", problems);
    // It records a model's work, so nothing in it may say a person or another model did it.
    const by = isObject(record.performed) ? record.performed.by : undefined;
    // A record that names no model is reported for that, above.
    if (isObject(by) && !blank(record.model) && (by.kind !== "model" || by.name !== record.model)) problems.push(invalid("activity_not_by_model", "/performed/by"));
  }
}

/**
 * A finding of a chapter audit is a model's (CONTRACT-001 G, "Audit findings").
 * It is confirmed only by a failing result of a scripted check. A passage the
 * model chose is the model's judgment, so it confirms nothing.
 */
function auditRules(record: JsonObject, problems: Problem[]): void {
  if (blank(record.text)) problems.push(invalid("empty_value", "/text"));
  repeated(record.passages, "/passages", problems);
  repeated(record.unexamined_sources, "/unexamined_sources", problems);
  const by = isObject(record.found) && isObject(record.found.by) ? record.found.by : undefined;
  if (by && by.kind !== "model") problems.push(invalid("finding_not_by_model", "/found/by/kind"));
  if (record.status === "confirmed" && !(record.stage === "citation_repair" && isObject(record.result) && record.result.outcome === "fail")) {
    problems.push(invalid("confirmed_without_result", "/status"));
  }
}

/**
 * Places (CONTRACT-001 H). A location with no evidence breaks no rule: the
 * places map lists it as untraced and never draws it.
 */
function placeRules(record: JsonObject, problems: Problem[]): void {
  if (record.kind === "place" && blank(record.label)) problems.push(invalid("empty_value", "/label"));
  if (record.kind === "place_name" && isObject(record.name) && blank(record.name.value)) problems.push(invalid("empty_value", "/name/value"));
  if (record.kind !== "place_location") return;
  if (typeof record.uncertainty_m === "number" && record.uncertainty_m < 0) problems.push(invalid("bad_size", "/uncertainty_m"));
  for (const { code, field } of locationProblems(record)) problems.push(invalid(code, field));
}

/** Rules the schema cannot express, for the kinds this version covers. */
function checkRules(record: JsonObject, problems: Problem[]): void {
  placeRules(record, problems);
  governingRules(record, problems);
  if (record.kind === "image") {
    // A build reads the file named here, so a path that leaves the project breaks the record.
    if (typeof record.file_path === "string" && !isImagePath(record.file_path)) problems.push(invalid("bad_path", "/file_path"));
    if (typeof record.figure_id === "string" && !/^fig-[^\s{}"]+$/.test(record.figure_id)) problems.push(invalid("bad_figure_id", "/figure_id"));
  }
  if (record.kind === "search") searchRules(record, problems);
  compositionRules(record, problems);
  if (record.kind === "audit_finding") auditRules(record, problems);
  voiceRules(record, problems);
  if (record.kind === "support_record") supportRules(record, problems);
  if (record.kind === "inference") inferenceRules(record, problems);
  if (record.kind === "construct") constructRules(record, problems);
  if (record.kind === "method") {
    if (blank(record.statement)) problems.push(invalid("empty_value", "/statement"));
    repeated(record.draws_on, "/draws_on", problems);
  }
  if (record.kind === "round_choice") choiceRules(record, problems);
  if (record.kind === "review_comment") {
    // A reviewer's words stay within the limits of a comment file (CONTRACT-005 E2).
    if (typeof record.comment_id === "string" && !/^[0-9a-z]{16,40}$/.test(record.comment_id)) problems.push(invalid("bad_comment", "/comment_id"));
    // An import masks email addresses, and a mask can be longer than the address, so it counts as one character.
    const asSent = (value: Json | undefined) => (typeof value === "string" ? value.replaceAll(EMAIL_WITHHELD, "@") : value);
    if (typeof record.text === "string" && commentTextProblem(asSent(record.text)) !== undefined) problems.push(invalid("bad_comment", "/text"));
    if (record.reviewer !== undefined && reviewerProblem(asSent(record.reviewer)) !== undefined) problems.push(invalid("bad_comment", "/reviewer"));
    if (typeof record.package_corpus_digest === "string" && !/^[0-9a-f]{64}$/.test(record.package_corpus_digest)) problems.push(invalid("bad_digest", "/package_corpus_digest"));
  }
  // Admission is the author's decision, so the record of one names a person (FR-17).
  if (record.kind === "decision" && isObject(record.decided) && isObject(record.decided.by)
    && ["model", "software"].includes(String(record.decided.by.kind))) {
    problems.push(invalid("decision_not_by_person", "/decided/by/kind"));
  }
  if (record.kind === "source") {
    cslRules(record, problems);
    if (typeof record.citation_key === "string" && !isCitationKey(record.citation_key)) {
      problems.push(invalid("bad_citation_key", "/citation_key"));
    }
    if (Array.isArray(record.key_aliases)) {
      record.key_aliases.forEach((key, i) => {
        if (typeof key === "string" && !isCitationKey(key)) problems.push(invalid("bad_citation_key", `/key_aliases/${i}`));
      });
    }
    duplicates(record.bib, "name", "/bib", problems);
    duplicates(record.dates, "variable", "/dates", problems);
    for (const list of ["contributions", "relations"] as const) linkIds(record[list], `/${list}`, problems);
  }
  const size = (value: Json | undefined, field: string) => {
    if (typeof value === "number" && value < 0) problems.push(invalid("bad_size", field));
  };
  if (record.kind === "import_batch") size(record.size, "/size");
  // CONTRACT-006 A: a chapter's file is named by its record.
  if (record.kind === "chapter" && typeof record.manuscript_path === "string" && record.manuscript_path !== `manuscript/${String(record.id)}.md`) {
    problems.push(invalid("bad_address", "/manuscript_path"));
  }
  if (record.kind === "upstream") {
    size(record.size, "/size");
    if (untraceableVersion(record.version, record.version_basis, record.url)) problems.push(invalid("untraceable_version", "/version_basis"));
    for (const name of badRepositoryFields(record.repository_file)) problems.push(invalid("bad_repository_file", `/repository_file/${name}`));
    if (Array.isArray(record.locations)) for (const i of badLocations(record.locations)) problems.push(invalid("bad_location", `/locations/${i}`));
    // The retrieval address and an auxiliary file's address are asked like a location, so they hold no user name or password either.
    if (typeof record.url === "string" && hasCredentials(record.url)) problems.push(invalid("bad_location", "/url"));
    if (Array.isArray(record.auxiliary)) {
      record.auxiliary.forEach((aux, i) => {
        if (isObject(aux) && typeof aux.url === "string" && hasCredentials(aux.url)) problems.push(invalid("bad_location", `/auxiliary/${i}/url`));
      });
    }
  }
  if (record.kind === "source_text" && isObject(record.original)) {
    const { form, files, description, held_at: held } = record.original;
    const list = Array.isArray(files) ? files : [];
    list.forEach((f, i) => size(isObject(f) ? f.size : undefined, `/original/files/${i}/size`));
    // The address a rule read is on the upstream record; here only a basis with no version is wrong.
    if (record.original.version_basis !== undefined && typeof record.original.version !== "string") {
      problems.push(invalid("untraceable_version", "/original/version_basis"));
    }
    for (const name of badRepositoryFields(record.original.repository_file)) problems.push(invalid("bad_repository_file", `/original/repository_file/${name}`));
    // A digital original is tied by its digest; a physical one by what it is and where it is held.
    if (form === "physical" ? list.length > 0 || typeof description !== "string" || typeof held !== "string" : list.length === 0) {
      problems.push(invalid("bad_original", "/original"));
    }
  }
  if (record.kind === "text_review") {
    const reviewed = isObject(record.reviewed) && isObject(record.reviewed.by) ? record.reviewed.by.kind : undefined;
    // A model's review is a flag, never a person's verification.
    if (reviewed === "model" && record.outcome !== "flagged") problems.push(invalid("model_verification", "/outcome"));
  }
  // A note binds a sentence and its source, or one record, never both.
  if (record.kind === "annotation" && (record.item !== undefined ? record.sentence !== undefined || record.source !== undefined : record.source !== undefined && record.sentence === undefined)) {
    problems.push(invalid("bad_binding", "/item"));
  }
  if (record.kind === "resolution" && typeof record.response === "string" && typeof record.response_sha256 === "string"
    && sha256(record.response) !== record.response_sha256) {
    problems.push(invalid("response_digest_mismatch", "/response_sha256"));
  }
  if (record.kind === "passage") {
    const anchor = Array.isArray(record.anchor) ? record.anchor : [];
    if (anchor.length === 0 || anchor.some((a) => !isObject(a) || !(Number(a.end) > Number(a.start)) || Number(a.start) < 0)) {
      problems.push(invalid("bad_address", "/anchor"));
    }
  }
  if (record.kind === "authorship_mark" && typeof record.text === "string" && typeof record.text_sha256 === "string"
    && record.text_sha256 !== sha256(normalizeSentence(record.text))) {
    problems.push(invalid("text_digest_mismatch", "/text_sha256"));
  }
  // CONTRACT-001 G. A comment is a remark of its writer's own and needs no passage.
  if (record.kind === "note" && (record.type === "extract" || record.type === "paraphrase")
    && (record.passages === undefined || (Array.isArray(record.passages) && record.passages.length === 0))) {
    problems.push(invalid("note_without_passage", "/passages"));
  }
  if (record.kind === "citation" && isObject(record.sentence)) {
    const { text, sha256: stated } = record.sentence;
    if (typeof text !== "string") return;
    if (normalizeSentence(text) !== text) problems.push(invalid("sentence_not_normalized", "/sentence/text"));
    else if (typeof stated === "string" && stated !== sha256(text)) {
      problems.push(invalid("sentence_digest_mismatch", "/sentence/sha256"));
    }
  }
  // CONTRACT-001 G, "Documents outside the manuscript".
  if (record.kind === "citation" && typeof record.document === "string" && !isDocumentPath(record.document)) {
    problems.push(invalid("bad_address", "/document"));
  }
}

export interface Validation { problems: Problem[]; references: Reference[] }

export function validateRecord(record: Json, path: string): Validation {
  const problems: Problem[] = [];
  const references: Reference[] = [];
  if (!isObject(record)) return { problems: [invalid("not_an_object", "")], references };
  const kind = typeof record.kind === "string" ? record.kind : "";
  const manifest = path.startsWith("sources/");
  if (!Object.hasOwn(KINDS, kind) || manifest !== (kind === "source_text")) {
    return { problems: [invalid("unknown_kind", "/kind")], references };
  }
  checkShape(KIND_TYPES[kind]!, record, "", kind, problems, references);
  if (typeof record.id === "string") {
    if (!isRecordId(kind, record.id)) problems.push(invalid("bad_id", "/id"));
    const expected = manifest ? path : recordPath(kind, record.id);
    if (path !== expected) {
      const problem: Problem = { reason: "record_misplaced", code: "wrong_location", field: "/id" };
      if (isRecordId(kind, record.id)) problem.target = expected;
      problems.push(problem);
    }
  }
  checkRules(record, problems);
  return { problems, references };
}

/** A part's front matter (CONTRACT-007 D). `paged` comes from its manifest. */
export function validatePart(front: Json, paged: boolean): Problem[] {
  const problems: Problem[] = [];
  checkShape("SourcePage", front, "", "source_page", problems, []);
  if (!isObject(front)) return problems;
  const { label_status: status, label, label_basis: basis } = front;
  const bad = (field: string) => problems.push(invalid("bad_page_label", field));
  if ((status === "labelled") !== (typeof label === "string" && label !== "")) bad("/label");
  if ((status === "unpaged") === paged) bad("/label_status");
  if ((status === "labelled" || status === "none" || status === "unreadable") !== (basis !== undefined)) bad("/label_basis");
  // A line number counts from 1, and only text with no pages is cited by line (CONTRACT-007 D).
  const line = front.first_line;
  if (line !== undefined && (paged || !(typeof line === "number" && line >= 1))) problems.push(invalid("bad_part", "/first_line"));
  return problems;
}

export function validateProject(settings: Json): Validation {
  const problems: Problem[] = [];
  const references: Reference[] = [];
  checkShape("Project", settings, "", "project", problems, references);
  if (isObject(settings) && Array.isArray(settings.documents)) {
    settings.documents.forEach((pattern, i) => {
      if (typeof pattern === "string" && !isDocumentPattern(pattern)) problems.push(invalid("bad_address", `/documents/${i}`));
    });
  }
  return { problems, references };
}

/** `rules.md` headings (CONTRACT-001 J). */
export function checkRuleHeadings(text: string): { code: "rule_heading_invalid" | "rule_id_duplicate"; line: number; rule?: string }[] {
  const problems: ReturnType<typeof checkRuleHeadings> = [];
  const seen = new Set<string>();
  let fence = false;
  text.split(/\r?\n/).forEach((content, i) => {
    if (/^(```|~~~)/.test(content)) fence = !fence;
    if (fence || !/^## /.test(content)) return;
    const rule = /^## (RULE-\d{3,}) \S/.exec(content)?.[1];
    if (!rule) problems.push({ code: "rule_heading_invalid", line: i + 1 });
    else if (seen.has(rule)) problems.push({ code: "rule_id_duplicate", line: i + 1, rule });
    else seen.add(rule);
  });
  return problems;
}
