// SD-016 slice 3d: the `ibid` classifier for support bundles. Core never imports intake, so the CLI, the one
// caller that sees both packages, runs this and hands the hints to `prepareSupport` and `planSupportRecord`
// (slice 3c wired the plumbing). A hint says what an `ibid` note in the claim's chapter refers to, decided the
// same way takeover's `bindNote` decides it there (SD-015 BR-1508): the note before this one settles it when it
// holds exactly one resolved citation, and every source that note could have cited stands as candidates when it
// does not. So the bundle's neighbour and the author's own binding never disagree. Slice 3e extends this file
// with `pronoun` attributions; anything else in a chapter is not classified here.
import { activeRecords, cited, manuscriptOf, quotedText, sourcesByKey, type NeighbourHint } from "@stemma/core";
import { type Chapter, type Sentence } from "@stemma/manuscript";
import { idOf, type Corpus } from "@stemma/records";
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

/** The neighbour hints one claim's bundle carries (SD-016 section 3): every `ibid` note the claim's sentence
 * refers to, resolved or ambiguous, and nothing else until slice 3e adds pronouns. Best effort like the rest of
 * the CLI's hint path: anything unreadable yields no hints, and the real error comes from `prepareSupport`. */
export function supportHints(corpus: Corpus, claim: string): NeighbourHint[] {
  const found = locate(corpus, claim);
  if (!found) return [];
  const { chapter, held } = found;
  const labels = held.note !== undefined ? [held.note] : markersHeld(chapter, held);
  const out: NeighbourHint[] = [];
  for (const label of labels) {
    const hint = classify(corpus, chapter, label);
    if (hint !== undefined && !out.some((one) => JSON.stringify(one) === JSON.stringify(hint))) out.push(hint);
  }
  return out;
}