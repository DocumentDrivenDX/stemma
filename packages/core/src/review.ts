import {
  canonical, compareCodePoints, type Corpus, hidesGeometry, idOf, isObject, isRetired, type Json, type JsonObject, KIND_TYPES, type LoadedFile, TYPES,
} from "@stemma/records";
import { itemOf } from "./checks/records.ts";
import { activeRecords, activeWhere, grouped, once } from "./corpus-index.ts";
import { boundaryFor } from "./excerpt.ts";
import { type Actor, InvalidInput, stampTime } from "./operations.ts";
import type { RecordWrite } from "./capture.ts";

export const takesPart = (file: LoadedFile): boolean => !file.problems.some((p) => p.reason === "record_invalid");

const markBroken = (file: LoadedFile): boolean =>
  file.problems.some((p) => p.reason === "record_invalid" && /^\/(created|review)(\/|$)/.test(p.field));

export function isReviewed(file: LoadedFile): boolean {
  const review = file.data?.review;
  return isObject(review) && review.state === "reviewed" && !markBroken(file) && review.content_sha256 === itemOf(file)!.content_sha256;
}

const notesById = (corpus: Corpus) => once(corpus, "notes in effect by ID", () =>
  new Map<unknown, LoadedFile>(activeRecords(corpus, "note").toReversed().map((n) => [idOf(n), n])));

export const carriesReview = (kind: string): boolean => Object.hasOwn(KIND_TYPES, kind) && TYPES[KIND_TYPES[kind]!]!.review !== undefined;

export function linksInEffect(corpus: Corpus, claim: string): { attestation: LoadedFile; note?: LoadedFile }[] {
  return activeWhere(corpus, "attestation", "claim", claim).map((attestation) => {
    const note = notesById(corpus).get(attestation.data!.evidence);
    return { attestation, ...(note ? { note } : {}) };
  });
}

export function claimLinks(corpus: Corpus, claim: string): { attestation: LoadedFile; note?: LoadedFile }[] {
  return linksInEffect(corpus, claim).filter((l) => takesPart(l.attestation))
    .map((l) => (l.note && !takesPart(l.note) ? { attestation: l.attestation } : l));
}

const strings = (value: unknown): string[] => (value === undefined ? [] : [value].flat().filter((v): v is string => typeof v === "string"));

const relationsConcluding = (corpus: Corpus, id: string): LoadedFile[] => activeWhere(corpus, "inference", "conclusion", id);
const relationsFrom = (corpus: Corpus, id: string): LoadedFile[] => once(corpus, "inferences in effect by premise", () =>
  grouped<string, LoadedFile>(activeRecords(corpus, "inference"), (i) => strings(i.data!.premises))).get(id) ?? [];

const inEffect = (corpus: Corpus, id: string, ...kinds: string[]): LoadedFile[] => {
  const file = corpus.byId.get(id);
  return file?.data && !isRetired(file.data) && kinds.includes(String(file.data.kind)) ? [file] : [];
};

export function claimReach(corpus: Corpus, claim: LoadedFile): LoadedFile[] {
  const id = idOf(claim)!;
  const concluding = relationsConcluding(corpus, id);
  const using = relationsFrom(corpus, id);
  const undercutting = [...concluding, ...using].flatMap((i) => relationsConcluding(corpus, idOf(i) ?? ""));
  const premises = [...concluding, ...undercutting]
    .flatMap((i) => strings(i.data!.premises).flatMap((p) => inEffect(corpus, p, "claim", "attestation")));
  return [...new Set([
    claim,
    ...linksInEffect(corpus, id).flatMap((l) => [l.attestation, ...(l.note ? [l.note] : [])]),
    ...concluding, ...using, ...undercutting, ...premises,
    ...strings(claim.data!.constructs).flatMap((c) => inEffect(corpus, c, "construct")),
    ...strings(claim.data!.methods).flatMap((m) => inEffect(corpus, m, "method")),
  ])];
}

export const UNREVIEWED_TEXT_LIMIT = 1_000;

const SHOWN: Record<string, string[]> = {
  note: ["type", "source", "passages", "locator", "body"],
  claim: ["text", "role", "confidence", "reason", "own"],
  attestation: ["claim", "evidence", "stance", "basis"],
  inference: ["premises", "conclusion", "relation", "warrant"],
  construct: ["label", "ownership", "definition", "originators", "origin_source"],
  method: ["statement", "applies_to", "draws_on"],
  plan: ["plan_type", "chapter", "body", "claims", "constructs", "methods"],
  voice_profile: ["base_id", "entries", "model", "prompt_version"],
};
const WITHHELD = new Set(["place", "place_name", "place_location", "place_assertion"]);

export type UnreviewedOrigin =
  | { type: "passage"; passage: string; source?: string; locator?: Json; text?: string; text_trimmed?: true; retired?: true; unreadable?: true }
  | { type: "manuscript"; import: string; document_position: string; text: string; text_trimmed?: true };

export interface UnreviewedEntry {
  record: string;
  kind: string;
  file: string;
  content_sha256?: string;
  mark: "unreviewed" | "changed_since_review" | "no_mark";
  content: JsonObject;
  content_withheld?: true;
  origins: UnreviewedOrigin[];
  no_passage?: true;
}

export interface UnreviewedListing {
  items: UnreviewedEntry[];
  not_listed: string[];
  boundary: string;
}

const cutText = (text: string): { text: string; text_trimmed?: true } => {
  const points = Array.from(text);
  return points.length <= UNREVIEWED_TEXT_LIMIT ? { text } : { text: points.slice(0, UNREVIEWED_TEXT_LIMIT).join(""), text_trimmed: true };
};

function passagesOf(corpus: Corpus, evidence: unknown): string[] {
  const data = corpus.byId.get(String(evidence))?.data;
  if (data?.kind === "note") return strings(data.passages);
  return data?.kind === "passage" || String(evidence).startsWith("psg-") ? strings(evidence) : [];
}

function passagesNamed(corpus: Corpus, data: JsonObject): string[] {
  if (data.kind === "claim") {
    return linksInEffect(corpus, String(data.id)).flatMap((l) => {
      if (l.note) return strings(l.note.data!.passages);
      return corpus.byId.get(String(l.attestation.data!.evidence))?.data?.kind === "note" ? [] : passagesOf(corpus, l.attestation.data!.evidence);
    });
  }
  if (data.kind === "attestation") return passagesOf(corpus, data.evidence);
  return [...strings(data.passages), ...strings(data.origin_passage), ...strings(data.evidence).filter((id) => id.startsWith("psg-"))];
}

function originsOf(corpus: Corpus, data: JsonObject, withheld: boolean): UnreviewedOrigin[] {
  const manuscript = withheld || !Array.isArray(data.origins) ? [] : data.origins.filter(isObject).map((o): UnreviewedOrigin => ({
    type: "manuscript", import: String(o.import), document_position: String(o.document_position), ...cutText(String(o.text)),
  }));
  return [...manuscript, ...[...new Set(passagesNamed(corpus, data))].map((id): UnreviewedOrigin => {
    const passage = corpus.byId.get(id)?.data;
    if (passage?.kind !== "passage") return { type: "passage", passage: id, unreadable: true };
    if (withheld) return { type: "passage", passage: id };
    return {
      type: "passage", passage: id, source: String(passage.source),
      ...(passage.locator === undefined ? {} : { locator: passage.locator }),
      ...(isObject(passage.quote) && typeof passage.quote.exact === "string" ? cutText(passage.quote.exact) : {}),
      ...(isRetired(passage) ? { retired: true as const } : {}),
    };
  })];
}

function contentOf(corpus: Corpus, data: JsonObject): JsonObject {
  const content: JsonObject = Object.fromEntries((SHOWN[String(data.kind)] ?? []).flatMap((f) => (data[f] === undefined ? [] : [[f, data[f]!]])));
  if (data.kind === "attestation") {
    const claim = corpus.byId.get(String(data.claim))?.data;
    const evidence = corpus.byId.get(String(data.evidence))?.data;
    if (claim?.kind === "claim" && claim.text !== undefined) content.claim_text = claim.text!;
    if (evidence?.kind === "note" && evidence.body !== undefined) content.note_body = evidence.body!;
  }
  return content;
}

export function unreviewedListing(corpus: Corpus): UnreviewedListing {
  const items: UnreviewedEntry[] = [];
  const notListed = corpus.records
    .filter((f) => f.path.startsWith("records/") && (f.state === "unreadable" || f.state === "version_unsupported" || (f.state === "ok" && idOf(f) === undefined)))
    .map((f) => f.path);
  for (const file of corpus.records) {
    const data = file.data;
    const id = idOf(file);
    if (file.state !== "ok" || !data || id === undefined || isRetired(data) || !carriesReview(String(data.kind)) || isReviewed(file)) continue;
    const kind = String(data.kind);
    const withheld = WITHHELD.has(kind);
    const origins = originsOf(corpus, data, withheld);
    items.push({
      record: id, kind, file: file.path, ...(hidesGeometry(data) ? {} : { content_sha256: itemOf(file)!.content_sha256 }),
      mark: !isObject(data.review) ? "no_mark"
        : data.review.state === "reviewed" && data.review.content_sha256 !== itemOf(file)!.content_sha256 ? "changed_since_review" : "unreviewed",
      content: withheld ? {} : contentOf(corpus, data), ...(withheld ? { content_withheld: true as const } : {}),
      origins, ...(origins.length === 0 ? { no_passage: true as const } : {}),
    });
  }
  items.sort((a, b) => compareCodePoints(a.record, b.record) || compareCodePoints(a.file, b.file));
  return { items, not_listed: notListed.sort(compareCodePoints), boundary: boundaryFor(JSON.stringify(items)) };
}

export interface ReviewedRequest { targets: string[]; actor: Actor; now: Date; token: () => string }

export interface ReviewPlan {
  writes: RecordWrite[];
  marked: { record: string; content_sha256: string }[];
  stale: { record: string; code: "stale_input" }[];
  batch?: string;
}

export function planReviewed(corpus: Corpus, request: ReviewedRequest): ReviewPlan {
  const { actor } = request;
  if (actor.kind !== "person") {
    throw new InvalidInput(`A review mark records what a person said, so --actor is person:<name>; a ${actor.kind} actor cannot mark a record reviewed.`);
  }
  const named = new Map<string, string>();
  for (const target of request.targets) {
    const parts = /^([a-z]+-[0-9a-z]+)@([0-9a-f]{64})$/.exec(target);
    if (!parts) throw new InvalidInput("Each record is named as <id>@<64 hexadecimal characters>: its content digest as `unreviewed list` showed it.");
    const [, id, shown] = parts as unknown as [string, string, string];
    if (named.has(id) && named.get(id) !== shown) throw new InvalidInput(`${id} is named with two different digests.`);
    named.set(id, shown);
  }
  const holders = once(corpus, "records by ID, counted", () => {
    const counts = new Map<string, number>();
    for (const f of corpus.records) {
      const id = idOf(f);
      if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  });
  const wanted = [...named].map(([id, shown]) => {
    const file = corpus.byId.get(id);
    if (!file?.data) throw new InvalidInput(`No readable record has the ID ${id}.`);
    if (!carriesReview(String(file.data.kind))) throw new InvalidInput(`${id} is a ${String(file.data.kind)} record, which carries no review mark.`);
    if (isRetired(file.data)) throw new InvalidInput(`${id} is retired.`);
    if (hidesGeometry(file.data)) {
      throw new InvalidInput(`${id} holds a restricted position in its file, and a review mark would store a digest made from it. Move the value out first with \`restricted mark ${id} --class restricted --release withhold\`.`);
    }
    if (holders.get(id)! > 1) throw new InvalidInput(`More than one record has the ID ${id}. See the record.valid finding.`);
    if (!file.formattable) throw new InvalidInput(`${file.path} holds values that rewriting would change. Correct it first.`);
    return { id, shown, file };
  });
  const plan: ReviewPlan = { writes: [], marked: [], stale: [], ...(wanted.length > 1 ? { batch: request.token() } : {}) };
  const decided = { at: stampTime(request.now), by: { ...actor } };
  for (const { id, shown, file } of wanted) {
    if (itemOf(file)!.content_sha256 !== shown) {
      plan.stale.push({ record: id, code: "stale_input" });
      continue;
    }
    const review = { state: "reviewed", content_sha256: shown, decided, ...(plan.batch ? { batch: plan.batch } : {}) };
    plan.writes.push({ id, path: file.path, text: canonical({ ...file.data!, review }) });
    plan.marked.push({ record: id, content_sha256: shown });
  }
  return plan;
}
