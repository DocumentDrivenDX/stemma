// Ledger attribution regressions (CONTRACT-002 B; the review's P0 misleading
// citation-ledger rows). A passage is attached only when its source, version and
// place agree with the citation; mismatches, several candidates and unknown
// places are reported. All text here is invented, and so is every judgment.
import { describe, expect, test } from "bun:test";
import { buildLedger, planSupportRecord, prepareSupport, runChecks, SourceTexts, sourceBinding, type LedgerRow } from "@stemma/core";
import { canonical, type Corpus, loadCorpus, normalizeSentence, sha256 } from "@stemma/records";
import { AT, anchorOf, citation, content, type Page, OTHER, passage, PAGES, project, type Rec, source, standard, VOLUME } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-lagoon000001";
const NOTE = "nte-lagoon000001";
const LINK = "att-lagoon000001";
const WORDS = "Nothing more is known of the lagoon.";
const REVERSED = "Of the lagoon nothing more is known.";
const created = { at: AT, by: { kind: "person", name: "Author" } };
const review = { state: "unreviewed" };
const base = (kind: string, id: string) => ({ schema: "stemma.record/0", id, kind, created });

const claim = (): Rec => ({ ...base("claim", CLAIM), text: WORDS, role: "claim", confidence: "high", reason: "An invented reason.", review });
const note = (passages: string[]): Rec => ({ ...base("note", NOTE), type: "paraphrase", source: VOLUME, passages, body: "An invented note.", review });
const link = (): Rec => ({ ...base("attestation", LINK), claim: CLAIM, evidence: NOTE, stance: "supports", review });

/** A citation record whose recorded sentence is the manuscript sentence given. */
const citing = (sentence = WORDS, more: Rec = {}): Rec => {
  const { one } = standard();
  const text = normalizeSentence(sentence);
  return { ...citation("cit-onepage00001", one), sentence: { text, sha256: sha256(text) }, ...more };
};

/** One claim, linked through a note to the passage on page 2, cited with its sentence. */
const chain = (sentence = WORDS, more: Rec = {}): Rec[] => [standard().one, citing(sentence, more), claim(), note([standard().one.id]), link()];

const chapter = (locator = 'page="2"', sentence = WORDS, key = "volume1850") =>
  `# A chapter\n\n[${sentence}[@${key} id="cit-onepage00001" ${locator}]]{.claim ids="${CLAIM}"}\n`;

let tokens = 0;
const token = () => `invented${String(++tokens).padStart(12, "0")}`;

function corpus({
  records = chain(), ch = chapter(), pages, tamper,
}: { records?: Rec[]; ch?: string; pages?: Page[]; tamper?: (path: string, text: string) => string } = {}): Corpus {
  const made = content(project({ records, ...(pages ? { pages } : {}), ...(tamper ? { tamper } : {}) }));
  made.manuscript = [{ path: PATH, bytes: new TextEncoder().encode(ch) }];
  return loadCorpus(made);
}

/** A genuine support judgment for the claim and the passage on page 2. */
function judged(records: Rec[] = chain()): Rec {
  const c = corpus({ records });
  const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
  const made = planSupportRecord(c, {
    input: JSON.stringify({ ...bundle, model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" }),
    now: new Date(AT),
    token,
  });
  return JSON.parse(made.text) as Rec;
}

const rowOf = (c: Corpus): LedgerRow => {
  const rows = buildLedger(c, { stemmaVersion: "probe" }).rows;
  expect(rows.length).toBe(1);
  return rows[0]!;
};
const findingsOf = (row: LedgerRow, check: string) => row.findings.filter((f) => f.check === check);
const supportResults = (c: Corpus) => runChecks(c, {}).body.results.filter((r) => r.check === "support.current");

describe("ledger attribution (CONTRACT-002 B)", () => {
  test("a citation whose passage agrees stays quiet: current, not actionable, extract shown", () => {
    const row = rowOf(corpus({ records: [...chain(), judged()] }));
    expect(row.status).toBe("current");
    expect(row.actionable).toBe(false);
    expect(row.findings).toEqual([]);
    expect(row.passage_id).toBe("psg-onepage00001");
    expect(row.extract).toBe("nothing more is known");
    expect(row.judged_claim).toBe(WORDS);
    expect(row.model_verdict).toBe("supported");
  });

  test("reversing the cited sentence surfaces a wording difference beside the judged claim, and the judgment stays current", () => {
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="2"', REVERSED) });
    const row = rowOf(c);
    expect(row.sentence).toContain(REVERSED);
    expect(row.judged_claim).toBe(WORDS);
    // The passage still agrees with the citation, so it stays attached.
    expect(row.passage_id).toBe("psg-onepage00001");
    const wording = findingsOf(row, "support.sentence_wording");
    expect(wording.length).toBe(1);
    expect(wording[0]!.outcome).toBe("fail");
    expect(wording[0]!.message).toContain(`Current sentence: “${REVERSED}”`);
    expect(wording[0]!.message).toContain(`Recorded sentence: “${WORDS}”`);
    expect(wording[0]!.message).toContain("differs from the sentence recorded with this citation");
    expect(wording[0]!.message).toContain("does not establish a contradiction");
    expect(row.status).toBe("stale");
    expect(row.actionable).toBe(true);
    // FR-54: a changed manuscript sentence alone keeps the support record current.
    expect(supportResults(c).map((r) => [r.outcome, r.open])).toEqual([["pass", false]]);
  });

  test("citing a page the passage does not lie on refuses the extract and says where the words are", () => {
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="1"') });
    const row = rowOf(c);
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.outcome).toBe("fail");
    expect(place[0]!.reason_code).toBe("wrong_place");
    expect(place[0]!.message).toContain("page 1");
    expect(place[0]!.message).toContain("lie on 2");
    expect(place[0]!.message).toContain("psg-onepage00001");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
    expect(row.status).toBe("stale");
    expect(row.actionable).toBe(true);
    // The held text at the cited page is offered so the author can see the difference.
    expect(row.cited_pages.map((h) => h.parts.map((p) => p.label))).toEqual([["1"]]);
  });

  test("several same-source passages offered to one claim are reported as multiple, and record order changes nothing", () => {
    const { one, two } = standard();
    const support = judged();
    // The citation record names no passage, so only the claims' links offer candidates.
    const { passage: _drop, ...cit } = citing();
    const offered = (passages: string[]): Rec[] => [one, two, cit, claim(), note(passages), link(), support];
    const ch = chapter('page="2"');
    const first = rowOf(corpus({ records: offered([one.id, two.id]), ch }));
    expect(findingsOf(first, "support.passage_multiple").length).toBe(1);
    expect(first.findings.find((f) => f.check === "support.passage_multiple")!.reason_code).toBe("several_passages");
    expect(first.passage_id).toBeNull();
    expect(first.status).toBe("not_checked");
    expect(first.actionable).toBe(true);
    // The same records listed in another order give the same ledger.
    const second = rowOf(corpus({ records: offered([two.id, one.id]).reverse(), ch }));
    expect(canonical(second)).toBe(canonical(first));
    // With one passage offered, the order the records stand in changes nothing either.
    const core = [one, citing(), claim(), note([one.id]), link(), support];
    const taken = rowOf(corpus({ records: core, ch }));
    expect(taken.passage_id).toBe("psg-onepage00001");
    expect(taken.status).toBe("current");
    const reordered = rowOf(corpus({ records: [two, ...core].reverse(), ch }));
    expect(canonical(reordered)).toBe(canonical(taken));
  });

  test("repeated words on another page are judged by the passage anchor, not text search alone", () => {
    const pages = structuredClone(PAGES);
    pages[0]!.blocks.push({ role: "paragraph", content: "nothing more is known of the reef." });
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="1"'), pages });
    const row = rowOf(c);
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.reason_code).toBe("wrong_place");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
  });

  test("unsupported locator forms skip place comparison and keep the extract", () => {
    for (const locator of ['figure="1"', 'verse="3"', 'table="2"', 'col="1"', 'page="1-150"', 'page="2-xii"', 'page="2ff"', 'page="2n1"', 'chapter="12ff"', 'chapter="1-150"', 'paragraph="12ff"']) {
      const c = corpus({ records: [...chain(), judged()], ch: chapter(locator) });
      const row = rowOf(c);
      expect(row.passage_id).toBe("psg-onepage00001");
      expect(row.extract).toBe("nothing more is known");
      expect(row.findings.filter((f) => f.check === "support.passage_place")).toEqual([]);
    }
  });

  test("page labels compare roman numerals case-insensitively", () => {
    const pages = structuredClone(PAGES);
    pages[1] = { label: "II", blocks: pages[1]!.blocks };
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="ii"'), pages });
    const row = rowOf(c);
    expect(row.passage_id).toBe("psg-onepage00001");
    expect(row.extract).toBe("nothing more is known");
    expect(findingsOf(row, "support.passage_place")).toEqual([]);
  });

  test("a chapter cited in roman numerals matches the passage's printed chapter of either style", () => {
    const pages = structuredClone(PAGES);
    pages[0] = { ...pages[0]!, chapter: "II" };
    pages[1] = { ...pages[1]!, chapter: "IV" };
    pages[2] = { ...pages[2]!, chapter: "VI" };
    // The passage lies in chapter IV, cited as a roman numeral: the place agrees and the row stays quiet.
    const row = rowOf(corpus({ records: [...chain(), judged()], ch: chapter('chapter="IV"'), pages }));
    expect(row.passage_id).toBe("psg-onepage00001");
    expect(row.extract).toBe("nothing more is known");
    expect(findingsOf(row, "support.passage_place")).toEqual([]);
    expect(row.status).toBe("current");
    // An arabic citation of the same chapter reads the same place by value.
    const arabic = rowOf(corpus({ records: [...chain(), judged()], ch: chapter('chapter="4"'), pages }));
    expect(arabic.passage_id).toBe("psg-onepage00001");
    expect(findingsOf(arabic, "support.passage_place")).toEqual([]);
  });

  test("a passage in one chapter cited as another roman chapter is flagged wrong_place", () => {
    const pages = structuredClone(PAGES);
    pages[0] = { ...pages[0]!, chapter: "1" };
    pages[1] = { ...pages[1]!, chapter: "2" };
    pages[2] = { ...pages[2]!, chapter: "3" };
    const c = corpus({ records: [...chain(), judged()], ch: chapter('chapter="IV"'), pages });
    const row = rowOf(c);
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.outcome).toBe("fail");
    expect(place[0]!.reason_code).toBe("wrong_place");
    expect(place[0]!.message).toContain("cites chapter IV");
    expect(place[0]!.message).toContain("psg-onepage00001");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
    expect(row.status).toBe("stale");
    expect(row.actionable).toBe(true);
  });

  test("a folio label such as 12r is compared when the held text carries it", () => {
    // The passage lies on a page labelled 12r that the citation does not name.
    const elsewhere = structuredClone(PAGES);
    elsewhere[0] = { label: "12r", blocks: elsewhere[0]!.blocks };
    const miss = rowOf(corpus({ records: [...chain(), judged()], ch: chapter('folio="12r"'), pages: elsewhere }));
    const place = findingsOf(miss, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.outcome).toBe("fail");
    expect(place[0]!.reason_code).toBe("wrong_place");
    expect(place[0]!.message).toContain("folio 12r");
    expect(place[0]!.message).toContain("lie on 2");
    expect(miss.passage_id).toBeNull();
    expect(miss.extract).toBe("");
    // The same folio where the passage lies is compared and agrees, so the row stays quiet.
    const here = structuredClone(PAGES);
    here[1] = { label: "12r", blocks: here[1]!.blocks };
    const hit = rowOf(corpus({ records: [...chain(), judged()], ch: chapter('folio="12r"'), pages: here }));
    expect(hit.passage_id).toBe("psg-onepage00001");
    expect(hit.extract).toBe("nothing more is known");
    expect(findingsOf(hit, "support.passage_place")).toEqual([]);
  });

  test("a cited page number does not pass on a roman-numeral label of another style", () => {
    const pages = structuredClone(PAGES);
    pages[1] = { label: "iv", blocks: pages[1]!.blocks };
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="4"'), pages });
    const row = rowOf(c);
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.outcome).toBe("fail");
    expect(place[0]!.reason_code).toBe("wrong_place");
    expect(place[0]!.message).toContain("page 4");
    expect(place[0]!.message).toContain("lie on iv");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
  });

  test("a passage spanning two pages cited to one of them reports partly_on_page", () => {
    const { two } = standard();
    const c = corpus({ records: [two, citing(WORDS, { passage: two.id }), claim(), note([two.id]), link()], ch: chapter('page="2"') });
    const row = rowOf(c);
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.outcome).toBe("fail");
    expect(place[0]!.reason_code).toBe("partly_on_page");
    expect(place[0]!.message).toContain("psg-twopages0001");
    expect(place[0]!.message).toContain("partly within it and partly elsewhere");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
  });

  test("page hints match printed labels case-insensitively", () => {
    const pages = structuredClone(PAGES);
    pages[0] = { label: "IV", blocks: pages[0]!.blocks };
    // The passage lies on page 2, so no extract attaches and the hint stands alone.
    const c = corpus({ records: [...chain(), judged()], ch: chapter('page="iv"'), pages });
    const row = rowOf(c);
    expect(row.passage_id).toBeNull();
    expect(findingsOf(row, "support.passage_place")[0]?.reason_code).toBe("wrong_place");
    expect(row.cited_pages.map((h) => h.parts.map((p) => p.label))).toEqual([["IV"]]);
    expect(row.cited_pages[0]?.parts[0]?.index).toBe(0);
  });

  test("the record's own foreign passage is still reported when the place comparison fails", () => {
    const { one } = standard();
    const foreign = passage("psg-foreign00001", [anchorOf(PAGES, 1, "main", "nothing more is known")], "nothing more is known", {
      source: OTHER, source_record_sha256: sourceBinding(source(OTHER, "other1850") as never),
    });
    const c = corpus({
      records: [foreign, one, citing(WORDS, { passage: foreign.id }), claim(), note([one.id]), link()],
      ch: chapter('page="1"'),
    });
    const row = rowOf(c);
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
    const recordSource = row.findings.filter((f) => f.finding_key.startsWith("support.passage_record_source:"));
    expect(recordSource.length).toBe(1);
    expect(recordSource[0]!.message).toContain("psg-foreign00001");
    const place = findingsOf(row, "support.passage_place");
    expect(place.length).toBe(1);
    expect(place[0]!.reason_code).toBe("wrong_place");
  });

  test("a changed sentence is flagged from the citation record even without a claim span", () => {
    const { one } = standard();
    const recorded = normalizeSentence(WORDS);
    const changed = normalizeSentence(REVERSED);
    const cit = {
      ...citation("cit-onepage00001", one),
      sentence: { text: recorded, sha256: sha256(recorded) },
      passage: one.id,
    };
    const ch = `# A chapter\n\n${changed} [@volume1850 id="cit-onepage00001" page="2"]\n`;
    const row = rowOf(corpus({ records: [one, cit], ch }));
    const wording = findingsOf(row, "support.sentence_wording");
    expect(wording.length).toBe(1);
    expect(wording[0]!.message).toContain("differs from the sentence recorded with this citation");
    expect(row.judged_claim).toBe("");
    expect(row.status).toBe("stale");
  });

  test("changed source text at a passage address refuses the extract", () => {
    const pages = structuredClone(PAGES);
    pages[1]!.blocks[0] = { role: "paragraph", content: "\u{1D49C}\u{1F600}goon was deep, and nothing else is known of it." };
    const c = corpus({ records: [...chain(), judged()], pages });
    const row = rowOf(c);
    const version = findingsOf(row, "support.passage_version");
    expect(version.length).toBe(1);
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
    expect(row.status).toBe("stale");
  });

  test("a citation record whose own passage is on another source is reported when a claim passage attaches", () => {
    const { one } = standard();
    const foreign = passage("psg-foreign00001", [anchorOf(PAGES, 1, "main", "nothing more is known")], "nothing more is known", {
      source: OTHER, source_record_sha256: sourceBinding(source(OTHER, "other1850") as never),
    });
    const c = corpus({
      records: [foreign, one, citing(WORDS, { passage: foreign.id }), claim(), note([one.id]), link(), judged()],
      ch: chapter('page="2"'),
    });
    const row = rowOf(c);
    expect(row.passage_id).toBe("psg-onepage00001");
    expect(row.extract).toBe("nothing more is known");
    const recordSource = row.findings.filter((f) => f.finding_key.startsWith("support.passage_record_source:"));
    expect(recordSource.length).toBe(1);
    expect(recordSource[0]!.message).toContain("psg-foreign00001");
    expect(row.status).toBe("stale");
  });

  test("a citation whose offered passage belongs to another source reports the mismatch instead of attaching it", () => {
    // The cited source holds its text; the passage offered to the claim belongs to another source.
    const foreign = passage("psg-foreign00001", [anchorOf(PAGES, 1, "main", "nothing more is known")], "nothing more is known", {
      source: OTHER, source_record_sha256: sourceBinding(source(OTHER, "other1850") as never),
    });
    const c = corpus({ records: [foreign, citing(WORDS, { passage: foreign.id }), claim(), note([foreign.id]), link()] });
    const row = rowOf(c);
    const sourceFinding = findingsOf(row, "support.passage_source");
    expect(sourceFinding.length).toBe(1);
    expect(sourceFinding[0]!.outcome).toBe("fail");
    expect(sourceFinding[0]!.reason_code).toBe("source_differs");
    expect(sourceFinding[0]!.message).toContain("psg-foreign00001");
    expect(row.passage_id).toBeNull();
    expect(row.extract).toBe("");
    expect(row.status).toBe("stale");
    expect(row.actionable).toBe(true);
  });
});