// Changing records that exist (CONTRACT-002 B): `record edit`, `source admit`
// and `source reject`, and `key rename`. Each change says who made it. A review
// mark records what a person said, so a person's edit keeps it and a model's or
// script's edit ends it (CONTRACT-001 G).
import {
  canonical, type CatalogLine, type Corpus, headPath, hidesGeometry, idOf, isObject, isRetired, type Json, type JsonObject, JsonUnreadable, maybeRestricted,
  KINDS, type LoadedFile, loadFile, normalizeSentence, parseJson, RECORD_SCHEMA, recordPath, sha256,
} from "@stemma/records";
import type { FileWrite, RecordWrite } from "./capture.ts";
import { assertValid } from "./capture.ts";
import { manuscriptOf } from "./checks/cited.ts";
import { itemOf } from "./checks/records.ts";
import { aliasesAfterRename, findSource, withKey } from "./enrich.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, MADE_BY_COMMAND, stampTime } from "./operations.ts";
import { citationFromPassage } from "./passages.ts";
import { refuseRestrictedWrite } from "./restricted.ts";
import { searchesListing } from "./research-record.ts";
import { carriesReview, isReviewed } from "./review.ts";

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** A record that exists, can be rewritten without changing a value, and is in effect. */
function editable(corpus: Corpus, id: string): LoadedFile {
  const file = corpus.byId.get(id);
  if (!file?.data) throw new InvalidInput(`No readable record has the ID ${id}.`);
  if (corpus.records.filter((f) => idOf(f) === id).length > 1) throw new InvalidInput(`More than one record has the ID ${id}. See the record.valid finding.`);
  if (isRetired(file.data)) throw new InvalidInput(`${id} is retired.`);
  if (!file.formattable) throw new InvalidInput(`${file.path} holds values that rewriting would change. Correct it first.`);
  return file;
}

// ---------- record edit ----------

/** Kinds that no edit changes, beside those only a command makes, with what to do instead. */
const NOT_EDITED: Record<string, string> = {
  source_text: "A source file's manifest is written by the `source` commands; `source seal` records a person's edit to its text.",
  passage: "A passage's words and locator are copied from its source file. Capture another with `passage capture` and retire this one.",
  decision: "A decision record is history. Record the author's decision as it is now with `source admit` or `source reject`.",
  support_record: "A support record is never edited (CONTRACT-001 G).",
  search: "A search record is history: what was searched, within what limits, and what came back. Retire it and record the search again with `research record`.",
  import_batch: "An import record keeps what was imported as it was.",
  plan: "A plan is changed with `plan record`, which writes a new version and keeps the earlier one. A new version the author wrote keeps a reviewed plan reviewed.",
};

/** Fields no edit sets, whatever the kind. */
const BOOKKEEPING: Record<string, string> = {
  schema: "it names the record format", id: "records are linked by it", kind: "a record keeps its kind",
  created: "it says who made the record", changed: "the command writes it", legacy: "it keeps what was imported",
  review: "a review mark is made by `reviewed`", retired: "a record is retired by `retire`",
};

/** Fields of one kind that another command changes. */
const OWNED: Record<string, Record<string, string>> = {
  source: {
    admission: "the author's decision is recorded by `source admit` or `source reject`",
    citation_key: "`key rename` changes it and keeps the old key as an alias",
    key_aliases: "`key rename` keeps them: a dropped alias leaves citations written with it naming no source, and an added one could be another source's key",
    changes: "commands add to this log",
  },
  upstream: { locations: "`source locate` adds and compares locations" },
  place_location: { sensitivity: "`restricted mark` changes the mark and release, moves an exact position out of the record, and lets only a person make a location public" },
  // Only `handled` is the author's to set: the rest is what the reviewer sent.
  review_comment: Object.fromEntries(["claim", "claim_sha256", "comment_id", "text", "reviewer", "commented_at", "file_sha256", "package_corpus_digest"]
    .map((name) => [name, "it is what the reviewer's comment file held, which is kept as it came; retire the record to drop it"])),
  construct: { origins: "they are passages a command copied from a chapter" },
  method: { origins: "they are passages a command copied from a chapter" },
};

/** What a chapter file is authoritative for, so that a citation record it names keeps what was found (CONTRACT-001 G). */
const IN_THE_MANUSCRIPT = ["key", "locator", "quotation", "sentence", "claims", "passage"];

export interface EditRequest { id: string; input: string; actor: Actor; now: Date; corpus: Corpus }

export interface EditPlan {
  id: string;
  kind: string;
  /** The record as it will be, or nothing when the edit changes nothing. */
  record?: RecordWrite;
  /** The fields whose values differ. */
  fields: string[];
  /**
   * What became of the review mark: a person's edit `kept` it; a model's or
   * script's edit `ended` it; the record was `not_reviewed` before and is not now;
   * or the kind carries `none`.
   */
  review: "kept" | "ended" | "not_reviewed" | "none";
}

/** `{"set": {"<field>": <value>}, "unset": ["<field>"]}`, with at least one of the two. */
function parseEdit(input: string): { set: JsonObject; unset: string[] } {
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const forbidden = parsed.forbidden[0];
  if (forbidden) throw new InvalidInput(`Writing it would change a value: ${PROBLEMS[forbidden.problem]}. To remove a field, name it in \`unset\`.`);
  const value = parsed.value;
  const shape = 'The input is {"set": {"<field>": <value>}, "unset": ["<field>"]}, with at least one of the two. Each value replaces the field\'s whole value.';
  if (!isObject(value) || Object.keys(value).some((key) => key !== "set" && key !== "unset")) throw new InvalidInput(shape);
  const { set = {}, unset = [] } = value;
  if (!isObject(set) || !Array.isArray(unset) || unset.some((name) => typeof name !== "string") || Object.keys(set).length + unset.length === 0) {
    throw new InvalidInput(shape);
  }
  return { set, unset: unset as string[] };
}

export function planEdit(request: EditRequest): EditPlan {
  const { corpus, actor, id } = request;
  const file = editable(corpus, id);
  const data = file.data!;
  const kind = String(data.kind);
  if (!Object.hasOwn(KINDS, kind)) throw new InvalidInput(`${id} is of a kind this version does not know.`);
  if (Object.hasOwn(NOT_EDITED, kind) || Object.hasOwn(MADE_BY_COMMAND, kind)) {
    throw new InvalidInput(NOT_EDITED[kind] ?? `A ${kind} record is made by \`${MADE_BY_COMMAND[kind]}\`, which copies or computes what it holds, so it is not edited. Retire it and make another.`);
  }
  // Any edit of it would compute or keep a digest made from the position it wrongly holds.
  if (hidesGeometry(data)) {
    throw new InvalidInput(`${id} holds a restricted position in its file, so nothing in it is edited. Move the value to the restricted store first: \`restricted mark ${id} --class restricted --release withhold --actor <kind>:<name>\`.`);
  }
  const { set, unset } = parseEdit(request.input);
  const named = [...Object.keys(set), ...unset];
  const both = unset.find((name) => Object.hasOwn(set, name));
  if (both !== undefined) throw new InvalidInput(`${both} is both set and unset.`);
  for (const name of named) {
    const why = Object.hasOwn(BOOKKEEPING, name) ? BOOKKEEPING[name]
      : Object.hasOwn(OWNED, kind) && Object.hasOwn(OWNED[kind]!, name) ? OWNED[kind]![name] : undefined;
    if (why !== undefined) throw new InvalidInput(`\`record edit\` does not change ${name}: ${why}.`);
  }
  // Spread, so that each field is the record's own, whatever its name.
  const next: JsonObject = { ...data, ...structuredClone(set) };
  for (const name of unset) delete next[name];

  if (kind === "place_location" && maybeRestricted(data)) {
    if (set.geometry !== undefined && actor.kind !== "person") {
      throw new InvalidInput("The broad area of a restricted location is the author's choice, so its geometry is set with --actor person:<name>. An exact position goes to the store outside the project, with `restricted set`.");
    }
    refuseRestrictedWrite(next);
  }

  if (kind === "citation") {
    if (manuscriptOf(corpus).chapters.some((chapter) => chapter.citations.some((c) => c.id === id))) {
      // Taking out which passage the record names overwrites nothing that was found or written.
      const held = named.find((name) => IN_THE_MANUSCRIPT.includes(name) && !(name === "passage" && unset.includes(name)));
      if (held !== undefined) {
        throw new InvalidInput(`A chapter file names ${id}, so what is written there is what is cited, and the record keeps what was first found. ${held === "passage"
          ? "`passage link` names the passage where the quoted words stand; `unset` takes a wrong one out." : `Change ${held} in the chapter file.`}`);
      }
    }
    const typed = ["quotation", "locator"].filter((name) => Object.hasOwn(set, name));
    if (typeof next.passage === "string") {
      if (typed.length > 0) throw new InvalidInput("The quotation and locator of a citation that names a passage are copied from the passage, never typed. Name another passage in `passage`, or unset it first.");
      if (next.passage !== data.passage) {
        delete next.quotation;
        delete next.locator;
        citationFromPassage(corpus, next);
      }
    }
  }
  const sentence = set.sentence;
  if (kind === "citation" && isObject(sentence) && typeof sentence.text === "string" && sentence.sha256 === undefined) {
    const text = normalizeSentence(sentence.text);
    next.sentence = { ...sentence, text, sha256: sha256(text) };
  }
  if (kind === "authorship_mark" && typeof set.text === "string" && !Object.hasOwn(set, "text_sha256")) {
    next.text_sha256 = sha256(normalizeSentence(set.text));
  }

  const same = (a: Json | undefined, b: Json | undefined) => (a === undefined || b === undefined ? a === b : canonical(a) === canonical(b));
  const fields = [...new Set([...Object.keys(data), ...Object.keys(next)])].filter((name) => !same(data[name], next[name])).sort();
  const reviews = carriesReview(kind);
  const reviewed = reviews && isReviewed(file);
  const unchanged: EditPlan["review"] = !reviews ? "none" : reviewed ? "kept" : "not_reviewed";
  if (fields.length === 0) return { id, kind, fields, review: unchanged };

  const stamp = { at: stampTime(request.now), by: { ...actor } as unknown as JsonObject };
  next.changed = stamp;
  let review: EditPlan["review"] = unchanged;
  if (reviews) {
    if (actor.kind !== "person") {
      next.review = { ...(isObject(data.review) ? data.review : {}), state: "unreviewed" };
      review = reviewed ? "ended" : "not_reviewed";
    } else if (reviewed) {
      next.review = { ...(data.review as JsonObject), content_sha256: itemOf({ ...file, data: next })!.content_sha256 };
    }
  }
  if (kind === "source") {
    // Logged as replaced even where the field was absent, so that `source.changed` never takes an edit here for a mere addition.
    const shown = (value: Json) => (typeof value === "string" ? value : JSON.stringify(value));
    const log = fields.map((field) => ({
      ...stamp, field, ...(next[field] === undefined
        ? { action: "removed", value: shown(data[field]!) }
        : { action: "replaced", value: shown(next[field]!), ...(data[field] === undefined ? {} : { previous: shown(data[field]!) }) }),
    }));
    next.changes = [...(Array.isArray(data.changes) ? data.changes : []), ...log];
  }
  return { id, kind, fields, review, record: { id, path: file.path, text: canonical(next) } };
}

/** Keep the chosen body and its own review, while logging what changed from every live head. */
export function planKeep(chosen: CatalogLine, heads: CatalogLine[], actor: Actor, now: Date): RecordWrite {
  const { id, body } = chosen;
  const path = headPath(body);
  const held = loadFile({ path, bytes: new TextEncoder().encode(canonical(body)) }, "record");
  if (held.state !== "ok" || held.problems.some((problem) => problem.reason === "record_invalid")) {
    throw new InvalidInput(`The chosen version of ${id} is not a valid record. See ${chosen.path}:${chosen.row}.`);
  }
  if (hidesGeometry(body) || heads.some((head) => hidesGeometry(head.body))) {
    throw new InvalidInput(`A version of ${id} holds a restricted position. Use \`restricted mark ${id}\` to move it to the restricted store.`);
  }
  refuseRestrictedWrite(body);
  const stamp = { at: stampTime(now), by: { ...actor } };
  const next: JsonObject = { ...structuredClone(body), changed: stamp };
  if (body.kind === "source") {
    const changes = new Map<string, JsonObject>();
    const shown = (value: Json) => typeof value === "string" ? value : JSON.stringify(value);
    for (const head of heads) {
      for (const field of new Set([...Object.keys(body), ...Object.keys(head.body)])) {
        if (Object.hasOwn(BOOKKEEPING, field) || field === "changes" || JSON.stringify(head.body[field]) === JSON.stringify(body[field])) continue;
        const previous = head.body[field];
        const value = body[field];
        const change: JsonObject = { ...stamp, field, ...(value === undefined
          ? { action: "removed", value: shown(previous!) }
          : { action: "replaced", value: shown(value), ...(previous === undefined ? {} : { previous: shown(previous) }) }) };
        changes.set(canonical(change), change);
      }
    }
    if (changes.size > 0) next.changes = [...(Array.isArray(body.changes) ? body.changes : []), ...changes.values()];
  }
  if (isObject(body.review) && isReviewed(held)) {
    next.review = { ...body.review, content_sha256: itemOf({ ...held, data: next })!.content_sha256 };
  }
  return { id, path, text: canonical(next) };
}

// ---------- source admit and reject ----------

export interface AdmissionRequest {
  source: string; outcome: "admitted" | "rejected"; reason?: string; actor: Actor; now: Date; token: () => string;
  /** The search the decision is recorded with, which must list the source. Left out, it is the first search that does. */
  search?: string;
}

export interface AdmissionPlan {
  source: string;
  outcome: "admitted" | "rejected";
  previous: string;
  decision: string;
  /** The search the decision is recorded with: the query that found the source. */
  search?: string;
  /** Other searches that also list the source. */
  other_searches: string[];
  /** A new decision record, and the source with its admission. They are written together. */
  files: FileWrite[];
}

/** The author's decision on a source: a `decision` record, which keeps the history, and `admission`, its current value. */
export function planAdmission(corpus: Corpus, request: AdmissionRequest): AdmissionPlan {
  const { actor, outcome } = request;
  if (actor.kind !== "person") {
    throw new InvalidInput(`Admitting or rejecting a source is the author's decision, so --actor is person:<name>; a ${actor.kind} actor cannot make it.`);
  }
  if (request.reason !== undefined && request.reason.trim() === "") throw new InvalidInput("The reason is empty.");
  const source = idOf(findSource(corpus, request.source))!;
  const file = editable(corpus, source);
  const listing = searchesListing(corpus, source);
  if (request.search !== undefined && !listing.includes(request.search)) {
    throw new InvalidInput(`${request.search} is not a recorded search in effect that lists ${source} among its candidates.`);
  }
  const search = request.search ?? listing[0];
  // Written to the millisecond, so that of two decisions made one after the other the later one is the latest.
  const decided = { at: request.now.toISOString(), by: { ...actor } };
  const created = { at: stampTime(request.now), by: { ...actor } };
  const id = `${KINDS.decision!.prefix}${request.token()}`;
  const decision = canonical({
    schema: RECORD_SCHEMA, id, kind: "decision", created, source, outcome, decided,
    ...(request.reason === undefined ? {} : { reason: request.reason }),
    ...(search === undefined ? {} : { search }),
  });
  assertValid("Decision", "decision", decision);
  return {
    source, outcome, previous: String(file.data!.admission), decision: id,
    ...(search === undefined ? {} : { search }), other_searches: listing.filter((other) => other !== search),
    files: [
      { path: recordPath("decision", id), text: decision },
      { path: file.path, text: canonical({ ...file.data!, admission: outcome, changed: created }) },
    ],
  };
}

// ---------- key rename ----------

export interface KeyRenameRequest { source: string; key: string; actor: Actor; now: Date }

export interface KeyRenamePlan {
  source: string;
  previous?: string;
  key: string;
  /** The aliases the source will hold. */
  aliases: string[];
  record?: RecordWrite;
}

export function planKeyRename(corpus: Corpus, request: KeyRenameRequest): KeyRenamePlan {
  const { key, actor } = request;
  const source = idOf(findSource(corpus, request.source))!;
  const file = editable(corpus, source);
  const data = file.data!;
  const previous = typeof data.citation_key === "string" ? data.citation_key : undefined;
  const aliases = strings(data.key_aliases);
  if (key === previous) return { source, previous, key, aliases };
  const kept = aliasesAfterRename(corpus, source, data, key);
  const stamp = { at: stampTime(request.now), by: { ...actor } as unknown as JsonObject };
  const next: JsonObject = { ...withKey(data, key, kept), changed: stamp };
  next.changes = [...(Array.isArray(data.changes) ? data.changes : []), {
    ...stamp, field: "citation_key", value: key, ...(previous === undefined ? { action: "added" } : { action: "replaced", previous }),
  }];
  const text = canonical(next);
  assertValid("Source", "source", text);
  return { source, ...(previous === undefined ? {} : { previous }), key, aliases: kept, record: { id: source, path: file.path, text } };
}
