import { buildLedger, cited, prepareSupport, planSupportRecord, runChecks, SourceTexts, supportList, type SupportContext } from "../../packages/core/src/index.ts";
import { canonical, loadCorpus, sha256, type Corpus } from "../../packages/records/src/index.ts";
import { type AuthorDateResult, type Document, matchAuthorDate, type Paragraph, supportHints } from "../../packages/intake/src/index.ts";
import { bindNote, type NoteBinding, type NoteContext } from "../../packages/intake/src/note-binding.ts";
import { describe, type Work } from "../../packages/intake/src/works.ts";
import { readManuscript } from "../../packages/manuscript/src/index.ts";
import { AT, citation, content, project, standard, VOLUME, type Page, type Rec } from "../source-view-fixture.ts";
import { attributionNamedCorpus, attributionPronounCorpus, ibidAmbiguousCorpus, twoKeyQuoteCorpus } from "./fixtures.ts";

export interface Expectation { stage: string; accept: string[]; primary: boolean }
export interface Observation { stage: string; value: string }
export interface Case {
  id: string;
  family: string;
  change: string;
  expectations: Expectation[];
  observe(): Observation[];
}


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

const citing = (words: string, page: string, citationId: string) => `# A chapter\n\n[${words}[@volume1850 page="${page}" id="${citationId}"]]{.claim ids="${CLAIM}"}\n`;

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

function proseChain(words: string, citedPage: string, citationId: string): { support: string; ledger: string; corpus: Corpus } {
  const { one } = standard();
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


type Spec = string | { h: number; text: string };
const doc = (file: string, ...specs: Spec[]): Document => ({
  file,
  paragraphs: specs.map((s): Paragraph => (typeof s === "string" ? { text: s, location: "body" } : { text: s.text, location: "body", headingLevel: s.h })),
});
const VENN_ENTRY = "Venn, E. 2024. Quiet Lamps. Vale Press.";
const localDoc = (...text: Spec[]) => doc("one.docx", ...text, { h: 1, text: "References" }, VENN_ENTRY);

function intakeDecision(r: AuthorDateResult): string {
  const items = r.brackets.flatMap((b) => ("items" in b ? b.items : []));
  if (items.length > 0) {
    if (items.every((i) => i.state === "linked")) return "link";
    if (items.some((i) => i.state === "unresolved" && i.candidates.length > 0)) return "candidate";
    return "unresolved";
  }
  return r.namedAttributions.some((n) => n.entries.length > 0) ? "candidate" : "none";
}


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


const readChapter = (text: string) => readManuscript([{ path: PATH, bytes: bytes(text) }]).chapters[0]!;

function quoteDecision(chapter: ReturnType<typeof readChapter>): string {
  const quotations = chapter.quotations;
  if (quotations.length === 0) return "no_quotes";
  if (quotations.some((q) => q.keys !== undefined && q.keys.length >= 2)) return "flag:two_key_quote";
  return quotations.every((q) => q.citation?.key !== undefined && q.citation?.key !== null) ? "attach" : "none";
}


const para = (text: string) => ({ role: "paragraph", content: text });
const reefPages = (page2Extra: string[], page3Extra: string[]): Page[] => [
  { label: "1", blocks: [{ role: "running-head", content: "THE REEF 1" }, para("The reef was old. We saw the la-")] },
  { label: "2", blocks: [para("\u{1D49C}\u{1F600}goon was deep, and nothing more is known of it."), ...page2Extra.map(para), { role: "footnote", label: "1", content: "An invented note about \u{1D49C} soundings." }] },
  { label: "3", blocks: [para("The islets were few."), ...page3Extra.map(para)] },
];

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


const PREPARED_PASSAGE = "psg-onepage00001";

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

export function stubJudgeVerdict(context: SupportContext | null): string {
  if (context === null) return "abstain:no_context";
  const token = (value: unknown): string => sha256(canonical(value ?? null));
  return [token(context.sentence), token(context.before), token(context.after), token(context.section), token(context.neighbours), token(context.ledger ?? null)].join(":");
}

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
const faithfulBaseline = () => proseChain(WORDS, HELD_PAGE, "cit-faithful000001");
const judgeAwaitingChain = (): Rec[] => {
  const { one } = standard();
  return [one, citation("cit-onepage00001", one), claimRec(WORDS), noteRec([one.id]), linkRec()];
};
const TABLE_ROWS = ["Table 2: before and after.", "Birch 7 12"];
const tableBaseline = () => numberStage(makeCorpus([], `# A chapter\n\n${BIRCH_SENTENCE}\n`, reefPages(TABLE_ROWS, [])));


export const NO_WORD = "no word for this";
const LEDGER_STATUSES = ["not_checked", "stale"];
export const FLAGGED_FOR_REVIEW: string[] = LEDGER_STATUSES.flatMap((status) => [`flagged:${status}`, `flagged:${status},no_findings`]);
export const VOCABULARY: Record<string, Array<string | RegExp>> = {
  intake: ["none", "link", "candidate", "unresolved"],
  notes: ["resolve", "uncertain"],
  manuscript: ["no_quotes", "attach", "none", "flag:two_key_quote"],
  cited: ["sentence_cited", "not_cited"],
  numbers: ["no_result", "figures_found", "figure_absent", /^unverifiable:[a-z0-9_?]+$/, "flag:figure_on_wrong_page"],
  marks: ["no_result", "mark_cleared", "flag_open"],
  support: ["silent", "pass_quiet", "await_judgment", /^(pass|fail|unverifiable):[a-z0-9_?]+$/, "flag:allusion_exact"],
  ledger: ["quiet_current", ...FLAGGED_FOR_REVIEW],
  queue: ["one_pair_queued"],
  bundle: ["neighbour:allusion_exact", "neighbour:named", "neighbour:pronoun_no_antecedent", "neighbour:ibid_ambiguous", "neighbour:explicit_x2", "ledger:wrong_place"],
};


export const CASES: Case[] = [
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
    change: "The same citation sits inside the marked sentence but sources another clause; the flag stays open.",
    expectations: [{ stage: "marks", accept: ["flag_open"], primary: true }],
    observe: () => [{
      stage: "marks",
      value: markDecision(makeCorpus([], '# A chapter\n\n[Trade fell.]{.needs-source}, and the lamp is blue [@volume1850 page="2"].\n')),
    }],
  },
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