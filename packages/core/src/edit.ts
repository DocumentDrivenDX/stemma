// Changing records that exist (CONTRACT-002 B): `record edit`, `source admit`
// and `source reject`, and `key rename`. Each change says who made it. A review
// mark records what a person said, so a person's edit keeps it and a model's or
// script's edit ends it (CONTRACT-001 G).
import {
  canonical, citationKeys, type Corpus, idOf, isCitationKey, isObject, isRetired, type Json, type JsonObject, JsonUnreadable,
  KINDS, type LoadedFile, normalizeSentence, parseJson, RECORD_SCHEMA, recordPath, sha256,
} from "@stemma/records";
import type { FileWrite, RecordWrite } from "./capture.ts";
import { assertValid } from "./capture.ts";
import { manuscriptOf } from "./checks/cited.ts";
import { itemOf } from "./checks/records.ts";
import { findSource } from "./enrich.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, MADE_BY_COMMAND, stampTime } from "./operations.ts";
import { citationFromPassage } from "./passages.ts";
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
  import_batch: "An import record keeps what was imported as it was.",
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

  if (kind === "citation") {
    if (manuscriptOf(corpus).chapters.some((chapter) => chapter.citations.some((c) => c.id === id))) {
      const held = named.find((name) => IN_THE_MANUSCRIPT.includes(name));
      if (held !== undefined) throw new InvalidInput(`A chapter file names ${id}, so what is written there is what is cited, and the record keeps what was first found. Change ${held} in the chapter file.`);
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

// ---------- source admit and reject ----------

export interface AdmissionRequest { source: string; outcome: "admitted" | "rejected"; reason?: string; actor: Actor; now: Date; token: () => string }

export interface AdmissionPlan {
  source: string;
  outcome: "admitted" | "rejected";
  previous: string;
  decision: string;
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
  // Written to the millisecond, so that of two decisions made one after the other the later one is the latest.
  const decided = { at: request.now.toISOString(), by: { ...actor } };
  const created = { at: stampTime(request.now), by: { ...actor } };
  const id = `${KINDS.decision!.prefix}${request.token()}`;
  const decision = canonical({
    schema: RECORD_SCHEMA, id, kind: "decision", created, source, outcome, decided,
    ...(request.reason === undefined ? {} : { reason: request.reason }),
  });
  assertValid("Decision", "decision", decision);
  return {
    source, outcome, previous: String(file.data!.admission), decision: id,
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

const withoutCase = (key: string): string => key.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function planKeyRename(corpus: Corpus, request: KeyRenameRequest): KeyRenamePlan {
  const { key, actor } = request;
  const source = idOf(findSource(corpus, request.source))!;
  const file = editable(corpus, source);
  const data = file.data!;
  const previous = typeof data.citation_key === "string" ? data.citation_key : undefined;
  const aliases = strings(data.key_aliases);
  if (key === previous) return { source, previous, key, aliases };
  if (!isCitationKey(key)) {
    throw new InvalidInput(`${key} is not written as a citation key: letters, digits and "_", with ":", "." and "-" inside, at most 128 characters.`);
  }
  // Keys are compared without ASCII case (CONTRACT-001 C), so one source cannot hold a key in two forms.
  const twin = citationKeys(data).find((held) => held !== key && withoutCase(held) === withoutCase(key));
  if (twin !== undefined) {
    throw new InvalidInput(`${source} holds ${twin}, which differs from ${key} only in letter case. Keys are compared without case, so the two cannot both be kept, and dropping ${twin} would leave citations written with it naming no source.`);
  }
  // Retired sources hold their keys too.
  const holder = corpus.records.find((f) => f.state === "ok" && f.data?.kind === "source" && idOf(f) !== source
    && citationKeys(f.data).some((held) => withoutCase(held) === withoutCase(key)));
  if (holder) {
    const retired = holder.data!.retired !== undefined ? " (retired)" : "";
    throw new InvalidInput(`The key ${key} is held by ${idOf(holder)}${retired} in ${holder.path}. Choose another.`);
  }
  // A source file that cannot be read may hold the key, so no new key can be shown to be free.
  const unread = corpus.records.filter((f) => (f.state === "unreadable" || f.state === "version_unsupported" || (f.state === "ok" && !f.data))
    && /^records(\/sources(\/|$)|$)/.test(f.path)).map((f) => f.path);
  if (unread.length > 0 && !aliases.includes(key)) {
    throw new InvalidInput(`Whether another source holds ${key} cannot be told, because these source files cannot be read: ${unread.join(", ")}. Repair them (\`check\` says how), then rename.`);
  }
  const kept = [...new Set([...aliases, ...(previous === undefined ? [] : [previous])])].filter((alias) => alias !== key);
  const stamp = { at: stampTime(request.now), by: { ...actor } as unknown as JsonObject };
  const next: JsonObject = { ...data, citation_key: key, changed: stamp };
  if (kept.length > 0) next.key_aliases = kept;
  else delete next.key_aliases;
  next.changes = [...(Array.isArray(data.changes) ? data.changes : []), {
    ...stamp, field: "citation_key", value: key, ...(previous === undefined ? { action: "added" } : { action: "replaced", previous }),
  }];
  const text = canonical(next);
  assertValid("Source", "source", text);
  return { source, ...(previous === undefined ? {} : { previous }), key, aliases: kept, record: { id: source, path: file.path, text } };
}
