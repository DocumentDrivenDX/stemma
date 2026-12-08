// Batch editorial rulings (`ruling record` and `ruling list`; CONTRACT-002 B).
// Records each author ruling word for word and dated as a `governing_entry` in
// the project's `decision_log`, and optionally writes linked entries into the
// project's `changelog` and `errata` for `accept` and `modify` rulings.
// A ruling records what the author decided; it is never proof of accuracy.
import {
  canonical, type Corpus, idOf, isCalendarDate, isObject, type JsonObject, KINDS, parseJson, JsonUnreadable, RECORD_SCHEMA, recordPath,
} from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { activeRecords } from "./corpus-index.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { GOVERNING_RECORDS, statedText } from "./project-start.ts";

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

export interface RulingInput {
  citation?: string;
  decision: RulingDecision;
  text: string;
  fix?: string;
  cause?: string;
  specialist?: string;
  question?: string;
  chapter?: string;
  claim?: string;
  audit_finding?: string;
  date?: string;
  version?: string;
}

export interface RecordedRuling {
  id: string;
  date?: string;
  version?: string;
  decision: RulingDecision;
  code: string;
  text: string;
  fix?: string;
  cause?: string;
  citation?: string;
  chapter?: string;
  claim?: string;
  audit_finding?: string;
  specialist?: string;
  question?: string;
  by: string;
  created_at: string;
  changelog_entry?: string;
  errata_entry?: string;
}

export interface RulingPlan {
  files: FileWrite[];
  created_governing: { record_type: string; record: string }[];
  recorded: {
    id: string;
    decision: RulingDecision;
    code: string;
    citation?: string;
    chapter?: string;
    specialist?: string;
    changelog_entry?: string;
    errata_entry?: string;
  }[];
  skipped_duplicates: number;
  spot_check: { citation_id: string; chapter?: string; note?: string }[];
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
  skipDuplicates?: boolean;
  spotCheck?: { citation_id: string; chapter?: string; note?: string }[];
}

export function normalizeDecision(raw: unknown): RulingDecision {
  if (typeof raw !== "string") throw new InvalidInput('decision must be "accept" (A), "modify" (M), "keep" (K), or "defer" (B).');
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "a" || trimmed === "accept") return "accept";
  if (trimmed === "m" || trimmed === "modify") return "modify";
  if (trimmed === "k" || trimmed === "keep") return "keep";
  if (trimmed === "b" || trimmed === "defer") return "defer";
  if (trimmed === "q" || trimmed === "page" || trimmed === "spot-check") {
    throw new InvalidInput('"Q" (show me the page) is not a final ruling: run `spot-check` or `browse` to view the page first, then record A, M, K, or B.');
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
    const citation = opt("citation");
    const fix = opt("fix");
    const cause = opt("cause");
    const question = opt("question");
    const chapter = opt("chapter");
    const claim = opt("claim");
    const auditFinding = opt("audit_finding");
    const version = opt("version");
    out.push({
      decision, text,
      ...(citation !== undefined ? { citation } : {}),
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

/** Extracts rulings and `Q` (spot-check) requests from a `docsync.sheet/1` JSON ledger file. */
export function parseRulingsFromSheet(text: string): { items: RulingInput[]; spotCheck: { citation_id: string; chapter?: string; note?: string }[] } {
  const value = parseJsonValue(text);
  if (!isObject(value) || value.schema !== "docsync.sheet/1" || !Array.isArray(value.rows)) {
    throw new InvalidInput("The sheet file must be a valid docsync.sheet/1 JSON ledger.");
  }
  const items: RulingInput[] = [];
  const spotCheck: { citation_id: string; chapter?: string; note?: string }[] = [];
  for (let i = 0; i < value.rows.length; i++) {
    const row = value.rows[i];
    if (!isObject(row)) continue;
    const rawRuling = typeof row.ruling === "string" ? row.ruling.trim() : "";
    if (!rawRuling) continue;
    const citationId = typeof row.citation_id === "string" ? row.citation_id.trim() : "";
    const chapter = typeof row.chapter === "string" && row.chapter.trim() !== "" ? row.chapter.trim() : undefined;
    const fix = typeof row.fix === "string" && row.fix.trim() !== "" ? row.fix.trim() : undefined;
    const note = typeof row.note === "string" && row.note.trim() !== "" ? row.note.trim() : undefined;
    const specialist = typeof row.specialist === "string" && row.specialist.trim() !== "" ? row.specialist.trim() : undefined;
    const proposed = typeof row.proposed_fix === "string" && row.proposed_fix.trim() !== "" ? row.proposed_fix.trim() : undefined;
    const lower = rawRuling.toLowerCase();
    if (lower === "q" || lower === "page" || lower === "spot-check") {
      if (citationId) spotCheck.push({ citation_id: citationId, ...(chapter ? { chapter } : {}), ...(note ? { note } : {}) });
      continue;
    }
    const decision = normalizeDecision(rawRuling);
    if (decision === "defer" && !specialist) {
      throw new InvalidInput(`Sheet row ${citationId || `#${i + 1}`} has ruling "${rawRuling}" (defer) without a "specialist" cell.`);
    }
    const rulingText = note
      ?? (decision === "modify" && fix ? `Modify: ${fix}`
        : decision === "accept" ? (fix ? `Accept: ${fix}` : proposed ? `Accept proposed fix: ${proposed}` : `Accept (${rawRuling})`)
          : decision === "keep" ? `Keep existing text (${rawRuling})`
            : `Defer to ${specialist}`);
    const entry: JsonObject = { text: rulingText, ...(fix ? { fix } : {}), ...(specialist ? { specialist } : {}) };
    refuseUnsafe(entry, `Sheet row ${citationId || `#${i + 1}`}`);
    items.push({
      decision,
      text: rulingText,
      ...(citationId ? { citation: citationId } : {}),
      ...(chapter ? { chapter } : {}),
      ...(fix ? { fix } : decision === "accept" && proposed ? { fix: proposed } : {}),
      ...(specialist ? { specialist } : {}),
      ...(decision === "defer" && note ? { question: note } : {}),
    });
  }
  return { items, spotCheck };
}

function rulingFingerprint(r: { decision: string; citation?: string | undefined; text: string; fix?: string | undefined; specialist?: string | undefined }): string {
  return JSON.stringify([r.decision, r.citation ?? "", r.text, r.fix ?? "", r.specialist ?? ""]);
}

const todayUtc = (now: Date): string => now.toISOString().slice(0, 10);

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

  // Ensure needed governing records exist.
  const governingByType = new Map<string, string>();
  for (const g of activeRecords(corpus, "governing_record")) {
    const id = idOf(g);
    if (id && typeof g.data!.record_type === "string" && !governingByType.has(g.data!.record_type)) {
      governingByType.set(g.data!.record_type, id);
    }
  }
  const neededTypes = request.logChanges ? (["decision_log", "changelog", "errata"] as const) : (["decision_log"] as const);
  for (const kind of neededTypes) {
    if (governingByType.has(kind)) continue;
    const def = GOVERNING_RECORDS.find((g) => g.record_type === kind)!;
    const id = `${KINDS.governing_record!.prefix}${token()}`;
    const text = canonical({ schema: RECORD_SCHEMA, id, kind: "governing_record", record_type: kind, name: def.name, created: stamp });
    assertValid("GoverningRecord", "governing_record", text);
    files.push({ path: recordPath("governing_record", id), text });
    governingByType.set(kind, id);
    createdGoverning.push({ record_type: kind, record: id });
  }

  const existingFingerprints = new Set(
    listRulings(corpus).map((r) => rulingFingerprint({ decision: r.decision, citation: r.citation, text: r.text, fix: r.fix, specialist: r.specialist })),
  );

  const activeChapters = new Set(activeRecords(corpus, "chapter").flatMap((f) => idOf(f) ?? []));
  const activeClaims = new Set(activeRecords(corpus, "claim").flatMap((f) => idOf(f) ?? []));
  const activeAudits = new Set(activeRecords(corpus, "audit_finding").flatMap((f) => idOf(f) ?? []));
  const activeCitations = new Set(activeRecords(corpus, "citation").flatMap((f) => idOf(f) ?? []));

  const recorded: RulingPlan["recorded"] = [];
  let skippedDuplicates = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.chapter && !activeChapters.has(item.chapter)) {
      throw new InvalidInput(`Ruling #${i + 1} names chapter ${item.chapter}, which is not an active chapter record.`);
    }
    if (item.claim && !activeClaims.has(item.claim)) {
      throw new InvalidInput(`Ruling #${i + 1} names claim ${item.claim}, which is not an active claim record.`);
    }
    if (item.audit_finding && !activeAudits.has(item.audit_finding)) {
      throw new InvalidInput(`Ruling #${i + 1} names audit finding ${item.audit_finding}, which is not an active audit_finding record.`);
    }
    if (item.citation && item.citation.startsWith("cit-") && !activeCitations.has(item.citation)) {
      throw new InvalidInput(`Ruling #${i + 1} names citation ${item.citation}, which is not an active citation record.`);
    }

    const fp = rulingFingerprint({ decision: item.decision, citation: item.citation, text: item.text, fix: item.fix, specialist: item.specialist });
    if (request.skipDuplicates && existingFingerprints.has(fp)) {
      skippedDuplicates++;
      continue;
    }
    existingFingerprints.add(fp);

    const date = item.date ?? request.date ?? todayUtc(now);
    const version = item.version ?? request.version;
    const code = RULING_CODES[item.decision];
    const rulingId = `${KINDS.governing_entry!.prefix}${token()}`;
    const rulingMeta: JsonObject = {
      decision: item.decision,
      code,
      ...(item.citation ? { citation: item.citation } : {}),
      ...(item.claim ? { claim: item.claim } : {}),
      ...(item.audit_finding ? { audit_finding: item.audit_finding } : {}),
      ...(item.specialist ? { specialist: item.specialist } : {}),
      ...(item.question ? { question: item.question } : {}),
    };
    const rulingObj: JsonObject = {
      schema: RECORD_SCHEMA,
      id: rulingId,
      kind: "governing_entry",
      record: governingByType.get("decision_log")!,
      text: item.text,
      date,
      ...(version ? { version } : {}),
      ...(item.chapter ? { chapter: item.chapter } : {}),
      ...(item.fix ? { fix: item.fix } : {}),
      ...(item.cause ? { cause: item.cause } : {}),
      created: stamp,
      x: { ruling: rulingMeta },
    };
    const rulingJson = canonical(rulingObj);
    assertValid("GoverningEntry", "governing_entry", rulingJson);
    files.push({ path: recordPath("governing_entry", rulingId), text: rulingJson });

    let changelogEntry: string | undefined;
    let errataEntry: string | undefined;
    if (request.logChanges && (item.decision === "accept" || item.decision === "modify")) {
      const target = item.citation ? `[${item.citation}] ` : "";
      const summaryText = `${target}${item.fix ?? item.text}`;
      changelogEntry = `${KINDS.governing_entry!.prefix}${token()}`;
      const changelogJson = canonical({
        schema: RECORD_SCHEMA,
        id: changelogEntry,
        kind: "governing_entry",
        record: governingByType.get("changelog")!,
        text: summaryText,
        date,
        ...(version ? { version } : {}),
        ...(item.chapter ? { chapter: item.chapter } : {}),
        ...(item.fix ? { fix: item.fix } : {}),
        ...(item.cause ? { cause: item.cause } : {}),
        created: stamp,
        x: { ruling_entry: rulingId, decision: item.decision, ...(item.citation ? { citation: item.citation } : {}) },
      });
      assertValid("GoverningEntry", "governing_entry", changelogJson);
      files.push({ path: recordPath("governing_entry", changelogEntry), text: changelogJson });

      errataEntry = `${KINDS.governing_entry!.prefix}${token()}`;
      const errataJson = canonical({
        schema: RECORD_SCHEMA,
        id: errataEntry,
        kind: "governing_entry",
        record: governingByType.get("errata")!,
        text: summaryText,
        date,
        ...(version ? { version } : {}),
        ...(item.chapter ? { chapter: item.chapter } : {}),
        ...(item.fix ? { fix: item.fix } : {}),
        cause: item.cause ?? `Citation check ruling ${rulingId}`,
        created: stamp,
        x: { ruling_entry: rulingId, decision: item.decision, ...(item.citation ? { citation: item.citation } : {}) },
      });
      assertValid("GoverningEntry", "governing_entry", errataJson);
      files.push({ path: recordPath("governing_entry", errataEntry), text: errataJson });
    }

    recorded.push({
      id: rulingId,
      decision: item.decision,
      code,
      ...(item.citation ? { citation: item.citation } : {}),
      ...(item.chapter ? { chapter: item.chapter } : {}),
      ...(item.specialist ? { specialist: item.specialist } : {}),
      ...(changelogEntry ? { changelog_entry: changelogEntry } : {}),
      ...(errataEntry ? { errata_entry: errataEntry } : {}),
    });
  }

  return {
    files,
    created_governing: createdGoverning,
    recorded,
    skipped_duplicates: skippedDuplicates,
    spot_check: request.spotCheck ?? [],
  };
}

export interface RulingFilter {
  chapter?: string;
  decision?: RulingDecision;
  specialist?: string;
}

/** Lists active author rulings recorded in the project's `decision_log`. */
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
    if (!id || !isObject(data.x) || typeof data.x.ruling_entry !== "string") continue;
    const type = governingTypes.get(String(data.record));
    if (type === "changelog") linkedChangelog.set(data.x.ruling_entry, id);
    if (type === "errata") linkedErrata.set(data.x.ruling_entry, id);
  }

  const wantedSpecialist = filter.specialist?.trim().toLowerCase();
  const out: RecordedRuling[] = [];
  for (const entry of entries) {
    const id = idOf(entry);
    const data = entry.data!;
    if (!id || !decisionLogs.has(String(data.record))) continue;
    if (!isObject(data.x) || !isObject(data.x.ruling)) continue;
    const meta = data.x.ruling;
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
      ...(typeof data.fix === "string" ? { fix: data.fix } : {}),
      ...(typeof data.cause === "string" ? { cause: data.cause } : {}),
      ...(typeof meta.citation === "string" ? { citation: meta.citation } : {}),
      ...(chapter ? { chapter } : {}),
      ...(typeof meta.claim === "string" ? { claim: meta.claim } : {}),
      ...(typeof meta.audit_finding === "string" ? { audit_finding: meta.audit_finding } : {}),
      ...(specialist ? { specialist } : {}),
      ...(typeof meta.question === "string" ? { question: meta.question } : {}),
      by,
      created_at: typeof created.at === "string" ? created.at : "",
      ...(chEntry ? { changelog_entry: chEntry } : {}),
      ...(errEntry ? { errata_entry: errEntry } : {}),
    });
  }
  return out.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function renderRulings(rulings: RecordedRuling[]): string {
  if (rulings.length === 0) return "No recorded editorial rulings match.\n";
  const lines = [
    `Recorded editorial rulings (${rulings.length}; author decisions, not proof of accuracy):`,
    "",
  ];
  for (let i = 0; i < rulings.length; i++) {
    const r = rulings[i]!;
    const meta = [r.date, r.chapter, r.citation, r.version].filter(Boolean).join(", ");
    lines.push(`${i + 1}. [${r.code} / ${r.decision}] ${r.id}${meta ? ` (${meta})` : ""} — ${r.by}`);
    lines.push(`   Ruling: ${r.text}`);
    if (r.fix) lines.push(`   Fix: ${r.fix}`);
    if (r.specialist) lines.push(`   Deferred to specialist: ${r.specialist}${r.question ? ` — ${r.question}` : ""}`);
    if (r.changelog_entry || r.errata_entry) {
      lines.push(`   Logged in: ${[r.changelog_entry && `changelog ${r.changelog_entry}`, r.errata_entry && `errata ${r.errata_entry}`].filter(Boolean).join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
