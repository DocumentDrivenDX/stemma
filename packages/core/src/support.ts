// Claim support (CONTRACT-001 G; CONTRACT-002 C and H; SD-007 BR-721 to
// BR-723): which claim and passage pairs a cited claim brings, which recorded
// verdict still speaks of them, the bundle a judge is given, and the record
// made of its answer. Stemma calls no model. A verdict is what a model
// answered, kept as a record of that: nothing here verifies it.
import {
  canonical, type Corpus, findVerbatim, groupedByKey, idOf, isObject, isRetired, type JsonObject, JsonUnreadable, KINDS, type LoadedFile, parseJson,
  recordPath, RECORD_SCHEMA, sha256, supportVerdictProblems,
} from "@stemma/records";
import { findAllusion, quotedText } from "./allusion.ts";
import { cited, manuscriptOf } from "./checks/cited.ts";
import { activeRecords, grouped, once } from "./corpus-index.ts";
import type { RecordWrite } from "./capture.ts";
import { PROBLEMS } from "./findings.ts";
import { SourceTexts } from "./matching/texts.ts";
import { InvalidInput, stampTime } from "./operations.ts";
import { anchorsOf, textAt } from "./passages.ts";
import { type ContextOmitted, type NeighbourHint, prepareContext, type SupportContext } from "./support-context.ts";
import { sentenceLoci } from "./sentence-loci.ts";
import type { Evidence } from "./report.ts";
import { claimLinks, isReviewed } from "./review.ts";

export const SUPPORT_INPUT_SCHEMA = "stemma.support-input/0";
export const SUPPORT_LIST_SCHEMA = "stemma.support-list/0";

/** The prompt a bundle names now: skills/stemma/prompts/support/<version>.md. A released version is never edited. */
export const SUPPORT_PROMPT = { id: "support", version: "2" } as const;
/** Every released prompt, as `<id>/<version>`. A bundle prepared under an older one can still be recorded. */
export const SUPPORT_PROMPTS: ReadonlySet<string> = new Set(["support/1", "support/2"]);

export const VERDICTS = ["supported", "partly_supported", "unsupported"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const SUPPORT_PROBLEMS = ["goes_beyond", "overstates", "reverses"] as const;

/** The attestation stances under which a passage is offered as support (BR-721). Opposition and context are not. */
const SUPPORTING = new Set(["supports", "partly_supports"]);

/** The bytes whose digest `claim_sha256` and `passage_sha256` are (CONTRACT-001 E). */
const claimText = (claim: LoadedFile): string => (typeof claim.data!.text === "string" ? claim.data!.text : "");
const exactOf = (passage: JsonObject): string => (isObject(passage.quote) && typeof passage.quote.exact === "string" ? passage.quote.exact : "");

const claimsById = (corpus: Corpus) => once(corpus, "claims in effect by ID", () =>
  new Map<string, LoadedFile>(activeRecords(corpus, "claim").toReversed().map((c) => [idOf(c)!, c])));

export interface CitedClaim {
  claim: LoadedFile;
  id: string;
  /** Where the project cites it, for evidence. */
  where: Evidence[];
}

/**
 * The cited claims (BR-721): claims in effect, reviewed or not, in a claim span
 * that holds a citation. Without a manuscript, those a citation record names. A
 * claim that is retired is claim.inactive's, and an ID that names no claim is
 * record.valid's.
 */
export const citedClaims = (corpus: Corpus): CitedClaim[] => once(corpus, "cited claims", () => {
  const claims = claimsById(corpus);
  const out = new Map<string, CitedClaim>();
  const seen = new Map<string, Set<string>>();
  for (const use of cited(corpus).uses) {
    for (const id of use.claims) {
      const claim = claims.get(id);
      if (!claim) continue;
      const entry = out.get(id) ?? { claim, id, where: [] };
      const places = seen.get(id) ?? new Set<string>();
      out.set(id, entry);
      seen.set(id, places);
      const place = use.where[0]!;
      if (!places.has(place.value)) entry.where.push(place);
      places.add(place.value);
    }
  }
  return [...out.values()];
});

export interface PassageLink {
  attestation: LoadedFile;
  stance: string;
  /** The note it goes through, where the evidence is a note. */
  note?: LoadedFile;
}

export interface Evidenced {
  /** The passages offered as support, each with the links that offer it. A passage a model chose is its choice. */
  passages: Map<string, PassageLink[]>;
  /** Links in effect that offer no passage, in plain words. */
  other: string[];
}

/** The passages a claim reaches through attestations that take part, with a supporting stance. */
export function supportingPassages(corpus: Corpus, claim: string): Evidenced {
  const passages = new Map<string, PassageLink[]>();
  const other: string[] = [];
  for (const { attestation, note } of claimLinks(corpus, claim)) {
    const stance = String(attestation.data!.stance);
    if (!SUPPORTING.has(stance)) {
      other.push(`${attestation.path}: its stance is ${stance}, which is not offered as support`);
      continue;
    }
    const evidence = String(attestation.data!.evidence);
    const named = evidence.startsWith(KINDS.passage!.prefix) ? [evidence]
      : note && Array.isArray(note.data!.passages) ? note.data!.passages.map(String) : [];
    if (named.length === 0) {
      other.push(`${attestation.path}: ${note ? "its note names no passage" : "its evidence is not a note in effect that takes part, or a passage"}`);
    }
    for (const id of named) passages.set(id, [...passages.get(id) ?? [], { attestation, stance, ...(note ? { note } : {}) }]);
  }
  return { passages, other };
}

const unreadablePaths = (corpus: Corpus, directory: string): string[] => once(corpus, `unreadable paths in ${directory}`, () =>
  corpus.records.filter((f) => (f.state === "unreadable" || f.state === "version_unsupported") && f.path.startsWith(`records/${directory}/`))
    .map((f) => f.path));

/** Attestation and note files that cannot be read, which could hold a claim's way to a passage. */
export const hiddenLinks = (corpus: Corpus): string[] => [...unreadablePaths(corpus, "attestations"), ...unreadablePaths(corpus, "notes")];

/** What can be said of a passage as it stands now. */
export interface PassageState {
  id: string;
  /** The passage record, where it can be read. */
  record?: LoadedFile;
  source?: string;
  /**
   * `ok`: its words are at its address. `changed`: something it stands on has
   * changed or been retired. `unknown`: its text cannot be read here, so neither
   * can be told. `unavailable`: there is no passage record to read.
   */
  state: "ok" | "changed" | "unknown" | "unavailable";
  /** Why, for `changed` and `unknown`, in plain words. */
  why: string[];
}

export function passageState(corpus: Corpus, texts: SourceTexts, id: string): PassageState {
  let made = states.get(texts);
  if (!made) states.set(texts, made = new Map());
  let state = made.get(id);
  if (!state) made.set(id, state = readState(corpus, texts, id));
  return state;
}

/** Each passage's state as first read, which holds no source text. */
const states = new WeakMap<SourceTexts, Map<string, PassageState>>();

/** Reads the states of many passages, those of one source together, before they are asked for in some other order. */
export function readPassageStates(corpus: Corpus, texts: SourceTexts, ids: Iterable<string>): void {
  groupedByKey([...new Set(ids)], (id) => String(corpus.byId.get(id)?.data?.source), (id) => passageState(corpus, texts, id));
}

function readState(corpus: Corpus, texts: SourceTexts, id: string): PassageState {
  const record = corpus.byId.get(id);
  if (record?.data?.kind !== "passage") return { id, state: "unavailable", why: ["no passage record with this ID can be read"] };
  const data = record.data;
  const source = String(data.source);
  const base = { id, record, source };
  const retired: string[] = [];
  if (isRetired(data)) retired.push("the passage is retired");
  const manifest = corpus.texts.get(String(data.text))?.manifest.data;
  if (manifest && isRetired(manifest)) retired.push("the source file it was taken from is retired");
  const work = corpus.byId.get(source)?.data;
  if (work && isRetired(work)) retired.push("its source is retired");
  const at = textAt(texts, data);
  if (at.state === "changed") return { ...base, state: "changed", why: [...retired, `the text at index ${at.index} changed after the passage was captured`] };
  if (at.state === "ok" && at.text !== exactOf(data)) retired.push("the text at its address is no longer what the passage copied");
  if (retired.length > 0) return { ...base, state: "changed", why: retired };
  if (at.state === "unavailable") {
    return { ...base, state: "unknown", why: [texts.notHeld([String(data.text)]) ? "the text of its source file is not held here" : "its source file cannot be read or is damaged"] };
  }
  return { ...base, state: "ok", why: [] };
}

const pairKey = (claim: string, passage: string): string => `${claim}\u0000${passage}`;

/** Support records that can be read and break no rule, retired ones too, by claim and passage, oldest first. */
const recordsByPair = (corpus: Corpus) => once(corpus, "support records by pair", () => grouped<string, LoadedFile>(
  corpus.records.filter((f) => f.state === "ok" && f.data?.kind === "support_record" && idOf(f) !== undefined
    && !f.problems.some((p) => p.reason === "record_invalid"))
    .sort((a, b) => (idOf(a)! < idOf(b)! ? -1 : 1)),
  (f) => [pairKey(String(f.data!.claim), String(f.data!.passage))]));

export interface JudgedRecord {
  file: LoadedFile;
  id: string;
  verdict: Verdict;
  /** What no longer matches what was judged. Empty while nothing is known to have changed. */
  changed: string[];
}

const pageDigests = (passage: JsonObject): string[] => anchorsOf(passage).map((a) => String(a.page_sha256));

/**
 * What differs now from what a record judged (BR-722): the claim's text, the
 * passage's words, and the digests of the pages they lie on. No manuscript
 * sentence is compared (FR-54).
 */
function differences(record: JsonObject, claim: LoadedFile, passage: PassageState): string[] {
  const out: string[] = [];
  if (record.claim_sha256 !== sha256(claimText(claim))) out.push("the claim's text changed");
  const now = passage.record?.data;
  if (now) {
    if (record.passage_sha256 !== sha256(exactOf(now))) out.push("the passage's words changed");
    if (canonical({ pages: record.page_sha256 ?? [] }) !== canonical({ pages: pageDigests(now) })) out.push("the digests of the passage's pages changed");
  }
  if (passage.state === "changed") out.push(...passage.why);
  return out;
}

export type PairStatus =
  | "supported" | "partly_supported" | "unsupported" | "stale" | "missing" | "passage_changed" | "passage_unavailable"
  | "text_unavailable" | "record_unreadable";

export interface Pair {
  claim: LoadedFile;
  passage: PassageState;
  links: PassageLink[];
  status: PairStatus;
  /** Records in effect that speak of the claim and passage as they are. */
  current: JudgedRecord[];
  /** Records in effect that no longer do. */
  stale: JudgedRecord[];
  /** Records of which nothing is known to have changed, while the passage's text cannot be read. */
  unsure: JudgedRecord[];
  /** Retired records that judged the claim and passage as they are and did not find support. */
  retiredAgainst: JudgedRecord[];
}

/** One claim and passage, and what the records say of them now. */
export function pairOf(corpus: Corpus, texts: SourceTexts, claim: LoadedFile, passage: string, links: PassageLink[]): Pair {
  const state = passageState(corpus, texts, passage);
  const all = (recordsByPair(corpus).get(pairKey(idOf(claim)!, passage)) ?? []).map((file): JudgedRecord => ({
    file, id: idOf(file)!, verdict: String(file.data!.verdict) as Verdict, changed: differences(file.data!, claim, state),
  }));
  const inEffect = all.filter((r) => !isRetired(r.file.data!));
  const unchanged = inEffect.filter((r) => r.changed.length === 0);
  const readable = state.state === "ok";
  const current = readable ? unchanged : [];
  const unsure = readable ? [] : unchanged;
  const stale = inEffect.filter((r) => r.changed.length > 0);
  const retiredAgainst = all.filter((r) => isRetired(r.file.data!) && r.changed.length === 0 && r.verdict !== "supported");
  // Every current finding against the claim stays: a later supported run does not replace it (BR-723).
  const status: PairStatus = current.some((r) => r.verdict === "unsupported") ? "unsupported"
    : current.some((r) => r.verdict === "partly_supported") ? "partly_supported"
    : current.length > 0 ? "supported"
    : state.state === "unavailable" ? "passage_unavailable"
    : unsure.length > 0 ? "text_unavailable"
    : stale.length > 0 ? "stale"
    : unreadablePaths(corpus, "support-records").length > 0 ? "record_unreadable"
    : state.state === "changed" ? "passage_changed"
    : state.state === "unknown" ? "text_unavailable"
    : "missing";
  return { claim, passage: state, links, status, current, stale, unsure, retiredAgainst };
}

export interface ClaimSupport extends CitedClaim {
  pairs: Pair[];
  /** Links that offer no passage, in plain words. */
  other: string[];
}

/** Each cited claim with a pair for each passage offered as its support. None is left out (BR-721). */
export function claimSupport(corpus: Corpus, texts: SourceTexts): ClaimSupport[] {
  const claims = citedClaims(corpus).map((entry) => ({ entry, ...supportingPassages(corpus, entry.id) }));
  readPassageStates(corpus, texts, claims.flatMap(({ passages }) => [...passages.keys()]));
  return claims.map(({ entry, passages, other }) => ({ ...entry, other, pairs: [...passages].map(([id, links]) => pairOf(corpus, texts, entry.claim, id, links)) }));
}

/** Who linked a passage to a claim, so that a passage a model chose is never shown as anything else. */
export function linkWords(link: PassageLink): string {
  const created = link.attestation.data!.created;
  const by = isObject(created) && isObject(created.by) ? created.by : {};
  const chosen = by.kind === "model" ? ", so the choice of this passage is that model's judgment" : "";
  return `${idOf(link.attestation)} (stance ${link.stance}${link.note ? `, through note ${idOf(link.note)}` : ""}), `
    + `written by ${String(by.kind)} ${String(by.name)}${chosen}${isReviewed(link.attestation) ? "" : "; unreviewed"}`;
}

/** A verdict as it is shown everywhere: whose answer it is, and that it is no more than that. */
export function verdictWords(record: JudgedRecord): string {
  const data = record.file.data!;
  const model = `${String(data.model)}${typeof data.model_version === "string" ? ` ${data.model_version}` : ""}`;
  const problems = Array.isArray(data.problems) && data.problems.length > 0 ? `, naming ${data.problems.join(", ")}` : "";
  return `${record.verdict}${problems}: a recorded judgment of model ${model} under prompt ${String(data.prompt_id)}/${String(data.prompt_version)}, `
    + `not verification (${record.id})`;
}

/** What a judge is given, and all that a record keeps of the inputs (CONTRACT-002 H). */
export interface SupportInput {
  schema: typeof SUPPORT_INPUT_SCHEMA;
  claim: string;
  claim_text: string;
  claim_sha256: string;
  passage: string;
  passage_text: string;
  passage_sha256: string;
  page_sha256: string[];
  locator: JsonObject;
  source: string;
  prompt_id: string;
  prompt_version: string;
  /** The manuscript context around the citation (SD-016), or null when none can be given. Additive: records made without it stay valid. */
  context?: SupportContext | null;
  /** Why there is no context, when `context` is null (SD-016 section 2 rules 2 and 8). */
  context_omitted?: ContextOmitted;
}

const INPUT_FIELDS = [
  "schema", "claim", "claim_text", "claim_sha256", "passage", "passage_text", "passage_sha256", "page_sha256", "locator", "source",
  "prompt_id", "prompt_version",
] as const;

/** The bundle for one claim and one passage offered as its support, from the records and source text as they
 * are. `hints` are the neighbour hints intake classifies and hands over (SD-016 section 3, slice 3c); with none
 * given, the `ibid` and `pronoun` kinds are absent from the context. */
export function prepareSupport(corpus: Corpus, texts: SourceTexts, claim: string, passage: string, hints: readonly NeighbourHint[] = []): SupportInput {
  const record = claimsById(corpus).get(claim);
  if (!record) throw new InvalidInput(`No claim in effect has the ID ${claim}.`);
  if (record.problems.some((p) => p.reason === "record_invalid")) throw new InvalidInput(`The claim ${claim} breaks a record rule. \`check\` explains it.`);
  if (claimText(record).trim() === "") throw new InvalidInput(`The claim ${claim} has no text.`);
  if (!supportingPassages(corpus, claim).passages.has(passage)) {
    throw new InvalidInput(`The claim ${claim} does not reach the passage ${passage} through an attestation in effect with stance supports or partly_supports, so there is no support to judge. Link it first, through a note that names the passage.`);
  }
  const state = passageState(corpus, texts, passage);
  if (state.state !== "ok") throw new InvalidInput(`The passage ${passage} cannot be judged: ${state.why.join("; ")}.`);
  const data = state.record!.data!;
  if (state.record!.problems.some((p) => p.reason === "record_invalid")) throw new InvalidInput(`The passage ${passage} breaks a record rule. \`check\` explains it.`);
  const context = prepareContext(corpus, claim, hints);
  return {
    schema: SUPPORT_INPUT_SCHEMA,
    claim, claim_text: claimText(record), claim_sha256: sha256(claimText(record)),
    passage, passage_text: exactOf(data), passage_sha256: sha256(exactOf(data)), page_sha256: pageDigests(data),
    locator: { ...(isObject(data.locator) ? data.locator : {}) }, source: state.source!,
    prompt_id: SUPPORT_PROMPT.id, prompt_version: SUPPORT_PROMPT.version,
    context: context.context, ...(context.context_omitted !== undefined ? { context_omitted: context.context_omitted } : {}),
  };
}

export interface NeededPair { claim: string; passage: string; why: "missing" | "stale" | "record_unreadable"; source: string }

/** One implicit reference `support list` shows (SD-016 slice 4c): a claim cited nowhere whose wording a bare manuscript sentence alludes to. IDs and one locus only, no text at all (FR-61), as every entry of the list holds. */
export interface ImplicitReference {
  claim: string;
  /** What found the implicit reference. Today only the extracted allusion matcher does (SD-016 section 3); the union grows when another detector arrives. */
  kind: "allusion";
  /** Where the allusive sentence stands, named as `record trace` names sentences: `<chapter id>#<digest prefix>#<n>`. */
  locus: string;
}

export interface SupportList {
  schema: typeof SUPPORT_LIST_SCHEMA;
  /** Pairs with no current record, each of which `support prepare` can bundle. */
  needed: NeededPair[];
  /** Pairs that no record can be made for as things stand, and cited claims that reach no passage. */
  cannot_prepare: { claim: string; passage?: string; why: PairStatus | "no_source_passage"; detail: string }[];
  /** Pairs with a current record: what a model answered. */
  recorded: { claim: string; passage: string; verdict: Verdict; records: string[] }[];
  /** Claims cited nowhere whose wording a bare sentence alludes to (SD-016 slice 4c), scanned apart from `claimSupport()`, which holds cited claims only. Additive: a list written without this field stays valid, and readers ignore fields they do not know. */
  implicit: ImplicitReference[];
  cited_claims: number;
}

/**
 * The claims cited nowhere whose wording a bare sentence alludes to (SD-016
 * slice 4c): a separate scan of the active claims with the extracted matcher
 * (`allusion.ts`), because `claimSupport()` holds cited claims only and a claim
 * cited nowhere never enters it. Each entry holds the claim ID, the kind and the
 * locus of the allusive sentence, and no text at all (FR-61), as the rest of the
 * list holds none. The `reference.implicit` check (slice 4b) scans with the same
 * matcher, so the two agree on what an implicit reference is.
 */
function implicitReferences(corpus: Corpus): ImplicitReference[] {
  const held = new Set(cited(corpus).uses.flatMap((use) => use.claims));
  const out: ImplicitReference[] = [];
  for (const record of activeRecords(corpus, "claim")) {
    const id = idOf(record);
    // Rule 8 reads citation the same way: any use of a citation holds its claim, wherever it stands.
    if (id === undefined || held.has(id)) continue;
    const allusion = findAllusion(corpus, id);
    if (!allusion) continue;
    // The matcher chose a sentence this walk sees too, so its locus is always there.
    out.push({ claim: id, kind: "allusion", locus: allusionLocus(corpus, id, allusion.text)! });
  }
  return out;
}

/**
 * The locus of the sentence `findAllusion` matched, named as `record trace`
 * names sentences. It walks the chapters in the reading order the matcher reads
 * them and takes the first eligible sentence carrying those words, which is the
 * matcher's own choice (exact beats near, ties break by reading order) found
 * again through text equality: an earlier eligible sentence holding the same
 * words would have been chosen over the matched one instead. Eligibility mirrors
 * the matcher's: a sentence stands when it holds no citation and is not one of
 * the claim's own marked spans.
 */
function allusionLocus(corpus: Corpus, claim: string, text: string): string | undefined {
  for (const chapter of manuscriptOf(corpus).chapters) {
    const own = new Set<number>();
    for (const span of chapter.claims) if (span.ids.includes(claim)) for (const index of span.sentences) own.add(index);
    const loci = sentenceLoci(chapter);
    for (const [index, sentence] of chapter.sentences.entries()) {
      if (own.has(index) || sentence.citations.length > 0) continue;
      if (quotedText(sentence.text) === text) return loci[index];
    }
  }
  return undefined;
}

/** What `support list` gives. It holds IDs and no claim or source text (FR-61). */
export function supportList(corpus: Corpus, texts = new SourceTexts(corpus)): SupportList {
  const claims = claimSupport(corpus, texts);
  const list: SupportList = { schema: SUPPORT_LIST_SCHEMA, needed: [], cannot_prepare: [], recorded: [], implicit: implicitReferences(corpus), cited_claims: claims.length };
  for (const { id, claim, pairs } of claims) {
    if (pairs.length === 0) {
      list.cannot_prepare.push({ claim: id, why: "no_source_passage", detail: "no attestation in effect with a supporting stance reaches a passage" });
    }
    for (const pair of pairs) {
      const passage = pair.passage.id;
      if (pair.current.length > 0) {
        list.recorded.push({ claim: id, passage, verdict: pair.status as Verdict, records: pair.current.map((r) => r.id) });
        continue;
      }
      const broken = [claim, ...(pair.passage.record ? [pair.passage.record] : [])].some((f) => f.problems.some((p) => p.reason === "record_invalid"));
      if (pair.passage.state === "ok" && !broken && claimText(claim).trim() !== "") {
        list.needed.push({ claim: id, passage, why: pair.status as NeededPair["why"], source: pair.passage.source! });
      } else {
        list.cannot_prepare.push({ claim: id, passage, why: pair.status, detail: pair.passage.why.join("; ") || "the claim or passage record breaks a rule" });
      }
    }
  }
  return list;
}

/** The bundle a verdict answers no longer matches the project, so nothing is saved (CONTRACT-002 Error Semantics). */
export class StaleSupport extends Error {}

const ANSWER_FIELDS = ["model", "model_version", "separate_context", "verdict", "quoted", "problems", "explanation"] as const;

/** A judge's answer to one bundle. */
export interface SupportAnswer {
  model: string;
  model_version?: string;
  separate_context: boolean;
  verdict: Verdict;
  quoted: string;
  problems?: string[];
  explanation?: string;
}

/**
 * Why an answer cannot be saved, or nothing. It looks only at the answer and
 * the bundle's passage text, so a scorer can refuse exactly what `support
 * record` refuses.
 */
export function answerProblems(answer: JsonObject, passageText: string): string[] {
  const out: string[] = ["model", "quoted"].filter((name) => typeof answer[name] !== "string").map((name) => `\`${name}\` must be text`);
  for (const name of ["model_version", "explanation"] as const) {
    if (answer[name] !== undefined && typeof answer[name] !== "string") out.push(`\`${name}\` must be text`);
  }
  if (typeof answer.separate_context !== "boolean") out.push("`separate_context` must be true or false");
  if (!(VERDICTS as readonly unknown[]).includes(answer.verdict)) out.push(`\`verdict\` is one of ${VERDICTS.join(", ")}`);
  if (answer.problems !== undefined && (!Array.isArray(answer.problems) || answer.problems.some((p) => !(SUPPORT_PROBLEMS as readonly unknown[]).includes(p)))) {
    out.push(`\`problems\` is a list from ${SUPPORT_PROBLEMS.join(", ")}`);
  }
  if (out.length > 0) return out;
  return supportVerdictProblems(answer, passageText).map((p) => `\`${p.field}\`: ${PROBLEMS[p.code]}`);
}

/**
 * The record of one answer. The input is the bundle `support prepare` gave with
 * the answer's fields added. It is saved only while the bundle still says what
 * the project holds.
 */
export function planSupportRecord(corpus: Corpus, request: { input: string; now: Date; token: () => string; hints?: readonly NeighbourHint[] }): RecordWrite & { verdict: Verdict; model: string } {
  let parsed;
  try {
    parsed = parseJson(request.input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const input = parsed.value;
  if (!isObject(input)) throw new InvalidInput("The input must be one JSON object: the bundle `support prepare` gave, with the answer's fields.");
  if (input.schema !== SUPPORT_INPUT_SCHEMA) throw new InvalidInput(`The input's \`schema\` is ${SUPPORT_INPUT_SCHEMA}, as \`support prepare\` gave it.`);
  // `context` and its reason are additive (SD-016): an input made before them stays valid, and neither is
  // stored nor joins the field comparison below, so a record stays current when only the sentence changes
  // (FR-54). The digest the bundle carries is verified once, at record time (slice 5a, below).
  const known = new Set<string>([...INPUT_FIELDS, ...ANSWER_FIELDS, "context", "context_omitted"]);
  const unknown = Object.keys(input).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new InvalidInput(`The input has fields that are neither the bundle's nor the answer's: ${unknown.sort().join(", ")}.`);
  const absent = INPUT_FIELDS.filter((name) => input[name] === undefined);
  if (absent.length > 0) throw new InvalidInput(`The input lacks these fields of the bundle: ${absent.join(", ")}.`);
  const passageText = typeof input.passage_text === "string" ? input.passage_text : "";
  const wrong = answerProblems(input, passageText);
  if (wrong.length > 0) throw new InvalidInput(`This answer cannot be recorded. ${wrong.join(". ")}.`);
  if (!SUPPORT_PROMPTS.has(`${String(input.prompt_id)}/${String(input.prompt_version)}`)) {
    throw new InvalidInput(`This version of Stemma has no support prompt ${String(input.prompt_id)}/${String(input.prompt_version)}.`);
  }
  let now: SupportInput;
  try {
    // The same hints the caller built for `prepare` ride along (SD-016 section 3): the digest comparison below
    // runs against a bundle prepared with them, so a bundle carrying an `ibid` or `pronoun` hint must not fail
    // it with a spurious `stale_input` just because the hints differ here.
    now = prepareSupport(corpus, new SourceTexts(corpus), String(input.claim), String(input.passage), request.hints ?? []);
  } catch (error) {
    if (error instanceof InvalidInput) throw new StaleSupport(error.message);
    throw error;
  }
  // Which released prompt was used is the caller's; everything else must be what the project holds now.
  const differing = INPUT_FIELDS.filter((name) => !name.startsWith("prompt_")
    && canonical({ value: input[name]! }) !== canonical({ value: now[name] as never }));
  if (differing.length > 0) throw new StaleSupport(`These parts of the bundle are not what the project holds now: ${differing.join(", ")}.`);
  // Slice 5a catches the `prepare` -> `record` race (SD-016 section 2 rule 5): the judge answered about the
  // manuscript as `prepare` left it, so when the words around the citation moved since, the answer describes
  // text the project no longer holds and nothing is saved. The comparison covers the words themselves — sentence,
  // sides, heading chain and neighbours — and not the ledger (the review of 1d9968aa): recording mutates the
  // ledger, so a bundle prepared before an earlier recording must still record, and the error below blames only
  // the manuscript. It runs here alone — never stored, never joined into `differences()` — so a record stays
  // current when only the sentence changes afterwards (FR-54). An input made before `context` existed stays valid.
  if (input.context !== undefined) {
    const words = (ctx: { sentence?: unknown; before?: unknown; after?: unknown; section?: unknown; neighbours?: unknown } | null): string =>
      canonical(ctx === null ? null : { sentence: ctx.sentence ?? null, before: ctx.before ?? null, after: ctx.after ?? null, section: ctx.section ?? null, neighbours: ctx.neighbours ?? null });
    // An unusable `context` stands as "", which no fresh bundle equals, so it is refused as before.
    const held = input.context === null ? null : isObject(input.context) ? words(input.context) : "";
    const fresh = now.context == null ? null : words(now.context);
    if (held !== fresh) {
      throw new StaleSupport("The manuscript context around the citation changed since `support prepare` gave this bundle, so the judge would answer about words the project no longer holds. Only the manuscript words count here: the ledger moving between `prepare` and `record` is not staleness.");
    }
  }

  const id = `${KINDS.support_record!.prefix}${request.token()}`;
  const stamp = { at: stampTime(request.now), by: { kind: "model", name: String(input.model) } };
  const { schema: _s, locator: _l, source: _w, context: _c, context_omitted: _o, ...kept } = input;
  const record: JsonObject = { ...kept, schema: RECORD_SCHEMA, id, kind: "support_record", created: stamp, checked: stamp };
  // The words are kept as the passage writes them, so the record quotes the passage exactly even where the answer's white space differed.
  const span = findVerbatim(passageText, String(input.quoted))!;
  record.quoted = passageText.slice(span.start, span.end);
  if (Array.isArray(record.problems) && record.problems.length === 0) delete record.problems;
  for (const name of ["model_version", "explanation"] as const) if (record[name] === "") delete record[name];
  const text = canonical(record);
  return { id, path: recordPath("support_record", id), text, verdict: input.verdict as Verdict, model: String(input.model) };
}

/** The verdicts of current records whose judged claim is worded exactly as `sha256`, by passage (CONTRACT-006 J). */
export function judgedWordings(corpus: Corpus, texts: SourceTexts, digestOf: (text: string) => string): Map<string, Map<string, Verdict>> {
  const out = new Map<string, Map<string, Verdict>>();
  const claims = claimsById(corpus);
  for (const files of recordsByPair(corpus).values()) {
    const { claim, passage } = files[0]!.data!;
    const record = claims.get(String(claim));
    if (!record || record.problems.some((p) => p.reason === "record_invalid")) continue;
    // Only a link in effect keeps the passage offered as the claim's support.
    const links = supportingPassages(corpus, String(claim)).passages.get(String(passage));
    if (!links) continue;
    const pair = pairOf(corpus, texts, record, String(passage), links);
    if (pair.current.length === 0) continue;
    const key = digestOf(claimText(record));
    const byPassage = out.get(key) ?? new Map<string, Verdict>();
    out.set(key, byPassage);
    byPassage.set(String(passage), weakestVerdict([pair.status as Verdict, ...(byPassage.has(String(passage)) ? [byPassage.get(String(passage))!] : [])]));
  }
  return out;
}

/** Of several verdicts, the one that finds least support. */
export const weakestVerdict = (all: Verdict[]): Verdict =>
  all.includes("unsupported") ? "unsupported" : all.includes("partly_supported") ? "partly_supported" : "supported";
