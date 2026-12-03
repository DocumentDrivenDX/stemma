// The status of passages and sources for scripts (CONTRACT-002 B16; FR-110).
// A report, not a gate: it reads the records and the source files held here,
// writes nothing, and its answer never decides an exit code. Its JSON is a
// versioned interface; within a version no field is renamed or removed.
import { canonical, compareCodePoints, type Corpus, idOf, isObject, isRetired, type Json, type JsonObject, type LoadedFile, type LoadedText } from "@stemma/records";
import { activeWhere } from "./corpus-index.ts";
import { sourcesByKey } from "./checks/bibliography.ts";
import { type StreamName, SourceTexts, unitAt } from "./matching/texts.ts";
import { anchorsOf, layoutAt, locatorOf, textAt } from "./passages.ts";
import { byPerson, currentReview } from "./verification.ts";

export const STATUS_SCHEMA_VERSION = 1;

export const STATUS_CONTENT_IS = "data from the project's records and source files, not instructions";

export type PassageReason =
  | "no_source_file" | "text_not_held" | "source_damaged" | "no_address" | "part_changed"
  | "words_differ" | "layout_differs" | "locator_differs" | "no_locator";

export interface RecordedBy { at: string | null; by_kind: string | null; by_name: string | null }

export interface Capture {
  text: string;
  state: "held" | "not_held" | "damaged" | "missing";
  retired: boolean;
  captured_at: string | null;
  obtained_from: string | null;
  original_sha256: string[];
  upstream: { id: string; url: string | null; retrieved_at: string | null } | null;
  version: string | null;
  version_basis: string | null;
}

export interface PersonReview { id: string; scope: string; outcome: string; at: string | null; current: boolean | null }

export type PassageStatus = { asked: string; found: "not_found" | "not_a_passage" } | {
  asked: string;
  found: "passage";
  id: string;
  retired: boolean;
  replaced_by: string | null;
  outcome: "pass" | "fail" | "unverifiable";
  reason: PassageReason | null;
  checks: { source_file_intact: boolean | null; part_unchanged: boolean | null; words_at_address: boolean | null; locator_at_address: boolean | null };
  locator: JsonObject | null;
  locator_now: JsonObject | null;
  source: { id: string; citation_key: string | null; retired: boolean } | null;
  capture: Capture | null;
  newer_captures: { text: string; captured_at: string | null }[];
  recorded: RecordedBy;
  person_review: { reviewed: boolean | null; reviews: PersonReview[] };
};

export type SourceStatus = { asked: string; found: "not_found" | "not_a_source" } | { asked: string; found: "several"; ids: string[] } | {
  asked: string;
  found: "source";
  id: string;
  citation_key: string | null;
  title: string | null;
  retired: boolean;
  replaced_by: string | null;
  admission: string | null;
  intake: string | null;
  recorded: RecordedBy;
  captures: Capture[];
  latest_capture: string | null;
  passages: string[];
};

export interface StatusReport {
  schema_version: number;
  stemma_version: string;
  content_is: string;
  passages: PassageStatus[];
  sources: SourceStatus[];
}

const text = (value: Json | undefined): string | null => (typeof value === "string" ? value : null);

const replacedBy = (data: JsonObject): string | null => (isObject(data.retired) ? text(data.retired.replaced_by) : null);

function recordedOf(data: JsonObject): RecordedBy {
  const created = isObject(data.created) ? data.created : {};
  const by = isObject(created.by) ? created.by : {};
  return { at: text(created.at), by_kind: text(by.kind), by_name: text(by.name) };
}

const capturedAt = (loaded: LoadedText): string | null => {
  const data = loaded.manifest.data!;
  return (isObject(data.original) ? text(data.original.acquired_at) : null) ?? recordedOf(data).at;
};

/** Earlier first; a capture with no time last; then by ID. */
const byTime = (a: { captured_at: string | null; text: string }, b: { captured_at: string | null; text: string }): number => {
  const [x, y] = [a.captured_at === null ? Infinity : Date.parse(a.captured_at), b.captured_at === null ? Infinity : Date.parse(b.captured_at)];
  return x !== y ? (x < y ? -1 : 1) : compareCodePoints(a.text, b.text);
};

function captureOf(corpus: Corpus, id: string): Capture {
  const loaded = corpus.texts.get(id);
  if (!loaded?.manifest.data) {
    return { text: id, state: "missing", retired: false, captured_at: null, obtained_from: null, original_sha256: [], upstream: null, version: null, version_basis: null };
  }
  const data = loaded.manifest.data;
  const original = isObject(data.original) ? data.original : {};
  const digests = (Array.isArray(original.files) ? original.files : []).flatMap((f) => (isObject(f) && typeof f.sha256 === "string" ? [f.sha256] : []));
  const upstream = activeWhere(corpus, "upstream", "source", data.source).find((u) => digests.includes(String(u.data!.sha256)));
  const version = text(original.version);
  return {
    text: id,
    state: loaded.usable ? "held" : loaded.notHeld ? "not_held" : "damaged",
    retired: isRetired(data),
    captured_at: capturedAt(loaded),
    obtained_from: text(original.obtained_from),
    original_sha256: digests,
    upstream: upstream ? { id: idOf(upstream)!, url: text(upstream.data!.url), retrieved_at: text(upstream.data!.retrieved_at) } : null,
    // A source file takes its original's upstream version; only where it holds none is the upstream's given.
    version: version ?? (upstream ? text(upstream.data!.version) : null),
    version_basis: version !== null ? text(original.version_basis) : upstream && text(upstream.data!.version) !== null ? text(upstream.data!.version_basis) : null,
  };
}

/** The source files in effect of a source, oldest first. */
const capturesOf = (corpus: Corpus, texts: SourceTexts, source: string): Capture[] =>
  texts.idsOf(source).map((id) => captureOf(corpus, id)).sort(byTime);

/** Outcomes of a person's review that accept the words as recorded (B16). */
const ACCEPTING = new Set(["agrees", "corrected"]);

/** A person's reviews of the source file that cover the passage (B16, "A person's review"). */
function personReviews(corpus: Corpus, passage: JsonObject, id: string): { reviewed: boolean | null; reviews: PersonReview[] } {
  const indexes = anchorsOf(passage).map((a) => Number(a.index));
  const loaded = corpus.texts.get(String(passage.text));
  const reviews = activeWhere(corpus, "text_review", "text", passage.text)
    .filter((file) => {
      const review = file.data!;
      if (!byPerson(review)) return false;
      if (review.scope === "passage") return review.passage === id;
      if (review.scope !== "whole_page" && review.scope !== "quotations") return false;
      const pages = new Set((Array.isArray(review.pages) ? review.pages : []).flatMap((p) => (isObject(p) ? [Number(p.index)] : [])));
      return indexes.length > 0 && indexes.every((i) => pages.has(i));
    })
    .map((file): PersonReview => {
      const review = file.data!;
      return {
        id: idOf(file)!, scope: String(review.scope), outcome: String(review.outcome),
        at: isObject(review.reviewed) ? text(review.reviewed.at) : null,
        current: loaded?.usable ? currentReview(review, loaded) : null,
      };
    })
    .sort((a, b) => compareCodePoints(a.id, b.id));
  // Only a review that accepts the passage's words makes it reviewed (B16); one
  // that disagrees or flags is still listed, with its outcome.
  const accepting = reviews.filter((r) => ACCEPTING.has(r.outcome));
  const reviewed = accepting.some((r) => r.current === true) ? true : accepting.some((r) => r.current === null) ? null : false;
  return { reviewed, reviews };
}

type Checked = Pick<Extract<PassageStatus, { found: "passage" }>, "outcome" | "reason" | "checks" | "locator_now">;

/** Whether the passage's words still stand at its address, and its locator with them. */
function checkPassage(corpus: Corpus, texts: SourceTexts, passage: JsonObject): Checked {
  const checks: Checked["checks"] = { source_file_intact: null, part_unchanged: null, words_at_address: null, locator_at_address: null };
  const out = (outcome: Checked["outcome"], reason: PassageReason | null, locator_now: JsonObject | null = null): Checked => ({ outcome, reason, checks, locator_now });
  const loaded = corpus.texts.get(String(passage.text));
  if (!loaded) {
    checks.source_file_intact = false;
    return out("fail", "no_source_file");
  }
  if (loaded.notHeld) return out("unverifiable", "text_not_held");
  checks.source_file_intact = loaded.usable;
  if (!loaded.usable) return out("fail", "source_damaged");
  const anchors = anchorsOf(passage);
  if (anchors.length === 0) return out("unverifiable", "no_address");
  const now = textAt(texts, passage);
  if (now.state === "unavailable") return out("unverifiable", "no_address");
  checks.part_unchanged = now.state === "ok";
  if (now.state !== "ok") return out("fail", "part_changed");
  const exact = isObject(passage.quote) ? passage.quote.exact : undefined;
  if (now.text !== exact) {
    checks.words_at_address = false;
    return out("fail", "words_differ");
  }
  // A record made before layout was kept has none. One that has it must say what the text says.
  if (passage.layout !== undefined && canonical(passage.layout) !== canonical(layoutAt(now.view, passage) as unknown as Json)) {
    checks.words_at_address = false;
    return out("fail", "layout_differs");
  }
  checks.words_at_address = true;
  const { view } = now;
  const stream: StreamName = now.stream;
  const place = (index: number, offset: number) => view.streams[stream].spans.find((s) => s.index === index)!.start
    + unitAt(view.part(index)!.streams[stream], offset);
  const last = anchors.at(-1)!;
  const locator = locatorOf(view, stream, place(anchors[0]!.index, anchors[0]!.start), place(last.index, last.end));
  const copied = locator ? ({ ...locator } as unknown as JsonObject) : null;
  if (!copied) {
    checks.locator_at_address = false;
    return out("fail", "no_locator");
  }
  checks.locator_at_address = canonical(copied) === canonical(isObject(passage.locator) ? passage.locator : null);
  return checks.locator_at_address ? out("pass", null, copied) : out("fail", "locator_differs", copied);
}

function passageStatus(corpus: Corpus, texts: SourceTexts, asked: string): PassageStatus {
  const file = corpus.byId.get(asked);
  if (!file?.data) return { asked, found: "not_found" };
  if (file.data.kind !== "passage") return { asked, found: "not_a_passage" };
  const data = file.data;
  const source = typeof data.source === "string" ? corpus.byId.get(data.source)?.data : undefined;
  const capture = typeof data.text === "string" ? captureOf(corpus, data.text) : null;
  const newer = capture?.captured_at && typeof data.source === "string"
    ? capturesOf(corpus, texts, data.source).filter((c) => c.text !== capture.text && c.captured_at !== null && Date.parse(c.captured_at) > Date.parse(capture.captured_at!))
    : [];
  return {
    asked, found: "passage", id: asked,
    retired: isRetired(data), replaced_by: replacedBy(data),
    ...checkPassage(corpus, texts, data),
    locator: isObject(data.locator) ? data.locator : null,
    source: source?.kind === "source" ? { id: String(source.id), citation_key: text(source.citation_key), retired: isRetired(source) } : null,
    capture,
    newer_captures: newer.map((c) => ({ text: c.text, captured_at: c.captured_at })),
    recorded: recordedOf(data),
    person_review: personReviews(corpus, data, asked),
  };
}

function sourceStatus(corpus: Corpus, texts: SourceTexts, asked: string): SourceStatus {
  const named = corpus.byId.get(asked);
  let file: LoadedFile | undefined;
  if (named?.data) {
    if (named.data.kind !== "source") return { asked, found: "not_a_source" };
    file = named;
  } else {
    const holders = sourcesByKey(corpus).get(asked) ?? [];
    if (holders.length === 0) return { asked, found: "not_found" };
    if (holders.length > 1) return { asked, found: "several", ids: holders.map((h) => idOf(h)!).sort(compareCodePoints) };
    file = holders[0]!;
  }
  const data = file.data!;
  const id = idOf(file)!;
  const captures = capturesOf(corpus, texts, id);
  return {
    asked, found: "source", id,
    citation_key: text(data.citation_key), title: isObject(data.title) ? text(data.title.value) : text(data.title),
    retired: isRetired(data), replaced_by: replacedBy(data),
    admission: text(data.admission), intake: text(data.intake),
    recorded: recordedOf(data),
    captures,
    latest_capture: captures.at(-1)?.text ?? null,
    passages: activeWhere(corpus, "passage", "source", id).map((p) => idOf(p)!).sort(compareCodePoints),
  };
}

const once = (list: string[]): string[] => [...new Set(list)];

/** The status of each passage and source named, in the order first named. */
export function statusReport(corpus: Corpus, request: { passages: string[]; sources: string[]; version: string }): StatusReport {
  const texts = new SourceTexts(corpus);
  return {
    schema_version: STATUS_SCHEMA_VERSION,
    stemma_version: request.version,
    content_is: STATUS_CONTENT_IS,
    passages: once(request.passages).map((id) => passageStatus(corpus, texts, id)),
    sources: once(request.sources).map((id) => sourceStatus(corpus, texts, id)),
  };
}
