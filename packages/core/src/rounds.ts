// Resolution rounds (CONTRACT-002 B, "Rounds"; SD-015 BR-1514 to BR-1518,
// BR-1525 and BR-1526). A choice is the author's: this applies the one named,
// to the records and the Stemma copy, rechecks the result as one graph, and
// returns every file to write together. It chooses nothing, picks no
// candidate, and writes no original. Nothing here is required before other work.
import { type Chapter, type CitationItem, LOCATOR_TERMS } from "@stemma/manuscript";
import {
  canonical, citationKeys, type Corpus, idOf, isObject, isRetired, type JsonObject, KINDS, loadCorpus, type LoadedFile,
  type ProjectContent, RECORD_SCHEMA, recordPath, sha256, type SourceFile,
} from "@stemma/records";
import type { FileWrite } from "./capture.ts";
import { active, currentSource, hasManuscript, listedSources, sourcesByKey } from "./checks/bibliography.ts";
import { cited, manuscriptOf } from "./checks/cited.ts";
import { manuscriptFileResults } from "./checks/manuscript-files.ts";
import { openTakeover } from "./intake-groups.ts";
import { type Actor, InvalidInput, stampTime, validateFiles } from "./operations.ts";
import type { Result } from "./report.ts";
import { planRetire } from "./retire.ts";
import { occurrenceIn, readOne, restored, typedPlaces, withItem, withoutItem } from "./rounds-text.ts";

export const ROUND_ACTIONS = ["remove", "repoint", "replace", "bind", "close", "restore_text"] as const;
export type RoundAction = (typeof ROUND_ACTIONS)[number];

export interface ChoiceRequest {
  action: RoundAction;
  citation?: string;
  item?: string;
  /** A finding's key, as `rounds status` and `check` give it: it names the citation or listed source the choice is about. */
  finding?: string;
  /** A source's ID or citation key. */
  source?: string;
  /** `<term>=<value>`, such as `page=41`, or `none`. */
  locator?: string;
  prefix?: string;
  suffix?: string;
  /** Which of several places holding the same typed words, from 1 in reading order. */
  occurrence?: number;
  repeats?: boolean;
  actor: Actor;
  now: Date;
  token: () => string;
}

export interface Recheck { finding_key: string; check: string; outcome: Result["outcome"] }

/** One saved choice. */
export interface ChoiceMade {
  id: string;
  action: RoundAction;
  citation?: string;
  item?: string;
  finding_key?: string;
  previous_source?: string;
  new_source?: string;
  claims: string[];
  recheck: Recheck[];
}

export interface ChoicePlan {
  choices: ChoiceMade[];
  /** Every file to write, together. */
  files: FileWrite[];
  /** The bytes each file that exists held when the plan was made. */
  replacing: Map<string, Uint8Array>;
  /** The lines of the Stemma copy that differ, before and after. */
  copy: { path: string; before: string[]; after: string[] }[];
  /** Citations whose marker now names another source. */
  moved: string[];
  /** Records retired by this choice. */
  retired: string[];
  /** The results of the recheck, in full, for the text report. */
  results: Result[];
  /** Claims a removal has left with no citation, whichever choice removed it. */
  left_uncited: string[];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const text = (data: JsonObject, name: string): string | undefined => (typeof data[name] === "string" ? data[name] : undefined);

/** The project with the files this choice has planned so far laid over it. */
class Draft {
  private readonly planned = new Map<string, string>();
  private held: Corpus | undefined;
  constructor(private readonly content: ProjectContent) {}

  get corpus(): Corpus {
    if (this.held) return this.held;
    const laid = new Map([...this.planned].map(([path, value]): [string, SourceFile] => [path, { path, bytes: new TextEncoder().encode(value) }]));
    const over = (list: SourceFile[], root: string) => [...list.filter((f) => !laid.has(f.path)), ...[...laid.values()].filter((f) => f.path.startsWith(root))];
    return (this.held = loadCorpus({
      ...this.content, settings: laid.get("stemma.json") ?? this.content.settings,
      records: over(this.content.records, "records/"), manuscript: over(this.content.manuscript, "manuscript/"),
    }));
  }

  private original(path: string): Uint8Array | undefined {
    if (path === "stemma.json") return this.content.settings.bytes;
    return [...this.content.records, ...this.content.manuscript].find((f) => f.path === path)?.bytes;
  }

  put(path: string, value: string): void {
    this.planned.set(path, value);
    this.held = undefined;
  }

  record(record: JsonObject): void {
    this.put(recordPath(String(record.kind), String(record.id)), canonical(record));
  }

  /** A chapter file's text as it now stands. */
  chapterText(path: string): string {
    const planned = this.planned.get(path);
    if (planned !== undefined) return planned;
    const bytes = this.original(path);
    if (!bytes) throw new InvalidInput(`${path} cannot be read, so nothing was written.`);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }

  get files(): FileWrite[] {
    return [...this.planned].map(([path, value]) => ({ path, text: value }));
  }

  get replacing(): Map<string, Uint8Array> {
    return new Map([...this.planned.keys()].flatMap((path) => {
      const bytes = this.original(path);
      return bytes ? [[path, bytes] as const] : [];
    }));
  }

  /** The lines of each changed chapter file that differ. */
  get copy(): ChoicePlan["copy"] {
    return [...this.planned].filter(([path]) => path.startsWith("manuscript/")).map(([path, after]) => {
      const before = new TextDecoder().decode(this.original(path));
      const [a, b] = [before.split("\n"), after.split("\n")];
      let from = 0;
      while (from < Math.min(a.length, b.length) && a[from] === b[from]) from++;
      let tail = 0;
      while (tail < Math.min(a.length, b.length) - from && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
      return { path, before: a.slice(from, a.length - tail), after: b.slice(from, b.length - tail) };
    });
  }
}

interface Step {
  draft: Draft;
  request: ChoiceRequest;
  choices: ChoiceMade[];
  moved: Set<string>;
  retired: Set<string>;
  /** Sentences the edits touched, so that findings bound to them are rechecked. */
  sentences: Set<string>;
}

// ---------- looking things up ----------

/** A source in effect, by its ID or a citation key that only it holds. */
function sourceNamed(corpus: Corpus, named: string): LoadedFile {
  const byId = corpus.byId.get(named);
  if (byId?.data?.kind === "source") {
    if (isRetired(byId.data)) throw new InvalidInput(`${named} is retired.`);
    return byId;
  }
  const held = sourcesByKey(corpus).get(named) ?? [];
  if (held.length !== 1) {
    throw new InvalidInput(held.length === 0 ? `No source in effect has the ID or citation key ${named}. Add it first (\`record add source\`, or \`source capture\`).`
      : `More than one source holds the key ${named}. Name the source by its ID.`);
  }
  return held[0]!;
}

/** The key a marker writes for a source. */
function keyOf(source: LoadedFile): string {
  const key = source.data!.citation_key;
  if (typeof key !== "string") throw new InvalidInput(`${idOf(source)} has no citation key, so no marker can name it. Give it one with \`key rename\`.`);
  return key;
}

/** The one source a marker's key names. */
function sourceOfKey(corpus: Corpus, key: string): string | undefined {
  const held = sourcesByKey(corpus).get(key) ?? [];
  return held.length === 1 ? idOf(held[0]!) : undefined;
}

function chapterHolding(corpus: Corpus, citation: string): Chapter | undefined {
  return manuscriptOf(corpus).chapters.find((c) => c.citations.some((x) => x.id === citation));
}

/** The claims of the claim spans around a citation, those in effect. */
function claimsAround(corpus: Corpus, chapter: Chapter, citation: string): string[] {
  const live = new Set(active(corpus, "claim").map(idOf));
  return [...new Set(chapter.claims.filter((span) => span.citations.some((c) => c.id === citation)).flatMap((s) => s.ids))].filter((id) => live.has(id));
}

function citationRecord(corpus: Corpus, id: string): LoadedFile {
  const file = corpus.byId.get(id);
  if (file?.data?.kind !== "citation") throw new InvalidInput(`No citation record has the ID ${id}.`);
  if (isRetired(file.data)) throw new InvalidInput(`${id} is retired, so no choice applies to it. Its record keeps what was found.`);
  return file;
}

const settled = (corpus: Corpus): Set<unknown> => new Set(active(corpus, "round_choice").map((c) => c.data!.item));

function openItem(corpus: Corpus, id: string): LoadedFile {
  const file = corpus.byId.get(id);
  if (file?.data?.kind !== "intake_item" || isRetired(file.data)) throw new InvalidInput(`No intake item in effect has the ID ${id}.`);
  if (settled(corpus).has(id)) throw new InvalidInput(`${id} was settled by an earlier choice.`);
  return file;
}

/** Open items that name a citation, which a choice on it settles. */
function itemsOn(corpus: Corpus, citation: string): string[] {
  const done = settled(corpus);
  return active(corpus, "intake_item").filter((i) => i.data!.citation === citation && !done.has(idOf(i))).map((i) => idOf(i)!);
}

function locatorOf(value: string): CitationItem["locator"] {
  if (value === "none") return undefined;
  const parts = /^([a-z-]+(?: [a-z-]+)*)=(.*\S.*)$/s.exec(value);
  if (!parts || !LOCATOR_TERMS.has(parts[1]!)) {
    throw new InvalidInput("--locator is <term>=<value> with a CSL locator term, such as page=41 or chapter=3, or `none`.");
  }
  return { label: parts[1]!, value: parts[2]! };
}

// ---------- saving ----------

/** Adds one choice on a citation or an item. Its recheck is filled once every step has been applied. */
function save(step: Step, made: Omit<ChoiceMade, "id" | "recheck" | "claims" | "action"> & { claims?: string[]; action?: RoundAction }): void {
  const finding = step.request.finding;
  const choice: ChoiceMade = {
    id: `${KINDS.round_choice!.prefix}${step.request.token()}`, action: step.request.action, claims: [], recheck: [],
    ...(finding !== undefined && step.choices.length === 0 ? { finding_key: finding } : {}), ...made,
  };
  step.choices.push(choice);
  // Drafted at once, so that a later step sees the item it settled.
  step.draft.record(choiceRecord(step, choice));
}

/** A choice on a citation, which also settles each open item that names it. */
function saveOnCitation(step: Step, open: string[], made: { citation: string; previous_source?: string; new_source?: string; claims: string[] }): void {
  const [first, ...others] = open;
  save(step, { ...made, ...(first === undefined ? {} : { item: first }) });
  for (const item of others) save(step, { ...made, item });
}

function retire(step: Step, id: string, reason: string, replacedBy?: string): void {
  const [made] = planRetire(step.draft.corpus, { ids: [id], reason, actor: step.request.actor, now: step.request.now, ...(replacedBy ? { replaced_by: replacedBy } : {}) });
  step.draft.put(made!.path, made!.text);
  step.retired.add(id);
}

/** Applies a change to one citation's marker, and notes the sentence it stands in. */
function editMarker(step: Step, chapter: Chapter, citation: string, change: (item: CitationItem) => CitationItem): void {
  const out = withItem(chapter.path, step.draft.chapterText(chapter.path), citation, change);
  step.sentences.add(chapter.sentences[chapter.citations.find((c) => c.id === citation)!.sentence]!.sha256);
  step.draft.put(chapter.path, out);
}

// ---------- actions on a citation ----------

function onCitation(step: Step, id: string): void {
  const { request, draft } = step;
  const { action } = request;
  const corpus = draft.corpus;
  const record = citationRecord(corpus, id);
  const chapter = chapterHolding(corpus, id);
  const open = itemsOn(corpus, id);
  if (!chapter) {
    if (action !== "remove") throw new InvalidInput(`No chapter file holds a marker with the ID ${id}, so there is nothing in the Stemma copy to change.`);
    const claims = strings(record.data!.claims).filter((c) => active(corpus, "claim").some((f) => idOf(f) === c));
    retire(step, id, "removed in a round; no chapter file held its marker");
    saveOnCitation(step, open, { citation: id, claims, ...(typeof record.data!.source === "string" ? { previous_source: record.data!.source } : {}) });
    return;
  }
  const citation = chapter.citations.find((c) => c.id === id)!;
  const previous = citation.key === "?" ? undefined : sourceOfKey(corpus, citation.key);
  const claims = claimsAround(corpus, chapter, id);
  const named = { citation: id, claims, ...(previous ? { previous_source: previous } : {}) };

  if (action === "remove") {
    step.sentences.add(chapter.sentences[citation.sentence]!.sha256);
    draft.put(chapter.path, withoutItem(chapter.path, draft.chapterText(chapter.path), id));
    retire(step, id, "removed in a round");
    saveOnCitation(step, open, named);
    return;
  }
  if (action === "restore_text") {
    const found = occurrenceIn(chapter, id)!;
    const records = found.cluster.map((c) => {
      if (c.id === undefined) throw new InvalidInput("The marker holds an item with no citation record, so the words it replaced are not all known. Edit the chapter file by hand.");
      return citationRecord(corpus, c.id);
    });
    const asFound = text(record.data!, "as_found");
    const position = record.data!.document_position;
    if (asFound === undefined) throw new InvalidInput(`${id} does not keep the text as found, so it cannot be put back.`);
    if (records.some((r) => r.data!.as_found !== asFound || r.data!.document_position !== position)) {
      throw new InvalidInput(`The marker with ${id} holds citations read from different stretches of text (${records.map(idOf).join(", ")}), so the words as typed cannot be put back by rule. Edit the chapter file by hand from each record's as_found, then \`retire\` those records.`);
    }
    step.sentences.add(chapter.sentences[citation.sentence]!.sha256);
    draft.put(chapter.path, restored(chapter.path, draft.chapterText(chapter.path), id, asFound));
    // The whole marker goes, so each of its citations is put back by this one choice, each with a record of it.
    for (const one of records.map((r) => idOf(r)!)) {
      const live = draft.corpus;
      const about = chapter.citations.find((c) => c.id === one)!;
      const was = about.key === "?" ? undefined : sourceOfKey(live, about.key);
      const items = itemsOn(live, one);
      retire(step, one, "not a citation; the text as found was put back in a round");
      saveOnCitation(step, items, { citation: one, claims: claimsAround(corpus, chapter, one), ...(was ? { previous_source: was } : {}) });
    }
    return;
  }

  // repoint and replace
  const target = request.source === undefined ? undefined : sourceNamed(corpus, request.source);
  if (action === "replace") {
    if (!target) throw new InvalidInput("replace needs --source <id or key>: the source you supply in place of the one cited.");
    if (!previous) throw new InvalidInput(`${id} names no one source now, so there is none to replace. Use repoint with --source.`);
    if (idOf(target) === previous) throw new InvalidInput(`${id} already cites ${previous}.`);
  } else if (!target && request.locator === undefined) throw new InvalidInput("repoint needs --source <id or key>, --locator <term>=<value>, or both.");
  else if (!target && !previous) throw new InvalidInput(`${id} names no one source now: give --source.`);
  const locator = request.locator === undefined ? citation.locator : locatorOf(request.locator);
  const key = target ? keyOf(target) : citation.key;
  if (key === citation.key && JSON.stringify(locator ?? null) === JSON.stringify(citation.locator ?? null)) {
    throw new InvalidInput("The citation already says that, so there is nothing to change.");
  }
  editMarker(step, chapter, id, (item) => {
    const next: CitationItem = { ...item, key };
    if (locator) next.locator = locator;
    else delete next.locator;
    return next;
  });
  if (key !== citation.key) step.moved.add(id);
  saveOnCitation(step, open, { ...named, new_source: target ? idOf(target)! : previous! });
}

// ---------- removing a listed source ----------

function listed(corpus: Corpus): string[] {
  return strings(corpus.settings.data?.bibliography_include);
}

function setListed(draft: Draft, list: string[]): void {
  draft.put("stemma.json", canonical({ ...draft.corpus.settings.data!, bibliography_include: list }));
}

function unlist(step: Step, named: string): void {
  const corpus = step.draft.corpus;
  const byKey = listedSources(corpus).filter((s) => idOf(s) === named || citationKeys(s.data!).includes(named));
  if (byKey.length !== 1) throw new InvalidInput(`${named} is not the ID or key of one source on bibliography_include.`);
  const source = idOf(byKey[0]!)!;
  setListed(step.draft, listed(corpus).filter((id) => id !== source));
  save(step, { previous_source: source });
}

// ---------- bind and close ----------

const LIST_REASONS = new Set(["list_entry", "list_entry_unread", "list_entry_several", "again_list_entry"]);

/** What `bind` can do with an item, or nothing where the item names no reference to bind. */
export function bindKind(item: JsonObject): "citation" | "list" | "bracket" | "typed" | undefined {
  const reason = String(item.reason);
  if (typeof item.citation === "string") return "citation";
  if (LIST_REASONS.has(reason)) return "list";
  if (item.category === "year_parenthesis") return reason === "kept_year" || reason === "kept_in_citation" ? undefined : "bracket";
  if (item.category !== "ambiguous_reference" || typeof item.as_found !== "string") return undefined;
  return reason.startsWith("note_") || reason.startsWith("again_") || (reason.startsWith("field_") && reason !== "field_data_differs") ? "typed" : undefined;
}

/** An author-date item takes a source the author names; any other takes one of its candidates (CONTRACT-002 B). */
const authorDate = (item: JsonObject): boolean => LIST_REASONS.has(String(item.reason)) || item.category === "year_parenthesis" || String(item.reason).startsWith("citation_");

const WORDS_OF_CITING = new Set(["p", "pp", "page", "pages", "and", "et", "al", "ibid", "ibidem", "n", "d"]);
const NOT_THE_WORK = new Set(["schema", "id", "kind", "created", "changed", "retired", "legacy", "changes", "review", "as_found", "citation_key", "key_aliases", "intake", "admission", "x"]);

const wordsIn = (value: string): string[] => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const valuesOf = (value: unknown): string[] => typeof value === "string" ? [value]
  : typeof value === "object" && value !== null ? Object.values(value).flatMap(valuesOf) : [];

/** The words of the typed text that the source's record and the marker do not account for (BR-1538). */
function unaccounted(typed: string, source: JsonObject, marker: CitationItem): string[] {
  const known = new Set([
    ...Object.entries(source).filter(([name]) => !NOT_THE_WORK.has(name)).flatMap(([, v]) => valuesOf(v)),
    marker.locator?.value ?? "", marker.prefix ?? "", marker.suffix ?? "",
  ].flatMap(wordsIn));
  return [...new Set(wordsIn(typed).filter((w) => !known.has(w) && !WORDS_OF_CITING.has(w)))];
}

const authorWords = (source: JsonObject): string[] => (Array.isArray(source.contributions) ? source.contributions : []).filter(isObject)
  .flatMap((c) => (isObject(c.as_printed) ? [c.as_printed.family, c.as_printed.literal] : [])).filter((v): v is string => typeof v === "string").flatMap(wordsIn);

/** The words a bracket, note or field item stands for in the chapter. */
export function typedWords(item: JsonObject): string | undefined {
  const found = text(item, "as_found");
  if (found === undefined || !String(item.reason).startsWith("field_")) return found;
  return /^In the text: ([\s\S]*?)\nIn the field's data: /.exec(found)?.[1];
}

/** The chapters made by the import that left an item. */
function chaptersOf(corpus: Corpus, batch: unknown): Chapter[] {
  const made = new Set(active(corpus, "chapter").filter((c) => isObject(c.data!.created) && c.data!.created.import === batch).map((c) => idOf(c)!));
  return manuscriptOf(corpus).chapters.filter((c) => made.has(c.id));
}

/** Writes a marker, and the citation record behind it, where an item's words stand as text. */
function writeCitation(step: Step, item: LoadedFile, target: LoadedFile, kind: "bracket" | "typed"): void {
  const { request, draft } = step;
  const data = item.data!;
  const words = typedWords(data);
  if (words === undefined || words.trim() === "") {
    throw new InvalidInput(`${idOf(item)} does not say which words of the chapter to replace. Edit the chapter file by hand, then close the item.`);
  }
  const corpus = draft.corpus;
  const id = `${KINDS.citation!.prefix}${request.token()}`;
  const locator = request.locator === undefined ? undefined : locatorOf(request.locator);
  const narrative = kind === "bracket" || /^\s*\(/.test(words);
  const named = new Set(wordsIn(words));
  const marker: CitationItem = {
    key: keyOf(target), id, ...(locator ? { locator } : {}),
    ...(request.prefix !== undefined ? { prefix: request.prefix } : {}), ...(request.suffix !== undefined ? { suffix: request.suffix } : {}),
    // Brackets that name no author follow the name in the sentence, which stays there.
    ...(narrative && !authorWords(target.data!).some((w) => named.has(w)) ? { mode: "suppress-author" as const } : {}),
  };
  const lost = unaccounted(words, target.data!, marker);
  if (lost.length > 0) {
    throw new InvalidInput(`Replacing these words with a citation would lose some of them: ${lost.join(", ")}. Neither the record of ${idOf(target)} nor the marker accounts for them, so nothing was written. Give them to the marker with --locator, --prefix or --suffix, add the missing detail to the record (\`source enrich\`), or edit the chapter file by hand and close the item.`);
  }
  const places = chaptersOf(corpus, data.import).flatMap((chapter) => typedPlaces(chapter.path, draft.chapterText(chapter.path), words, marker));
  if (places.length === 0) {
    throw new InvalidInput("These words are not found as ordinary text in the chapter this import made: they may have been edited, be formatted in part (such as in italics), or stand in an unconverted block or another marker. Edit the chapter file by hand, then close the item.");
  }
  if (request.occurrence === undefined ? places.length > 1 : request.occurrence > places.length) {
    throw new InvalidInput(`These words stand in ${places.length} places. Say which with --occurrence <n>:\n${places.map((p, n) => `  ${n + 1}. ${p.path}, line ${p.line}: ${p.sentence}`).join("\n")}`);
  }
  const place = places[(request.occurrence ?? 1) - 1]!;
  draft.put(place.path, place.text);
  const chapter = readOne(place.path, place.text)!;
  const occurrence = chapter.citations.find((c) => c.id === id)!;
  const sentence = chapter.sentences[occurrence.sentence]!;
  step.sentences.add(sentence.sha256);
  const claims = claimsAround(draft.corpus, chapter, id);
  draft.record({
    schema: RECORD_SCHEMA, kind: "citation", id, created: { at: stampTime(request.now), by: { ...request.actor }, import: String(data.import) },
    chapter: chapter.id, key: marker.key, source: idOf(target)!, ...(locator ? { locator: { ...locator } } : {}),
    sentence: { text: sentence.text, sha256: sentence.sha256 }, ...(claims.length > 0 ? { claims } : {}),
    as_found: words, ...(typeof data.document_position === "string" ? { document_position: data.document_position } : {}), intake: "parsed",
  });
  save(step, { item: idOf(item)!, citation: id, new_source: idOf(target)!, claims });
}

/** The source a reference-list entry was first given, where it was given one. */
function entrySource(corpus: Corpus, item: JsonObject): string | undefined {
  const first = (one: JsonObject) => strings(one.candidates)[0];
  if (item.reason === "list_entry" || item.reason === "list_entry_unread") return first(item);
  if (item.reason !== "again_list_entry") return undefined;
  const same = (one: JsonObject) => one.import === item.import && one.as_found === item.as_found && one.document_position === item.document_position;
  const earlier = corpus.records.flatMap((f) => (f.data?.kind === "intake_item" && same(f.data) ? [f.data] : []));
  const made = earlier.find((i) => i.reason === "list_entry" || i.reason === "list_entry_unread");
  if (made) return first(made);
  // The first reading bound the entry by a rule; its import record says to which source.
  const paragraph = /paragraph (\d+)/.exec(String(item.document_position))?.[1];
  const losses = corpus.byId.get(String(item.import))?.data?.losses;
  return (Array.isArray(losses) ? losses.filter(isObject) : [])
    .flatMap((l) => new RegExp(`^(?:docx|pdf)/reference-list/paragraph-${paragraph}/(.+)$`).exec(String(l.path))?.[1] ?? [])[0];
}

const sameSet = (a: string[], b: string[]): boolean => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** Open unresolved citations that takeover tied to the same entry: it had no one source or no key to give them. */
function unresolvedOf(corpus: Corpus, item: JsonObject, own: string | undefined): LoadedFile[] {
  const done = settled(corpus);
  return active(corpus, "intake_item").filter((f) => {
    const other = f.data!;
    if (other.import !== item.import || done.has(idOf(f)) || typeof other.citation !== "string") return false;
    if (item.reason === "list_entry_several") return other.reason === "citation_list_entry_several" && sameSet(strings(other.candidates), strings(item.candidates));
    return own !== undefined && other.reason === "citation_no_citation_key" && sameSet(strings(other.candidates), [own]);
  });
}

/** Whether takeover made the source from this entry's text, so that nothing but the entry gave rise to it. */
function provisional(source: JsonObject, item: JsonObject): boolean {
  return isObject(source.created) && source.created.import === item.import && source.as_found !== undefined && source.as_found === item.as_found;
}

/** Whether anything but intake items, choices, imports and the citations of the chapter still rests on a source. */
function usedElsewhere(corpus: Corpus, source: LoadedFile): boolean {
  const id = idOf(source)!;
  const keys = new Set(citationKeys(source.data!));
  if (cited(corpus).uses.some((use) => use.written && use.key !== undefined && keys.has(use.key) && use.matches.some((m) => idOf(m) === id))) return true;
  const history = new Set(["intake_item", "round_choice", "import_batch", "citation"]);
  return corpus.records.some((f) => f !== source && f.state === "ok" && f.data !== undefined && !isRetired(f.data) &&
    !history.has(String(f.data.kind)) && f.references.some((r) => r.id === id));
}

/** Binds a reference-list entry: its linked citations move with it, in the same write (BR-1525). */
function bindEntry(step: Step, item: LoadedFile, target: LoadedFile): void {
  const { draft } = step;
  const data = item.data!;
  const corpus = draft.corpus;
  const to = idOf(target)!;
  const own = entrySource(corpus, data);
  const unresolved = unresolvedOf(corpus, data, own);
  const ownFile = own === undefined || own === to ? undefined : corpus.byId.get(own);
  const linked = ownFile?.data?.kind === "source" && !isRetired(ownFile.data) ? ownFile : undefined;
  const moving = [
    ...(linked ? chaptersOf(corpus, data.import).flatMap((chapter) => chapter.citations
      .filter((c) => c.id !== undefined && c.key !== "?" && sourceOfKey(corpus, c.key) === own).map((c) => c.id!)) : []),
    ...unresolved.map((f) => String(f.data!.citation)).filter((id) => chapterHolding(corpus, id)?.citations.find((c) => c.id === id)!.key === "?"),
  ];
  const claims = new Set<string>();
  const key = moving.length > 0 ? keyOf(target) : undefined;
  for (const id of moving) {
    const chapter = chapterHolding(draft.corpus, id)!;
    for (const claim of claimsAround(draft.corpus, chapter, id)) claims.add(claim);
    editMarker(step, chapter, id, (marker) => ({ ...marker, key: key! }));
    step.moved.add(id);
  }
  const list = listed(draft.corpus);
  const retiring = linked !== undefined && provisional(linked.data!, data) && !usedElsewhere(draft.corpus, draft.corpus.byId.get(own!)!);
  // The chosen source takes the entry's place on the list; the entry's own source leaves it only when it is retired.
  const swapped = list.flatMap((id) => (id === own ? (retiring ? [to] : [id, to]) : [id]));
  const next = [...new Set(swapped.includes(to) ? swapped : [...swapped, to])];
  if (JSON.stringify(next) !== JSON.stringify(list)) setListed(draft, next);
  if (retiring) retire(step, own!, "its reference-list entry was bound to another source in a round", to);
  save(step, { item: idOf(item)!, new_source: to, claims: [...claims], ...(own !== undefined && own !== to ? { previous_source: own } : {}) });
  for (const other of unresolved) {
    const id = String(other.data!.citation);
    save(step, { item: idOf(other)!, citation: id, new_source: to, claims: [] });
  }
}

function bindItem(step: Step, id: string): void {
  const { request, draft } = step;
  const corpus = draft.corpus;
  const item = openItem(corpus, id);
  const data = item.data!;
  const kind = bindKind(data);
  if (!kind) {
    throw new InvalidInput(`${id} (${String(data.reason).replaceAll("_", " ")}) names no reference that bind can write. Where the source is known, edit the chapter file; then close the item.`);
  }
  if (request.source === undefined) throw new InvalidInput("bind needs --source <id or key>: the source you choose. Stemma picks none.");
  const target = sourceNamed(corpus, request.source);
  const candidates = strings(data.candidates).flatMap((c) => currentSource(corpus, c) ?? []).map((f) => idOf(f)!);
  if (!authorDate(data) && !candidates.includes(idOf(target)!)) {
    throw new InvalidInput(`bind takes one of this item's candidates: ${candidates.join(", ") || "it has none"}. For another source, edit the chapter file and close the item.`);
  }
  if (kind !== "bracket" && kind !== "typed" && (request.locator !== undefined || request.prefix !== undefined || request.suffix !== undefined)) {
    throw new InvalidInput("--locator, --prefix and --suffix go with a bind that writes a new marker. To correct a locator, use repoint.");
  }
  if (kind === "list") return bindEntry(step, item, target);
  if (kind !== "citation") return writeCitation(step, item, target, kind);
  const citation = String(data.citation);
  citationRecord(corpus, citation);
  const chapter = chapterHolding(corpus, citation);
  if (!chapter) throw new InvalidInput(`No chapter file holds a marker with the ID ${citation}.`);
  const was = chapter.citations.find((c) => c.id === citation)!;
  const previous = was.key === "?" ? undefined : sourceOfKey(corpus, was.key);
  const claims = claimsAround(corpus, chapter, citation);
  if (was.key !== keyOf(target)) {
    editMarker(step, chapter, citation, (marker) => ({ ...marker, key: keyOf(target) }));
    step.moved.add(citation);
  }
  saveOnCitation(step, [id, ...itemsOn(corpus, citation).filter((other) => other !== id)],
    { citation, new_source: idOf(target)!, claims, ...(previous && previous !== idOf(target) ? { previous_source: previous } : {}) });
}

function closeItem(step: Step, id: string): void {
  openItem(step.draft.corpus, id);
  save(step, { item: id });
}

// ---------- one choice ----------

/** What a finding key names: a citation, or a listed source that is never cited. */
function targetOfFinding(corpus: Corpus, request: ChoiceRequest, results: Result[]): ChoiceRequest {
  const found = results.find((r) => r.finding_key === request.finding && r.outcome !== "pass");
  if (!found) throw new InvalidInput("No finding of this project has that finding key now. Take it from `rounds status`.");
  if (found.check === "bib.uncited" && found.source) {
    if (request.action !== "remove") throw new InvalidInput("For a listed source that is never cited, the choice a round applies is remove, which takes it off bibliography_include. Or cite it in the chapter.");
    if (request.citation || request.item) throw new InvalidInput("This finding is about a listed source: give no --citation or --item.");
    return { ...request, source: found.source };
  }
  const subject = corpus.byId.get(found.subject)?.data?.kind === "citation" ? found.subject : undefined;
  if (!subject) throw new InvalidInput("This finding is not about a citation with a record, so no round choice applies to it. Change the chapter file or the record it names by hand.");
  if (request.citation !== undefined && request.citation !== subject) throw new InvalidInput(`That finding is about ${subject}, not ${request.citation}.`);
  return { ...request, citation: subject };
}

/** Refuses options that the action would pass over: nothing the author asked for is dropped without a word. */
function checkOptions(request: ChoiceRequest): void {
  const { action } = request;
  const given = (names: (keyof ChoiceRequest)[]) => names.find((name) => request[name] !== undefined);
  const extra = action === "close" ? given(["citation", "source", "locator", "prefix", "suffix", "occurrence"])
    : action === "remove" ? given(["locator", "prefix", "suffix", "occurrence"])
    : action === "restore_text" ? given(["source", "locator", "prefix", "suffix", "occurrence"])
    : action === "repoint" || action === "replace" ? given(["prefix", "suffix", "occurrence"])
    : given(["citation"]);
  if (extra) throw new InvalidInput(`--${extra} does not go with the action ${action}.`);
  if (request.repeats && action !== "bind" && action !== "close") throw new InvalidInput("--repeats goes with bind or close.");
  if (request.repeats && !request.item) throw new InvalidInput("--repeats needs --item: one of the repeated items.");
  if (request.occurrence !== undefined && !(Number.isInteger(request.occurrence) && request.occurrence > 0)) throw new InvalidInput("--occurrence counts from 1.");
}

function applyChoice(step: Step): void {
  const { request, draft } = step;
  const { action } = request;
  if (action === "bind" || action === "close") {
    if (!request.item) throw new InvalidInput(`${action} needs --item <intake item id>.`);
    const run = action === "bind" ? bindItem : closeItem;
    if (!request.repeats) return run(step, request.item);
    openItem(draft.corpus, request.item);
    const group = openTakeover(draft.corpus).repeats.find((r) => r.items.includes(request.item!));
    if (!group) throw new InvalidInput(`${request.item} is not one of a group of exact repeats among the open items.`);
    for (const item of group.items) {
      try {
        run(step, item);
      } catch (error) {
        if (error instanceof InvalidInput) throw new InvalidInput(`The choice cannot be applied to ${item}, so nothing was written for any of the ${group.items.length} repeats. ${error.message}`);
        throw error;
      }
    }
    return;
  }
  if (action === "remove" && !request.citation && !request.item) {
    if (!request.source) throw new InvalidInput("remove needs --citation <id>, or --source <id or key> for a source on bibliography_include.");
    return unlist(step, request.source);
  }
  let citation = request.citation;
  if (request.item) {
    const named = openItem(draft.corpus, request.item).data!.citation;
    if (typeof named !== "string" || (citation !== undefined && citation !== named)) {
      throw new InvalidInput(`${action} works on a citation, and ${request.item} ${typeof named === "string" ? `names ${named}` : "names none"}. Use bind or close for the item.`);
    }
    citation = named;
  }
  if (!citation) throw new InvalidInput(`${action} needs --citation <id>.`);
  if (action === "remove" && request.source !== undefined) throw new InvalidInput("remove takes either --citation or a listed --source, not both.");
  onCitation(step, citation);
}

/** The results that bear on what a choice changed, and on the records that depend on it (RND-04). */
function rechecked(step: Step, choice: ChoiceMade, results: Result[]): Recheck[] {
  const subjects = new Set<string>([
    ...(choice.citation ? [choice.citation] : []), ...(choice.item ? [choice.item] : []), ...choice.claims, ...step.moved, ...step.retired,
  ]);
  const sources = new Set([choice.previous_source, choice.new_source].filter((s): s is string => s !== undefined));
  const found = results.filter((r) => subjects.has(r.subject) || (r.check === "bib.uncited" && r.source !== undefined && sources.has(r.source)) ||
    (r.sentence !== undefined && step.sentences.has(r.sentence.sha256)));
  return [...new Map(found.map((r) => [r.finding_key, { finding_key: r.finding_key, check: r.check, outcome: r.outcome }])).values()];
}

function choiceRecord(step: Step, choice: ChoiceMade): JsonObject {
  const { request, draft } = step;
  const stamp = { at: stampTime(request.now), by: { ...request.actor } };
  const digests = choice.claims.map((id) => sha256(String(draft.corpus.byId.get(id)?.data?.text ?? "")));
  const { claims, recheck, ...named } = choice;
  return {
    schema: RECORD_SCHEMA, kind: "round_choice", ...named, created: stamp,
    // To the millisecond, so that of two choices made one after the other the later one is the latest.
    chosen: { at: request.now.toISOString(), by: { ...request.actor } },
    ...(claims.length > 0 ? { claims, claim_sha256: digests } : {}),
    ...(recheck.length > 0 ? { recheck: recheck.map((r) => ({ ...r })) } : {}),
  };
}

/** Problems with the files a choice wrote that the project did not have before. */
function brokenBy(before: Corpus, after: Corpus, paths: Set<string>): Result[] {
  const had = new Set([...validateFiles(before, paths), ...manuscriptFileResults(before)].filter((r) => r.open).map((r) => r.finding_key));
  return [...validateFiles(after, paths), ...manuscriptFileResults(after).filter((r) => paths.has(r.subject))].filter((r) => r.open && !had.has(r.finding_key));
}

/**
 * Plans one choice (and, with `repeats`, one for each item of its group). The
 * effect is applied to a copy of the project, checked there with `check`, and
 * returned as one set of files with each choice and its recheck (BR-1515).
 * Nothing is returned where any part cannot be applied.
 */
export function planChoice(content: ProjectContent, given: ChoiceRequest, check: (corpus: Corpus) => Result[]): ChoicePlan {
  if (!ROUND_ACTIONS.includes(given.action)) throw new InvalidInput(`--action is one of ${ROUND_ACTIONS.join(", ")}.`);
  if (given.actor.kind !== "person") {
    throw new InvalidInput(`A round choice is the author's decision, so --actor is person:<name>; a ${given.actor.kind} actor cannot make it. Nothing was written.`);
  }
  const draft = new Draft(content);
  const before = draft.corpus;
  if (!hasManuscript(before)) throw new InvalidInput("Rounds change the Stemma copy under manuscript/, and this project has no chapter file.");
  const unread = manuscriptOf(before).problems.map((p) => `${p.path}, line ${p.line}, column ${p.column}: ${p.code === "manuscript_unsupported" ? `${p.detail}, which the chapter format does not have` : p.detail}`);
  if (unread.length > 0) {
    throw new InvalidInput(`Some chapter files cannot be read, so no choice can be applied safely and nothing was written:\n${unread.map((u) => `  ${u}`).join("\n")}\nCorrect each place (a backslash before a character such as [ or a backtick keeps it as text), run \`check\`, then make the choice again.`);
  }
  const unreadRecords = before.records.filter((f) => f.state !== "ok" && /^records\/(?:intake-items|citations|sources|round-choices)\//.test(f.path)).map((f) => f.path);
  if (unreadRecords.length > 0) throw new InvalidInput(`Some records cannot be read (${unreadRecords.join(", ")}). Run \`check\` and correct them.`);

  const request = given.finding === undefined ? given : targetOfFinding(before, given, check(before));
  checkOptions(request);
  const step: Step = { draft, request, choices: [], moved: new Set(), retired: new Set(), sentences: new Set() };
  applyChoice(step);

  // The recheck runs over the project as it will be, the choices included, since takeover.removal reads them.
  const results = check(draft.corpus);
  for (const choice of step.choices) {
    choice.recheck = rechecked(step, choice, results);
    draft.record(choiceRecord(step, choice));
  }
  const paths = new Set(draft.files.map((f) => f.path));
  const broken = brokenBy(before, draft.corpus, paths);
  if (broken.length > 0) {
    throw new InvalidInput(`The choice would leave records that break a rule, so nothing was written: ${[...new Set(broken.map((r) => `${r.check} ${r.reason_code ?? ""} ${r.subject}`))].slice(0, 5).join("; ")}.`);
  }
  const shown = new Set(step.choices.flatMap((c) => c.recheck.map((r) => r.finding_key)));
  return {
    choices: step.choices, files: draft.files, replacing: draft.replacing, copy: draft.copy,
    moved: [...step.moved], retired: [...step.retired], results: results.filter((r) => shown.has(r.finding_key)),
    left_uncited: [...new Set(results.filter((r) => r.check === "takeover.removal" && r.open).map((r) => r.subject))],
  };
}
