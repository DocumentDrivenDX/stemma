// SD-016 slice 3d: the `ibid` classifier for support bundles. Core never imports intake, so the CLI, the one
// caller that sees both packages, runs this and hands the hints to `prepareSupport` and `planSupportRecord`
// (slice 3c wired the plumbing). A hint says what an `ibid` note in the claim's chapter refers to, decided the
// same way takeover's `bindNote` decides it there (SD-015 BR-1508): the note before this one settles it when it
// holds exactly one resolved citation, and every source that note could have cited stands as candidates when it
// does not. So the bundle's neighbour and the author's own binding never disagree. Slice 3e adds the
// `pronoun` attributions of the sentences around the claim below; anything else in a chapter is not classified here.
import { activeRecords, cited, CONTEXT_BOUNDS, foldName, isAttributionVerb, manuscriptOf, quotedText, sideSentences, sourcesByKey, type NeighbourHint } from "@stemma/core";
import { type Chapter, type Sentence } from "@stemma/manuscript";
import { citationKeys, idOf, isObject, type Corpus } from "@stemma/records";
import { bindNote, ibid, leadIn, segments, type NoteContext } from "./note-binding.ts";
import { projectWorks } from "./works.ts";

/** The notes one sentence refers to: the marker events of its block that stand within it, in reading order.
 * Markers are stripped from `Sentence.text`, so the block's inline events are what carries them. */
function markersHeld(chapter: Chapter, held: Sentence): string[] {
  const out: string[] = [];
  for (const event of chapter.blocks[held.block]?.inline ?? []) {
    if (event.type === "note" && event.offset >= held.start && event.offset <= held.end && !out.includes(event.note)) out.push(event.note);
  }
  return out;
}

/** The claim's written use of its citation, located in its chapter and sentence, the same way `prepareContext`
 * finds them (SD-016 section 2), so a hint and a bundle always speak of the same place. */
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

/** The `NoteContext` section 3 describes, built for one note of the chapter: one `Work` per active source
 * record, the sources cited earlier in reading order, and the note before as the ibid's referent. */
export function noteContextFor(corpus: Corpus, chapter: Chapter, label: string): NoteContext {
  const works = projectWorks(activeRecords(corpus, "source"), new Map());
  const keys = sourcesByKey(corpus);
  const idsOfKey = (key: string): string[] =>
    (keys.get(key) ?? []).map((file) => idOf(file)).filter((id): id is string => id !== undefined);
  const noteLabel = (index: number | undefined): string | undefined =>
    index === undefined ? undefined : chapter.sentences[index]?.note;
  // This note starts at its first sentence; citations before that point were cited earlier in reading order.
  const start = chapter.sentences.findIndex((one) => one.note === label);
  const order = chapter.notes.findIndex((one) => one.note === label);
  const before = (citation: { sentence?: number }): boolean =>
    citation.sentence !== undefined && (start < 0 || citation.sentence < start);
  const cited = new Set<string>();
  for (const citation of chapter.citations) {
    if (!before(citation)) continue;
    if (citation.key === "?") continue; // unbound citations stand below, as `earlierUnbound`.
    for (const id of idsOfKey(citation.key)) cited.add(id);
  }
  // An earlier note left as typed holds an unbound (`?`) citation, so what it cites is not among `cited`.
  const inNoteBefore = (index: number | undefined): boolean => {
    const one = index === undefined ? undefined : chapter.sentences[index]?.note;
    const at = one === undefined ? -1 : chapter.notes.findIndex((file) => file.note === one);
    return at >= 0 && (order < 0 || at < order);
  };
  const earlierUnbound = chapter.citations.some((citation) => citation.key === "?" && before(citation) && inNoteBefore(citation.sentence));
  // The note before, when it holds exactly one resolved citation, settles an ibid; otherwise every source it
  // holds stands as a candidate, nearest note first within it, as takeover's state keeps them.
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

/** The text of one note as typed, the blocks of it in reading order. */
function noteText(chapter: Chapter, label: string): string {
  return chapter.blocks.filter((block) => block.note === label).map((block) => block.text).join(" ");
}

/** Classifies one note of the chapter: an `ibid` note binds to the note before through `bindNote`, resolved or
 * ambiguous, and any other note yields no hint. Only the first part is read; an ibid after another part in the
 * same note refers to that part, which no rule here reads (note-binding's `readPart`). */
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

/** Word tokens for whole-word matching, read the way core's neighbour scan reads them, so the pronoun
 * classifier and the named detector of slice 3b agree on what a word is: possessives stripped as there. */
const WORD_TOKENS = /[\p{L}\p{N}'’\-]+/gu;
const POSSESSIVE = /(?<=.)['’]s$|(?<=s)['’]$/u;

interface Token {
  word: string;
  start: number;
}

function tokens(text: string): Token[] {
  return [...text.matchAll(WORD_TOKENS)].map((m) => ({ word: m[0].replace(POSSESSIVE, ""), start: m.index }));
}

/** Whether a word stands capitalized, under the same rule core's named detection uses (`Wood`, not `wood`). */
const capitalised = (word: string): boolean => /^\p{Lu}/u.test(word);

/** How many letters a folded form holds; a family of fewer than three letters settles nothing. */
const lettersOf = (folded: string): number => (folded.match(/\p{L}/gu) ?? []).length;

/** Third-person pronouns that stand as the subject of an attribution (SD-016 slice 3e). First and second person
 * ("I", "we", "you") are the author's own voice, not a reference to another source, so they never ride here. */
const PRONOUN_SUBJECTS = new Set(["he", "she", "it", "they", "this", "that", "these", "those"]);

/** Folded family names and citation keys of every source record in effect, the same list core's named detection
 * builds, so a name that settles an antecedent is a name the bundle names elsewhere. */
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

/** The sentences around `held` whose references the bundle shows (SD-016 section 2), chosen exactly as
 * `prepareContext` chooses them: whole sentences only, up to two each side within the same block, cut at the
 * side cap by core's own `sideSentences`, so a hint and a bundle always speak of the same place and the two
 * copies cannot drift (the review of 1d9968aa found this file counting code points its own way). */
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

/** Whether one sentence holds an antecedent a pronoun could recover: a keyed citation or a capitalized family
 * name of a source record standing in it (SD-016 slice 3e). An unbound (`?`) citation names no source, so it
 * settles nothing here any more than it does in note binding. */
function holdsAntecedent(sentence: Sentence, names: Set<string>): boolean {
  if (sentence.citations.some((cite) => cite.key !== "?")) return true;
  return tokens(sentence.text).some((tok) => capitalised(tok.word) && names.has(foldName(tok.word)));
}

/** The `pronoun` hints of the claim's neighbourhood (SD-016 slice 3e): every shown sentence whose subject is a
 * third-person pronoun followed by one of the shared attribution verbs, and which holds no antecedent in itself
 * or the sentence before it, gives `pronoun` with `antecedent: null`. Nearest sentence first, then position, as
 * section 2 rules order neighbours. */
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

/** The neighbour hints one claim's bundle carries (SD-016 section 3): every `ibid` note the claim's sentence
 * refers to, resolved or ambiguous, and the `pronoun` attributions of the sentences around it that carry no
 * recoverable antecedent (slice 3e). Nothing here catches thrown errors, and none can come: every reader the
 * path uses takes missing and odd data as it finds it (`bindNote`, `segments`, the work descriptions, the
 * chapter's sentences) and yields no hint where nothing is classifiable, which is all "unreadable" ever means
 * on this path (the review of 1d9968aa: the old comment promised a catch that was not there). Should a future
 * change make something here throw, the sounder answer is a failed command that says so, not hints that go
 * missing without explanation: SD-016 keeps hints optional, so a bundle prepared with none still records. */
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