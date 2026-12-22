import { activeRecords, cited, CONTEXT_BOUNDS, foldName, isAttributionVerb, manuscriptOf, quotedText, sideSentences, sourcesByKey, type NeighbourHint } from "@stemma/core";
import { type Chapter, type Sentence } from "@stemma/manuscript";
import { citationKeys, idOf, isObject, type Corpus } from "@stemma/records";
import { bindNote, ibid, leadIn, segments, type NoteContext } from "./note-binding.ts";
import { projectWorks } from "./works.ts";

function markersHeld(chapter: Chapter, held: Sentence): string[] {
  const out: string[] = [];
  for (const event of chapter.blocks[held.block]?.inline ?? []) {
    if (event.type === "note" && event.offset >= held.start && event.offset <= held.end && !out.includes(event.note)) out.push(event.note);
  }
  return out;
}

function locate(corpus: Corpus, claim: string): { chapter: Chapter; held: Sentence } | undefined {
  const uses = cited(corpus).uses.filter((use) => use.claims.includes(claim));
  const use = uses.find((candidate) => candidate.sentence !== undefined && quotedText(candidate.sentence.text).trim() !== "");
  if (!use?.sentence || !use.written) return undefined;
  const chapter = manuscriptOf(corpus).chapters.find((one) => one.path === use.path);
  if (!chapter) return undefined;
  const carried = use.sentenceAt === undefined ? undefined : chapter.sentences[use.sentenceAt];
  const at = carried && carried.sha256 === use.sentence!.sha256 ? use.sentenceAt!
    : chapter.sentences.findIndex((one) => one.sha256 === use.sentence!.sha256 || one.text === use.sentence!.text);
  return at >= 0 ? { chapter, held: chapter.sentences[at]! } : undefined;
}

export function noteContextFor(corpus: Corpus, chapter: Chapter, label: string): NoteContext {
  const works = projectWorks(activeRecords(corpus, "source"), new Map());
  const keys = sourcesByKey(corpus);
  const idsOfKey = (key: string): string[] =>
    (keys.get(key) ?? []).map((file) => idOf(file)).filter((id): id is string => id !== undefined);
  const noteLabel = (index: number | undefined): string | undefined =>
    index === undefined ? undefined : chapter.sentences[index]?.note;
  const start = chapter.sentences.findIndex((one) => one.note === label);
  const order = chapter.notes.findIndex((one) => one.note === label);
  const before = (citation: { sentence?: number }): boolean =>
    citation.sentence !== undefined && (start < 0 || citation.sentence < start);
  const cited = new Set<string>();
  for (const citation of chapter.citations) {
    if (!before(citation)) continue;
    if (citation.key === "?") continue;
    for (const id of idsOfKey(citation.key)) cited.add(id);
  }
  const inNoteBefore = (index: number | undefined): boolean => {
    const one = index === undefined ? undefined : chapter.sentences[index]?.note;
    const at = one === undefined ? -1 : chapter.notes.findIndex((file) => file.note === one);
    return at >= 0 && (order < 0 || at < order);
  };
  const earlierUnbound = chapter.citations.some((citation) => citation.key === "?" && before(citation) && inNoteBefore(citation.sentence));
  const prevLabel = order > 0 ? chapter.notes[order - 1]!.note : undefined;
  const previousCandidates: string[] = [];
  for (const citation of chapter.citations) {
    if (prevLabel === undefined || noteLabel(citation.sentence) !== prevLabel || citation.key === "?") continue;
    for (const id of idsOfKey(citation.key)) if (!previousCandidates.includes(id)) previousCandidates.push(id);
  }
  return {
    works, cited, ...(earlierUnbound ? { earlierUnbound } : {}),
    ...(previousCandidates.length === 1 ? { previous: previousCandidates[0] } : {}),
    previousCandidates,
  };
}

function noteText(chapter: Chapter, label: string): string {
  return chapter.blocks.filter((block) => block.note === label).map((block) => block.text).join(" ");
}

function classify(corpus: Corpus, chapter: Chapter, label: string): NeighbourHint | undefined {
  const text = noteText(chapter, label);
  const head = segments(text)[0];
  if (head === undefined) return undefined;
  const { body } = leadIn(head);
  if (!ibid(body)) return undefined;
  const context = noteContextFor(corpus, chapter, label);
  const byId = new Map(context.works.map((work) => [work.id, work]));
  const binding = bindNote(text, context);
  if (binding.state === "bound") {
    const part = binding.parts.find((one) => one.rule === "ibid");
    if (!part) return undefined;
    return {
      kind: "ibid",
      ...(part.work.key === undefined ? {} : { key: part.work.key }),
      ...(part.locator === undefined ? {} : { locator: { label: "page", value: part.locator } }),
    };
  }
  if (binding.state === "ambiguous" && binding.reason === "note_ibid") {
    const candidates = binding.candidates.map((id) => byId.get(id)?.key).filter((key): key is string => key !== undefined);
    return { kind: "ibid", ambiguous: true, candidates };
  }
  return undefined;
}

const WORD_TOKENS = /[\p{L}\p{N}'’\-]+/gu;
const POSSESSIVE = /(?<=.)['’]s$|(?<=s)['’]$/u;

interface Token {
  word: string;
  start: number;
}

function tokens(text: string): Token[] {
  return [...text.matchAll(WORD_TOKENS)].map((m) => ({ word: m[0].replace(POSSESSIVE, ""), start: m.index }));
}

const capitalised = (word: string): boolean => /^\p{Lu}/u.test(word);

const lettersOf = (folded: string): number => (folded.match(/\p{L}/gu) ?? []).length;

const PRONOUN_SUBJECTS = new Set(["he", "she", "it", "they", "this", "that", "these", "those"]);

function listedNames(corpus: Corpus): Set<string> {
  const folded = new Set<string>();
  const add = (name: string): void => {
    const one = foldName(name);
    if (lettersOf(one) >= 3) folded.add(one);
  };
  for (const s of activeRecords(corpus, "source")) {
    const data = s.data!;
    for (const c of Array.isArray(data.contributions) ? data.contributions : []) {
      if (!isObject(c) || !isObject(c.as_printed)) continue;
      const family = c.as_printed.family;
      if (typeof family === "string" && family !== "") add(family);
    }
    for (const key of citationKeys(data)) add(key);
  }
  return folded;
}

function shownAround(chapter: Chapter, held: Sentence): { nearby: Sentence[]; scan: { sentence: Sentence; distance: number }[] } {
  const nearby = chapter.sentences.filter((one) => one.block === held.block && one.text !== "").sort((a, b) => a.start - b.start);
  const place = nearby.indexOf(held);
  if (place < 0) return { nearby, scan: [] };
  const scan: { sentence: Sentence; distance: number }[] = [
    ...sideSentences(nearby.slice(Math.max(0, place - CONTEXT_BOUNDS.perSide), place).reverse()).map((sentence, i) => ({ sentence, distance: i + 1 })),
    { sentence: held, distance: 0 },
    ...sideSentences(nearby.slice(place + 1, place + 1 + CONTEXT_BOUNDS.perSide)).map((sentence, i) => ({ sentence, distance: i + 1 })),
  ];
  return { nearby, scan };
}

function holdsAntecedent(sentence: Sentence, names: Set<string>): boolean {
  if (sentence.citations.some((cite) => cite.key !== "?")) return true;
  return tokens(sentence.text).some((tok) => capitalised(tok.word) && names.has(foldName(tok.word)));
}

function pronounHints(corpus: Corpus, chapter: Chapter, held: Sentence): NeighbourHint[] {
  const names = listedNames(corpus);
  const { nearby, scan } = shownAround(chapter, held);
  const found: { hint: NeighbourHint; distance: number; at: number }[] = [];
  for (const { sentence, distance } of scan) {
    const words = tokens(sentence.text);
    const subject = words[0];
    if (subject === undefined || !PRONOUN_SUBJECTS.has(subject.word.toLowerCase())) continue;
    if (!isAttributionVerb(foldName(words[1]?.word ?? ""))) continue;
    if (holdsAntecedent(sentence, names)) continue;
    const at = nearby.indexOf(sentence);
    if (at > 0 && holdsAntecedent(nearby[at - 1]!, names)) continue;
    found.push({ hint: { kind: "pronoun", antecedent: null }, distance, at: sentence.start });
  }
  return found.sort((a, b) => a.distance - b.distance || a.at - b.at).map((one) => one.hint);
}

export function supportHints(corpus: Corpus, claim: string): NeighbourHint[] {
  const found = locate(corpus, claim);
  if (!found) return [];
  const { chapter, held } = found;
  const labels = held.note !== undefined ? [held.note] : markersHeld(chapter, held);
  const out: NeighbourHint[] = [];
  const keep = (hint: NeighbourHint | undefined): void => {
    if (hint !== undefined && !out.some((one) => JSON.stringify(one) === JSON.stringify(hint))) out.push(hint);
  };
  for (const label of labels) keep(classify(corpus, chapter, label));
  for (const hint of pronounHints(corpus, chapter, held)) keep(hint);
  return out;
}