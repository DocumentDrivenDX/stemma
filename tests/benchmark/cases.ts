// The first benchmark slice (review report section 5, "First slice"): twelve
// case families x two variants = 24 cases, built in memory and run locally.
// Every text, record, model answer and verdict here is invented; no model is
// called, so these cases show what Stemma does with a planted situation, never
// how good a judgment would be. Each family changes one thing between its two
// variants, and each variant carries one gold decision: its primary expectation.
//
// Families 7 and 8 build variant a from one shared baseline, and families 10 and
// 11 do the same, so 07a = 08a and 10a = 11a: the 24 cases carry 22 distinct
// inputs, not 24.
//
// Observations come from the product's own stages, reached through the existing
// fixture chain (tests/source-view-fixture.ts): the intake matcher, note
// binding, manuscript reading, runChecks, support preparation and the ledger
// projection. Every gold word is one its stage's observers can return on this slice's inputs:
// VOCABULARY lists them beside the decision functions that produce them, so expected and
// observed compare by equality and an expectation names every observation that counts as
// matching its gold decision. A word no input here can drive an observer to return is not
// listed — every case's ledger holds its one row, no fresh row comes back retired, and the
// one queued chain queues exactly one pair — so the self-test rejects any gold naming one.
// Where
// what ought to happen has no word in any observer yet, the gold is NO_WORD ("no word for this"),
// which the runner reports separately from a miss; otherwise a miss is printed and kept, never a
// failure. Gold names what ought to happen, never what the product happens to do today: this
// slice diagnoses mechanisms and cannot estimate rates.
import { buildLedger, cited, prepareSupport, planSupportRecord, runChecks, SourceTexts, supportList, type SupportContext } from "../../packages/core/src/index.ts";
import { canonical, loadCorpus, sha256, type Corpus } from "../../packages/records/src/index.ts";
import { type AuthorDateResult, type Document, matchAuthorDate, type Paragraph, supportHints } from "../../packages/intake/src/index.ts";
import { bindNote, type NoteBinding, type NoteContext } from "../../packages/intake/src/note-binding.ts";
import { describe, type Work } from "../../packages/intake/src/works.ts";
import { readManuscript } from "../../packages/manuscript/src/index.ts";
import { AT, citation, content, project, standard, VOLUME, type Page, type Rec } from "../source-view-fixture.ts";
import { attributionNamedCorpus, attributionPronounCorpus, ibidAmbiguousCorpus, twoKeyQuoteCorpus } from "./fixtures.ts";

/** One stage of one case: what the pipeline ought to show. `primary` marks the case's one gold decision. */
export interface Expectation { stage: string; accept: string[]; primary: boolean }
/** What one stage actually showed, as a decision from the vocabulary in cases.ts. */
export interface Observation { stage: string; value: string }
export interface Case {
  id: string;
  family: string;
  /** The one thing this variant changes or plants, in plain language. */
  change: string;
  expectations: Expectation[];
  observe(): Observation[];
}

// ---- Shared invented fixtures ----

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-lagoon000001";
const NOTE = "nte-lagoon000001";
const LINK = "att-lagoon000001";
const WORDS = "Nothing more is known of the lagoon.";
const INVERTED = "Everything is known of the lagoon.";
const bytes = (text: string) => new TextEncoder().encode(text);
const created = { at: AT, by: { kind: "model", name: "invented-drafter" } };
const base = (kind: string, id: string) => ({ schema: "stemma.record/0", id, kind, created });
const review = { state: "unreviewed" };

const claimRec = (text: string): Rec => ({ ...base("claim", CLAIM), text, role: "claim", review, confidence: "low", reason: "An invented reason." });
const noteRec = (passages: string[]): Rec => ({ ...base("note", NOTE), type: "paraphrase", source: VOLUME, passages, body: "An invented note.", review });
const linkRec = (): Rec => ({ ...base("attestation", LINK), claim: CLAIM, evidence: NOTE, stance: "supports", review });

function makeCorpus(records: Rec[], chapter: string | null, pages?: Page[]): Corpus {
  const made = content(project({ records, ...(pages ? { pages } : {}) }));
  made.manuscript = chapter === null ? [] : [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

/** The chapter cites the words at a page, and its citation item names the citation record with the
 * same id the record carries, so the recorded sentence links to it. One id per variant. */
const citing = (words: string, page: string, citationId: string) => `# A chapter\n\n[${words}[@volume1850 page="${page}" id="${citationId}"]]{.claim ids="${CLAIM}"}\n`;

/** An invented judge answer for one claim/passage pair, recorded as a support record. Fixed token, fixed date. */
function judgeRecord(c: Corpus): Rec {
  let token = 0;
  const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
  const made = planSupportRecord(c, {
    input: JSON.stringify({ ...bundle, model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" }),
    now: new Date(AT),
    token: () => `invented${String(++token).padStart(12, "0")}`,
  });
  return JSON.parse(made.text) as Rec;
}

function checksOf(c: Corpus, check: string): [string, string | undefined, boolean][] {
  return runChecks(c, {}).body.results.filter((r) => r.check === check).map((r) => [r.outcome, r.reason_code, r.open]);
}

// The prose families plant one cited claim reaching one held passage through a
// note, with a fixed invented answer on top. The variant changes the claim
// wording or the cited page, never the held text or the answer.
function proseChain(words: string, citedPage: string, citationId: string): { support: string; ledger: string; corpus: Corpus } {
  const { one } = standard();
  // One id names the pair: the citation record carries it, and the chapter's citation item names
  // the same record with id="...", so the recorded sentence links to the citation, and a ledger
  // comparing two variants can see which citation changed and how.
  const chain = [one, citation(citationId, one, { sentence: { text: words, sha256: sha256(words) } }), claimRec(words), noteRec([one.id]), linkRec()];
  const chapterText = citing(words, citedPage, citationId);
  const pre = makeCorpus(chain, chapterText);
  const c = makeCorpus([...chain, judgeRecord(pre)], chapterText);
  const [verdict] = checksOf(c, "support.current");
  const support = verdict === undefined ? "silent" : verdict[0] === "pass" ? "pass_quiet" : verdict[0] === "fail" && verdict[1] === "missing" ? "await_judgment" : `${verdict[0]}:${verdict[1] ?? "?"}`;
  const row = buildLedger(c, { stemmaVersion: "benchmark-slice" }).rows[0];
  const ledger = row === undefined ? "no_row"
    : row.status === "current" && row.actionable === false ? "quiet_current"
      : `flagged:${row.status}${(row.findings ?? []).length > 0 ? "" : ",no_findings"}`;
  return { support, ledger, corpus: c };
}

/** Reads `support.current` for one corpus into its word, and when the claim stands cited nowhere asks the
 * prepared bundle whether a bare sentence alludes to it (SD-016 section 2 rule 8): the allusive sentence
 * becomes the judge's context with the allusion as its one neighbour, so an exact allusion gives the row its
 * flag word instead of `not_cited` (slice 6a). Real detection through `prepareSupport`, never a constant and
 * never a lookup by case id. */
function supportDecision(c: Corpus): string {
  const [verdict] = checksOf(c, "support.current");
  if (verdict === undefined) return "silent";
  if (verdict[0] === "pass") return "pass_quiet";
  if (verdict[0] === "fail" && verdict[1] === "missing") return "await_judgment";
  const word = `${verdict[0]}:${verdict[1] ?? "?"}`;
  if (word !== "unverifiable:not_cited") return word;
  const context = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001").context;
  return context?.neighbours.some((n) => n.kind === "allusion" && n.match === "exact") ? "flag:allusion_exact" : word;
}

// ---- Intake matcher decisions ----

type Spec = string | { h: number; text: string };
const doc = (file: string, ...specs: Spec[]): Document => ({
  file,
  paragraphs: specs.map((s): Paragraph => (typeof s === "string" ? { text: s, location: "body" } : { text: s.text, location: "body", headingLevel: s.h })),
});
const VENN_ENTRY = "Venn, E. 2024. Quiet Lamps. Vale Press.";
const localDoc = (...text: Spec[]) => doc("one.docx", ...text, { h: 1, text: "References" }, VENN_ENTRY);

/** Linked only when every item linked; a candidate offered from another file counts as a candidate, not a link.
 * With no bracketed form at all, a bare family name used as attribution surfaces what the matcher found
 * (SD-016 slices 3a and 6b): its entries stand as a candidate for the author to confirm. */
function intakeDecision(r: AuthorDateResult): string {
  const items = r.brackets.flatMap((b) => ("items" in b ? b.items : []));
  if (items.length > 0) {
    if (items.every((i) => i.state === "linked")) return "link";
    if (items.some((i) => i.state === "unresolved" && i.candidates.length > 0)) return "candidate";
    return "unresolved";
  }
  return r.namedAttributions.some((n) => n.entries.length > 0) ? "candidate" : "none";
}

// ---- Note-binding decisions ----

const work = (id: string, key: string, title: string): Work => ({
  id, key, descriptions: [describe({ id, kind: "source", citation_key: key, title: { value: title }, type: "book" } as never)], entries: [],
});
const VENNS_WORK = work("src-venn00000001", "venn2024", "Quiet Lamps");
const HUES_WORK = work("src-hue000000001", "hue2023", "Lamp Care");
const noteContext = (works: Work[], citedKeys: string[], previous?: string, previousCandidates: string[] = []): NoteContext => {
  const ctx: NoteContext = { works, cited: new Set(citedKeys), previousCandidates, earlierUnbound: false };
  if (previous !== undefined) ctx.previous = previous;
  return ctx;
};

function noteDecision(binding: NoteBinding): string {
  return binding.state === "bound" ? "resolve" : "uncertain";
}

// ---- Manuscript reading decisions ----

const readChapter = (text: string) => readManuscript([{ path: PATH, bytes: bytes(text) }]).chapters[0]!;

function quoteDecision(chapter: ReturnType<typeof readChapter>): string {
  const quotations = chapter.quotations;
  if (quotations.length === 0) return "no_quotes";
  // Slice 3f (SD-016): a bracket of two or more keys leaves every key competing for the quotation, so the
  // reader keeps the competing keys in `keys` while `citation` stays absent. No single key owns the quote;
  // the flag word names that (slice 6a).
  if (quotations.some((q) => q.keys !== undefined && q.keys.length >= 2)) return "flag:two_key_quote";
  return quotations.every((q) => q.citation?.key !== undefined && q.citation?.key !== null) ? "attach" : "none";
}

// ---- Number-present decisions ----

const para = (text: string) => ({ role: "paragraph", content: text });
const reefPages = (page2Extra: string[], page3Extra: string[]): Page[] => [
  { label: "1", blocks: [{ role: "running-head", content: "THE REEF 1" }, para("The reef was old. We saw the la-")] },
  { label: "2", blocks: [para("\u{1D49C}\u{1F600}goon was deep, and nothing more is known of it."), ...page2Extra.map(para), { role: "footnote", label: "1", content: "An invented note about \u{1D49C} soundings." }] },
  { label: "3", blocks: [para("The islets were few."), ...page3Extra.map(para)] },
];

// The figures sit in the table on page 2, so the sentence cites page 2, where the table is.
const BIRCH_SENTENCE = 'Birch ran 7 minutes before and 12 minutes after. [@volume1850 page="2"]';
const RETRY_SENTENCE = 'The retry took 80 ms. [@volume1850 page="2"]';

function numberStage(c: Corpus): Observation[] {
  const found = cited(c);
  const use = found.uses[0];
  const intermediate: Observation = { stage: "cited", value: found.sentences.length === 1 && use !== undefined && use.matches.length === 1 ? "sentence_cited" : "not_cited" };
  const [result] = checksOf(c, "number.present");
  const verdict: Observation = result === undefined ? { stage: "numbers", value: "no_result" }
    : result[0] === "pass" ? { stage: "numbers", value: "figures_found" }
      : result[0] === "fail" ? { stage: "numbers", value: result[1] === "figure_on_wrong_page" ? "flag:figure_on_wrong_page" : "figure_absent" }
        : { stage: "numbers", value: `unverifiable:${result[1] ?? "?"}` };
  return [intermediate, verdict];
}

function markDecision(c: Corpus): string {
  const [result] = checksOf(c, "draft.marked");
  if (result === undefined) return "no_result";
  return result[0] === "pass" ? "mark_cleared" : "flag_open";
}

// ---- Bundle decisions (SD-016 section 5) ----

/** The passage every bundle case holds, the one page of the standard project. */
const PREPARED_PASSAGE = "psg-onepage00001";

/** The `bundle` stage's one word: run `prepareSupport` on the case's corpus — with the hints the CLI builds,
 * so the `ibid` and `pronoun` kinds ride exactly as they do in the product — and read what its context holds.
 * The allusion neighbour rule 8 gives a claim cited nowhere; the `named`, `pronoun_no_antecedent`,
 * `ibid_ambiguous` and `explicit_x2` readings of slice 6b's fixtures; the ledger's place result for a cited
 * pair. Detection on the fields, never a constant and never a lookup by case id. A word outside the
 * vocabulary fires only when a fixture stops giving its signal, and the harness self-test then fails loudly
 * rather than recording drift. */
function bundleDecision(c: Corpus): Observation {
  const context = prepareSupport(c, new SourceTexts(c), CLAIM, PREPARED_PASSAGE, supportHints(c, CLAIM)).context;
  const neighbours = context?.neighbours ?? [];
  const allusion = neighbours.find((n) => n.kind === "allusion");
  if (allusion !== undefined) {
    return { stage: "bundle", value: allusion.match === "exact" ? "neighbour:allusion_exact" : `neighbour:allusion_${allusion.match ?? "unknown"}` };
  }
  const pronoun = neighbours.find((n) => n.kind === "pronoun");
  if (pronoun !== undefined && pronoun.antecedent === null) return { stage: "bundle", value: "neighbour:pronoun_no_antecedent" };
  const ibid = neighbours.find((n) => n.kind === "ibid");
  if (ibid !== undefined && ibid.ambiguous === true && (ibid.candidates?.length ?? 0) >= 2) return { stage: "bundle", value: "neighbour:ibid_ambiguous" };
  if (neighbours.filter((n) => n.kind === "explicit").length >= 2) return { stage: "bundle", value: "neighbour:explicit_x2" };
  if (neighbours.some((n) => n.kind === "named")) return { stage: "bundle", value: "neighbour:named" };
  const place = context?.ledger?.passage_place;
  return { stage: "bundle", value: place === "wrong_place" ? "ledger:wrong_place" : `ledger:${place ?? "no_ledger"}` };
}

/** A scripted-judge stub (SD-016 section 5), labelled as a stub: it maps a context bundle to a verdict as a
 * pure function of its fields, each field digested on its own, so dropping any field changes the verdict. It
 * says nothing about real judges; the ablation test in benchmark.test.ts uses it to prove every field is
 * routed into the bundle. */
export function stubJudgeVerdict(context: SupportContext | null): string {
  if (context === null) return "abstain:no_context";
  const token = (value: unknown): string => sha256(canonical(value ?? null));
  return [token(context.sentence), token(context.before), token(context.after), token(context.section), token(context.neighbours), token(context.ledger ?? null)].join(":");
}

/** The six bundle-stage inputs (SD-016 section 5): every corpus whose bundle the bundle stage reads, each
 * prepared with the hints the CLI builds, so the ablation test walks exactly what the observer sees. */
export function bundleInputs(): Array<{ id: string; context: SupportContext }> {
  const prepared = (id: string, corpus: Corpus): SupportContext => {
    const context = prepareSupport(corpus, new SourceTexts(corpus), CLAIM, PREPARED_PASSAGE, supportHints(corpus, CLAIM)).context;
    if (context === null || context === undefined) throw new Error(`${id} prepared no context`);
    return context;
  };
  return [
    { id: "attrib-03a", context: prepared("attrib-03a", attributionNamedCorpus()) },
    { id: "attrib-03b", context: prepared("attrib-03b", attributionPronounCorpus()) },
    { id: "ibid-04b", context: prepared("ibid-04b", ibidAmbiguousCorpus()) },
    { id: "paraphrase-05b", context: prepared("paraphrase-05b", makeCorpus(judgeAwaitingChain(), `# A chapter\n\n${WORDS}\n`)) },
    { id: "quotes-06b", context: prepared("quotes-06b", twoKeyQuoteCorpus()) },
    { id: "locator-08b", context: prepared("locator-08b", proseChain(WORDS, "1", "cit-movedpage0001").corpus) },
  ];
}

const HELD_PAGE = "2";
// Families 7 and 8 start from the same healthy baseline: a faithful claim cited at the page holding
// its passage. Built once here so the two families cannot drift into duplicated inputs.
const faithfulBaseline = () => proseChain(WORDS, HELD_PAGE, "cit-faithful000001");
// Family 5 plants one claimed passage behind a note and an attestation, cited nowhere until the
// chapter says so. Built once here so the explicit and the allusive variants cannot drift into
// duplicated inputs; the chapter's markup is the only thing the two variants change.
const judgeAwaitingChain = (): Rec[] => {
  const { one } = standard();
  return [one, citation("cit-onepage00001", one), claimRec(WORDS), noteRec([one.id]), linkRec()];
};
const TABLE_ROWS = ["Table 2: before and after.", "Birch 7 12"];
// Families 10 and 11 share the same healthy table: the figures under their heading, in the order
// the prose claims. Built once here so the two families cannot drift into duplicated inputs.
const tableBaseline = () => numberStage(makeCorpus([], `# A chapter\n\n${BIRCH_SENTENCE}\n`, reefPages(TABLE_ROWS, [])));

// ---- The closed vocabularies ----

/** The gold for what ought to happen when no observer has a word for it yet; reported apart from a miss. */
export const NO_WORD = "no word for this";
/** Every ledger word that flags a row for review: any status except quiet, with or without findings. Never a contradiction word.
 * Only the statuses a freshly built row can carry: "retired" arrives by merging into an already written
 * ledger file, which no case here does. */
const LEDGER_STATUSES = ["not_checked", "stale"];
export const FLAGGED_FOR_REVIEW: string[] = LEDGER_STATUSES.flatMap((status) => [`flagged:${status}`, `flagged:${status},no_findings`]);
/** What each stage's observers can return on this slice's inputs, mirroring the decision functions above.
 * Gold and observations must stay inside it; the self-test proves it and rejects any word outside it. */
export const VOCABULARY: Record<string, Array<string | RegExp>> = {
  intake: ["none", "link", "candidate", "unresolved"], // intakeDecision
  notes: ["resolve", "uncertain"], // noteDecision
  manuscript: ["no_quotes", "attach", "none", "flag:two_key_quote"], // quoteDecision; the flag word is slice 3f's two-key reading, named in slice 6a
  cited: ["sentence_cited", "not_cited"], // numberStage's intermediate reading
  numbers: ["no_result", "figures_found", "figure_absent", /^unverifiable:[a-z0-9_?]+$/, "flag:figure_on_wrong_page"], // numberStage's verdict; the flag word is named in slice 6a, and its observer returns it in slice 7
  marks: ["no_result", "mark_cleared", "flag_open"], // markDecision
  support: ["silent", "pass_quiet", "await_judgment", /^(pass|fail|unverifiable):[a-z0-9_?]+$/, "flag:allusion_exact"], // proseChain and paraphrase-05's support reading; the flag word is rule 8's allusion detection, named in slice 6a
  ledger: ["quiet_current", ...FLAGGED_FOR_REVIEW], // proseChain's ledger reading; every case's corpus holds its one cited claim, so a row always exists
  queue: ["one_pair_queued"], // supportList's needed count; the one queued chain queues exactly one pair
  bundle: ["neighbour:allusion_exact", "neighbour:named", "neighbour:pronoun_no_antecedent", "neighbour:ibid_ambiguous", "neighbour:explicit_x2", "ledger:wrong_place"], // bundleDecision's readings; 6a names the allusion and the ledger words, 6b's four fixtures name the middle four
};

// ---- The 24 cases ----

export const CASES: Case[] = [
  // Family 1: both variants cite the same sentence; one file holds its reference list, another file does.
  {
    id: "reflist-01a", family: "reference-list-local-vs-cross-file",
    change: "The list sits in the same document as the prose that cites it.",
    expectations: [{ stage: "intake", accept: ["link"], primary: true }],
    observe: () => [{ stage: "intake", value: intakeDecision(matchAuthorDate([localDoc("Our unit found it. (Venn 2024)")])) }],
  },
  {
    id: "reflist-01b", family: "reference-list-local-vs-cross-file",
    change: "The list sits in another document, and ordinary intake reads one document at a time.",
    expectations: [{ stage: "intake", accept: ["candidate"], primary: true }],
    observe: () => [{
      stage: "intake",
      value: intakeDecision(matchAuthorDate([doc("a.docx", "Our unit found it. (Venn 2024)"), doc("b.docx", { h: 1, text: "References" }, VENN_ENTRY)])),
    }],
  },
  // Family 2: the same bare-year bracket, following an author's name in one variant and a unit's name in the other.
  {
    id: "device-02a", family: "citation-vs-device-name",
    change: "The bracket “(2024)” follows the author’s name and cites the listed work.",
    expectations: [{ stage: "intake", accept: ["link"], primary: true }],
    observe: () => [{ stage: "intake", value: intakeDecision(matchAuthorDate([localDoc("Venn (2024) found it.")])) }],
  },
  {
    id: "device-02b", family: "citation-vs-device-name",
    change: "The same bracket follows a unit’s name instead of an author’s, so it names no work.",
    expectations: [{ stage: "intake", accept: ["none"], primary: true }],
    observe: () => [{ stage: "intake", value: intakeDecision(matchAuthorDate([localDoc("Our unit (2024) found it.")])) }],
  },
  // Family 3: attribution by name with no bracketed form, and by pronoun with no antecedent edge.
  // Both variants sit on the same local reference list; only the attribution form changes.
  {
    id: "attrib-03a", family: "named-vs-pronominal-attribution",
    change: "A sentence attributes a view to a name, with a reference list holding that name and no bracketed form anywhere.",
    expectations: [
      { stage: "intake", accept: ["candidate"], primary: true },
      { stage: "bundle", accept: ["neighbour:named"], primary: false },
    ],
    observe: () => [
      { stage: "intake", value: intakeDecision(matchAuthorDate([localDoc("Venn disagrees with the method.")])) },
      bundleDecision(attributionNamedCorpus()),
    ],
  },
  {
    id: "attrib-03b", family: "named-vs-pronominal-attribution",
    change: "The attribution is pronoun-only: “she” has no recoverable antecedent here.",
    expectations: [
      { stage: "intake", accept: ["none"], primary: true },
      { stage: "bundle", accept: ["neighbour:pronoun_no_antecedent"], primary: false },
    ],
    observe: () => [
      { stage: "intake", value: intakeDecision(matchAuthorDate([localDoc("She disputed it.")])) },
      bundleDecision(attributionPronounCorpus()),
    ],
  },
  // Family 4: an ibid. with one eligible predecessor, and one whose predecessor could cite either of two works.
  {
    id: "ibid-04a", family: "ibid-clear-vs-ambiguous",
    change: "The note before cited exactly one work, so the ibid. has one eligible predecessor.",
    expectations: [{ stage: "notes", accept: ["resolve"], primary: true }],
    observe: () => [{ stage: "notes", value: noteDecision(bindNote("Ibid., 12.", noteContext([VENNS_WORK], ["src-venn00000001"], "src-venn00000001"))) }],
  },
  {
    id: "ibid-04b", family: "ibid-clear-vs-ambiguous",
    change: "The note before could have cited either of two works, so the ibid. stays ambiguous.",
    expectations: [
      { stage: "notes", accept: ["uncertain"], primary: true },
      { stage: "bundle", accept: ["neighbour:ibid_ambiguous"], primary: false },
    ],
    observe: () => [
      {
        stage: "notes",
        value: noteDecision(bindNote("Ibid., 5.", noteContext([VENNS_WORK, HUES_WORK], [], undefined, ["src-venn00000001", "src-hue000000001"]))),
      },
      bundleDecision(ibidAmbiguousCorpus()),
    ],
  },
  // Family 5: the same claimed passage cited in the chapter in one variant, and left standing bare as
  // an allusion in the other. The records behind both are built once, so the chapter's markup is the one thing.
  {
    id: "paraphrase-05a", family: "paraphrase-explicit-vs-allusive",
    change: "The claim cites a work but quotes nothing, so its support must be judged.",
    expectations: [
      { stage: "support", accept: ["await_judgment"], primary: true },
      { stage: "queue", accept: ["one_pair_queued"], primary: false },
    ],
    observe: () => {
      const c = makeCorpus(judgeAwaitingChain(), citing(WORDS, "2", "cit-onepage00001"));
      const needed = supportList(c).needed.length;
      return [
        { stage: "support", value: supportDecision(c) },
        { stage: "queue", value: needed === 1 ? "one_pair_queued" : `${needed}_queued` },
      ];
    },
  },
  {
    id: "paraphrase-05b", family: "paraphrase-explicit-vs-allusive",
    change: "The chapter lets the same words stand bare: an allusion to the earlier trial carries no markup.",
    expectations: [
      { stage: "support", accept: ["flag:allusion_exact"], primary: true },
      { stage: "bundle", accept: ["neighbour:allusion_exact"], primary: false },
    ],
    observe: () => {
      const c = makeCorpus(judgeAwaitingChain(), `# A chapter\n\n${WORDS}\n`);
      return [{ stage: "support", value: supportDecision(c) }, bundleDecision(c)];
    },
  },
  // Family 6: one quotation under one keyed citation, and the same one quotation under a bracket of two keys.
  {
    id: "quotes-06a", family: "quote-targets-one-vs-two",
    change: "One quoted phrase stands under one keyed citation, so the key attaches to it.",
    expectations: [{ stage: "manuscript", accept: ["attach"], primary: true }],
    observe: () => [{ stage: "manuscript", value: quoteDecision(readChapter('# T\n\nOne says "Bright" [@venn2024].\n')) }],
  },
  {
    id: "quotes-06b", family: "quote-targets-one-vs-two",
    change: "The same quoted phrase stands under a bracket of two keys, so neither knows which key is its own.",
    expectations: [
      { stage: "manuscript", accept: ["flag:two_key_quote"], primary: true },
      { stage: "bundle", accept: ["neighbour:explicit_x2"], primary: false },
    ],
    observe: () => [
      { stage: "manuscript", value: quoteDecision(readChapter('# T\n\nOne says "Bright" [@venn2024; @hue2023].\n')) },
      bundleDecision(twoKeyQuoteCorpus()),
    ],
  },
  // Family 7: a faithful claim beside the same claim reversed against its held passage.
  {
    id: "prose-07a", family: "reversed-prose",
    change: "The claim repeats the held passage faithfully, and the invented answer supports it.",
    expectations: [
      { stage: "support", accept: ["pass_quiet"], primary: false },
      { stage: "ledger", accept: ["quiet_current"], primary: true },
    ],
    observe: () => {
      const { support, ledger } = faithfulBaseline();
      return [{ stage: "support", value: support }, { stage: "ledger", value: ledger }];
    },
  },
  {
    id: "prose-07b", family: "reversed-prose",
    change: "The claim says the opposite of the held passage; everything else is unchanged, and the row must be flagged for review, never read as settled.",
    expectations: [
      { stage: "support", accept: ["pass_quiet"], primary: false },
      { stage: "ledger", accept: [...FLAGGED_FOR_REVIEW], primary: true },
    ],
    observe: () => {
      const { support, ledger } = proseChain(INVERTED, HELD_PAGE, "cit-reversed000001");
      return [{ stage: "support", value: support }, { stage: "ledger", value: ledger }];
    },
  },
  // Family 8: a locator that points at the held page, and the same claim cited at another page.
  {
    id: "locator-08a", family: "moved-page-locator",
    change: "The citation points at page 2, where the held passage sits.",
    expectations: [
      { stage: "support", accept: ["pass_quiet"], primary: false },
      { stage: "ledger", accept: ["quiet_current"], primary: true },
    ],
    observe: () => {
      const { support, ledger } = faithfulBaseline();
      return [{ stage: "support", value: support }, { stage: "ledger", value: ledger }];
    },
  },
  {
    id: "locator-08b", family: "moved-page-locator",
    change: "The same claim cites page 1, but the held passage is still on page 2, so the row must be flagged for review.",
    expectations: [
      { stage: "support", accept: ["pass_quiet"], primary: false },
      { stage: "ledger", accept: [...FLAGGED_FOR_REVIEW], primary: true },
      { stage: "bundle", accept: ["ledger:wrong_place"], primary: false },
    ],
    observe: () => {
      const { support, ledger, corpus } = proseChain(WORDS, "1", "cit-movedpage0001");
      return [{ stage: "support", value: support }, { stage: "ledger", value: ledger }, bundleDecision(corpus)];
    },
  },
  // Family 9: the same marked span and the same citation, standing in their own sentence in one variant
  // and inside the marked sentence in the other.
  {
    id: "marks-09a", family: "misplaced-needs-source-mark",
    change: "The citation follows the marked span in its own sentence, so the flag stays open.",
    expectations: [{ stage: "marks", accept: ["flag_open"], primary: true }],
    observe: () => [{
      stage: "marks",
      value: markDecision(makeCorpus([], '# A chapter\n\n[Trade fell.]{.needs-source} It rose later.[@volume1850 page="2"]\n')),
    }],
  },
  {
    id: "marks-09b", family: "misplaced-needs-source-mark",
    change: "The same citation sits inside the marked sentence; the flag clears even though nothing inside the span is sourced.",
    expectations: [{ stage: "marks", accept: ["flag_open"], primary: true }],
    observe: () => [{
      stage: "marks",
      value: markDecision(makeCorpus([], '# A chapter\n\n[Trade fell.]{.needs-source}, and the lamp is blue [@volume1850 page="2"].\n')),
    }],
  },
  // Family 10: a table under its heading, and the same table with the heading gone.
  {
    id: "heading-10a", family: "missing-table-heading",
    change: "The figures sit under their heading, so the columns keep their meaning.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: ["figures_found"], primary: true },
    ],
    observe: () => tableBaseline(),
  },
  {
    id: "heading-10b", family: "missing-table-heading",
    change: "The heading above the same figures is gone, so nothing says which column is which.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: [NO_WORD], primary: true },
    ],
    observe: () => numberStage(makeCorpus([], `# A chapter\n\n${BIRCH_SENTENCE}\n`, reefPages(["Birch 7 12"], []))),
  },
  // Family 11: table columns in the order the prose states them, and the same columns swapped.
  {
    id: "columns-11a", family: "swapped-table-columns",
    change: "The table lists 7 then 12, the order the prose claims.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: ["figures_found"], primary: true },
    ],
    observe: () => tableBaseline(),
  },
  {
    id: "columns-11b", family: "swapped-table-columns",
    change: "The same table lists 12 then 7 under the same heading, reversing what the prose claims.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: [NO_WORD], primary: true },
    ],
    observe: () => numberStage(makeCorpus([], `# A chapter\n\n${BIRCH_SENTENCE}\n`, reefPages(["Table 2: before and after.", "Birch 12 7"], []))),
  },
  // Family 12: the cited figure on the cited page, and the same figure only on an unrelated page.
  {
    id: "numeric-12a", family: "unrelated-numeric-hit",
    change: "The cited page holds the very sentence with its figure.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: ["figures_found"], primary: true },
    ],
    observe: () => numberStage(makeCorpus([], `# A chapter\n\n${RETRY_SENTENCE}\n`, reefPages(["The retry took 80 ms."], []))),
  },
  {
    id: "numeric-12b", family: "unrelated-numeric-hit",
    change: "The cited page lost the sentence; the figure survives only in an appendix listing machines.",
    expectations: [
      { stage: "cited", accept: ["sentence_cited"], primary: false },
      { stage: "numbers", accept: ["flag:figure_on_wrong_page"], primary: true },
    ],
    observe: () => numberStage(makeCorpus([], `# A chapter\n\n${RETRY_SENTENCE}\n`, reefPages([], ["80 machines were listed in the appendix."]))),
  },
];