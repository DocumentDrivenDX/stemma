// `suggestion record` (FR-82; SD-015 BR-1539; CONTRACT-002 B10): the constructs
// and research method a model suggests for a taken-over chapter, each with the
// passages it was suggested from. A suggestion is the model's proposal. Its
// records name the model, start unreviewed, and take effect at once; the author
// revises or retires them when they choose. The passages are copied from the
// chapter, never taken from the input: finding the model's words there shows
// that the chapter says them, not that they support the suggestion.
import {
  canonical, type Corpus, idOf, isObject, isRetired, type JsonObject, KINDS, type LoadedFile, normalizeSentence, RECORD_SCHEMA, recordPath,
} from "@stemma/records";
import type { Chapter, Sentence } from "@stemma/manuscript";
import { assertValid, type FileWrite } from "./capture.ts";
import { manuscriptOf } from "./checks/cited.ts";
import { activeRecords } from "./corpus-index.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";
import { inputObject, statedText } from "./project-start.ts";

const SHAPE = 'The input is {"constructs"?: [{"label": "…", "definition"?: "…", "passages": [{"chapter": "<chapter id>", "text": "<words of the chapter>"}]}], "method"?: {"statement": "…", "applies_to"?: "…", "passages": [...]}}, with at least one of the two.';

interface Asked { chapter: string; text: string }

export interface SuggestedPassage { chapter: string; document_position: string; text: string }

export interface PassageMiss { chapter: string; text: string; why: string }

export type NotRecorded = "no_passage_found" | "label_in_register" | "label_retired" | "method_recorded" | "method_retired";

export interface Suggestion {
  kind: "construct" | "method";
  /** The construct's label, or the method's statement, as the input gives it. */
  name: string;
  state: "recorded" | "not_recorded";
  record?: string;
  why?: NotRecorded;
  /** The record already there that it was not recorded beside. */
  held?: string;
  /** What was copied from the chapter into the record. */
  passages: SuggestedPassage[];
  passages_not_found: PassageMiss[];
}

export interface SuggestionPlan { files: FileWrite[]; suggestions: Suggestion[] }

export interface SuggestionRequest { corpus: Corpus; input: string; actor: Actor; now: Date; token: () => string }

function onlyFields(value: unknown, allowed: string[]): JsonObject {
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw new InvalidInput(SHAPE);
  return value;
}

function askedPassages(value: unknown): Asked[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidInput(SHAPE);
  return value.map((entry) => {
    const passage = onlyFields(entry, ["chapter", "text"]);
    return { chapter: statedText(passage.chapter, "A passage's chapter"), text: statedText(passage.text, "A passage's text") };
  });
}

/** The takeover batch that made a chapter, where takeover did. */
export function takeoverOf(corpus: Corpus, chapter: LoadedFile | undefined): string | undefined {
  const created = chapter?.data?.kind === "chapter" && !isRetired(chapter.data) ? chapter.data.created : undefined;
  const batch = isObject(created) && typeof created.import === "string" ? created.import : undefined;
  return batch !== undefined && corpus.byId.get(batch)?.data?.kind === "import_batch" ? batch : undefined;
}

/**
 * The sentence or neighboring sentences of one block that hold the words, whole.
 * Words that stand in several places name none of them.
 */
function locate(chapter: Chapter, words: string): { first: Sentence; text: string } | { why: string } {
  const blocks = new Map<number, Sentence[]>();
  for (const sentence of chapter.sentences) {
    if (!blocks.has(sentence.block)) blocks.set(sentence.block, []);
    blocks.get(sentence.block)!.push(sentence);
  }
  const found: { first: Sentence; text: string }[] = [];
  for (const sentences of blocks.values()) {
    const joined = sentences.map((s) => s.text).join(" ");
    const starts: number[] = [];
    sentences.reduce((at, s) => (starts.push(at), at + s.text.length + 1), 0);
    for (let at = joined.indexOf(words); at >= 0; at = joined.indexOf(words, at + 1)) {
      const first = starts.findLastIndex((start) => start <= at);
      const last = starts.findLastIndex((start) => start < at + words.length);
      const span = { first: sentences[first]!, text: sentences.slice(first, last + 1).map((s) => s.text).join(" ") };
      if (!found.some((f) => f.first === span.first && f.text === span.text)) found.push(span);
    }
  }
  if (found.length === 1) return found[0]!;
  return {
    why: found.length === 0
      ? "these words are not in the chapter's text as read, which leaves out citations and markup"
      : `these words stand in ${found.length} places, so give more of the sentence`,
  };
}

const folded = (label: string): string => normalizeSentence(label).toLowerCase();
const labelOf = (data: JsonObject): string => (isObject(data.label) && typeof data.label.value === "string" ? data.label.value : "");

export function planSuggestions(request: SuggestionRequest): SuggestionPlan {
  const { corpus, actor, token } = request;
  if (actor.kind !== "model") {
    throw new InvalidInput(`A suggestion is a model's proposal, so --actor is model:<name>; it is never recorded as a ${actor.kind}'s. What the author states is recorded with \`setup\` or \`record add\`.`);
  }
  const value = onlyFields(inputObject(request.input, SHAPE), ["constructs", "method"]);
  const constructs = value.constructs ?? [];
  if (!Array.isArray(constructs) || (constructs.length === 0 && value.method === undefined)) throw new InvalidInput(SHAPE);
  const chapters = activeRecords(corpus, "chapter").filter((c) => takeoverOf(corpus, c) !== undefined);
  if (chapters.length === 0) {
    throw new InvalidInput("No chapter in this project was taken over, and a suggestion rests on a taken-over chapter's passages. For a new project, record what the author states with `setup`.");
  }
  const read = new Map(manuscriptOf(corpus).chapters.map((c) => [c.path, c]));
  const plan: SuggestionPlan = { files: [], suggestions: [] };
  const created = { at: stampTime(request.now), by: { ...actor } };

  const find = (asked: Asked[]) => {
    const found: (SuggestedPassage & { import: string })[] = [];
    const missed: PassageMiss[] = [];
    for (const { chapter, text } of asked) {
      const batch = takeoverOf(corpus, corpus.byId.get(chapter));
      const path = `manuscript/${chapter}.md`;
      const file = read.get(path);
      const located = batch === undefined ? { why: "it is not a chapter that takeover made" }
        : !file ? { why: "its chapter file is missing or cannot be read" } : locate(file, normalizeSentence(text));
      if ("why" in located) missed.push({ chapter, text, why: located.why });
      else {
        const passage = { chapter, import: batch!, document_position: `${path}, line ${located.first.line}`, text: located.text };
        if (!found.some((f) => f.document_position === passage.document_position && f.text === passage.text)) found.push(passage);
      }
    }
    return { found, missed };
  };

  const add = (kind: "construct" | "method", name: string, asked: Asked[], held: { why: NotRecorded; record: string } | undefined, fields: JsonObject): void => {
    const { found, missed } = find(asked);
    const passages = found.map(({ import: _import, ...shown }) => shown);
    const base = { kind, name, passages, passages_not_found: missed };
    // With no passage of the chapter behind it, a suggestion is not shown at all (US-106).
    const why = held ?? (found.length === 0 ? { why: "no_passage_found" as const, record: undefined } : undefined);
    if (why) {
      plan.suggestions.push({ ...base, state: "not_recorded", why: why.why, ...(why.record === undefined ? {} : { held: why.record }) });
      return;
    }
    const id = `${KINDS[kind]!.prefix}${token()}`;
    const text = canonical({
      schema: RECORD_SCHEMA, id, kind, created, ...fields,
      ...(kind === "construct" ? { chapters: [...new Set(found.map((f) => f.chapter))] } : {}),
      origins: found.map((f) => ({ import: f.import, document_position: f.document_position, text: f.text })),
      review: { state: "unreviewed" },
    });
    assertValid(kind === "construct" ? "Construct" : "Method", kind, text);
    plan.files.push({ path: recordPath(kind, id), text });
    plan.suggestions.push({ ...base, state: "recorded", record: id });
  };

  // Every record of a kind, retired ones too: what the author dropped is not brought back.
  const every = (kind: string) => corpus.records.filter((f) => f.state === "ok" && f.data?.kind === kind && idOf(f) !== undefined);
  const heldAs = (files: LoadedFile[], inEffect: NotRecorded, dropped: NotRecorded) => {
    const live = files.find((f) => !isRetired(f.data!));
    const one = live ?? files[0];
    return one ? { why: live ? inEffect : dropped, record: idOf(one)! } : undefined;
  };

  const labels = new Set<string>();
  for (const entry of constructs) {
    // Whose a concept is, who it is from and from which work are not the model's to record: a check would read them.
    if (isObject(entry) && entry.ownership !== undefined) {
      throw new InvalidInput("Whether a construct is the author's own or borrowed, the author says: leave `ownership` out. The suggestion is saved without it, and `construct.complete` reports it as incomplete until the author states it with `record edit`.");
    }
    const given = onlyFields(entry, ["label", "definition", "passages"]);
    const label = statedText(given.label, "A construct's label");
    if (labels.has(folded(label))) throw new InvalidInput("Two suggested constructs have the same label.");
    labels.add(folded(label));
    const definition = given.definition === undefined ? undefined : statedText(given.definition, "A construct's definition");
    refuseUnsafe([label, definition], `Suggested construct ${labels.size}`);
    add("construct", label, askedPassages(given.passages), heldAs(every("construct").filter((f) => folded(labelOf(f.data!)) === folded(label)), "label_in_register", "label_retired"),
      { label: { value: label }, ...(definition === undefined ? {} : { definition }) });
  }
  if (value.method !== undefined) {
    const given = onlyFields(value.method, ["statement", "applies_to", "passages"]);
    const statement = statedText(given.statement, "A method's statement");
    const appliesTo = given.applies_to === undefined ? undefined : statedText(given.applies_to, "applies_to");
    refuseUnsafe([statement, appliesTo], "The suggested method");
    // A method already in effect, the author's or an earlier suggestion, is not joined by a second one.
    const methods = every("method").filter((f) => !isRetired(f.data!) || folded(String(f.data!.statement)) === folded(statement));
    add("method", statement, askedPassages(given.passages), heldAs(methods, "method_recorded", "method_retired"),
      { statement, ...(appliesTo === undefined ? {} : { applies_to: appliesTo }) });
  }
  return plan;
}
