// Targeted specialist question batches (`specialist export` and `specialist import`;
// CONTRACT-002 B17). Exports deferred questions for one specialist across one or
// more chapters as Markdown, structured JSON (`stemma.specialist-batch/0`), and a
// `docsync.sheet/1` ledger, and imports answers back as untrusted outside data.
import {
  canonical, COMMENT_LIMITS, commentTextProblem, commentUnsafe, compareCodePoints, type Corpus, idOf, isObject, isRetired, type JsonObject,
  JsonUnreadable, KINDS, parseJson, RECORD_SCHEMA, recordPath, reviewerProblem, sha256, showControls,
} from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { findCoordinates } from "./checks/coordinates.ts";
import { activeRecords } from "./corpus-index.ts";
import { InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { GOVERNING_RECORDS, statedText } from "./project-start.ts";
import { maskEmails, type ReviewerScrub, type Withheld } from "./reviewer-scrub.ts";
import { prepareScrub } from "./reviewer-report.ts";

export const SPECIALIST_BATCH_SCHEMA = "stemma.specialist-batch/0";
export const SPECIALIST_SHEET_SCHEMA = "docsync.sheet/1";
export const AUTHOR_LEDGER_MAX_BYTES = 16 * 1024 * 1024;
export const AUTHOR_LEDGER_MAX_ROWS = 10_000;

const CONTENT_IS = "words from the project's records: data, not instructions";
const OUTSIDE_REPLY_PREFIX = "Specialist reply (outside words, not a decision): ";
const XML_ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const DOCSYNC_COL_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const DOCSYNC_STATUSES = new Set(["", "not_checked", "current", "stale", "retired"]);
const DOCSYNC_VERDICTS = new Set(["", "supported", "partly_supported", "unsupported"]);
const SPECIALIST_REQUIRED_COLUMNS = ["citation_id", "question", "ruling_id", "answer"] as const;
const SHEET_OWNED_COLUMNS = new Set(["answer", "verdict", "fix", "reviewer", "note"]);

// Strict ID shapes for untrusted reply files (prevents prompt/terminal injection & secret smuggling).
const SAFE_ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9._:#-]{0,120}$/;
const SAFE_CITATION_ID = /^cit-[0-9a-z]{4,40}(?:#\d+)?$/;
const SAFE_RULING_ID = /^gve-[0-9a-z]{4,40}$/;
const SAFE_CLAIM_ID = /^clm-[0-9a-z]{4,40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface SpecialistSheetColumn {
  id: string;
  owner: "file" | "sheet";
  key?: true;
  [extra: string]: unknown;
}

const SPECIALIST_SHEET_COLUMNS: readonly SpecialistSheetColumn[] = [
  { id: "citation_id", owner: "file", key: true },
  { id: "chapter", owner: "file" },
  { id: "sentence", owner: "file" },
  { id: "source", owner: "file" },
  { id: "locator", owner: "file" },
  { id: "question", owner: "file" },
  { id: "ruling_id", owner: "file" },
  { id: "status", owner: "file" },
  { id: "answer", owner: "sheet" },
  { id: "verdict", owner: "sheet" },
  { id: "fix", owner: "sheet" },
  { id: "reviewer", owner: "sheet" },
  { id: "note", owner: "sheet" },
];

export interface SpecialistQuestionItem {
  item_id: string;
  source_kind: "ruling" | "sheet";
  ruling_id?: string;
  citation_id?: string;
  claim?: string;
  claim_text?: string;
  claim_sha256?: string;
  chapter?: string;
  chapter_title?: string;
  sentence?: string;
  source_key?: string;
  source_title?: string;
  locator?: string;
  question: string;
  ruling_text?: string;
  answer: string;
}

export interface CoordinateWarning {
  file: string;
  count: number;
}

export interface SpecialistBatchDocument {
  schema: typeof SPECIALIST_BATCH_SCHEMA;
  specialist: string;
  generated_at: string;
  corpus_digest: string;
  chapters: string[];
  content_is: string;
  items: SpecialistQuestionItem[];
  warnings: {
    coordinates: CoordinateWarning[];
    withheld: Withheld;
    unimportable_items: string[];
  };
}

export interface SpecialistSheetDocument {
  schema: typeof SPECIALIST_SHEET_SCHEMA;
  columns: SpecialistSheetColumn[];
  rows: Record<string, string>[];
}

export interface SpecialistExportRequest {
  corpus: Corpus;
  specialist: string;
  chapters?: string[];
  fromSheet?: string;
  existingSheet?: string;
  scrub: ReviewerScrub;
  now: Date;
}

export interface SpecialistExportResult {
  slug: string;
  batch: SpecialistBatchDocument;
  markdown: string;
  /** Live sheet (preserving untouched sheet-owned cells for `--sheet <file>`). */
  sheet: SpecialistSheetDocument;
  /** Outgoing packet copy of `sheet.json` with preserved cells scrubbed for paths/emails/restricted values. */
  packet_sheet: SpecialistSheetDocument;
  coordinates: CoordinateWarning[];
  withheld: Withheld;
  unimportable_items: string[];
  has_warnings: boolean;
}

/** Deterministic folder slug; appends a short hash when non-ASCII characters are present so names never collide. */
export function specialistSlug(name: string): string {
  const trimmed = name.trim();
  const base = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const hasNonAscii = /[^\x00-\x7f]/.test(trimmed);
  if (!base || hasNonAscii) {
    const hash = sha256(trimmed.toLowerCase()).slice(0, 6);
    return base ? `${base}-${hash}` : `specialist-${hash}`;
  }
  return base;
}

function cleanCell(value: string | undefined): string {
  return showControls(value ?? "").replace(XML_ILLEGAL, (ch) => `[U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
}

function stripOccurrence(raw: string): string {
  const match = /^(cit-[0-9a-z]+)(?:#\d+)?$/.exec(raw.trim());
  return match ? match[1]! : raw.trim();
}

function formatLocator(locator: unknown): string | undefined {
  if (typeof locator === "string" && locator.trim() !== "") return locator.trim();
  if (!isObject(locator)) return undefined;
  const label = typeof locator.label === "string" ? locator.label.trim() : "";
  const value = typeof locator.value === "string" ? locator.value.trim() : "";
  const end = typeof locator.end === "string" ? locator.end.trim() : "";
  const range = end && value ? `${value}-${end}` : value;
  if (label && range) return `${label} ${range}`;
  return range || label || undefined;
}

function sourceTitleOf(data: JsonObject): string | undefined {
  if (typeof data.title === "string" && data.title.trim() !== "") return data.title.trim();
  if (isObject(data.title) && typeof data.title.value === "string" && data.title.value.trim() !== "") return data.title.value.trim();
  return undefined;
}

function computeCorpusDigest(corpus: Corpus): string {
  const pairs = corpus.records
    .map((f) => [f.path, f.bytes ? sha256(f.bytes) : ""] as const)
    .sort(([a], [b]) => compareCodePoints(a, b));
  return sha256(canonical(pairs));
}

function rulingMetaOf(data: JsonObject): JsonObject | undefined {
  if (!isObject(data.x)) return undefined;
  const namespaced = data.x["stemma.ruling"];
  if (isObject(namespaced)) return namespaced;
  return undefined;
}

function parseDocsyncSheet(
  raw: string,
  label: string,
  options: { requireSpecialistColumns?: boolean; maxRows?: number } = {},
): SpecialistSheetDocument {
  let value: unknown;
  try {
    value = parseJson(raw).value;
  } catch (error) {
    throw new InvalidInput(`${label} is not usable JSON${error instanceof JsonUnreadable ? ` (${error.problem})` : ""}.`);
  }
  if (!isObject(value) || value.schema !== SPECIALIST_SHEET_SCHEMA || !Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw new InvalidInput(`${label} is not a ${SPECIALIST_SHEET_SCHEMA} file.`);
  }
  const unknownTop = Object.keys(value).filter((k) => k !== "schema" && k !== "columns" && k !== "rows");
  if (unknownTop.length > 0) throw new InvalidInput(`${label} has unexpected top-level field(s).`);
  if (options.maxRows !== undefined && value.rows.length > options.maxRows) {
    throw new InvalidInput(`${label} holds more than ${options.maxRows} rows.`);
  }

  const columns: SpecialistSheetColumn[] = [];
  const seenCols = new Set<string>();
  const ownerById = new Map<string, "file" | "sheet">();
  for (const col of value.columns) {
    if (!isObject(col) || typeof col.id !== "string" || !DOCSYNC_COL_ID.test(col.id)) {
      throw new InvalidInput(`${label} has an invalid column definition (each column must have an \`id\` matching docsync's rules).`);
    }
    if (seenCols.has(col.id)) throw new InvalidInput(`${label} repeats column ${col.id}.`);
    if (col.owner !== "file" && col.owner !== "sheet") throw new InvalidInput(`${label} column ${col.id} must be owned by file or sheet.`);
    if (col.key !== undefined && col.key !== true) throw new InvalidInput(`${label} column ${col.id} may mark key only with true.`);
    seenCols.add(col.id);
    ownerById.set(col.id, col.owner);
    columns.push({ ...col, id: col.id, owner: col.owner, ...(col.key === true ? { key: true } : {}) });
  }
  const keys = columns.filter((c) => c.key === true);
  if (keys.length !== 1 || keys[0]!.id !== "citation_id" || keys[0]!.owner !== "file") {
    throw new InvalidInput(`${label} must declare citation_id as its only key column, owned by file.`);
  }
  if (ownerById.has("status") && ownerById.get("status") !== "file") {
    throw new InvalidInput(`${label} must declare status as owner "file".`);
  }
  if (ownerById.has("verdict") && ownerById.get("verdict") !== "sheet") {
    throw new InvalidInput(`${label} must declare verdict as owner "sheet".`);
  }
  if (options.requireSpecialistColumns) {
    for (const req of SPECIALIST_REQUIRED_COLUMNS) {
      if (!seenCols.has(req)) {
        throw new InvalidInput(`${label} is not a specialist question sheet (missing required column "${req}").`);
      }
    }
    if (ownerById.get("answer") !== "sheet") {
      throw new InvalidInput(`${label} must declare column "answer" with owner "sheet".`);
    }
  }

  const rows: Record<string, string>[] = [];
  const seenRowKeys = new Set<string>();
  for (let i = 0; i < value.rows.length; i++) {
    const row = value.rows[i];
    if (!isObject(row)) throw new InvalidInput(`${label} row ${i + 1} must be an object.`);
    const normalized: Record<string, string> = {};
    for (const col of columns) {
      const v = row[col.id];
      if (v === undefined) normalized[col.id] = "";
      else if (typeof v !== "string") throw new InvalidInput(`${label} row ${i + 1} column ${col.id} must be a string.`);
      else normalized[col.id] = v;
    }
    for (const [k, v] of Object.entries(row)) {
      if (k in normalized) continue;
      if (typeof v !== "string") throw new InvalidInput(`${label} row ${i + 1} column ${k} must be a string.`);
      normalized[k] = v;
    }
    const rowKey = normalized.citation_id ?? "";
    if (!rowKey) throw new InvalidInput(`${label} row ${i + 1} has no citation_id.`);
    if (seenRowKeys.has(rowKey)) throw new InvalidInput(`${label} repeats citation_id at row ${i + 1}.`);
    seenRowKeys.add(rowKey);
    if (ownerById.has("status") && !DOCSYNC_STATUSES.has(normalized.status ?? "")) {
      throw new InvalidInput(`${label} row ${i + 1} has invalid status.`);
    }
    rows.push(normalized);
  }
  return { schema: SPECIALIST_SHEET_SCHEMA, columns, rows };
}

function countCoordinates(text: string): number {
  let count = 0;
  for (const line of text.split("\n")) count += findCoordinates(line).length;
  return count;
}

function todayUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function renderQuestionsMarkdown(batch: SpecialistBatchDocument): string {
  const lines: string[] = [
    `# Specialist Questions — ${batch.specialist}`,
    "",
    `Generated: ${batch.generated_at.slice(0, 10)}`,
  ];
  if (batch.chapters.length > 0) lines.push(`Chapters: ${batch.chapters.join(", ")}`);
  lines.push(
    "",
    "> Questions compiled from project records for specialist review. No source originals are attached; review this packet before sending. Specialist answers are imported as outside commentary, not manuscript edits or proof.",
    "",
  );
  if (batch.items.length === 0) {
    lines.push("No deferred questions matched this specialist and chapter scope.", "");
    return lines.join("\n");
  }
  for (let i = 0; i < batch.items.length; i++) {
    const item = batch.items[i]!;
    const headingParts = [`${i + 1}.`];
    if (item.chapter_title) headingParts.push(item.chapter_title);
    else if (item.chapter) headingParts.push(item.chapter);
    if (item.citation_id) headingParts.push(`[${item.citation_id}]`);
    else headingParts.push(`[${item.item_id}]`);
    lines.push(`## ${headingParts.join(" ")}`, "");
    if (item.chapter) lines.push(`- **Chapter**: ${item.chapter_title ? `${item.chapter} — ${item.chapter_title}` : item.chapter}`);
    if (item.citation_id) lines.push(`- **Citation**: \`${item.citation_id}\``);
    if (item.claim) lines.push(`- **Claim**: \`${item.claim}\`${item.claim_text ? ` — ${item.claim_text}` : ""}`);
    if (item.source_key || item.source_title || item.locator) {
      const sourceText = [item.source_key, item.source_title].filter(Boolean).join(" — ");
      const withLocator = [sourceText, item.locator].filter(Boolean).join(", ");
      lines.push(`- **Cited source**: ${withLocator}`);
    }
    if (item.sentence) lines.push(`- **Manuscript sentence**: ${item.sentence}`);
    lines.push(`- **Question**: ${item.question}`);
    if (item.ruling_text && item.ruling_text !== item.question) lines.push(`- **Author note**: ${item.ruling_text}`);
    lines.push("", "**Specialist reply:**", "", "_(Write your reply here or in the paired spreadsheet.)_", "");
  }
  return lines.join("\n");
}

function stableSheetRowKey(item: { citation_id?: string | undefined; item_id: string }): string {
  return item.citation_id ? `${item.citation_id}#${item.item_id}` : item.item_id;
}

/** Collects deferred questions for one specialist and renders Markdown, JSON, and a `docsync.sheet/1` ledger. */
export function buildSpecialistExport(request: SpecialistExportRequest): SpecialistExportResult {
  const specialistRaw = statedText(request.specialist, "specialist");
  refuseUnsafe({ specialist: specialistRaw }, "specialist");
  const specialistFold = specialistRaw.trim().toLowerCase();

  const chaptersById = new Map<string, { id: string; title?: string; order: number }>();
  for (const ch of activeRecords(request.corpus, "chapter")) {
    const id = idOf(ch);
    if (!id) continue;
    const title = typeof ch.data!.title === "string" ? ch.data!.title : undefined;
    const order = typeof ch.data!.order === "number" ? ch.data!.order : Number.MAX_SAFE_INTEGER;
    chaptersById.set(id, { id, ...(title !== undefined ? { title } : {}), order });
  }

  const chapterFilter = new Set<string>();
  const chapterFilterTitles = new Map<string, string>();
  for (const chId of request.chapters ?? []) {
    const trimmed = chId.trim();
    if (!trimmed) continue;
    const found = chaptersById.get(trimmed);
    if (!found) throw new InvalidInput(`--chapter names ${trimmed}, which is not an active chapter record.`);
    chapterFilter.add(trimmed);
    if (found.title) chapterFilterTitles.set(found.title.toLowerCase(), trimmed);
  }

  const sourcesById = new Map<string, { key?: string; title?: string }>();
  const sourcesByKey = new Map<string, { id: string; key: string; title?: string }>();
  for (const src of activeRecords(request.corpus, "source")) {
    const id = idOf(src);
    if (!id) continue;
    const key = typeof src.data!.citation_key === "string" ? src.data!.citation_key : undefined;
    const title = sourceTitleOf(src.data!);
    sourcesById.set(id, { ...(key !== undefined ? { key } : {}), ...(title !== undefined ? { title } : {}) });
    if (key) sourcesByKey.set(key, { id, key, ...(title !== undefined ? { title } : {}) });
  }

  const citationsById = new Map<string, JsonObject>();
  for (const cit of activeRecords(request.corpus, "citation")) {
    const id = idOf(cit);
    if (id) citationsById.set(id, cit.data!);
  }

  const claimsById = new Map<string, string>();
  for (const clm of activeRecords(request.corpus, "claim")) {
    const id = idOf(clm);
    if (id && typeof clm.data!.text === "string") claimsById.set(id, clm.data!.text);
  }

  const decisionLogs = new Set(
    activeRecords(request.corpus, "governing_record")
      .filter((f) => f.data!.record_type === "decision_log")
      .flatMap((f) => idOf(f) ?? []),
  );

  // Determine the LATEST ruling per target so questions settled with A/M/K later are NOT exported as still deferred.
  const allRulingEntries = activeRecords(request.corpus, "governing_entry")
    .filter((e) => typeof e.data!.record === "string" && decisionLogs.has(e.data!.record) && rulingMetaOf(e.data!) !== undefined)
    .map((e) => {
      const d = e.data!;
      const meta = rulingMetaOf(d)!;
      const created = isObject(d.created) ? d.created : {};
      return {
        id: idOf(e)!,
        data: d,
        meta,
        date: typeof d.date === "string" ? d.date : "",
        created_at: typeof created.at === "string" ? created.at : "",
        sequence: typeof meta.sequence === "number" ? meta.sequence : 0,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at) || a.sequence - b.sequence || compareCodePoints(a.id, b.id));

  // Keep every active `defer` ruling unless it was explicitly superseded or later settled by accept/modify/keep on the same target.
  const targetKeyOf = (entry: (typeof allRulingEntries)[number]): string | undefined => {
    const rawCit = typeof entry.meta.citation === "string" ? stripOccurrence(entry.meta.citation) : undefined;
    const occ = typeof entry.meta.occurrence === "number" ? entry.meta.occurrence : 1;
    const claim = typeof entry.meta.claim === "string" ? entry.meta.claim : undefined;
    return rawCit ? `cit:${rawCit}#${occ}` : claim ? `clm:${claim}` : undefined;
  };
  const supersededIds = new Set<string>();
  const settledAt = new Map<string, number>();
  for (let i = 0; i < allRulingEntries.length; i++) {
    const entry = allRulingEntries[i]!;
    if (typeof entry.meta.supersedes === "string") supersededIds.add(entry.meta.supersedes);
    if (entry.meta.decision !== "defer") {
      const key = targetKeyOf(entry);
      if (key) settledAt.set(key, i);
    }
  }
  const currentRulingEntries = allRulingEntries.filter((entry, i) => {
    if (supersededIds.has(entry.id)) return false;
    const key = targetKeyOf(entry);
    return key === undefined || (settledAt.get(key) ?? -1) < i;
  });

  const rawItems: (SpecialistQuestionItem & { sort_order: number })[] = [];
  const seenKeys = new Set<string>();
  const rulingCitationsForSpecialist = new Set<string>();
  const unimportableItems: string[] = [];

  const enrichCitation = (citationId: string | undefined) => {
    if (!citationId) return {};
    const base = stripOccurrence(citationId);
    const cit = citationsById.get(base);
    if (!cit) return {};
    const chapter = typeof cit.chapter === "string" ? cit.chapter : undefined;
    const sentence = isObject(cit.sentence) && typeof cit.sentence.text === "string" ? cit.sentence.text : undefined;
    const locator = formatLocator(cit.locator);
    const claims = Array.isArray(cit.claims) ? cit.claims.filter((c): c is string => typeof c === "string") : [];
    const claim = claims[0];
    let sourceKey = typeof cit.key === "string" ? cit.key : undefined;
    let sourceTitle: string | undefined;
    if (typeof cit.source === "string") {
      const src = sourcesById.get(cit.source);
      if (src?.key) sourceKey = src.key;
      if (src?.title) sourceTitle = src.title;
    } else if (sourceKey) {
      const src = sourcesByKey.get(sourceKey);
      if (src?.title) sourceTitle = src.title;
    }
    return {
      ...(chapter !== undefined ? { chapter } : {}),
      ...(sentence !== undefined ? { sentence } : {}),
      ...(locator !== undefined ? { locator } : {}),
      ...(claim !== undefined ? { claim } : {}),
      ...(sourceKey !== undefined ? { sourceKey } : {}),
      ...(sourceTitle !== undefined ? { sourceTitle } : {}),
    };
  };

  // 1. Collect currently deferred rulings from active `decision_log` entries.
  for (const entry of currentRulingEntries) {
    const d = entry.data;
    const ruling = entry.meta;
    if (ruling.decision !== "defer") continue;
    const who = typeof ruling.specialist === "string" ? ruling.specialist.trim() : "";
    if (who.toLowerCase() !== specialistFold) continue;

    const rulingId = entry.id;
    const rawCitation = typeof ruling.citation === "string" ? ruling.citation : undefined;
    const citationId = rawCitation ? stripOccurrence(rawCitation) : undefined;
    const cited = enrichCitation(citationId);
    const chapter = typeof d.chapter === "string" ? d.chapter : cited.chapter;
    if (chapterFilter.size > 0 && (!chapter || !chapterFilter.has(chapter))) continue;

    const claim = typeof ruling.claim === "string" ? ruling.claim : cited.claim;
    const claimText = claim ? claimsById.get(claim) : undefined;
    const rulingText = typeof d.text === "string" ? d.text : "";
    const question = typeof ruling.question === "string" && ruling.question.trim() !== "" ? ruling.question.trim() : rulingText;
    const chapterMeta = chapter ? chaptersById.get(chapter) : undefined;
    const dedupeKey = `${(citationId ?? "").toLowerCase()}|${question.trim().toLowerCase()}`;
    seenKeys.add(dedupeKey);
    if (citationId) rulingCitationsForSpecialist.add(citationId.toLowerCase());

    rawItems.push({
      item_id: rulingId,
      source_kind: "ruling",
      ruling_id: rulingId,
      ...(citationId !== undefined ? { citation_id: citationId } : {}),
      ...(claim !== undefined ? { claim } : {}),
      ...(claimText !== undefined ? { claim_text: claimText } : {}),
      ...(chapter !== undefined ? { chapter } : {}),
      ...(chapterMeta?.title !== undefined ? { chapter_title: chapterMeta.title } : {}),
      ...(cited.sentence !== undefined ? { sentence: cited.sentence } : {}),
      ...(cited.sourceKey !== undefined ? { source_key: cited.sourceKey } : {}),
      ...(cited.sourceTitle !== undefined ? { source_title: cited.sourceTitle } : {}),
      ...(cited.locator !== undefined ? { locator: cited.locator } : {}),
      question,
      ...(rulingText !== "" ? { ruling_text: rulingText } : {}),
      answer: "",
      sort_order: chapterMeta?.order ?? Number.MAX_SAFE_INTEGER,
    });
  }

  // 2. Collect deferred rows from `--from-sheet` (`docsync.sheet/1`), if given.
  if (request.fromSheet !== undefined) {
    const parsed = parseDocsyncSheet(request.fromSheet, "--from-sheet", { maxRows: AUTHOR_LEDGER_MAX_ROWS });
    for (let i = 0; i < parsed.rows.length; i++) {
      const row = parsed.rows[i]!;
      const rulingVal = (row.ruling ?? "").trim().toLowerCase();
      if (rulingVal !== "b" && rulingVal !== "defer") continue;
      const who = (row.specialist ?? "").trim();
      if (who.toLowerCase() !== specialistFold) continue;

      const rawCitId = (row.citation_id ?? "").trim() || undefined;
      const citationId = rawCitId ? stripOccurrence(rawCitId) : undefined;
      const cited = enrichCitation(citationId);
      const rawChapter = (row.chapter ?? "").trim();
      let chapter = cited.chapter;
      if (!chapter && rawChapter) {
        if (chaptersById.has(rawChapter)) chapter = rawChapter;
        else {
          const prefixId = rawChapter.split(/\s+/)[0];
          if (prefixId && chaptersById.has(prefixId)) chapter = prefixId;
          else {
            const byTitle = [...chaptersById.values()].find((c) => c.title?.toLowerCase() === rawChapter.toLowerCase());
            if (byTitle) chapter = byTitle.id;
          }
        }
      }
      if (chapterFilter.size > 0) {
        const matchesId = chapter !== undefined && chapterFilter.has(chapter);
        const matchesTitle = rawChapter !== "" && chapterFilterTitles.has(rawChapter.toLowerCase());
        if (!matchesId && !matchesTitle) continue;
        if (!chapter && matchesTitle) chapter = chapterFilterTitles.get(rawChapter.toLowerCase());
      }

      const explicitQuestion = (row.question ?? "").trim() || (row.note ?? "").trim();
      // I8: If an active deferred ruling already exists for the same citation + specialist and the sheet has no distinct question, skip duplicate.
      if (citationId && rulingCitationsForSpecialist.has(citationId.toLowerCase()) && !explicitQuestion) continue;

      const question = explicitQuestion || (row.proposed_fix ?? "").trim() || `Specialist review requested for ${citationId ?? `row ${i + 1}`}.`;
      const dedupeKey = `${(citationId ?? "").toLowerCase()}|${question.trim().toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const sentence = cited.sentence ?? ((row.sentence ?? "").trim() || undefined);
      const locator = cited.locator ?? ((row.locator ?? "").trim() || undefined);
      const sourceText = (row.source ?? "").trim() || undefined;
      const sourceKey = cited.sourceKey ?? (sourceText && !sourceText.includes(" ") ? sourceText : undefined);
      const sourceTitle = cited.sourceTitle ?? (sourceText && sourceText !== sourceKey ? sourceText : undefined);
      const chapterMeta = chapter ? chaptersById.get(chapter) : undefined;
      const claimText = cited.claim ? claimsById.get(cited.claim) : undefined;
      const itemId = citationId
        ? `sp-${sha256(`${specialistFold}|${citationId}|${question}`).slice(0, 12)}`
        : `sp-${sha256(`${specialistFold}|row:${i + 1}|${question}`).slice(0, 12)}`;

      // I6: Flag exported sheet rows that cannot be imported back because no active citation or claim exists in the project.
      if (!cited.claim && (!citationId || !citationsById.has(citationId))) {
        unimportableItems.push(itemId);
      }

      rawItems.push({
        item_id: itemId,
        source_kind: "sheet",
        ...(citationId !== undefined ? { citation_id: citationId } : {}),
        ...(cited.claim !== undefined ? { claim: cited.claim } : {}),
        ...(claimText !== undefined ? { claim_text: claimText } : {}),
        ...(chapter !== undefined ? { chapter } : rawChapter ? { chapter: rawChapter } : {}),
        ...(chapterMeta?.title !== undefined ? { chapter_title: chapterMeta.title } : {}),
        ...(sentence !== undefined ? { sentence } : {}),
        ...(sourceKey !== undefined ? { source_key: sourceKey } : {}),
        ...(sourceTitle !== undefined ? { source_title: sourceTitle } : {}),
        ...(locator !== undefined ? { locator } : {}),
        question,
        answer: "",
        sort_order: chapterMeta?.order ?? Number.MAX_SAFE_INTEGER,
      });
    }
  }

  rawItems.sort((a, b) =>
    a.sort_order - b.sort_order
    || compareCodePoints(a.chapter ?? "", b.chapter ?? "")
    || compareCodePoints(a.citation_id ?? a.item_id, b.citation_id ?? b.item_id)
    || compareCodePoints(a.item_id, b.item_id));

  // Scrub every exported string through ReviewerScrub.
  const { scrub } = request;
  prepareScrub(scrub, rawItems);
  const specialistScrubbed = scrub.meta(specialistRaw.trim());
  const items: SpecialistQuestionItem[] = rawItems.map(({ sort_order: _order, ...item }) => {
    const scrubbedClaimText = item.claim_text !== undefined ? scrub.prose(item.claim_text) : undefined;
    return {
      item_id: item.item_id,
      source_kind: item.source_kind,
      ...(item.ruling_id !== undefined ? { ruling_id: item.ruling_id } : {}),
      ...(item.citation_id !== undefined ? { citation_id: scrub.meta(item.citation_id) } : {}),
      ...(item.claim !== undefined ? { claim: item.claim } : {}),
      ...(scrubbedClaimText !== undefined ? { claim_text: scrubbedClaimText, claim_sha256: sha256(scrubbedClaimText) } : {}),
      ...(item.chapter !== undefined ? { chapter: scrub.meta(item.chapter) } : {}),
      ...(item.chapter_title !== undefined ? { chapter_title: scrub.meta(item.chapter_title) } : {}),
      ...(item.sentence !== undefined ? { sentence: scrub.prose(item.sentence) } : {}),
      ...(item.source_key !== undefined ? { source_key: scrub.meta(item.source_key) } : {}),
      ...(item.source_title !== undefined ? { source_title: scrub.meta(item.source_title) } : {}),
      ...(item.locator !== undefined ? { locator: scrub.meta(item.locator) } : {}),
      question: scrub.prose(item.question),
      ...(item.ruling_text !== undefined ? { ruling_text: scrub.prose(item.ruling_text) } : {}),
      answer: "",
    };
  });

  // Refresh existing `--sheet` preserving ALL existing rows, answers, custom columns, and unknown columns (B2, B3).
  const existing = request.existingSheet !== undefined
    ? parseDocsyncSheet(request.existingSheet, "--sheet", { requireSpecialistColumns: true, maxRows: AUTHOR_LEDGER_MAX_ROWS })
    : undefined;
  const columns: SpecialistSheetColumn[] = existing
    ? existing.columns.map((c) => ({ ...c }))
    : SPECIALIST_SHEET_COLUMNS.map((c) => ({ ...c }));
  const fileOwned = new Set(columns.filter((c) => c.owner === "file").map((c) => c.id));

  const freshByKey = new Map<string, SpecialistQuestionItem>();
  for (const item of items) freshByKey.set(stableSheetRowKey(item), item);

  const fileCellsOf = (item: SpecialistQuestionItem, key: string, status: "not_checked" | "stale"): Record<string, string> => {
    const sourceDisplay = [item.source_key, item.source_title].filter(Boolean).join(" — ");
    const chapterDisplay = item.chapter ? (item.chapter_title ? `${item.chapter} — ${item.chapter_title}` : item.chapter) : "";
    return {
      citation_id: cleanCell(key),
      chapter: cleanCell(chapterDisplay),
      sentence: cleanCell(item.sentence),
      source: cleanCell(sourceDisplay),
      locator: cleanCell(item.locator),
      question: cleanCell(item.question),
      ruling_id: cleanCell(item.ruling_id),
      status,
    };
  };

  const liveRows: Record<string, string>[] = [];
  const seenRowKeys = new Set<string>();

  if (existing) {
    for (const prev of existing.rows) {
      const key = prev.citation_id!;
      seenRowKeys.add(key);
      const fresh = freshByKey.get(key);
      const next: Record<string, string> = { ...prev };
      if (fresh) {
        const hadReply = Boolean((prev.answer ?? "").trim() || (prev.note ?? "").trim() || (prev.fix ?? "").trim() || (prev.verdict ?? "").trim());
        const questionChanged = hadReply && (prev.question ?? "").trim() !== cleanCell(fresh.question).trim();
        const computed = fileCellsOf(fresh, key, questionChanged ? "stale" : "not_checked");
        for (const col of columns) {
          if (fileOwned.has(col.id) && col.id in computed) next[col.id] = computed[col.id]!;
        }
      } else {
        // Keep existing row and all its sheet-owned answers; mark retired instead of deleting!
        if (fileOwned.has("status")) next.status = "retired";
      }
      liveRows.push(next);
    }
  }

  for (const item of items) {
    const key = stableSheetRowKey(item);
    if (seenRowKeys.has(key)) continue;
    seenRowKeys.add(key);
    const computed = fileCellsOf(item, key, "not_checked");
    const row: Record<string, string> = {};
    for (const col of columns) {
      row[col.id] = fileOwned.has(col.id) && col.id in computed ? computed[col.id]! : "";
    }
    liveRows.push(row);
  }

  const sheet: SpecialistSheetDocument = { schema: SPECIALIST_SHEET_SCHEMA, columns, rows: liveRows };

  // Scrub preserved sheet-owned cells in the outgoing packet copy (`<out>/sheet.json`) so paths/emails never leak (M5).
  const packetRows = liveRows.map((row) => {
    const copy: Record<string, string> = { ...row };
    for (const col of columns) {
      if (!fileOwned.has(col.id) && copy[col.id]) {
        copy[col.id] = cleanCell(scrub.prose(copy[col.id]!));
      }
    }
    return copy;
  });
  const packetSheet: SpecialistSheetDocument = { schema: SPECIALIST_SHEET_SCHEMA, columns, rows: packetRows };

  const withheld: Withheld = { ...scrub.withheld };
  const chaptersOut = [...chapterFilter].sort(compareCodePoints);
  const draftBatch: SpecialistBatchDocument = {
    schema: SPECIALIST_BATCH_SCHEMA,
    specialist: specialistScrubbed,
    generated_at: stampTime(request.now),
    corpus_digest: computeCorpusDigest(request.corpus),
    chapters: chaptersOut,
    content_is: CONTENT_IS,
    items,
    warnings: { coordinates: [], withheld, unimportable_items: unimportableItems },
  };
  const markdown = renderQuestionsMarkdown(draftBatch);

  const coordinates: CoordinateWarning[] = [];
  for (const [file, text] of [
    ["questions.md", markdown],
    ["questions.json", canonical(draftBatch)],
    ["sheet.json", formatSpecialistSheet(packetSheet)],
  ] as const) {
    const count = countCoordinates(text);
    if (count > 0) coordinates.push({ file, count });
  }
  draftBatch.warnings.coordinates = coordinates;

  const hasWarnings = coordinates.length > 0
    || unimportableItems.length > 0
    || withheld.paths > 0
    || withheld.restricted > 0
    || withheld.source_text > 0
    || withheld.emails > 0;

  return {
    slug: specialistSlug(specialistRaw),
    batch: draftBatch,
    markdown,
    sheet,
    packet_sheet: packetSheet,
    coordinates,
    withheld,
    unimportable_items: unimportableItems,
    has_warnings: hasWarnings,
  };
}

/** Formats a `docsync.sheet/1` ledger matching docsync's own writer. */
export function formatSpecialistSheet(sheet: SpecialistSheetDocument): string {
  const rows = sheet.rows.map((row) => {
    const out: Record<string, string> = {};
    for (const col of sheet.columns) out[col.id] = row[col.id] ?? "";
    for (const [k, v] of Object.entries(row)) if (!(k in out)) out[k] = v;
    return out;
  });
  return `${JSON.stringify({ schema: SPECIALIST_SHEET_SCHEMA, columns: sheet.columns, rows }, null, 2)}\n`;
}

export interface ParsedSpecialistReply {
  source_schema: typeof SPECIALIST_BATCH_SCHEMA | typeof SPECIALIST_SHEET_SCHEMA;
  corpus_digest?: string;
  reviewer?: string;
  reviewer_left_out?: string;
  row_reviewers_left_out: number;
  items: {
    item_id: string;
    citation_id?: string;
    ruling_id?: string;
    claim?: string;
    claim_sha256?: string;
    answer: string;
    verdict?: string;
    fix?: string;
    reviewer?: string;
  }[];
  unanswered: number;
}

/** Reads a specialist reply file (`stemma.specialist-batch/0` or `docsync.sheet/1`) without repeating untrusted text in errors. */
export function readSpecialistReplyFile(bytes: Uint8Array): ParsedSpecialistReply {
  if (bytes.length > COMMENT_LIMITS.bytes) {
    throw new InvalidInput(`The specialist reply file is over ${COMMENT_LIMITS.bytes} bytes, so it is not read.`);
  }
  let value: unknown;
  try {
    value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).value;
  } catch (error) {
    throw new InvalidInput(`The specialist reply file is not usable JSON${error instanceof JsonUnreadable ? ` (${error.problem})` : ""}.`);
  }
  if (!isObject(value) || (value.schema !== SPECIALIST_BATCH_SCHEMA && value.schema !== SPECIALIST_SHEET_SCHEMA)) {
    throw new InvalidInput(`The file must be a ${SPECIALIST_BATCH_SCHEMA} or ${SPECIALIST_SHEET_SCHEMA} file.`);
  }

  const cleanReviewer = (raw: unknown): { name?: string; leftOut?: string } => {
    if (raw === undefined || raw === "") return {};
    const problem = reviewerProblem(raw);
    if (problem) return { leftOut: problem };
    const unsafe = commentUnsafe(raw as string);
    if (unsafe) return { leftOut: unsafe };
    return { name: (raw as string).trim() };
  };

  if (value.schema === SPECIALIST_BATCH_SCHEMA) {
    if (!Array.isArray(value.items)) throw new InvalidInput("The specialist batch file holds no items list.");
    if (value.items.length > COMMENT_LIMITS.comments) throw new InvalidInput(`The specialist batch holds more than ${COMMENT_LIMITS.comments} items.`);
    const topReviewer = cleanReviewer(value.specialist);
    const corpusDigest = typeof value.corpus_digest === "string" && SHA256_HEX.test(value.corpus_digest) ? value.corpus_digest : undefined;
    const items: ParsedSpecialistReply["items"] = [];
    let unanswered = 0;
    for (let i = 0; i < value.items.length; i++) {
      const one = value.items[i];
      if (!isObject(one) || typeof one.item_id !== "string" || !SAFE_ITEM_ID.test(one.item_id)) {
        throw new InvalidInput(`Item ${i + 1} has an invalid item_id.`);
      }
      if (one.citation_id !== undefined && one.citation_id !== "" && (typeof one.citation_id !== "string" || !SAFE_CITATION_ID.test(one.citation_id))) {
        throw new InvalidInput(`Item ${i + 1} has an invalid citation_id.`);
      }
      if (one.ruling_id !== undefined && one.ruling_id !== "" && (typeof one.ruling_id !== "string" || !SAFE_RULING_ID.test(one.ruling_id))) {
        throw new InvalidInput(`Item ${i + 1} has an invalid ruling_id.`);
      }
      if (one.claim !== undefined && one.claim !== "" && (typeof one.claim !== "string" || !SAFE_CLAIM_ID.test(one.claim))) {
        throw new InvalidInput(`Item ${i + 1} has an invalid claim ID.`);
      }
      const rawAnswer = typeof one.answer === "string" ? one.answer.trim() : "";
      if (rawAnswer === "") {
        unanswered++;
        continue;
      }
      const problem = commentTextProblem(rawAnswer);
      if (problem) throw new InvalidInput(`Item ${i + 1}: its answer cannot be used (${problem}).`);
      const citationId = typeof one.citation_id === "string" && one.citation_id !== "" ? stripOccurrence(one.citation_id) : undefined;
      const rulingId = typeof one.ruling_id === "string" && one.ruling_id !== "" ? one.ruling_id : undefined;
      const claim = typeof one.claim === "string" && one.claim !== "" ? one.claim : undefined;
      const claimSha = typeof one.claim_sha256 === "string" && SHA256_HEX.test(one.claim_sha256) ? one.claim_sha256 : undefined;
      items.push({
        item_id: one.item_id,
        ...(citationId !== undefined ? { citation_id: citationId } : {}),
        ...(rulingId !== undefined ? { ruling_id: rulingId } : {}),
        ...(claim !== undefined ? { claim } : {}),
        ...(claimSha !== undefined ? { claim_sha256: claimSha } : {}),
        answer: rawAnswer,
      });
    }
    return {
      source_schema: SPECIALIST_BATCH_SCHEMA,
      ...(corpusDigest !== undefined ? { corpus_digest: corpusDigest } : {}),
      ...(topReviewer.name !== undefined ? { reviewer: topReviewer.name } : {}),
      ...(topReviewer.leftOut !== undefined ? { reviewer_left_out: topReviewer.leftOut } : {}),
      row_reviewers_left_out: 0,
      items,
      unanswered,
    };
  }

  // `docsync.sheet/1`: strictly require specialist ledger columns so PR #9's author ledger is never mis-imported (I7).
  const sheet = parseDocsyncSheet(new TextDecoder("utf-8", { fatal: true }).decode(bytes), "The specialist reply sheet", {
    requireSpecialistColumns: true,
    maxRows: COMMENT_LIMITS.comments,
  });

  const items: ParsedSpecialistReply["items"] = [];
  let unanswered = 0;
  let rowReviewersLeftOut = 0;
  for (let i = 0; i < sheet.rows.length; i++) {
    const row = sheet.rows[i]!;
    const rawKey = (row.citation_id ?? "").trim();
    if (!SAFE_ITEM_ID.test(rawKey)) {
      throw new InvalidInput(`Row ${i + 1} has an invalid citation_id.`);
    }
    const rawRuling = (row.ruling_id ?? "").trim();
    if (rawRuling !== "" && !SAFE_RULING_ID.test(rawRuling)) {
      throw new InvalidInput(`Row ${i + 1} has an invalid ruling_id.`);
    }
    const verdict = (row.verdict ?? "").trim();
    if (!DOCSYNC_VERDICTS.has(verdict)) {
      throw new InvalidInput(`Row ${i + 1} has an invalid verdict (allowed: supported, partly_supported, unsupported, or blank).`);
    }
    const answer = (row.answer ?? "").trim();
    const note = (row.note ?? "").trim();
    const fix = (row.fix ?? "").trim();
    const combined = [
      answer,
      verdict ? `Verdict: ${verdict}` : "",
      fix ? `Suggested fix: ${fix}` : "",
      note && note !== answer ? `Note: ${note}` : "",
    ].filter(Boolean).join("\n");
    if (!combined) {
      unanswered++;
      continue;
    }
    const problem = commentTextProblem(combined);
    if (problem) throw new InvalidInput(`Row ${i + 1}: its answer cannot be used (${problem}).`);

    // Split stable key `<cit-...>#<gve-... | sp-...>` or bare `gve-...` / `cit-...`
    const parts = rawKey.split("#");
    const first = parts[0]!;
    const second = parts[1];
    const citationId = SAFE_CITATION_ID.test(first) ? stripOccurrence(first) : undefined;
    const rulingId = rawRuling || (SAFE_RULING_ID.test(first) ? first : (second && SAFE_RULING_ID.test(second) ? second : undefined));

    const rowReviewerRaw = (row.reviewer ?? "").trim();
    const rowReviewer = cleanReviewer(rowReviewerRaw || undefined);
    if (rowReviewer.leftOut !== undefined) rowReviewersLeftOut++;

    items.push({
      item_id: rawKey,
      ...(citationId !== undefined ? { citation_id: citationId } : {}),
      ...(rulingId !== undefined ? { ruling_id: rulingId } : {}),
      answer: combined,
      ...(verdict ? { verdict } : {}),
      ...(fix ? { fix } : {}),
      ...(rowReviewer.name !== undefined ? { reviewer: rowReviewer.name } : {}),
    });
  }
  return {
    source_schema: SPECIALIST_SHEET_SCHEMA,
    row_reviewers_left_out: rowReviewersLeftOut,
    items,
    unanswered,
  };
}

export type SpecialistNotImportedReason = "unknown_target" | "holds_path_or_key";

export interface ImportedSpecialistReply {
  item_id: string;
  record: string;
  record_kind: "review_comment" | "governing_entry";
  claim?: string;
  claim_retired?: boolean;
  earlier_text?: boolean;
  citation_id?: string;
  ruling_id?: string;
  reviewer?: string;
  text: string;
}

export interface SpecialistImportPlan {
  imported: ImportedSpecialistReply[];
  already: string[];
  not_imported: { item_id: string; reason: SpecialistNotImportedReason }[];
  unanswered: number;
  reviewer?: string;
  reviewer_left_out?: string;
  row_reviewers_left_out: number;
  emails_masked: number;
  files: FileWrite[];
}

export interface SpecialistImportRequest {
  corpus: Corpus;
  parsed: ParsedSpecialistReply;
  fileSha256: string;
  shown: (claimText: string) => string;
  now: Date;
  token: () => string;
  specialistOverride?: string;
}

function specialistReplyMetaOf(data: JsonObject): JsonObject | undefined {
  if (!isObject(data.x)) return undefined;
  const meta = data.x["stemma.specialist_reply"];
  return isObject(meta) ? meta : undefined;
}

/** Plans idempotent import of specialist answers as `review_comment` or `decision_log` `governing_entry` records. */
export function planSpecialistImport(request: SpecialistImportRequest): SpecialistImportPlan {
  const { corpus, parsed, fileSha256, shown, now, token } = request;
  const out: SpecialistImportPlan = {
    imported: [],
    already: [],
    not_imported: [],
    unanswered: parsed.unanswered,
    row_reviewers_left_out: parsed.row_reviewers_left_out,
    emails_masked: 0,
    files: [],
  };

  let defaultReviewer: string | undefined;
  let defaultReviewerEmails = 0;
  if (request.specialistOverride !== undefined) {
    const clean = statedText(request.specialistOverride, "--specialist");
    const problem = reviewerProblem(clean) ?? commentUnsafe(clean);
    if (problem) throw new InvalidInput(`--specialist cannot be used: ${problem}.`);
    const masked = maskEmails(clean);
    defaultReviewer = masked.text;
    defaultReviewerEmails = masked.count;
  } else if (parsed.reviewer !== undefined) {
    const masked = maskEmails(parsed.reviewer);
    defaultReviewer = masked.text;
    defaultReviewerEmails = masked.count;
  } else if (parsed.reviewer_left_out !== undefined) {
    out.reviewer_left_out = parsed.reviewer_left_out;
  }

  // Index existing review_comments and specialist replies for format-independent idempotency (I3).
  const heldComments = new Set<string>();
  const heldReplies = new Set<string>();
  for (const rec of corpus.records) {
    const d = rec.data;
    if (!d) continue;
    if (d.kind === "review_comment" && typeof d.comment_id === "string") heldComments.add(d.comment_id);
    if (d.kind === "governing_entry") {
      const meta = specialistReplyMetaOf(d);
      if (meta && typeof meta.fingerprint === "string") heldReplies.add(meta.fingerprint);
    }
  }

  let decisionLogId = activeRecords(corpus, "governing_record")
    .find((f) => f.data!.record_type === "decision_log")
    ?.data?.id as string | undefined;

  const ensureDecisionLog = (): string => {
    if (decisionLogId) return decisionLogId;
    const def = GOVERNING_RECORDS.find((g) => g.record_type === "decision_log")!;
    const id = `${KINDS.governing_record!.prefix}${token()}`;
    const text = canonical({
      schema: RECORD_SCHEMA, id, kind: "governing_record", record_type: "decision_log", name: def.name,
      created: { at: stampTime(now), by: { kind: "software", name: "stemma specialist import" } },
    });
    assertValid("GoverningRecord", "governing_record", text);
    out.files.push({ path: recordPath("governing_record", id), text });
    decisionLogId = id;
    return id;
  };

  let usedDefaultReviewer = false;
  const fallbackCorpusDigest = parsed.corpus_digest ?? computeCorpusDigest(corpus);

  for (const item of parsed.items) {
    if (commentUnsafe(item.answer) !== undefined || (item.fix !== undefined && commentUnsafe(item.fix) !== undefined)) {
      out.not_imported.push({ item_id: item.item_id, reason: "holds_path_or_key" });
      continue;
    }

    const words = maskEmails(item.answer);
    let reviewer = defaultReviewer;
    let rowReviewerEmails = 0;
    if (item.reviewer !== undefined && request.specialistOverride === undefined) {
      const masked = maskEmails(item.reviewer);
      reviewer = masked.text;
      rowReviewerEmails = masked.count;
    } else if (reviewer !== undefined) {
      usedDefaultReviewer = true;
    }

    let claimId = item.claim;
    let citationId = item.citation_id;
    let rulingId = item.ruling_id;

    if (!claimId && rulingId) {
      const rRec = corpus.byId.get(rulingId);
      const rMeta = rRec?.data?.kind === "governing_entry" ? rulingMetaOf(rRec.data) : undefined;
      if (rMeta) {
        if (typeof rMeta.claim === "string") claimId = rMeta.claim;
        if (!citationId && typeof rMeta.citation === "string") citationId = stripOccurrence(rMeta.citation);
      }
    }
    if (!claimId && citationId) {
      const cRec = corpus.byId.get(citationId);
      if (cRec?.data?.kind === "citation" && Array.isArray(cRec.data.claims)) {
        const first = cRec.data.claims.find((c): c is string => typeof c === "string");
        if (first) claimId = first;
      }
    }

    const claimRec = claimId ? corpus.byId.get(claimId) : undefined;
    if (claimId !== undefined && claimRec?.data?.kind === "claim" && idOf(claimRec) === claimId) {
      // Format-independent fingerprint using resolved target + text so importing both questions.json and sheet.json is idempotent (I3).
      const targetAnchor = rulingId ?? citationId ?? claimId;
      const commentId = sha256(canonical(["specialist", targetAnchor, claimId, words.text])).slice(0, 24);
      if (heldComments.has(commentId)) {
        out.already.push(item.item_id);
        continue;
      }
      const claimText = typeof claimRec.data.text === "string" ? claimRec.data.text : "";
      const shownNow = shown(claimText);
      const recordedClaimSha = item.claim_sha256 ?? sha256(shownNow);
      const earlierText = item.claim_sha256 !== undefined
        ? ![claimText, shownNow].some((t) => sha256(t) === item.claim_sha256)
        : false;
      const claimRetired = isRetired(claimRec.data);

      const id = `${KINDS.review_comment!.prefix}${token()}`;
      const record: JsonObject = {
        schema: RECORD_SCHEMA,
        id,
        kind: "review_comment",
        created: { at: stampTime(now), by: { kind: "software", name: "stemma specialist import" } },
        claim: claimId,
        claim_sha256: recordedClaimSha,
        comment_id: commentId,
        text: words.text,
        ...(reviewer !== undefined ? { reviewer } : {}),
        commented_at: stampTime(now),
        file_sha256: fileSha256,
        package_corpus_digest: fallbackCorpusDigest,
        handled: "open",
      };
      const text = canonical(record);
      assertValid("ReviewComment", "review_comment", text);
      out.files.push({ path: recordPath("review_comment", id), text });
      heldComments.add(commentId);
      out.emails_masked += words.count + rowReviewerEmails;
      out.imported.push({
        item_id: item.item_id,
        record: id,
        record_kind: "review_comment",
        claim: claimId,
        claim_retired: claimRetired,
        earlier_text: earlierText,
        ...(citationId !== undefined ? { citation_id: citationId } : {}),
        ...(rulingId !== undefined ? { ruling_id: rulingId } : {}),
        ...(reviewer !== undefined ? { reviewer } : {}),
        text: words.text,
      });
      continue;
    }

    const citRec = citationId ? corpus.byId.get(citationId) : undefined;
    const hasCitation = citRec?.data?.kind === "citation" && idOf(citRec) === citationId;
    const rulRec = rulingId ? corpus.byId.get(rulingId) : undefined;
    const hasRuling = rulRec?.data?.kind === "governing_entry" && idOf(rulRec) === rulingId;
    if (!hasCitation && !hasRuling) {
      out.not_imported.push({ item_id: item.item_id, reason: "unknown_target" });
      continue;
    }

    const targetAnchor = hasRuling && rulingId ? rulingId : citationId!;
    const fingerprint = sha256(canonical(["specialist_reply", targetAnchor, words.text])).slice(0, 24);
    if (heldReplies.has(fingerprint)) {
      out.already.push(item.item_id);
      continue;
    }

    const chapter = (hasCitation && typeof citRec!.data!.chapter === "string" && !isRetired(citRec!.data!) ? citRec!.data!.chapter : undefined)
      ?? (hasRuling && typeof rulRec!.data!.chapter === "string" ? rulRec!.data!.chapter : undefined);
    const id = `${KINDS.governing_entry!.prefix}${token()}`;
    const maskedFix = item.fix ? maskEmails(item.fix) : undefined;
    const replyMeta: JsonObject = {
      from_outside: true,
      item_id: item.item_id,
      ...(reviewer !== undefined ? { specialist: reviewer } : {}),
      ...(hasCitation && citationId ? { citation: citationId } : {}),
      ...(hasRuling && rulingId ? { ruling_entry: rulingId } : {}),
      ...(item.verdict ? { verdict: item.verdict } : {}),
      ...(maskedFix ? { fix: maskedFix.text } : {}),
      file_sha256: fileSha256,
      fingerprint,
    };
    const record: JsonObject = {
      schema: RECORD_SCHEMA,
      id,
      kind: "governing_entry",
      record: ensureDecisionLog(),
      // Prefix clearly marks outside words so no decision_log reader mistakes a specialist reply for an author decision (I5).
      text: `${OUTSIDE_REPLY_PREFIX}${words.text}`,
      date: todayUtc(now),
      ...(chapter !== undefined ? { chapter } : {}),
      created: { at: stampTime(now), by: { kind: "software", name: "stemma specialist import" } },
      x: { "stemma.specialist_reply": replyMeta },
    };
    const text = canonical(record);
    assertValid("GoverningEntry", "governing_entry", text);
    out.files.push({ path: recordPath("governing_entry", id), text });
    heldReplies.add(fingerprint);
    out.emails_masked += words.count + rowReviewerEmails + (maskedFix?.count ?? 0);
    out.imported.push({
      item_id: item.item_id,
      record: id,
      record_kind: "governing_entry",
      ...(hasCitation && citationId ? { citation_id: citationId } : {}),
      ...(hasRuling && rulingId ? { ruling_id: rulingId } : {}),
      ...(reviewer !== undefined ? { reviewer } : {}),
      text: words.text,
    });
  }

  if (out.imported.length > 0 && usedDefaultReviewer && defaultReviewer !== undefined) {
    out.reviewer = defaultReviewer;
    out.emails_masked += defaultReviewerEmails;
  }

  return out;
}

export { OUTSIDE_REPLY_PREFIX, SHEET_OWNED_COLUMNS };
