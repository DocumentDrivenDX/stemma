// `record trace` (CONTRACT-002 B, "Reading records"; FR-49, FR-65): from a
// sentence to its claims and their evidence, and from a claim or its evidence
// back to each sentence. It follows only the links the records and the claim
// marks hold, matches no text, and judges nothing: a link says what someone
// recorded, not that the evidence supports the sentence. Every link it cannot
// follow is named.
import { activeRecords, cited, documentPlacements, hasManuscript, linksInEffect, manuscriptOf, sentenceClaims, sentenceLoci, sourcesByKey } from "@stemma/core";
import { type Corpus, idOf, isLocalPath, isObject, type Json, type JsonObject, type LoadedFile } from "@stemma/records";
import { type Inspected, type NotShown, whyNotShown } from "./inspect.ts";

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

export interface TraceCitation {
  key: string;
  locator?: Json;
  /** The citation record it names, where one is in effect. */
  record?: string;
  passage?: string;
  /** The sources in effect that the key names and the explorer shows. */
  sources: string[];
}

export interface TraceSentence {
  /** What `record trace` takes to name this sentence again; a citation record's ID where there is no manuscript. */
  locus: string;
  path: string;
  line?: number;
  column?: number;
  text: string;
  /** The claims the manuscript, or without one the citation record, links it to. Empty when none: nothing then shows what supports it. */
  claims: string[];
  citations: TraceCitation[];
}

export interface TraceEvidence {
  attestation: string;
  /** As recorded, such as `supports` or `contradicts`. */
  stance: string;
  /** The note or passage it names, when that can be followed. */
  evidence?: string;
  passages: string[];
}

export interface TraceClaim {
  id: string;
  evidence: TraceEvidence[];
  /** Recorded inferences that conclude it. Their premises are named and not followed further. */
  inferences: { id: string; premises: string[] }[];
}

export interface TraceRecord {
  type: string;
  label: string;
  states: string[];
  /** A claim's text, a note's body or a passage's quoted words, as the explorer's record page has it. */
  text?: string;
  /** A passage's source. */
  source?: string;
  /** A passage's locator, as the explorer's record page has its fields. */
  locator?: Record<string, Json>;
}

export interface Gap extends Omit<NotShown, "status"> {
  status: NotShown["status"];
  /** The sentence's locus or the record the link is from. */
  from: string;
  /** What the link names, when it names something. */
  to?: string;
}

export interface Trace {
  from: { record: string; type: string } | { sentence: string };
  manuscript: { state: "read" | "none"; unread: string[] };
  /** The sentences asked about, or those that lead to what was asked about. */
  sentences: TraceSentence[];
  claims: TraceClaim[];
  records: Record<string, TraceRecord>;
  /** Links that are broken, missing or withheld. */
  gaps: Gap[];
}

/** `manuscript/chp-x.md:12`, `chp-x:12`, `chp-x#<sentence digest>` or `chp-x#<sentence digest>#<n>`. */
const LOCUS = /^(?:manuscript\/)?(chp-[0-9a-z]+)(?:\.md)?(?::(\d{1,9})|#([0-9a-f]{8,64})(?:#(\d{1,9}))?)$/;
export const isSentenceLocus = (value: string): boolean => LOCUS.test(value);

const TEXT_FIELD: Record<string, string> = { Claim: "text", Note: "body", Passage: "quoteExact" };
/** The kinds a trace starts from. */
export const TRACED = ["claim", "attestation", "note", "passage", "source", "citation"];

/** What one citation names, read once its sentence is known. `names` are the sources of a citation that has no key. */
type Cite = (key: string, locator: unknown, record: string | undefined, from: string, names?: string[]) => TraceCitation;

interface Held extends TraceSentence {
  chapter?: string;
  digest?: string;
  ordinal?: number;
}

/** Every sentence of the manuscript, or without one each citation record's sentence. */
function sentencesOf(corpus: Corpus, citation: Cite): { all: Held[]; read: Trace["manuscript"] } {
  const placements = documentPlacements(corpus);
  // A record's own sentence, as the checks read it where there is no manuscript or it is in a document outside it.
  const ofRecord = (use: ReturnType<typeof cited>["uses"][number]): Held => {
    const data = use.record!.data!;
    const id = idOf(use.record!)!;
    const sentence = isObject(data.sentence) ? data.sentence : {};
    const key = use.key ?? String(use.matches[0]?.data?.citation_key ?? data.source ?? "?");
    // A record may name its source by ID rather than by a key.
    const names = use.key === undefined ? use.matches.map((s) => idOf(s)!) : undefined;
    const placed = placements.get(id);
    return {
      locus: id, path: placed?.path ?? use.path, ...(placed?.state === "found" ? { line: placed.line } : {}),
      text: String(sentence.text ?? ""), claims: strings(data.claims), citations: [citation(key, use.locator, id, id, names)],
    };
  };
  if (!hasManuscript(corpus)) return { all: cited(corpus).uses.map(ofRecord), read: { state: "none", unread: [] } };
  const elsewhere = cited(corpus).uses.filter((use) => !use.written && placements.has(idOf(use.record!)!)).map(ofRecord);
  const manuscript = manuscriptOf(corpus);
  const all = manuscript.chapters.flatMap((chapter) => {
    const loci = sentenceLoci(chapter);
    const claims = sentenceClaims(chapter);
    return chapter.sentences.map((sentence, n): Held => {
      const locus = loci[n]!;
      return {
        locus, chapter: chapter.id, digest: sentence.sha256, ordinal: Number(locus.slice(locus.lastIndexOf("#") + 1)),
        path: chapter.path, line: sentence.line, column: sentence.column,
        text: sentence.text, claims: claims[n]!, citations: sentence.citations.map((c) => citation(c.key, c.locator, c.id, locus)),
      };
    });
  });
  return { all: [...all, ...elsewhere], read: { state: "read", unread: [...manuscript.problems.map((p) => p.path), ...manuscript.unread].sort() } };
}

/** A sentence of a chapter file, as the typeset pages list it. */
export interface ListedSentence {
  locus: string;
  chapter: string;
  path: string;
  line: number;
  text: string;
  /** The claims its marks give it. Empty when none: nothing then shows what supports it. */
  claims: string[];
}

/** Every sentence of the chapter files, in the order each chapter holds them. */
export function listedSentences(corpus: Corpus): ListedSentence[] {
  return manuscriptOf(corpus).chapters.flatMap((chapter) => {
    const loci = sentenceLoci(chapter);
    const claims = sentenceClaims(chapter);
    return chapter.sentences.map((s, n) => ({ locus: loci[n]!, chapter: chapter.id, path: chapter.path, line: s.line, text: s.text, claims: claims[n]! }));
  });
}

/** Its own name: a build's file of the same file name has another shape (`SENTENCES_SCHEMA`). */
export const SENTENCE_MAP_SCHEMA = "stemma.export-sentences/0";

/**
 * `stemma.sentences.json` as an export writes it (CONTRACT-005 J): each
 * sentence's locus with the claims and citations of the exported records. It
 * holds no sentence's words, and a claim or record the export leaves out is not
 * named.
 */
export function sentenceMap(corpus: Corpus, exported: ReadonlySet<string>) {
  const loci = manuscriptOf(corpus).chapters.flatMap((chapter) => {
    const names = sentenceLoci(chapter);
    const claims = sentenceClaims(chapter);
    return chapter.sentences.map((sentence, n) => ({
      locus: names[n]!, chapter: chapter.id, sentence: sentence.sha256, claims: claims[n]!.filter((id) => exported.has(id)),
      citations: sentence.citations.map((c) => ({
        key: isLocalPath(c.key) ? "a withheld value" : c.key,
        ...(c.locator && !isLocalPath(c.locator.value) ? { locator: { label: c.locator.label, value: c.locator.value } } : {}),
        ...(c.id !== undefined && exported.has(c.id) ? { record: c.id } : {}),
      })),
    }));
  });
  return { schema: SENTENCE_MAP_SCHEMA, loci };
}

/**
 * The trace from a record or a sentence. `undefined` when the ID or locus names
 * nothing a trace starts from.
 */
export function trace(corpus: Corpus, made: Inspected, from: string): Trace | undefined {
  const shown = new Map<string, Inspected["projection"]["entities"][number]>();
  for (const e of made.projection.entities) if (!shown.has(e.key)) shown.set(e.key, e);
  const records: Trace["records"] = {};
  const gaps = new Map<string, Gap>();
  const gap = (entry: Gap) => gaps.set(`${entry.from}\0${entry.to ?? ""}\0${entry.why}`, entry);
  const kindOf = (id: string): string => String(corpus.byId.get(id)?.data?.kind);
  const dataOf = (id: string): JsonObject => corpus.byId.get(id)!.data!;

  /** Whether a link to `id` can be followed. It is then listed among the records; otherwise why not is a gap. */
  function follow(id: unknown, kinds: string[], source: string): id is string {
    if (typeof id !== "string") return false;
    const entity = shown.get(id);
    if (!entity) {
      gap({ from: source, to: id, ...whyNotShown(corpus, id) });
      return false;
    }
    if (!kinds.includes(kindOf(id))) {
      gap({ from: source, to: id, status: "broken", why: `it is a ${kindOf(id)} record, where a ${kinds.join(" or ")} record belongs` });
      return false;
    }
    if (!records[id]) {
      const text = entity.properties[TEXT_FIELD[entity.type] ?? ""];
      const locator = Object.entries(entity.properties).filter(([name]) => name.startsWith("locator"));
      records[id] = {
        type: entity.type, label: String(entity.properties.heading), states: made.states.records.get(id) ?? [],
        ...(typeof text === "string" ? { text } : {}),
        ...(entity.type === "Passage" && locator.length > 0 ? { locator: Object.fromEntries(locator) } : {}),
      };
      if (entity.type === "Passage" && follow(dataOf(id).source, ["source"], id)) records[id]!.source = String(dataOf(id).source);
    }
    return true;
  }

  const byKey = sourcesByKey(corpus);
  /** What a citation of a listed sentence points at. Its gaps are kept only for sentences that are listed. */
  const pointers = new Map<string, (() => void)[]>();
  const citation: Cite = (key, locator, record, at, names) => {
    const named = record === undefined ? undefined : corpus.byId.get(record);
    const live = named?.data?.kind === "citation" && shown.has(record!) ? named.data : undefined;
    const sources = key === "?" ? [] : names ?? (byKey.get(key) ?? []).map((s) => idOf(s)!);
    const out: TraceCitation = {
      key, ...(isObject(locator) ? { locator: { label: String(locator.label), value: String(locator.value) } } : {}),
      ...(live ? { record: record! } : {}), ...(typeof live?.passage === "string" ? { passage: live.passage } : {}), sources: [],
    };
    pointers.set(at, [...pointers.get(at) ?? [], () => {
      if (record !== undefined) follow(record, ["citation"], at);
      if (out.passage !== undefined) follow(out.passage, ["passage"], record!);
      if (key === "?") gap({ from: at, status: "missing", why: "a citation here is not yet tied to a source" });
      else if (sources.length !== 1) gap({ from: at, status: "broken", why: `the key ${key} names ${sources.length === 0 ? "no source in effect" : "more than one source"}` });
      out.sources = sources.filter((id) => follow(id, ["source"], at));
    }]);
    return out;
  };

  const sentences = sentencesOf(corpus, citation);
  const claims = new Map<string, TraceClaim>();
  const active = (kind: string): LoadedFile[] => activeRecords(corpus, kind);

  function addClaim(id: string, source: string): void {
    if (!follow(id, ["claim"], source) || claims.has(id)) return;
    const claim: TraceClaim = { id, evidence: [], inferences: [] };
    claims.set(id, claim);
    const links = linksInEffect(corpus, id);
    for (const { attestation } of links) {
      const att = idOf(attestation)!;
      if (!follow(att, ["attestation"], id)) continue;
      const entry: TraceEvidence = { attestation: att, stance: String(attestation.data!.stance), passages: [] };
      claim.evidence.push(entry);
      const evidence = attestation.data!.evidence;
      if (!follow(evidence, ["note", "passage"], att)) continue;
      entry.evidence = evidence;
      const passages = kindOf(evidence) === "passage" ? [evidence] : strings(dataOf(evidence).passages);
      if (passages.length === 0) gap({ from: evidence, status: "missing", why: "the note names no passage" });
      entry.passages = passages.filter((p) => follow(p, ["passage"], evidence));
    }
    const concluding = active("inference").filter((f) => f.data!.conclusion === id);
    for (const inference of concluding) {
      const key = idOf(inference)!;
      if (!follow(key, ["inference"], id)) continue;
      claim.inferences.push({ id: key, premises: strings(inference.data!.premises).filter((p) => follow(p, ["claim", "attestation"], key)) });
    }
    if (links.length === 0 && concluding.length === 0) gap({ from: id, status: "missing", why: "no evidence is linked to this claim" });
  }

  let listed: Held[];
  let start: Trace["from"];
  const locus = LOCUS.exec(from);
  if (locus) {
    const [, chapter, line, digest, ordinal] = locus;
    listed = sentences.all.filter((s) => s.chapter === chapter
      && (line !== undefined ? s.line === Number(line) : s.digest!.startsWith(digest!) && (ordinal === undefined || s.ordinal === Number(ordinal))));
    if (listed.length === 0) return undefined;
    start = { sentence: from };
    for (const sentence of listed) for (const id of sentence.claims) addClaim(id, sentence.locus);
  } else {
    const kind = kindOf(from);
    if (!corpus.byId.get(from)?.data || !TRACED.includes(kind)) return undefined;
    start = { record: from, type: shown.get(from)?.type ?? kind };
    /** Citations of the manuscript, or records, that lead to a sentence by themselves. */
    const cites: (c: TraceCitation) => boolean = (c) => {
      if (kind === "citation") return c.record === from;
      if (kind === "passage") return c.passage === from;
      if (kind === "source") return (byKey.get(c.key) ?? []).some((s) => idOf(s) === from) || c.key === from
        || (c.passage !== undefined && corpus.byId.get(c.passage)?.data?.source === from);
      return false;
    };
    if (follow(from, [kind], from)) {
      const evidence = new Set<string>(kind === "note" || kind === "passage" ? [from] : []);
      const notes = active("note");
      if (kind === "source") {
        for (const f of active("passage")) if (f.data!.source === from) evidence.add(idOf(f)!);
        for (const f of notes) if (f.data!.source === from) evidence.add(idOf(f)!);
      }
      for (const f of notes) if (strings(f.data!.passages).some((p) => evidence.has(p))) evidence.add(idOf(f)!);
      // On the way back too, nothing is reached through a record the explorer does not show.
      for (const id of evidence) if (!follow(id, ["note", "passage"], from)) evidence.delete(id);
      const resting = active("attestation").filter((a) => evidence.has(String(a.data!.evidence)) && follow(idOf(a)!, ["attestation"], from));
      if (kind === "claim") addClaim(from, from);
      if (kind === "attestation") addClaim(String(dataOf(from).claim), from);
      for (const a of resting) addClaim(String(a.data!.claim), idOf(a)!);
      if ((kind === "note" || kind === "passage") && resting.length === 0) gap({ from, status: "missing", why: "no claim rests on it" });
    }
    // A claim that is retired or withheld still has sentences marked with it, which are the links to repair.
    listed = sentences.all.filter((s) => (kind === "claim" && s.claims.includes(from)) || s.claims.some((id) => claims.has(id)) || s.citations.some(cites));
    const stated = new Set(listed.flatMap((s) => s.claims));
    for (const id of claims.keys()) {
      if (!stated.has(id)) {
        gap({ from: id, status: "missing", why: sentences.read.state === "read" ? "no sentence of the manuscript is marked as stating this claim" : "no citation record names this claim" });
      }
    }
    if (kind === "citation" && shown.has(from) && !listed.some((s) => s.citations.some(cites)) && !documentPlacements(corpus).has(from)) {
      gap({ from, status: "broken", why: "no chapter file names this citation record, so the sentence it holds is history and not what the manuscript says now" });
    }
  }

  for (const sentence of listed) {
    const placed = documentPlacements(corpus).get(sentence.locus);
    if (placed && placed.state !== "found") {
      gap({ from: sentence.locus, to: placed.path, status: "broken", why: placed.state === "stale"
        ? "the document no longer holds this sentence, so the record is stale (`check`, document.sentence)"
        : "the document was not read, so whether it still holds this sentence is not known (`check`, document.sentence)" });
    }
    // A claim that a listed sentence is also linked to is named even when the trace did not start from it.
    for (const id of sentence.claims) follow(id, ["claim"], sentence.locus);
    for (const point of pointers.get(sentence.locus) ?? []) point();
  }

  return {
    from: start, manuscript: sentences.read,
    sentences: listed.map(({ chapter: _c, digest: _d, ordinal: _o, ...sentence }) => sentence),
    claims: [...claims.values()], records,
    gaps: [...gaps.values()],
  };
}
