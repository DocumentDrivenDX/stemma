// `audit record` (FR-43; SD-009 BR-901 to BR-903; CONTRACT-002 B14). A model
// audits a chapter: rival readings first, then citation repair, each stage saved
// by its own run. This code saves what the model found. It changes no
// manuscript, claim, result or note, and nothing waits for an audit.
//
// A finding is confirmed only where it names a failing result of a scripted
// check that is about the audited chapter, and about its claim where it names
// one, worked out here and never taken from the input. What is confirmed is the
// script's result, not the finding's words. A passage the model chose that it
// says shows the problem is still the model's judgment, so that finding is
// suspected, with evidence.
import { canonical, type Corpus, idOf, isObject, isRetired, type JsonObject, KINDS, RECORD_SCHEMA, recordPath } from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { cited, manuscriptOf } from "./checks/cited.ts";
import { activeRecords } from "./corpus-index.ts";
import { type Actor, InvalidInput, prepareRecord, refuseUnsafe, stampTime } from "./operations.ts";
import { inputObject, statedText } from "./project-start.ts";
import type { Result } from "./report.ts";
import { takesPart } from "./review.ts";

export const AUDIT_STAGES = ["rival_reading", "citation_repair"] as const;
export type AuditStage = (typeof AUDIT_STAGES)[number];

const INPUT_FIELDS = ["chapter", "stage", "findings", "unexamined_sources", "model_version", "prompt_version"];
const ENTRY_FIELDS: Record<AuditStage, string[]> = {
  rival_reading: ["text", "answers", "reading", "warrant", "confidence", "reason", "passages"],
  citation_repair: ["text", "claim", "finding_key", "passages"],
};

/** What stands behind a finding. Only the first confirms anything, and only the check's own result. */
export type AuditBasis = "failed_check" | "evidence" | "none";

/** What a `confirmed` finding has confirmed, in the words every output of it uses. */
export const CONFIRMED_WHAT = "the script's result, not the finding's words";

export interface AuditEntry {
  record: string;
  stage: AuditStage;
  status: "confirmed" | "suspected";
  basis: AuditBasis;
  /** The result it names, as the script gave it in this run. */
  result?: { check: string; finding_key: string; outcome: string; reason_code?: string; message: string; open: boolean };
  /** What is confirmed, where the status is `confirmed`. */
  confirms?: typeof CONFIRMED_WHAT;
  /** Why a failing result it names confirms nothing: it is not about this chapter, or not about this claim. */
  unrelated?: "chapter" | "claim";
  passages: string[];
  /** The claim it is raised about: for a rival reading, the claim it answers. */
  claim?: string;
  /** The rival reading, as the new claim and its relation to the claim it answers. */
  rival?: string;
  relation?: string;
}

export interface AuditPlan {
  chapter: string;
  stage: AuditStage;
  findings: AuditEntry[];
  unexamined_sources: string[];
  files: FileWrite[];
}

export interface AuditRequest {
  corpus: Corpus;
  input: string;
  actor: Actor;
  /** One run of the checks over the project as it is, which a finding's `finding_key` names a result of. */
  results: () => Result[];
  now: Date;
  token: () => string;
}

const onlyFields = (value: JsonObject, allowed: string[], what: string): void => {
  const unknown = Object.keys(value).filter((name) => !allowed.includes(name));
  if (unknown.length > 0) {
    throw new InvalidInput(`${what} has no field ${unknown.map((n) => JSON.stringify(n)).join(", ")}. It takes ${allowed.join(", ")}. A finding's status is worked out and never given.`);
  }
};

/** The record of this kind that is in effect and breaks no rule, under this ID. */
function held(corpus: Corpus, kind: string, value: unknown, what: string): string {
  const id = statedText(value, what);
  const file = corpus.byId.get(id);
  if (file?.data?.kind !== kind || isRetired(file.data) || !takesPart(file)) {
    throw new InvalidInput(`${what} names ${JSON.stringify(id)}, which is no ${kind} record in effect.`);
  }
  return id;
}

function heldList(corpus: Corpus, kind: string, value: unknown, what: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidInput(`${what} is a list of record IDs.`);
  return [...new Set(value.map((one) => held(corpus, kind, one, what)))];
}

/**
 * Whether a result is about this chapter, and about the claim where one is
 * named. A result is about the chapter when its subject is the chapter file, or
 * one of the chapter's citations or claims, by ID or by record file. It is
 * about a claim when its subject is that claim, or a citation of the chapter
 * linked to it. Otherwise this says which of the two it misses.
 */
function unrelatedTo(corpus: Corpus, chapter: string, claim: string | undefined, result: Result): AuditEntry["unrelated"] {
  const path = String(corpus.byId.get(chapter)!.data!.manuscript_path ?? "");
  const named = (id: string): string[] => {
    const file = corpus.byId.get(id);
    return file ? [id, file.path] : [id];
  };
  const uses = cited(corpus).uses.filter((use) => use.path === path);
  const linked = uses.map((use) => {
    const stated = use.record?.data?.claims;
    return {
      subjects: [...(use.subject === path ? [] : named(use.subject)), ...(use.record ? named(idOf(use.record) ?? use.record.path) : [])],
      claims: [...use.claims, ...(Array.isArray(stated) ? stated.map(String) : [])],
    };
  });
  const claims = [
    ...activeRecords(corpus, "claim").filter((f) => Array.isArray(f.data!.chapters) && f.data!.chapters.includes(chapter)).flatMap((f) => idOf(f) ?? []),
    ...(manuscriptOf(corpus).chapters.find((c) => c.path === path)?.claims.flatMap((span) => span.ids) ?? []),
    ...linked.flatMap((use) => use.claims),
  ];
  const ofChapter = new Set([path, ...linked.flatMap((use) => use.subjects), ...claims.flatMap(named)]);
  if (!ofChapter.has(result.subject)) return "chapter";
  if (claim === undefined) return undefined;
  const ofClaim = new Set([...named(claim), ...linked.filter((use) => use.claims.includes(claim)).flatMap((use) => use.subjects)]);
  return ofClaim.has(result.subject) ? undefined : "claim";
}

/** Whether the rival stage of this chapter's audit has been saved. */
export const rivalStageSaved = (corpus: Corpus, chapter: string): boolean => activeRecords(corpus, "audit_finding")
  .some((f) => takesPart(f) && f.data!.chapter === chapter && f.data!.stage === "rival_reading");

export function planAuditRecord(request: AuditRequest): AuditPlan {
  const { corpus, actor, now, token } = request;
  if (actor.kind !== "model") {
    throw new InvalidInput("An audit finding is a model's, so --actor is model:<name>. What the author concludes is theirs to record, as a claim or a note.");
  }
  const input = inputObject(request.input, 'The input is {"chapter": "<chapter id>", "stage": "rival_reading" | "citation_repair", "findings": [{"text": "…"}], "unexamined_sources"?: [], "model_version"?: "…", "prompt_version"?: "…"}.');
  onlyFields(input, INPUT_FIELDS, "The input");
  const stage = input.stage as AuditStage;
  if (!AUDIT_STAGES.includes(stage)) throw new InvalidInput(`\`stage\` is ${AUDIT_STAGES.join(" or ")}.`);
  const chapter = held(corpus, "chapter", input.chapter, "`chapter`");
  if (stage === "citation_repair" && !rivalStageSaved(corpus, chapter)) {
    throw new InvalidInput("An audit saves its rival readings before citation repair, and none is recorded for this chapter. Record the rival_reading stage first. Where the audit found no rival reading, that stage is one finding whose text says what was examined and that none was found.");
  }
  if (!Array.isArray(input.findings)) throw new InvalidInput("`findings` is a list.");
  if (stage === "rival_reading" && input.findings.length === 0) {
    throw new InvalidInput("The rival stage records at least one finding. Where there is no rival reading, give one whose `text` says what was examined and that none was found.");
  }
  const unexamined = heldList(corpus, "source", input.unexamined_sources, "`unexamined_sources`");
  const by: JsonObject = { kind: "model", name: actor.name };
  for (const [field, name] of [["model_version", "version"], ["prompt_version", "prompt_version"]] as const) {
    if (input[field] !== undefined) by[name] = statedText(input[field], `\`${field}\``);
  }
  const stamp = { at: stampTime(now), by };

  let results: Map<string, Result> | undefined;
  const files: FileWrite[] = [];
  const entries: AuditEntry[] = [];
  const make = (kind: string, fields: JsonObject): string => {
    const made = prepareRecord({ kind, input: JSON.stringify({ ...fields, created: stamp }), now, token });
    files.push({ path: made.path, text: made.text });
    return made.id;
  };

  input.findings.forEach((raw, i) => {
    const what = `\`findings[${i}]\``;
    if (!isObject(raw)) throw new InvalidInput(`${what} is a JSON object.`);
    onlyFields(raw, ENTRY_FIELDS[stage], what);
    const text = statedText(raw.text, `${what}.text`);
    const passages = heldList(corpus, "passage", raw.passages, `${what}.passages`);
    let claim: string | undefined;
    let rival: string | undefined;
    let relation: string | undefined;
    let found: AuditEntry["result"];
    let unrelated: AuditEntry["unrelated"];
    if (stage === "rival_reading") {
      if ((raw.answers === undefined) !== (raw.reading === undefined)) {
        throw new InvalidInput(`${what}: a rival reading gives both \`reading\`, its own wording, and \`answers\`, the claim it answers.`);
      }
      if (raw.answers === undefined) {
        if (["warrant", "confidence", "reason"].some((name) => raw[name] !== undefined)) {
          throw new InvalidInput(`${what}: \`warrant\`, \`confidence\` and \`reason\` describe a rival reading, which this finding does not give.`);
        }
      } else {
        claim = held(corpus, "claim", raw.answers, `${what}.answers`);
        // Only what is stated: a confidence or reason left out is left out, and `check` says so.
        rival = make("claim", {
          text: statedText(raw.reading, `${what}.reading`), role: "rival_reading", chapters: [chapter],
          ...(raw.confidence === undefined ? {} : { confidence: raw.confidence }), ...(raw.reason === undefined ? {} : { reason: raw.reason }),
        });
        relation = make("inference", {
          premises: [rival], conclusion: claim, relation: "attacks",
          ...(raw.warrant === undefined ? {} : { warrant: raw.warrant }),
        });
      }
    } else {
      if (raw.claim !== undefined) claim = held(corpus, "claim", raw.claim, `${what}.claim`);
      if (raw.finding_key !== undefined) {
        const key = statedText(raw.finding_key, `${what}.finding_key`);
        results ??= new Map(request.results().map((r) => [r.finding_key, r]));
        const result = results.get(key);
        if (!result) throw new InvalidInput(`${what}.finding_key names no result of the checks as the project is now. Take it from the report \`check\` writes.`);
        found = {
          check: result.check, finding_key: key, outcome: result.outcome,
          ...(result.reason_code === undefined ? {} : { reason_code: result.reason_code }), message: result.message, open: result.open,
        };
        if (result.outcome === "fail") unrelated = unrelatedTo(corpus, chapter, claim, result);
      }
    }
    const status = found?.outcome === "fail" && unrelated === undefined ? "confirmed" : "suspected";
    const id = `${KINDS.audit_finding!.prefix}${token()}`;
    const record = {
      schema: RECORD_SCHEMA, id, kind: "audit_finding", created: stamp, chapter, stage, status, text, found: stamp,
      ...(claim === undefined ? {} : { claim }), ...(rival === undefined ? {} : { rival }),
      ...(found === undefined ? {} : { result: { check: found.check, finding_key: found.finding_key, outcome: found.outcome } }),
      ...(passages.length === 0 ? {} : { passages }), ...(unexamined.length === 0 ? {} : { unexamined_sources: unexamined }),
    };
    const written = canonical(record);
    assertValid("AuditFinding", "audit_finding", written);
    files.push({ path: recordPath("audit_finding", id), text: written });
    entries.push({
      record: id, stage, status, basis: status === "confirmed" ? "failed_check" : found || passages.length > 0 ? "evidence" : "none",
      ...(found === undefined ? {} : { result: found }), ...(status === "confirmed" ? { confirms: CONFIRMED_WHAT } : {}),
      ...(unrelated === undefined ? {} : { unrelated }), passages,
      ...(claim === undefined ? {} : { claim }), ...(rival === undefined ? {} : { rival, relation: relation! }),
    });
  });
  for (const file of files) refuseUnsafe(JSON.parse(file.text), "The audit");
  return { chapter, stage, findings: entries, unexamined_sources: unexamined, files };
}
