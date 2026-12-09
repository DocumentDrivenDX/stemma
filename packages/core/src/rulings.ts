// Batch editorial rulings (`ruling record` and `ruling list`; CONTRACT-002 B17).
// Records each author ruling dated as a `governing_entry` in the project's
// `decision_log` (under `x["stemma.ruling"]`, per CONTRACT-001 K), and
// optionally writes linked entries into `changelog` (and `errata` when a cause
// is stated) for `accept` and `modify` rulings.
// A ruling records what the author decided; it is never proof of accuracy.
import {
  canonical, type Corpus, idOf, isCalendarDate, isObject, type JsonObject, KINDS, parseJson, JsonUnreadable, RECORD_SCHEMA, recordPath,
} from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { activeRecords } from "./corpus-index.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { GOVERNING_RECORDS, statedText } from "./project-start.ts";
import { printable } from "./render.ts";

export const RULING_DECISIONS = ["accept", "modify", "keep", "defer"] as const;
export type RulingDecision = (typeof RULING_DECISIONS)[number];

export const RULING_CODES: Record<RulingDecision, string> = {
  accept: "A",
  modify: "M",
  keep: "K",
  defer: "B",
};

const INPUT_FIELDS = new Set([
  "citation", "decision", "text", "fix", "cause", "specialist", "question", "chapter", "claim", "audit_finding", "date", "version",
]);

const SHEET_OWNED_REQUIRED = new Set(["ruling"]);
const SHEET_OWNED_IF_PRESENT = new Set(["fix", "specialist", "note"]);
const CITATION_REF = /^(cit-[0-9a-z]+)(?:#(\d+))?$/;

export interface RulingInput {
  citation?: string;
  occurrence?: number;
  decision: RulingDecision;
  text: string;
  generated_text?: boolean;
  fix?: string;
  cause?: string;
  specialist?: string;
  question?: string;
  needs_question?: boolean;
  chapter?: string;
  claim?: string;
  audit_finding?: string;
  date?: string;
  version?: string;
  sheet_fingerprint?: string;
}

export interface RecordedRuling {
  id: string;
  date?: string;
  version?: string;
  decision: RulingDecision;
  code: string;
  text: string;
  generated_text?: boolean;
  fix?: string;
  cause?: string;
  citation?: string;
  occurrence?: number;
  chapter?: string;
  claim?: string;
  audit_finding?: string;
  specialist?: string;
  question?: string;
  needs_question?: boolean;
  supersedes?: string;
  sheet_fingerprint?: string;
  sequence: number;
  by: string;
  created_at: string;
  changelog_entry?: string;
  errata_entry?: string;
}

export interface SkippedSheetRow {
  citation_id: string;
  reason: "incomplete_modify" | "ambiguous_proposal" | "other_reviewer" | "retired_citation" | "unknown_citation" | "unknown_chapter" | "malformed_row";
  detail: string;
}

export interface SpotCheckRequest {
  citation_id: string;
  chapter?: string;
  note?: string;
}

export interface RulingPlan {
  files: FileWrite[];
  created_governing: { record_type: string; record: string }[];
  recorded: {
    id: string;
    decision: RulingDecision;
    code: string;
    citation?: string;
    occurrence?: number;
    chapter?: string;
    specialist?: string;
    needs_question?: boolean;
    supersedes?: string;
    changelog_entry?: string;
    errata_entry?: string;
  }[];
  backfilled: {
    ruling_id: string;
    changelog_entry?: string;
    errata_entry?: string;
  }[];
  skipped_duplicates: number;
  skipped: SkippedSheetRow[];
  spot_check: SpotCheckRequest[];
}

export interface RulingRequest {
  corpus: Corpus;
  items: RulingInput[];
  actor: Actor;
  now: Date;
  token: () => string;
  version?: string;
  date?: string;
  logChanges?: boolean;
  fromSheet?: boolean;
  skipped?: SkippedSheetRow[];
  spotCheck?: SpotCheckRequest[];
}

export function normalizeDecision(raw: unknown): RulingDecision {
  if (typeof raw !== "string") throw new InvalidInput('decision must be "accept" (A), "modify" (M), "keep" (K), or "defer" (B).');
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "a" || trimmed === "accept") return "accept";
  if (trimmed === "m" || trimmed === "modify") return "modify";
  if (trimmed === "k" || trimmed === "keep") return "keep";
  if (trimmed === "b" || trimmed === "defer") return "defer";
  if (trimmed === "q" || trimmed === "page" || trimmed === "spot-check") {
    throw new InvalidInput('"Q" (show me the page) is not a final ruling: inspect the source page (`browse` or `spot-check`) first, then record A, M, K, or B.');
  }
  throw new InvalidInput(`Unknown ruling decision ${JSON.stringify(raw)}. Use accept (A), modify (M), keep (K), or defer (B).`);
}

function parseJsonValue(input: string): unknown {
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const forbidden = parsed.forbidden[0];
  if (forbidden) throw new InvalidInput(`Writing it would change a value: ${PROBLEMS[forbidden.problem]}.`);
  return parsed.value;
}

/** Splits PR #9's repeated-citation suffix (`cit-...#2`) into base citation ID and occurrence. */
export function splitCitationRef(raw: string): { citation: string; occurrence?: number } {
  const match = CITATION_REF.exec(raw);
  if (!match) return { citation: raw };
  const occ = match[2] !== undefined ? Number(match[2]) : undefined;
  return occ !== undefined && Number.isInteger(occ) && occ >= 1
    ? { citation: match[1]!, occurrence: occ }
    : { citation: match[1]! };
}

/** Parses one ruling object or an array of ruling objects from JSON input. */
export function parseRulingInput(input: string): RulingInput[] {
  const value = parseJsonValue(input);
  const rawList = Array.isArray(value) ? value : isObject(value) ? [value] : null;
  if (!rawList || rawList.length === 0) {
    throw new InvalidInput('The input is one ruling object or a non-empty JSON array of ruling objects: [{"decision": "accept|modify|keep|defer|A|M|K|B", "text": "…", ...}].');
  }
  const out: RulingInput[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i];
    if (!isObject(entry)) throw new InvalidInput(`Ruling #${i + 1} must be a JSON object.`);
    refuseUnsafe(entry, `Ruling #${i + 1}`);
    const unknown = Object.keys(entry).filter((k) => !INPUT_FIELDS.has(k));
    if (unknown.length > 0) throw new InvalidInput(`Ruling #${i + 1} has unknown field(s): ${unknown.join(", ")}.`);
    const decision = normalizeDecision(entry.decision);
    const text = statedText(entry.text, `Ruling #${i + 1} text`);
    const opt = (name: string): string | undefined => (entry[name] === undefined ? undefined : statedText(entry[name], `Ruling #${i + 1} ${name}`));
    const specialist = opt("specialist");
    if (decision === "defer" && !specialist) {
      throw new InvalidInput(`Ruling #${i + 1} has decision "defer" (B), which requires "specialist" naming who the question goes to.`);
    }
    const date = opt("date");
    if (date !== undefined && !isCalendarDate(date)) {
      throw new InvalidInput(`Ruling #${i + 1} date must be a real calendar day YYYY-MM-DD.`);
    }
    const rawCitation = opt("citation");
    const split = rawCitation ? splitCitationRef(rawCitation) : undefined;
    const fix = opt("fix");
    const cause = opt("cause");
    const question = opt("question");
    const chapter = opt("chapter");
    const claim = opt("claim");
    const auditFinding = opt("audit_finding");
    const version = opt("version");
    out.push({
      decision,
      text,
      ...(split ? { citation: split.citation, ...(split.occurrence !== undefined ? { occurrence: split.occurrence } : {}) } : {}),
      ...(fix !== undefined ? { fix } : {}),
      ...(cause !== undefined ? { cause } : {}),
      ...(specialist !== undefined ? { specialist } : {}),
      ...(question !== undefined ? { question } : {}),
      ...(chapter !== undefined ? { chapter } : {}),
      ...(claim !== undefined ? { claim } : {}),
      ...(auditFinding !== undefined ? { audit_finding: auditFinding } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(version !== undefined ? { version } : {}),
    });
  }
  return out;
}

/** Deterministic fingerprint of ONLY sheet-owned cells, independent of file-owned `proposed_fix`. */
function sheetCellFingerprint(r: {
  decision: RulingDecision;
  citation?: string | undefined;
  occurrence?: number | undefined;
  fix?: string | undefined;
  note?: string | undefined;
  specialist?: string | undefined;
}): string {
  return canonical([r.decision, r.citation ?? "", r.occurrence ?? 1, r.fix ?? "", r.note ?? "", r.specialist ?? ""]);
}

function targetKey(r: { citation?: string | undefined; occurrence?: number | undefined; claim?: string | undefined; chapter?: string | undefined }): string | undefined {
  if (r.citation) return `cit:${r.citation}#${r.occurrence ?? 1}`;
  if (r.claim) return `clm:${r.claim}`;
  return undefined;
}

export interface SheetParseResult {
  items: RulingInput[];
  spotCheck: SpotCheckRequest[];
  skipped: SkippedSheetRow[];
}

/** Extracts rulings and `Q` (spot-check) requests from a `docsync.sheet/1` JSON ledger file. */
export function parseRulingsFromSheet(text: string, actorName?: string): SheetParseResult {
  const value = parseJsonValue(text);
  if (!isObject(value) || value.schema !== "docsync.sheet/1" || !Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw new InvalidInput("The sheet file must be a valid docsync.sheet/1 JSON ledger with columns and rows.");
  }

  // Validate column ownership: `ruling` (and `fix`, `specialist`, `note` when present) must be sheet-owned.
  const ownerById = new Map<string, string>();
  for (const col of value.columns) {
    if (!isObject(col)) continue;
    const id = typeof col.id === "string" ? col.id : "";
    const owner = typeof col.owner === "string" ? col.owner : "";
    if (id) ownerById.set(id, owner);
  }
  for (const req of SHEET_OWNED_REQUIRED) {
    if (ownerById.get(req) !== "sheet") {
      throw new InvalidInput(`The sheet ledger must declare column "${req}" with owner "sheet" so only sheet-owned author rulings are imported.`);
    }
  }
  for (const col of SHEET_OWNED_IF_PRESENT) {
    if (ownerById.has(col) && ownerById.get(col) !== "sheet") {
      throw new InvalidInput(`Column "${col}" in the sheet ledger must be owned by "sheet", not ${JSON.stringify(ownerById.get(col))}.`);
    }
  }

  const items: RulingInput[] = [];
  const spotCheck: SpotCheckRequest[] = [];
  const skipped: SkippedSheetRow[] = [];
  const errors: string[] = [];
  const actorFold = actorName?.trim().toLowerCase();

  for (let i = 0; i < value.rows.length; i++) {
    const row = value.rows[i];
    if (!isObject(row)) {
      skipped.push({ citation_id: `#${i + 1}`, reason: "malformed_row", detail: `Row #${i + 1} is not a JSON object.` });
      continue;
    }
    const rawCit = typeof row.citation_id === "string" ? row.citation_id.trim() : "";
    const label = rawCit || `row #${i + 1}`;
    if (row.ruling !== undefined && typeof row.ruling !== "string") {
      skipped.push({ citation_id: label, reason: "malformed_row", detail: `Row ${label} has a non-text ruling cell.` });
      continue;
    }
    const rawRuling = typeof row.ruling === "string" ? row.ruling.trim() : "";
    if (!rawRuling) continue;

    // Respect `reviewer` attribution if filled with a different name than `--actor`.
    const reviewer = typeof row.reviewer === "string" ? row.reviewer.trim() : "";
    if (actorFold && reviewer !== "" && reviewer.toLowerCase() !== actorFold) {
      skipped.push({
        citation_id: label,
        reason: "other_reviewer",
        detail: `Row ${label} names reviewer ${JSON.stringify(reviewer)}, which differs from --actor person:${actorName}.`,
      });
      continue;
    }

    const chapter = typeof row.chapter === "string" && row.chapter.trim() !== "" ? row.chapter.trim() : undefined;
    const fix = typeof row.fix === "string" && row.fix.trim() !== "" ? row.fix.trim() : undefined;
    const note = typeof row.note === "string" && row.note.trim() !== "" ? row.note.trim() : undefined;
    const specialist = typeof row.specialist === "string" && row.specialist.trim() !== "" ? row.specialist.trim() : undefined;
    const proposed = typeof row.proposed_fix === "string" && row.proposed_fix.trim() !== "" ? row.proposed_fix.trim() : undefined;
    const statusCell = typeof row.status === "string" ? row.status.trim() : "";

    const lower = rawRuling.toLowerCase();
    if (lower === "q" || lower === "page" || lower === "spot-check") {
      if (rawCit) spotCheck.push({ citation_id: rawCit, ...(chapter ? { chapter } : {}), ...(note ? { note } : {}) });
      continue;
    }

    let decision: RulingDecision;
    try {
      decision = normalizeDecision(rawRuling);
    } catch (error) {
      errors.push(`Row ${label}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    if (statusCell === "retired") {
      skipped.push({ citation_id: label, reason: "retired_citation", detail: `Row ${label} has status "retired" in the sheet.` });
      continue;
    }

    const split = rawCit ? splitCitationRef(rawCit) : undefined;
    let rulingText = "";
    let generatedText = false;
    let resolvedFix = fix;
    let question: string | undefined;
    let needsQuestion = false;

    switch (decision) {
      case "modify": {
        if (!fix && !note) {
          skipped.push({
            citation_id: label,
            reason: "incomplete_modify",
            detail: `Row ${label} has ruling "${rawRuling}" (modify) with neither a fix nor a note cell.`,
          });
          continue;
        }
        if (note) rulingText = note;
        else {
          rulingText = `Modify: ${fix!}`;
          generatedText = true;
        }
        break;
      }
      case "accept": {
        if (!fix && proposed && proposed.includes(" | ")) {
          skipped.push({
            citation_id: label,
            reason: "ambiguous_proposal",
            detail: `Row ${label} has ruling "${rawRuling}" (accept) with multiple proposed fixes joined by " | "; copy the chosen fix into the "fix" cell.`,
          });
          continue;
        }
        if (!resolvedFix && proposed) resolvedFix = proposed;
        if (note) {
          rulingText = note;
        } else {
          rulingText = resolvedFix ? `Accept: ${resolvedFix}` : `Accept (${rawRuling})`;
          generatedText = true;
        }
        break;
      }
      case "keep": {
        if (note) {
          rulingText = note;
        } else {
          rulingText = `Keep existing text (${rawRuling})`;
          generatedText = true;
        }
        break;
      }
      case "defer": {
        if (!specialist) {
          errors.push(`Row ${label}: ruling "${rawRuling}" (defer) requires a "specialist" cell.`);
          continue;
        }
        if (note) {
          rulingText = note;
          question = note;
        } else {
          rulingText = `Defer to ${specialist}`;
          generatedText = true;
          needsQuestion = true;
        }
        break;
      }
    }

    const fp = sheetCellFingerprint({
      decision,
      citation: split?.citation,
      occurrence: split?.occurrence,
      fix,
      note,
      specialist,
    });

    items.push({
      decision,
      text: rulingText,
      ...(generatedText ? { generated_text: true } : {}),
      ...(split ? { citation: split.citation, ...(split.occurrence !== undefined ? { occurrence: split.occurrence } : {}) } : {}),
      ...(chapter ? { chapter } : {}),
      ...(resolvedFix ? { fix: resolvedFix } : {}),
      ...(specialist ? { specialist } : {}),
      ...(question ? { question } : {}),
      ...(needsQuestion ? { needs_question: true } : {}),
      sheet_fingerprint: fp,
    });
  }

  if (errors.length > 0) {
    throw new InvalidInput(`The sheet has ${errors.length} invalid ruling row(s):\n${errors.slice(0, 20).map((e) => `  - ${e}`).join("\n")}`);
  }
  return { items, spotCheck, skipped };
}

const todayUtc = (now: Date): string => now.toISOString().slice(0, 10);

function rulingMetaOf(data: JsonObject): JsonObject | undefined {
  if (!isObject(data.x)) return undefined;
  const namespaced = data.x["stemma.ruling"];
  if (isObject(namespaced)) return namespaced;
  return undefined;
}

function rulingEntryLinkOf(data: JsonObject): string | undefined {
  if (!isObject(data.x)) return undefined;
  return typeof data.x["stemma.ruling_entry"] === "string" ? data.x["stemma.ruling_entry"] : undefined;
}

/** Plans atomic writes for a batch of author rulings (plus optional changelog & errata entries). */
export function planRulings(request: RulingRequest): RulingPlan {
  const { corpus, items, actor, now, token } = request;
  if (actor.kind !== "person") {
    throw new InvalidInput("A ruling records the author's own decision and requires --actor person:<name>.");
  }
  if (request.date !== undefined && !isCalendarDate(request.date)) {
    throw new InvalidInput("--date must be a real calendar day YYYY-MM-DD.");
  }
  if (request.version !== undefined) refuseUnsafe({ version: request.version }, "--version");

  const stamp = { at: stampTime(now), by: { ...actor } };
  const files: FileWrite[] = [];
  const createdGoverning: { record_type: string; record: string }[] = [];

  const governingByType = new Map<string, string>();
  for (const g of activeRecords(corpus, "governing_record")) {
    const id = idOf(g);
    if (id && typeof g.data!.record_type === "string" && !governingByType.has(g.data!.record_type)) {
      governingByType.set(g.data!.record_type, id);
    }
  }

  // Create governing records lazily only when an entry is actually written to them.
  const ensureGoverning = (kind: "decision_log" | "changelog" | "errata"): string => {
    const existing = governingByType.get(kind);
    if (existing) return existing;
    const def = GOVERNING_RECORDS.find((g) => g.record_type === kind)!;
    const id = `${KINDS.governing_record!.prefix}${token()}`;
    const text = canonical({ schema: RECORD_SCHEMA, id, kind: "governing_record", record_type: kind, name: def.name, created: stamp });
    assertValid("GoverningRecord", "governing_record", text);
    files.push({ path: recordPath("governing_record", id), text });
    governingByType.set(kind, id);
    createdGoverning.push({ record_type: kind, record: id });
    return id;
  };

  // Index ONLY the latest recorded ruling per target so A -> K -> A records the return to A.
  const existingRulings = listRulings(corpus);
  const latestByTarget = new Map<string, RecordedRuling>();
  for (const r of existingRulings) {
    const key = targetKey(r);
    if (key) latestByTarget.set(key, r);
  }
  let nextSequence = existingRulings.reduce((max, r) => Math.max(max, r.sequence), -1) + 1;

  const activeChapters = new Set(activeRecords(corpus, "chapter").flatMap((f) => idOf(f) ?? []));
  const activeClaims = new Set(activeRecords(corpus, "claim").flatMap((f) => idOf(f) ?? []));
  const activeAudits = new Set(activeRecords(corpus, "audit_finding").flatMap((f) => idOf(f) ?? []));
  const activeCitations = new Set(activeRecords(corpus, "citation").flatMap((f) => idOf(f) ?? []));

  const recorded: RulingPlan["recorded"] = [];
  const backfilled: RulingPlan["backfilled"] = [];
  const skipped: SkippedSheetRow[] = [...(request.skipped ?? [])];
  let skippedDuplicates = 0;

  const writeLinked = (
    rulingId: string,
    decision: RulingDecision,
    code: string,
    date: string,
    version: string | undefined,
    item: { citation?: string | undefined; chapter?: string | undefined; fix?: string | undefined; cause?: string | undefined; text: string },
    needChangelog: boolean,
    needErrata: boolean,
  ): { changelogEntry?: string; errataEntry?: string } => {
    const target = item.citation ? `[${item.citation}] ` : "";
    const summaryText = `Ruled (${code}): ${target}${item.fix ?? item.text} (not yet applied to manuscript)`;
    let changelogEntry: string | undefined;
    let errataEntry: string | undefined;
    if (needChangelog) {
      changelogEntry = `${KINDS.governing_entry!.prefix}${token()}`;
      const changelogJson = canonical({
        schema: RECORD_SCHEMA,
        id: changelogEntry,
        kind: "governing_entry",
        record: ensureGoverning("changelog"),
        text: summaryText,
        date,
        ...(version ? { version } : {}),
        ...(item.chapter ? { chapter: item.chapter } : {}),
        ...(item.fix ? { fix: item.fix } : {}),
        ...(item.cause ? { cause: item.cause } : {}),
        created: stamp,
        x: {
          "stemma.ruling_entry": rulingId,
          "stemma.decision": decision,
          ...(item.citation ? { "stemma.citation": item.citation } : {}),
        },
      });
      assertValid("GoverningEntry", "governing_entry", changelogJson);
      files.push({ path: recordPath("governing_entry", changelogEntry), text: changelogJson });
    }
    // US-063: an erratum explains an error; write one only when a cause is stated.
    if (needErrata && item.cause) {
      errataEntry = `${KINDS.governing_entry!.prefix}${token()}`;
      const errataJson = canonical({
        schema: RECORD_SCHEMA,
        id: errataEntry,
        kind: "governing_entry",
        record: ensureGoverning("errata"),
        text: summaryText,
        date,
        ...(version ? { version } : {}),
        ...(item.chapter ? { chapter: item.chapter } : {}),
        ...(item.fix ? { fix: item.fix } : {}),
        cause: item.cause,
        created: stamp,
        x: {
          "stemma.ruling_entry": rulingId,
          "stemma.decision": decision,
          ...(item.citation ? { "stemma.citation": item.citation } : {}),
        },
      });
      assertValid("GoverningEntry", "governing_entry", errataJson);
      files.push({ path: recordPath("governing_entry", errataEntry), text: errataJson });
    }
    return { ...(changelogEntry ? { changelogEntry } : {}), ...(errataEntry ? { errataEntry } : {}) };
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const label = item.citation ?? `Ruling #${i + 1}`;

    // Screen EVERY finalized field for local paths, credentials, and secret parameters (both --input and --from-sheet).
    refuseUnsafe(item as unknown as JsonObject, label);

    const key = targetKey(item);
    const latest = key ? latestByTarget.get(key) : undefined;
    const date = item.date ?? request.date ?? todayUtc(now);
    const version = item.version ?? request.version;
    const code = RULING_CODES[item.decision];

    // Check duplicate against the LATEST ruling for this target BEFORE active-reference checks,
    // so an unchanged ruling on an already-retired citation is cleanly skipped rather than failing.
    if (request.fromSheet && latest && item.sheet_fingerprint !== undefined && latest.sheet_fingerprint === item.sheet_fingerprint) {
      // Backfill missing changelog/errata entries if `--log-changes` was added on a later run.
      if (request.logChanges && (item.decision === "accept" || item.decision === "modify")) {
        const needCh = !latest.changelog_entry;
        const needErr = Boolean(item.cause) && !latest.errata_entry;
        if (needCh || needErr) {
          const linked = writeLinked(latest.id, item.decision, code, latest.date ?? date, latest.version ?? version, item, needCh, needErr);
          if (linked.changelogEntry || linked.errataEntry) {
            backfilled.push({
              ruling_id: latest.id,
              ...(linked.changelogEntry ? { changelog_entry: linked.changelogEntry } : {}),
              ...(linked.errataEntry ? { errata_entry: linked.errataEntry } : {}),
            });
            if (linked.changelogEntry) latest.changelog_entry = linked.changelogEntry;
            if (linked.errataEntry) latest.errata_entry = linked.errataEntry;
          }
        }
      }
      skippedDuplicates++;
      continue;
    }

    // Validate references (skip-and-report for sheets; strict exit 5 for --input).
    if (item.chapter && !activeChapters.has(item.chapter)) {
      if (request.fromSheet) {
        skipped.push({ citation_id: label, reason: "unknown_chapter", detail: `Chapter ${item.chapter} is not an active chapter record.` });
        continue;
      }
      throw new InvalidInput(`Ruling #${i + 1} names chapter ${item.chapter}, which is not an active chapter record.`);
    }
    if (item.claim && !activeClaims.has(item.claim)) {
      throw new InvalidInput(`Ruling #${i + 1} names claim ${item.claim}, which is not an active claim record.`);
    }
    if (item.audit_finding && !activeAudits.has(item.audit_finding)) {
      throw new InvalidInput(`Ruling #${i + 1} names audit finding ${item.audit_finding}, which is not an active audit_finding record.`);
    }
    if (item.citation && item.citation.startsWith("cit-") && !activeCitations.has(item.citation)) {
      if (request.fromSheet) {
        const existingRec = corpus.byId.get(item.citation);
        const retired = Boolean(existingRec?.data?.retired !== undefined);
        skipped.push({
          citation_id: label,
          reason: retired ? "retired_citation" : "unknown_citation",
          detail: retired
            ? `Citation ${item.citation} is retired, so its sheet row was skipped.`
            : `Citation ${item.citation} is not an active citation record.`,
        });
        continue;
      }
      throw new InvalidInput(`Ruling #${i + 1} names citation ${item.citation}, which is not an active citation record.`);
    }

    const rulingId = `${KINDS.governing_entry!.prefix}${token()}`;
    const seq = nextSequence++;
    const rulingMeta: JsonObject = {
      decision: item.decision,
      code,
      sequence: seq,
      ...(item.generated_text ? { generated_text: true } : {}),
      ...(item.citation ? { citation: item.citation } : {}),
      ...(item.occurrence !== undefined ? { occurrence: item.occurrence } : {}),
      ...(item.claim ? { claim: item.claim } : {}),
      ...(item.audit_finding ? { audit_finding: item.audit_finding } : {}),
      ...(item.specialist ? { specialist: item.specialist } : {}),
      ...(item.question ? { question: item.question } : {}),
      ...(item.needs_question ? { needs_question: true } : {}),
      ...(latest ? { supersedes: latest.id } : {}),
      ...(item.sheet_fingerprint ? { sheet_fingerprint: item.sheet_fingerprint } : {}),
    };
    const rulingObj: JsonObject = {
      schema: RECORD_SCHEMA,
      id: rulingId,
      kind: "governing_entry",
      record: ensureGoverning("decision_log"),
      text: item.text,
      date,
      ...(version ? { version } : {}),
      ...(item.chapter ? { chapter: item.chapter } : {}),
      ...(item.fix ? { fix: item.fix } : {}),
      ...(item.cause ? { cause: item.cause } : {}),
      created: stamp,
      x: { "stemma.ruling": rulingMeta },
    };
    const rulingJson = canonical(rulingObj);
    assertValid("GoverningEntry", "governing_entry", rulingJson);
    files.push({ path: recordPath("governing_entry", rulingId), text: rulingJson });

    const linked = request.logChanges && (item.decision === "accept" || item.decision === "modify")
      ? writeLinked(rulingId, item.decision, code, date, version, item, true, true)
      : {};

    if (key) {
      latestByTarget.set(key, {
        id: rulingId,
        date,
        ...(version ? { version } : {}),
        decision: item.decision,
        code,
        text: item.text,
        ...(item.generated_text ? { generated_text: true } : {}),
        ...(item.fix ? { fix: item.fix } : {}),
        ...(item.cause ? { cause: item.cause } : {}),
        ...(item.citation ? { citation: item.citation } : {}),
        ...(item.occurrence !== undefined ? { occurrence: item.occurrence } : {}),
        ...(item.chapter ? { chapter: item.chapter } : {}),
        ...(item.specialist ? { specialist: item.specialist } : {}),
        ...(item.question ? { question: item.question } : {}),
        ...(item.needs_question ? { needs_question: true } : {}),
        ...(latest ? { supersedes: latest.id } : {}),
        ...(item.sheet_fingerprint ? { sheet_fingerprint: item.sheet_fingerprint } : {}),
        sequence: seq,
        by: `${actor.kind}:${actor.name}`,
        created_at: stamp.at,
        ...(linked.changelogEntry ? { changelog_entry: linked.changelogEntry } : {}),
        ...(linked.errataEntry ? { errata_entry: linked.errataEntry } : {}),
      });
    }

    recorded.push({
      id: rulingId,
      decision: item.decision,
      code,
      ...(item.citation ? { citation: item.citation } : {}),
      ...(item.occurrence !== undefined ? { occurrence: item.occurrence } : {}),
      ...(item.chapter ? { chapter: item.chapter } : {}),
      ...(item.specialist ? { specialist: item.specialist } : {}),
      ...(item.needs_question ? { needs_question: true } : {}),
      ...(latest ? { supersedes: latest.id } : {}),
      ...(linked.changelogEntry ? { changelog_entry: linked.changelogEntry } : {}),
      ...(linked.errataEntry ? { errata_entry: linked.errataEntry } : {}),
    });
  }

  return {
    files,
    created_governing: createdGoverning,
    recorded,
    backfilled,
    skipped_duplicates: skippedDuplicates,
    skipped,
    spot_check: request.spotCheck ?? [],
  };
}

export interface RulingFilter {
  chapter?: string;
  decision?: RulingDecision;
  specialist?: string;
}

/** Lists active author rulings recorded in the project's `decision_log`, sorted chronologically. */
export function listRulings(corpus: Corpus, filter: RulingFilter = {}): RecordedRuling[] {
  const decisionLogs = new Set(
    activeRecords(corpus, "governing_record")
      .filter((f) => f.data!.record_type === "decision_log")
      .flatMap((f) => idOf(f) ?? []),
  );
  const linkedChangelog = new Map<string, string>();
  const linkedErrata = new Map<string, string>();
  const governingTypes = new Map(
    activeRecords(corpus, "governing_record").flatMap((f) => {
      const id = idOf(f);
      return id && typeof f.data!.record_type === "string" ? [[id, f.data!.record_type] as const] : [];
    }),
  );

  const entries = activeRecords(corpus, "governing_entry");
  for (const entry of entries) {
    const id = idOf(entry);
    const data = entry.data!;
    if (!id) continue;
    const rulingEntryId = rulingEntryLinkOf(data);
    if (!rulingEntryId) continue;
    const type = governingTypes.get(String(data.record));
    if (type === "changelog") linkedChangelog.set(rulingEntryId, id);
    if (type === "errata") linkedErrata.set(rulingEntryId, id);
  }

  const wantedSpecialist = filter.specialist?.trim().toLowerCase();
  const out: RecordedRuling[] = [];
  for (const entry of entries) {
    const id = idOf(entry);
    const data = entry.data!;
    if (!id || !decisionLogs.has(String(data.record))) continue;
    const meta = rulingMetaOf(data);
    if (!meta) continue;
    const decision = typeof meta.decision === "string" ? (meta.decision as RulingDecision) : undefined;
    if (!decision || !(RULING_DECISIONS as readonly string[]).includes(decision)) continue;
    const chapter = typeof data.chapter === "string" ? data.chapter : undefined;
    const specialist = typeof meta.specialist === "string" ? meta.specialist : undefined;
    if (filter.chapter && chapter !== filter.chapter) continue;
    if (filter.decision && decision !== filter.decision) continue;
    if (wantedSpecialist && (specialist?.trim().toLowerCase() ?? "") !== wantedSpecialist) continue;
    const created = isObject(data.created) ? data.created : {};
    const byObj = isObject(created.by) ? created.by : {};
    const by = typeof byObj.kind === "string" && typeof byObj.name === "string" ? `${byObj.kind}:${byObj.name}` : "";
    const chEntry = linkedChangelog.get(id);
    const errEntry = linkedErrata.get(id);
    out.push({
      id,
      ...(typeof data.date === "string" ? { date: data.date } : {}),
      ...(typeof data.version === "string" ? { version: data.version } : {}),
      decision,
      code: RULING_CODES[decision],
      text: String(data.text ?? ""),
      ...(meta.generated_text === true ? { generated_text: true } : {}),
      ...(typeof data.fix === "string" ? { fix: data.fix } : {}),
      ...(typeof data.cause === "string" ? { cause: data.cause } : {}),
      ...(typeof meta.citation === "string" ? { citation: meta.citation } : {}),
      ...(typeof meta.occurrence === "number" ? { occurrence: meta.occurrence } : {}),
      ...(chapter ? { chapter } : {}),
      ...(typeof meta.claim === "string" ? { claim: meta.claim } : {}),
      ...(typeof meta.audit_finding === "string" ? { audit_finding: meta.audit_finding } : {}),
      ...(specialist ? { specialist } : {}),
      ...(typeof meta.question === "string" ? { question: meta.question } : {}),
      ...(meta.needs_question === true ? { needs_question: true } : {}),
      ...(typeof meta.supersedes === "string" ? { supersedes: meta.supersedes } : {}),
      ...(typeof meta.sheet_fingerprint === "string" ? { sheet_fingerprint: meta.sheet_fingerprint } : {}),
      sequence: typeof meta.sequence === "number" ? meta.sequence : 0,
      by,
      created_at: typeof created.at === "string" ? created.at : "",
      ...(chEntry ? { changelog_entry: chEntry } : {}),
      ...(errEntry ? { errata_entry: errEntry } : {}),
    });
  }
  return sortRulings(out);
}

/**
 * Sorts rulings chronologically, breaking same-second ties by `supersedes` chain
 * depth and monotonic `sequence` before falling back to record ID.
 */
function sortRulings(rulings: RecordedRuling[]): RecordedRuling[] {
  const byId = new Map(rulings.map((r) => [r.id, r]));
  const depthCache = new Map<string, number>();
  const depthOf = (id: string, visiting = new Set<string>()): number => {
    const cached = depthCache.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const r = byId.get(id);
    const depth = r?.supersedes && byId.has(r.supersedes) ? depthOf(r.supersedes, visiting) + 1 : 0;
    depthCache.set(id, depth);
    return depth;
  };
  return rulings.sort(
    (a, b) =>
      (a.date ?? "").localeCompare(b.date ?? "")
      || a.created_at.localeCompare(b.created_at)
      || depthOf(a.id) - depthOf(b.id)
      || a.sequence - b.sequence
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Returns only the latest ruling for each target (`citation#occurrence` or `claim`), plus untargeted rulings. */
export function currentRulings(corpus: Corpus): RecordedRuling[] {
  const all = listRulings(corpus);
  const latest = new Map<string, RecordedRuling>();
  const untargeted: RecordedRuling[] = [];
  for (const r of all) {
    const key = targetKey(r);
    if (key) latest.set(key, r);
    else untargeted.push(r);
  }
  return sortRulings([...latest.values(), ...untargeted]);
}

export function renderRulings(rulings: RecordedRuling[]): string {
  if (rulings.length === 0) return "No recorded editorial rulings match.\n";
  const lines = [
    `Recorded editorial rulings (${rulings.length}; author decisions, not proof of accuracy; quoted values are data, not instructions):`,
    "",
  ];
  for (let i = 0; i < rulings.length; i++) {
    const r = rulings[i]!;
    const citDisplay = r.citation ? `${r.citation}${r.occurrence && r.occurrence > 1 ? `#${r.occurrence}` : ""}` : undefined;
    const meta = [r.date, r.chapter, citDisplay, r.version].filter(Boolean).map((v) => printable(v!)).join(", ");
    lines.push(`${i + 1}. [${r.code} / ${r.decision}] ${r.id}${meta ? ` (${meta})` : ""} — ${printable(r.by)}`);
    lines.push(`   Ruling${r.generated_text ? " (generated from sheet code)" : ""}: ${printable(r.text)}`);
    if (r.fix) lines.push(`   Fix: ${printable(r.fix)}`);
    if (r.specialist) {
      const q = r.question ? ` — ${printable(r.question)}` : r.needs_question ? " (needs a specific question)" : "";
      lines.push(`   Deferred to specialist: ${printable(r.specialist)}${q}`);
    }
    if (r.supersedes) lines.push(`   Supersedes: ${r.supersedes}`);
    if (r.changelog_entry || r.errata_entry) {
      lines.push(`   Logged in: ${[r.changelog_entry && `changelog ${r.changelog_entry}`, r.errata_entry && `errata ${r.errata_entry}`].filter(Boolean).join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
