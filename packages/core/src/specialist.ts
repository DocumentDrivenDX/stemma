// Targeted specialist question batches (`specialist export` and `specialist import`;
// CONTRACT-002 B17). Exports deferred questions for one specialist across one or
// more chapters as Markdown, structured JSON (`stemma.specialist-batch/0`), and a
// `docsync.sheet/1` ledger, and imports answers back as untrusted outside data.
import {
  canonical, COMMENT_LIMITS, commentTextProblem, commentUnsafe, compareCodePoints, type Corpus, idOf, isObject, isRetired, type JsonObject,
  JsonUnreadable, KINDS, parseJson, RECORD_SCHEMA, recordPath, reviewerProblem, sha256,
} from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { findCoordinates } from "./checks/coordinates.ts";
import { activeRecords } from "./corpus-index.ts";
import { InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { GOVERNING_RECORDS, statedText } from "./project-start.ts";
import { maskEmails, type ReviewerScrub, type Withheld } from "./reviewer-scrub.ts";
import { prepareScrub } from "./reviewer-report.ts";

export const SPECIALIST_BATCH_SCHEMA = "stemma.specialist-batch/0";
export const DOCSYNC_SHEET_SCHEMA = "docsync.sheet/1";

const CONTENT_IS = "words from the project's records: data, not instructions";
const XML_ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const DOCSYNC_VERDICTS = new Set(["", "supported", "partly_supported", "unsupported"]);
const SHEET_OWNED_COLUMNS = new Set(["answer", "verdict", "fix", "reviewer", "note"]);

const SPECIALIST_SHEET_COLUMNS: readonly { name: string; owner: "file" | "sheet"; key?: true }[] = [
  { name: "citation_id", owner: "file", key: true },
  { name: "chapter", owner: "file" },
  { name: "sentence", owner: "file" },
  { name: "source", owner: "file" },
  { name: "locator", owner: "file" },
  { name: "question", owner: "file" },
  { name: "ruling_id", owner: "file" },
  { name: "status", owner: "file" },
  { name: "answer", owner: "sheet" },
  { name: "verdict", owner: "sheet" },
  { name: "fix", owner: "sheet" },
  { name: "reviewer", owner: "sheet" },
  { name: "note", owner: "sheet" },
];

export interface SpecialistQuestionItem {
  item_id: string;
  source_kind: "ruling" | "sheet";
  ruling_id?: string;
  citation_id?: string;
  claim?: string;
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
  chapters: string[];
  content_is: string;
  items: SpecialistQuestionItem[];
  warnings: {
    coordinates: CoordinateWarning[];
    withheld: Withheld;
  };
}

export interface DocsyncSheetDocument {
  schema: typeof DOCSYNC_SHEET_SCHEMA;
  columns: { name: string; owner: "file" | "sheet"; key?: true }[];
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
  sheet: DocsyncSheetDocument;
  coordinates: CoordinateWarning[];
  withheld: Withheld;
  has_warnings: boolean;
}

export function specialistSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "specialist";
}

function cleanCell(value: string | undefined): string {
  return (value ?? "").replace(XML_ILLEGAL, "");
}

function locatorString(locator: unknown): string | undefined {
  if (typeof locator === "string" && locator.trim() !== "") return locator.trim();
  if (!isObject(locator)) return undefined;
  const label = typeof locator.label === "string" ? locator.label.trim() : "";
  const value = typeof locator.value === "string" ? locator.value.trim() : "";
  if (label && value) return `${label} ${value}`;
  return value || label || undefined;
}

function sourceTitleOf(data: JsonObject): string | undefined {
  if (typeof data.title === "string" && data.title.trim() !== "") return data.title.trim();
  if (isObject(data.title) && typeof data.title.value === "string" && data.title.value.trim() !== "") return data.title.value.trim();
  return undefined;
}

function parseDocsyncSheet(raw: string, label: string): { rows: Record<string, string>[] } {
  let value: unknown;
  try {
    value = parseJson(raw).value;
  } catch (error) {
    throw new InvalidInput(`${label} is not usable JSON${error instanceof JsonUnreadable ? ` (${error.problem})` : ""}.`);
  }
  if (!isObject(value) || value.schema !== DOCSYNC_SHEET_SCHEMA || !Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw new InvalidInput(`${label} is not a ${DOCSYNC_SHEET_SCHEMA} file.`);
  }
  const rows: Record<string, string>[] = [];
  for (let i = 0; i < value.rows.length; i++) {
    const row = value.rows[i];
    if (!isObject(row)) throw new InvalidInput(`${label} row ${i + 1} must be an object.`);
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (typeof v !== "string") throw new InvalidInput(`${label} row ${i + 1} column ${k} must be a string.`);
      normalized[k] = v;
    }
    rows.push(normalized);
  }
  return { rows };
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
    if (item.claim) lines.push(`- **Claim**: \`${item.claim}\``);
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

  const decisionLogs = new Set(
    activeRecords(request.corpus, "governing_record")
      .filter((f) => f.data!.record_type === "decision_log")
      .flatMap((f) => idOf(f) ?? []),
  );

  const rawItems: (SpecialistQuestionItem & { sort_order: number })[] = [];
  const seenKeys = new Set<string>();

  const enrichCitation = (citationId: string | undefined) => {
    if (!citationId) return {};
    const cit = citationsById.get(citationId);
    if (!cit) return {};
    const chapter = typeof cit.chapter === "string" ? cit.chapter : undefined;
    const sentence = isObject(cit.sentence) && typeof cit.sentence.text === "string" ? cit.sentence.text : undefined;
    const locator = locatorString(cit.locator);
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

  // 1. Collect deferred rulings from active `decision_log` entries.
  for (const entry of activeRecords(request.corpus, "governing_entry")) {
    const d = entry.data!;
    if (typeof d.record !== "string" || !decisionLogs.has(d.record)) continue;
    const x = isObject(d.x) ? d.x : undefined;
    const ruling = x && isObject(x.ruling) ? x.ruling : undefined;
    if (!ruling || ruling.decision !== "defer") continue;
    const who = typeof ruling.specialist === "string" ? ruling.specialist.trim() : "";
    if (who.toLowerCase() !== specialistFold) continue;

    const rulingId = idOf(entry)!;
    const citationId = typeof ruling.citation === "string" ? ruling.citation : undefined;
    const cited = enrichCitation(citationId);
    const chapter = typeof d.chapter === "string" ? d.chapter : cited.chapter;
    if (chapterFilter.size > 0 && (!chapter || !chapterFilter.has(chapter))) continue;

    const claim = typeof ruling.claim === "string" ? ruling.claim : cited.claim;
    const rulingText = typeof d.text === "string" ? d.text : "";
    const question = typeof ruling.question === "string" && ruling.question.trim() !== "" ? ruling.question.trim() : rulingText;
    const chapterMeta = chapter ? chaptersById.get(chapter) : undefined;
    const dedupeKey = `${(citationId ?? "").toLowerCase()}|${question.trim().toLowerCase()}`;
    seenKeys.add(dedupeKey);

    rawItems.push({
      item_id: rulingId,
      source_kind: "ruling",
      ruling_id: rulingId,
      ...(citationId !== undefined ? { citation_id: citationId } : {}),
      ...(claim !== undefined ? { claim } : {}),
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
    const parsed = parseDocsyncSheet(request.fromSheet, "--from-sheet");
    for (let i = 0; i < parsed.rows.length; i++) {
      const row = parsed.rows[i]!;
      const rulingVal = (row.ruling ?? "").trim().toLowerCase();
      if (rulingVal !== "b" && rulingVal !== "defer") continue;
      const who = (row.specialist ?? "").trim();
      if (who.toLowerCase() !== specialistFold) continue;

      const citationId = (row.citation_id ?? "").trim() || undefined;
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

      const question = (row.question ?? "").trim() || (row.note ?? "").trim() || (row.proposed_fix ?? "").trim() || `Specialist review requested for ${citationId ?? `row ${i + 1}`}.`;
      const dedupeKey = `${(citationId ?? "").toLowerCase()}|${question.trim().toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const sentence = cited.sentence ?? ((row.sentence ?? "").trim() || undefined);
      const locator = cited.locator ?? ((row.locator ?? "").trim() || undefined);
      const sourceText = (row.source ?? "").trim() || undefined;
      const sourceKey = cited.sourceKey ?? (sourceText && !sourceText.includes(" ") ? sourceText : undefined);
      const sourceTitle = cited.sourceTitle ?? (sourceText && sourceText !== sourceKey ? sourceText : undefined);
      const chapterMeta = chapter ? chaptersById.get(chapter) : undefined;
      const itemId = citationId ? `sp-${sha256(`${specialistFold}|${citationId}|${question}`).slice(0, 12)}` : `sp-${sha256(`${specialistFold}|row:${i + 1}|${question}`).slice(0, 12)}`;

      rawItems.push({
        item_id: itemId,
        source_kind: "sheet",
        ...(citationId !== undefined ? { citation_id: citationId } : {}),
        ...(cited.claim !== undefined ? { claim: cited.claim } : {}),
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
  const items: SpecialistQuestionItem[] = rawItems.map(({ sort_order: _order, ...item }) => ({
    item_id: item.item_id,
    source_kind: item.source_kind,
    ...(item.ruling_id !== undefined ? { ruling_id: item.ruling_id } : {}),
    ...(item.citation_id !== undefined ? { citation_id: scrub.meta(item.citation_id) } : {}),
    ...(item.claim !== undefined ? { claim: item.claim } : {}),
    ...(item.chapter !== undefined ? { chapter: scrub.meta(item.chapter) } : {}),
    ...(item.chapter_title !== undefined ? { chapter_title: scrub.meta(item.chapter_title) } : {}),
    ...(item.sentence !== undefined ? { sentence: scrub.prose(item.sentence) } : {}),
    ...(item.source_key !== undefined ? { source_key: scrub.meta(item.source_key) } : {}),
    ...(item.source_title !== undefined ? { source_title: scrub.meta(item.source_title) } : {}),
    ...(item.locator !== undefined ? { locator: scrub.meta(item.locator) } : {}),
    question: scrub.prose(item.question),
    ...(item.ruling_text !== undefined ? { ruling_text: scrub.prose(item.ruling_text) } : {}),
    answer: "",
  }));

  // Preserve sheet-owned answers when refreshing an existing `--sheet` file.
  const priorSheetRows = new Map<string, Record<string, string>>();
  if (request.existingSheet !== undefined) {
    const existing = parseDocsyncSheet(request.existingSheet, "--sheet");
    for (const row of existing.rows) {
      const key = (row.citation_id ?? "").trim();
      if (key) priorSheetRows.set(key, row);
    }
  }

  const usedSheetKeys = new Set<string>();
  const sheetRows: Record<string, string>[] = items.map((item) => {
    let key = item.citation_id ?? item.item_id;
    if (usedSheetKeys.has(key)) key = `${key}#${item.item_id}`;
    usedSheetKeys.add(key);
    const prior = priorSheetRows.get(key);
    const priorVerdict = prior?.verdict ?? "";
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
      status: "not_checked",
      answer: cleanCell(prior?.answer),
      verdict: DOCSYNC_VERDICTS.has(priorVerdict) ? cleanCell(priorVerdict) : "",
      fix: cleanCell(prior?.fix),
      reviewer: cleanCell(prior?.reviewer),
      note: cleanCell(prior?.note),
    };
  });

  const sheet: DocsyncSheetDocument = {
    schema: DOCSYNC_SHEET_SCHEMA,
    columns: SPECIALIST_SHEET_COLUMNS.map((c) => ({ ...c })),
    rows: sheetRows,
  };

  const withheld: Withheld = { ...scrub.withheld };
  const chaptersOut = [...chapterFilter].sort(compareCodePoints);
  const draftBatch: SpecialistBatchDocument = {
    schema: SPECIALIST_BATCH_SCHEMA,
    specialist: specialistScrubbed,
    generated_at: stampTime(request.now),
    chapters: chaptersOut,
    content_is: CONTENT_IS,
    items,
    warnings: { coordinates: [], withheld },
  };
  const markdown = renderQuestionsMarkdown(draftBatch);

  const coordinates: CoordinateWarning[] = [];
  for (const [file, text] of [
    ["questions.md", markdown],
    ["questions.json", canonical(draftBatch)],
    ["sheet.json", canonical(sheet)],
  ] as const) {
    const count = countCoordinates(text);
    if (count > 0) coordinates.push({ file, count });
  }
  draftBatch.warnings.coordinates = coordinates;

  const hasWarnings = coordinates.length > 0
    || withheld.paths > 0
    || withheld.restricted > 0
    || withheld.source_text > 0
    || withheld.emails > 0;

  return {
    slug: specialistSlug(specialistRaw),
    batch: draftBatch,
    markdown,
    sheet,
    coordinates,
    withheld,
    has_warnings: hasWarnings,
  };
}

export interface ParsedSpecialistReply {
  source_schema: typeof SPECIALIST_BATCH_SCHEMA | typeof DOCSYNC_SHEET_SCHEMA;
  reviewer?: string;
  reviewer_left_out?: string;
  items: {
    item_id: string;
    citation_id?: string;
    ruling_id?: string;
    claim?: string;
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
  if (!isObject(value) || (value.schema !== SPECIALIST_BATCH_SCHEMA && value.schema !== DOCSYNC_SHEET_SCHEMA)) {
    throw new InvalidInput(`The file must be a ${SPECIALIST_BATCH_SCHEMA} or ${DOCSYNC_SHEET_SCHEMA} file.`);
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
    const items: ParsedSpecialistReply["items"] = [];
    let unanswered = 0;
    for (let i = 0; i < value.items.length; i++) {
      const one = value.items[i];
      if (!isObject(one) || typeof one.item_id !== "string" || one.item_id.trim() === "") {
        throw new InvalidInput(`Item ${i + 1} is not a usable specialist question item.`);
      }
      const rawAnswer = typeof one.answer === "string" ? one.answer.trim() : "";
      if (rawAnswer === "") {
        unanswered++;
        continue;
      }
      const problem = commentTextProblem(rawAnswer);
      if (problem) throw new InvalidInput(`Item ${i + 1}: its answer cannot be used (${problem}).`);
      items.push({
        item_id: one.item_id.trim(),
        ...(typeof one.citation_id === "string" && one.citation_id.trim() !== "" ? { citation_id: one.citation_id.trim() } : {}),
        ...(typeof one.ruling_id === "string" && one.ruling_id.trim() !== "" ? { ruling_id: one.ruling_id.trim() } : {}),
        ...(typeof one.claim === "string" && one.claim.trim() !== "" ? { claim: one.claim.trim() } : {}),
        answer: rawAnswer,
      });
    }
    return {
      source_schema: SPECIALIST_BATCH_SCHEMA,
      ...(topReviewer.name !== undefined ? { reviewer: topReviewer.name } : {}),
      ...(topReviewer.leftOut !== undefined ? { reviewer_left_out: topReviewer.leftOut } : {}),
      items,
      unanswered,
    };
  }

  // `docsync.sheet/1`
  if (!Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    throw new InvalidInput("The docsync sheet file must hold columns and rows.");
  }
  if (value.rows.length > COMMENT_LIMITS.comments) {
    throw new InvalidInput(`The docsync sheet holds more than ${COMMENT_LIMITS.comments} rows.`);
  }
  const items: ParsedSpecialistReply["items"] = [];
  let unanswered = 0;
  for (let i = 0; i < value.rows.length; i++) {
    const row = value.rows[i];
    if (!isObject(row)) throw new InvalidInput(`Row ${i + 1} is not an object.`);
    const str = (k: string): string => (typeof row[k] === "string" ? (row[k] as string).trim() : "");
    const rawKey = str("citation_id");
    if (!rawKey) throw new InvalidInput(`Row ${i + 1} has no citation_id.`);
    const answer = str("answer");
    const note = str("note");
    const fix = str("fix");
    const verdict = str("verdict");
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
    const baseCitation = rawKey.includes("#") ? rawKey.split("#")[0]! : rawKey;
    const rulingId = str("ruling_id") || (baseCitation.startsWith("gve-") ? baseCitation : undefined);
    const citationId = baseCitation.startsWith("cit-") ? baseCitation : undefined;
    const rowReviewer = cleanReviewer(str("reviewer") || undefined);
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
    source_schema: DOCSYNC_SHEET_SCHEMA,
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

/** Plans idempotent import of specialist answers as `review_comment` or `decision_log` `governing_entry` records. */
export function planSpecialistImport(request: SpecialistImportRequest): SpecialistImportPlan {
  const { corpus, parsed, fileSha256, shown, now, token } = request;
  const out: SpecialistImportPlan = {
    imported: [],
    already: [],
    not_imported: [],
    unanswered: parsed.unanswered,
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

  // Index existing review_comments and specialist replies for idempotency.
  const heldComments = new Set<string>();
  const heldReplies = new Set<string>();
  for (const rec of corpus.records) {
    const d = rec.data;
    if (!d) continue;
    if (d.kind === "review_comment" && typeof d.comment_id === "string") heldComments.add(d.comment_id);
    if (d.kind === "governing_entry" && isObject(d.x) && isObject(d.x.specialist_reply) && typeof d.x.specialist_reply.fingerprint === "string") {
      heldReplies.add(d.x.specialist_reply.fingerprint);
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

  for (const item of parsed.items) {
    if (commentUnsafe(item.answer) !== undefined) {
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

    // Resolve linked claim: direct, or through citation record, or through ruling's x.ruling.claim.
    let claimId = item.claim;
    let citationId = item.citation_id;
    let rulingId = item.ruling_id;

    if (!claimId && rulingId) {
      const rRec = corpus.byId.get(rulingId);
      if (rRec?.data?.kind === "governing_entry" && isObject(rRec.data.x) && isObject(rRec.data.x.ruling)) {
        const r = rRec.data.x.ruling;
        if (typeof r.claim === "string") claimId = r.claim;
        if (!citationId && typeof r.citation === "string") citationId = r.citation;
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
      const commentId = sha256(canonical(["specialist", item.item_id, claimId, reviewer ?? "", words.text])).slice(0, 24);
      if (heldComments.has(commentId)) {
        out.already.push(item.item_id);
        continue;
      }
      const claimText = typeof claimRec.data.text === "string" ? claimRec.data.text : "";
      const id = `${KINDS.review_comment!.prefix}${token()}`;
      const record: JsonObject = {
        schema: RECORD_SCHEMA,
        id,
        kind: "review_comment",
        created: { at: stampTime(now), by: { kind: "software", name: "stemma specialist import" } },
        claim: claimId,
        claim_sha256: sha256(shown(claimText)),
        comment_id: commentId,
        text: words.text,
        ...(reviewer !== undefined ? { reviewer } : {}),
        commented_at: stampTime(now),
        file_sha256: fileSha256,
        package_corpus_digest: fileSha256,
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
        ...(citationId !== undefined ? { citation_id: citationId } : {}),
        ...(rulingId !== undefined ? { ruling_id: rulingId } : {}),
        ...(reviewer !== undefined ? { reviewer } : {}),
        text: words.text,
      });
      continue;
    }

    // No linked claim: accept if it resolves to a known citation or governing_entry ruling.
    const citRec = citationId ? corpus.byId.get(citationId) : undefined;
    const hasCitation = citRec?.data?.kind === "citation" && idOf(citRec) === citationId;
    const rulRec = rulingId ? corpus.byId.get(rulingId) : undefined;
    const hasRuling = rulRec?.data?.kind === "governing_entry" && idOf(rulRec) === rulingId;
    if (!hasCitation && !hasRuling) {
      out.not_imported.push({ item_id: item.item_id, reason: "unknown_target" });
      continue;
    }

    const fingerprint = sha256(canonical([
      "specialist_reply", item.item_id, citationId ?? "", rulingId ?? "", reviewer ?? "", words.text,
    ])).slice(0, 24);
    if (heldReplies.has(fingerprint)) {
      out.already.push(item.item_id);
      continue;
    }

    const chapter = (hasCitation && typeof citRec!.data!.chapter === "string" && !isRetired(citRec!.data!) ? citRec!.data!.chapter : undefined)
      ?? (hasRuling && typeof rulRec!.data!.chapter === "string" ? rulRec!.data!.chapter : undefined);
    const id = `${KINDS.governing_entry!.prefix}${token()}`;
    const replyMeta: JsonObject = {
      from_outside: true,
      item_id: item.item_id,
      ...(reviewer !== undefined ? { specialist: reviewer } : {}),
      ...(hasCitation && citationId ? { citation: citationId } : {}),
      ...(hasRuling && rulingId ? { ruling_entry: rulingId } : {}),
      ...(item.verdict ? { verdict: item.verdict } : {}),
      ...(item.fix ? { fix: maskEmails(item.fix).text } : {}),
      file_sha256: fileSha256,
      fingerprint,
    };
    const record: JsonObject = {
      schema: RECORD_SCHEMA,
      id,
      kind: "governing_entry",
      record: ensureDecisionLog(),
      text: words.text,
      date: todayUtc(now),
      ...(chapter !== undefined ? { chapter } : {}),
      created: { at: stampTime(now), by: { kind: "software", name: "stemma specialist import" } },
      x: { specialist_reply: replyMeta },
    };
    const text = canonical(record);
    assertValid("GoverningEntry", "governing_entry", text);
    out.files.push({ path: recordPath("governing_entry", id), text });
    heldReplies.add(fingerprint);
    out.emails_masked += words.count + rowReviewerEmails;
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

export { SHEET_OWNED_COLUMNS };
