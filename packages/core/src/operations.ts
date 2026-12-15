// The project operations behind the commands. A user interface calls these same
// functions; neither it nor the command line adds rules of its own.
import {
  canonical, type Corpus, hasCredentials, isObject, isRecordId, JsonUnreadable, KINDS, maybeRestricted, normalizeSentence, parseJson, RECORD_SCHEMA,
  recordPath, sha256, serializeManifest, serializePart, splitFrontMatter, parseBlocks, type JsonObject, type LoadedFile,
  type UnsafeText, unsafeText,
} from "@stemma/records";
import { itemOf } from "./checks/records.ts";
import { SourceTexts } from "./matching/texts.ts";
import { carriesReview } from "./review.ts";
import { PROBLEMS } from "./findings.ts";
import { citationFromPassage } from "./passages.ts";
import { refuseRestrictedWrite } from "./restricted.ts";
import type { Result } from "./report.ts";
import { recordResults } from "./run.ts";
import { InvalidInput } from "./errors.ts";
export { InvalidInput } from "./errors.ts";

/** A request that is not valid as given (exit 5), as opposed to a finding. */
/** The caller has to say who is adding the record. */
export class ActorNeeded extends Error {}

export interface Actor { kind: "person" | "model" | "software"; name: string }

const UNSAFE: Record<UnsafeText, string> = {
  local_path: "holds a path on a computer (a home directory, a `file:` address or the like), which is not saved into a project, since the project may be public. Name the file without its folders, or give a web address or the name of a catalogue.",
  credentials: "holds an address with a user name or password in it, which is not saved into a project. Record the address without them.",
  secret_parameter: "holds an address with a parameter that commonly carries a key, token, signature or password (such as `key`, `api_key`, `token`, `access_token`, `sig` or `password`), which is not saved into a project. Take that parameter and its value out of the address and record the rest, or name the catalogue; where it matters that access needed a key, say so in words.",
};

/**
 * Refuses, in what a command is about to save, any text that holds a local path
 * or a secret in an address (`unsafeText`). Every string in the value is read.
 * The value itself is never repeated in the refusal. `location` is for a value
 * that says where something is.
 */
export function refuseUnsafe(value: unknown, what: string, location = false): void {
  if (typeof value === "string") {
    const why = unsafeText(value, location) ?? (location && hasCredentials(value) ? "credentials" : undefined);
    if (why) throw new InvalidInput(`${what} ${UNSAFE[why]} Nothing was written.`);
  } else if (Array.isArray(value)) value.forEach((one, i) => refuseUnsafe(one, `${what}/${i}`, location));
  else if (typeof value === "object" && value !== null) {
    for (const [name, one] of Object.entries(value)) refuseUnsafe(one, `${what}/${name}`, location);
  }
}

/** A time as a record stamp writes it. */
export const stampTime = (now: Date): string => now.toISOString().replace(/\.\d+Z$/, "Z");

export interface NewRecord {
  kind: string; input: string; actor?: Actor; now: Date; token: () => string; corpus?: Corpus;
  /** The corpus's source texts, where one run makes many records and each file is to be read once. */
  texts?: SourceTexts;
}

/** Kinds a command makes itself, so that their contents are copied or computed rather than typed. */
export const MADE_BY_COMMAND: Record<string, string> = {
  source_text: "source convert", passage: "passage capture", comparison_run: "source verify or source compare",
  text_review: "review add", resolution: "resolve", annotation: "annotate", decision: "source admit or source reject",
  support_record: "support record", round_choice: "rounds choose", search: "research record or research corpus --save",
  audit_finding: "audit record",
};

/** Turns a record's fields into the file `record add` writes (CONTRACT-002 B). */
export function prepareRecord(request: NewRecord): { id: string; path: string; text: string } {
  const { kind } = request;
  if (kind === "plan") throw new InvalidInput("A plan is written by `plan record`, which checks what it names and keeps earlier versions.");
  if (MADE_BY_COMMAND[kind])throw new InvalidInput(`A ${kind} record is made by \`${MADE_BY_COMMAND[kind]}\`, which copies or computes what it holds.`);
  // Not in MADE_BY_COMMAND: its `handled` field is edited, which `edit.ts` allows.
  if (kind === "review_comment") throw new InvalidInput("A review_comment record is made by `review import`, which takes a reviewer's comment file as untrusted input.");
  let parsed;
  try {
    parsed = parseJson(request.input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const record = parsed.value;
  if (!isObject(record)) throw new InvalidInput("The input must be one JSON object.");
  if (parsed.forbidden.some((f) => f.problem === "number_not_integer")) {
    throw new InvalidInput(`Writing it would change a value: ${PROBLEMS.number_not_integer}.`);
  }
  if (record.kind !== undefined && record.kind !== kind) throw new InvalidInput(`The input's kind is not ${kind}.`);
  const id = record.id ?? `${KINDS[kind]!.prefix}${request.token()}`;
  if (typeof id !== "string" || !isRecordId(kind, id)) {
    throw new InvalidInput(`The id must be ${KINDS[kind]!.prefix} followed by 8 to 40 lowercase letters or digits.`);
  }
  record.schema ??= RECORD_SCHEMA;
  record.kind = kind;
  record.id = id;
  if (record.created === undefined) {
    if (!request.actor) throw new ActorNeeded();
    record.created = { at: stampTime(request.now), by: { ...request.actor } };
  }
  if (kind === "place_location") {
    if (isObject(record.sensitivity)) record.sensitivity.decided ??= structuredClone(record.created);
    refuseRestrictedWrite(record);
    if (maybeRestricted(record) && record.legacy !== undefined) {
      throw new InvalidInput("A restricted location is added without `legacy`, which keeps native values as they were and could hold the position.");
    }
  }
  if (kind === "citation" && record.passage !== undefined) {
    if (!request.corpus) throw new InvalidInput("A citation made from a passage needs the project to copy from.");
    citationFromPassage(request.corpus, record, request.texts);
  }
  if (kind === "source") {
    record.admission ??= "candidate";
    if (record.admission !== "candidate") {
      throw new InvalidInput("A source is added as a candidate: leave `admission` out. Admitting or rejecting it is the author's decision, which `source admit` or `source reject` records, with its history.");
    }
  }
  if (kind === "source" || kind === "citation") record.intake ??= "parsed";
  if (kind === "authorship_mark") {
    record.marked ??= structuredClone(record.created);
    if (typeof record.text === "string") record.text_sha256 ??= sha256(normalizeSentence(record.text));
  }
  const sentence = record.sentence;
  if (kind === "citation" && isObject(sentence) && typeof sentence.text === "string" && sentence.sha256 === undefined) {
    sentence.text = normalizeSentence(sentence.text);
    sentence.sha256 = sha256(sentence.text as string);
  }
  if (carriesReview(kind)) reviewMark(record, request);
  return { id, path: recordPath(kind, id), text: canonical(record) };
}

/** The most entries a refused list names, so that one repeated mistake does not bury the message. */
const REFUSALS_SHOWN = 20;

export interface NewRecords extends Omit<NewRecord, "input" | "texts"> {
  /** A JSON array of the objects `prepareRecord` takes. */
  entries: unknown[];
}

/**
 * Makes the records a list gives, from one reading of the project, so that
 * adding thousands does not read it thousands of times. All or none: where any
 * entry is refused, every refusal is said and no record is made.
 */
export function prepareRecords(request: NewRecords): { id: string; path: string; text: string }[] {
  const { entries, corpus, ...each } = request;
  if (entries.length === 0) throw new InvalidInput("The list holds no record.");
  const texts = corpus ? new SourceTexts(corpus) : undefined;
  const held = new Set(corpus?.records.map((f) => f.path));
  const made: { id: string; path: string; text: string }[] = [];
  const refused: string[] = [];
  entries.forEach((entry, i) => {
    try {
      const one = prepareRecord({ ...each, input: JSON.stringify(entry), ...(corpus ? { corpus } : {}), ...(texts ? { texts } : {}) });
      if (held.has(one.path)) throw new InvalidInput(`${one.path} already exists, or an earlier entry has its id; record add does not overwrite.`);
      held.add(one.path);
      made.push(one);
    } catch (error) {
      if (!(error instanceof InvalidInput)) throw error;
      refused.push(`entry ${i + 1}: ${error.message.replace(/ Nothing was written\.$/, "")}`);
    }
  });
  if (refused.length > 0) {
    const more = refused.length - REFUSALS_SHOWN;
    throw new InvalidInput([`${refused.length} of ${entries.length} entries cannot be added, so none was.`,
      ...refused.slice(0, REFUSALS_SHOWN), ...(more > 0 ? [`and ${more} more.`] : [])].join("\n"));
  }
  return made;
}

/** The entries of an input that is a JSON array, or nothing where it is not one. */
export function recordList(input: string): unknown[] | undefined {
  if (!input.trimStart().startsWith("[")) return undefined;
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  if (parsed.forbidden.some((f) => f.problem === "number_not_integer")) {
    throw new InvalidInput(`Writing it would change a value: ${PROBLEMS.number_not_integer}.`);
  }
  return Array.isArray(parsed.value) ? parsed.value : undefined;
}

/** Whether a stamp names a person, spelled exactly. */
const byPerson = (stamp: unknown): boolean => isObject(stamp) && isObject(stamp.by) && stamp.by.kind === "person";

/**
 * A new record starts unreviewed. It is written as reviewed only when `--actor`
 * is a person, since a review mark records what a person said. The input's own
 * stamps do not stand in for that, and none of them may name anything else.
 */
function reviewMark(record: JsonObject, request: NewRecord): void {
  record.review ??= { state: "unreviewed" };
  const review = record.review;
  if (!isObject(review) || review.state !== "reviewed") return;
  const { actor } = request;
  if (actor?.kind !== "person" || !byPerson(record.created) || (review.decided !== undefined && !byPerson(review.decided))) {
    throw new InvalidInput("A record is added as reviewed only with --actor person:<name>, and only when `created` and any `review.decided` name a person: a model or software actor cannot mark a record reviewed. Leave `review` out to add it unreviewed.");
  }
  review.content_sha256 ??= itemOf({ data: record } as unknown as LoadedFile)!.content_sha256;
  review.decided ??= { at: stampTime(request.now), by: { ...actor } };
}

/** Files that `fmt` would rewrite. A rewrite never changes a value. */
export function formatPlan(corpus: Corpus, wanted: Set<string>): { path: string; text: string }[] {
  const parts = corpus.partFiles.flatMap((file) => {
    if (!wanted.has(file.path) || file.state !== "ok" || !file.formattable || !file.bytes) return [];
    // Layout only: the front matter's form, line endings, and blank lines at block and file edges.
    const before = new TextDecoder("utf-8", { ignoreBOM: true }).decode(file.bytes);
    const split = splitFrontMatter(before);
    if ("problem" in split) return [];
    const text = serializePart(split.front, parseBlocks(split.body).blocks);
    return text === before ? [] : [{ path: file.path, text }];
  });
  return parts.concat([corpus.settings, ...corpus.records].flatMap((file) => {
    if (!wanted.has(file.path) || file.state !== "ok" || !file.formattable || !file.data) return [];
    const before = new TextDecoder("utf-8", { ignoreBOM: true }).decode(file.bytes);
    const split = file.path.startsWith("sources/") ? splitFrontMatter(before) : undefined;
    const text = split && !("problem" in split) ? serializeManifest(file.data, split.body) : canonical(file.data);
    return before === text ? [] : [{ path: file.path, text }];
  }));
}

export const fileOf = (result: Result): string => result.evidence.find((e) => e.name === "file")?.value ?? result.subject;

/** record.valid results for the chosen project files. */
export function validateFiles(corpus: Corpus, wanted: Set<string>): Result[] {
  return recordResults(corpus).filter((r) => wanted.has(fileOf(r)));
}
