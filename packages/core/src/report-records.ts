// `report record` (CONTRACT-002 B11; FR-105): the records behind a report, made
// in one run from one file of notes, claims, attestations, citations, and the
// report's sentences with the passages each cites. Each entry is made as `record
// add` makes a record, then checked against the record rules beside everything
// else the run writes. An entry that cannot be made, or breaks a rule, is not
// written and is said, with why, as is every entry that rests on it. Quotations
// and places are copied from passage records. Nothing the file leaves out is
// filled in with a guess: no confidence, reason, stance, role, or link.
import {
  type Corpus, isObject, isRetired, type JsonObject, JsonUnreadable, KINDS, loadCorpus, parseJson, type ProjectContent,
} from "@stemma/records";
import { SourceTexts } from "./matching/texts.ts";
import { type Actor, fileOf, InvalidInput, prepareRecord, validateFiles } from "./operations.ts";
import { copiedFrom } from "./passages.ts";
import type { Result } from "./report.ts";

/** The lists a file may hold, in the order they are made. */
export const REPORT_LISTS = { notes: "note", claims: "claim", attestations: "attestation", citations: "citation" } as const;
const SENTENCES = "sentences";

/** What the run fills in itself, or copies, so that no entry gives it. */
const FILLED: Record<string, string> = {
  id: "the run makes each ID; give a `ref` to name an entry from another one",
  schema: "the run fills it", kind: "the list an entry is in says its kind", created: "the run records --actor and the time",
  changed: "a new record has none", retired: "a new record is in effect",
  review: "each record is written unreviewed; a person marks it with `reviewed` when they choose",
  legacy: "only an import writes it",
};
const COPIED = "it is copied from the passage by script and never typed";

export interface ReportRecords {
  files: { path: string; text: string }[];
  written: { entry: string; ref?: string; kind: string; id: string; path: string }[];
  not_written: { entry: string; ref?: string; why: string }[];
}

interface Entry {
  /** Where it is in the file, such as `claims[1]`. */
  entry: string;
  ref?: string;
  kind: string;
  id: string;
  fields: JsonObject;
  /** The entries of this file it names, by their place in the file. */
  needs: Entry[];
  /** For a citation of a report sentence: the sentence's citations, itself among them. */
  together?: Entry[];
  made?: { path: string; text: string };
  why?: string;
}

const list = (value: unknown, name: string): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidInput(`"${name}" in the file is not a list.`);
  return value;
};

/** The file's entries, each with an ID, and the ones that cannot be read as entries with why. */
function read(input: string, token: () => string): Entry[] {
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const file = parsed.value;
  const names = [...Object.keys(REPORT_LISTS), SENTENCES];
  if (!isObject(file)) throw new InvalidInput(`The input is one JSON object with any of the lists ${names.join(", ")}.`);
  const unknown = Object.keys(file).filter((name) => !names.includes(name));
  if (unknown.length > 0) throw new InvalidInput(`The file holds ${unknown.map((n) => JSON.stringify(n)).join(", ")}, which is not read. It holds any of the lists ${names.join(", ")}.`);
  if (parsed.forbidden.some((f) => f.problem === "number_not_integer")) throw new InvalidInput("The file holds a number that is not an integer, which a record cannot hold unchanged.");

  const entries: Entry[] = [];
  const add = (entry: string, kind: string, value: unknown, more: { ref?: unknown; why?: string } = {}) => {
    const fields = isObject(value as JsonObject) ? { ...(value as JsonObject) } : {};
    const ref = more.ref ?? fields.ref;
    delete fields.ref;
    const why = more.why ?? (!isObject(value as JsonObject) ? "it is not a JSON object"
      : ref !== undefined && (typeof ref !== "string" || ref === "" || Object.values(KINDS).some((k) => ref.startsWith(k.prefix)))
        ? "its `ref` is not a name of its own: a `ref` is text that does not begin as a record ID does" : undefined);
    entries.push({ entry, kind, id: `${KINDS[kind]!.prefix}${token()}`, fields, needs: [], ...(typeof ref === "string" ? { ref } : {}), ...(why === undefined ? {} : { why }) });
  };
  for (const [name, kind] of Object.entries(REPORT_LISTS)) {
    list(file[name], name).forEach((value, i) => add(`${name}[${i}]`, kind, value));
  }
  list(file[SENTENCES], SENTENCES).forEach((value, i) => {
    const at = `${SENTENCES}[${i}]`;
    const sentence = isObject(value as JsonObject) ? value as JsonObject : undefined;
    const extra = sentence ? Object.keys(sentence).filter((n) => !["text", "cites", "claims", "chapter", "document"].includes(n)) : [];
    const cites = sentence && Array.isArray(sentence.cites) ? sentence.cites : [];
    const why = !sentence ? "it is not a JSON object"
      : extra.length > 0 ? `a sentence takes \`text\`, \`cites\`, \`claims\`, and \`chapter\` or \`document\`, and not ${extra.join(", ")}`
        : sentence.chapter !== undefined && sentence.document !== undefined
          ? "a sentence is in a chapter or in a document outside the manuscript, so it takes `chapter` or `document`, not both"
        : typeof sentence.text !== "string" || sentence.text.trim() === "" ? "it has no `text`"
          : cites.length === 0 ? "it cites no passage, so there is no citation to make, and none is made up" : undefined;
    if (why !== undefined) return add(at, "citation", {}, { why });
    const first = entries.length;
    cites.forEach((cite, n) => {
      const given = typeof cite === "string" ? { passage: cite } : isObject(cite as JsonObject) ? cite as JsonObject : undefined;
      const bad = !given || typeof given.passage !== "string" || Object.keys(given).some((k) => !["passage", "key", "source"].includes(k))
        ? "a cited passage is its ID, or an object with `passage` and, to name the work cited, `key` or `source`" : undefined;
      add(`${at}.cites[${n}]`, "citation", {
        ...given, sentence: { text: sentence!.text! },
        ...(sentence!.claims === undefined ? {} : { claims: sentence!.claims }), ...(sentence!.chapter === undefined ? {} : { chapter: sentence!.chapter }),
        ...(sentence!.document === undefined ? {} : { document: sentence!.document }),
      }, bad === undefined ? {} : { why: bad });
    });
    const together = entries.slice(first);
    for (const one of together) one.together = together;
  });
  return entries;
}

/** Puts the new record's ID wherever an entry names another entry by its `ref`. */
function link(entries: Entry[]): void {
  const refs = new Map<string, Entry[]>();
  for (const one of entries) if (one.ref !== undefined) refs.set(one.ref, [...refs.get(one.ref) ?? [], one]);
  for (const shared of refs.values()) {
    if (shared.length > 1) for (const one of shared) one.why ??= `the \`ref\` ${JSON.stringify(one.ref)} is given to ${shared.length} entries (${shared.map((s) => s.entry).join(", ")}), so what names it cannot be told`;
  }
  for (const one of entries) {
    const resolve = (value: unknown): unknown => {
      const named = typeof value === "string" ? refs.get(value) : undefined;
      if (!named) return value;
      one.needs.push(...named);
      return named[0]!.id;
    };
    // Only the fields of these kinds that name a record the same run can make.
    const fields = one.kind === "attestation" ? ["claim", "evidence"] : one.kind === "citation" ? ["claims"] : [];
    for (const name of fields) {
      const value = one.fields[name];
      if (value !== undefined) one.fields[name] = (Array.isArray(value) ? value.map(resolve) : resolve(value)) as JsonObject[string];
    }
  }
}

/** A note's words and place, where a script can copy them from its passage. */
function noteFields(corpus: Corpus, texts: SourceTexts, fields: JsonObject): void {
  const extract = fields.type === "extract";
  if (extract && fields.body !== undefined) throw new InvalidInput(`An extract's \`body\` is the source's words: ${COPIED}. Leave it out.`);
  const named = Array.isArray(fields.passages) ? fields.passages : [];
  if (extract && named.length !== 1) throw new InvalidInput("An extract names one passage, whose words it copies. Give each passage its own extract.");
  if (named.length !== 1 || (fields.type !== "extract" && fields.type !== "paraphrase")) return;
  const passage = corpus.byId.get(String(named[0]))?.data;
  if (passage?.kind !== "passage" || isRetired(passage)) throw new InvalidInput(`No passage record in effect has the ID ${String(named[0])}.`);
  const copied = copiedFrom(texts, passage);
  if (extract) fields.body = copied.quotation;
  fields.locator = copied.locator;
  fields.source ??= passage.source!;
  if (fields.source !== passage.source) throw new InvalidInput(`Its \`source\` is not the source of its passage, which is ${String(passage.source)}.`);
}

/** Makes one entry's record, or says why not. */
function make(corpus: Corpus, texts: SourceTexts, one: Entry, actor: Actor, now: Date): void {
  const fields = structuredClone(one.fields);
  for (const name of Object.keys(fields)) if (Object.hasOwn(FILLED, name)) throw new InvalidInput(`An entry does not give \`${name}\`: ${FILLED[name]}.`);
  for (const name of ["quotation", "locator"]) if (fields[name] !== undefined) throw new InvalidInput(`An entry does not give \`${name}\`: ${COPIED}. Name the passage instead.`);
  const sentence = fields.sentence;
  if (isObject(sentence) && sentence.sha256 !== undefined) throw new InvalidInput("An entry does not give a sentence's digest: the run computes it.");
  if (one.kind === "note") noteFields(corpus, texts, fields);
  // A citation that names a passage gets its quotation and place here, as `record add` copies them.
  const made = prepareRecord({ kind: one.kind, input: JSON.stringify({ ...fields, id: one.id }), corpus, texts, actor, now, token: () => "" });
  one.made = { path: made.path, text: made.text };
}

/** What a finding about a new record says is wrong with it, in the entry's own terms. */
function problemSaid(result: Result): string {
  const value = (name: string) => result.evidence.find((e) => e.name === name)?.value;
  const where = value("field")?.replace(/^\//, "");
  const target = value("points_at");
  return `${where ? `${where}: ` : ""}${value("problem") ?? result.reason_code ?? "it breaks a record rule"}${target ? ` (${target})` : ""}`;
}

export interface ReportRecordsRequest {
  content: ProjectContent;
  input: string;
  actor: Actor;
  now: Date;
  token: () => string;
}

export function planReportRecords(request: ReportRecordsRequest): ReportRecords {
  const { content, actor, now } = request;
  const entries = read(request.input, request.token);
  if (entries.length === 0) throw new InvalidInput("The file holds no entry.");
  link(entries);
  const corpus = loadCorpus(content);
  const texts = new SourceTexts(corpus);
  for (const one of entries) {
    if (one.why !== undefined) continue;
    try {
      make(corpus, texts, one, actor, now);
    } catch (error) {
      if (!(error instanceof InvalidInput)) throw error;
      one.why = error.message;
    }
  }
  const spread = () => {
    for (let changed = true; changed;) {
      changed = false;
      for (const one of entries) {
        const lost = one.why === undefined ? one.needs.find((needed) => needed.why !== undefined) : undefined;
        if (!lost) continue;
        one.why = `it names ${lost.entry}${lost.ref === undefined ? "" : ` (${lost.ref})`}, which was not written; it is not written without that link`;
        changed = true;
      }
      // A sentence written with some of its citations would read as resting on those alone.
      for (const one of entries) {
        const lost = one.why === undefined ? one.together?.find((other) => other.why !== undefined) : undefined;
        if (!lost) continue;
        one.why = `${lost.entry}, a citation of the same sentence, was not written; a sentence's citations are written together or not at all`;
        changed = true;
      }
    }
  };
  // The record rules are asked of the project as it would be. Leaving one record out can break another that
  // names it, so the rest are asked again until nothing more is left out.
  for (;;) {
    spread();
    const kept = entries.filter((one) => one.why === undefined);
    if (kept.length === 0) break;
    const encoder = new TextEncoder();
    const would = loadCorpus({ ...content, records: [...content.records, ...kept.map((one) => ({ path: one.made!.path, bytes: encoder.encode(one.made!.text) }))] });
    const byPath = new Map(kept.map((one) => [one.made!.path, one]));
    const problems = new Map<Entry, string[]>();
    for (const found of validateFiles(would, new Set(byPath.keys()))) {
      const one = found.open ? byPath.get(fileOf(found)) : undefined;
      if (one) problems.set(one, [...problems.get(one) ?? [], problemSaid(found)]);
    }
    if (problems.size === 0) break;
    for (const [one, said] of problems) one.why = [...new Set(said)].join("; ");
  }
  const said = (one: Entry) => ({ entry: one.entry, ...(one.ref === undefined ? {} : { ref: one.ref }) });
  const kept = entries.filter((one) => one.why === undefined);
  return {
    files: kept.map((one) => one.made!),
    written: kept.map((one) => ({ ...said(one), kind: one.kind, id: one.id, path: one.made!.path })),
    not_written: entries.filter((one) => one.why !== undefined).map((one) => ({ ...said(one), why: one.why! })),
  };
}
