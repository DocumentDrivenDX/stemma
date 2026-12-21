// reference.implicit (SD-016 slice 4b): a claim cited nowhere whose wording a bare
// sentence of the manuscript alludes to is reported on the claim record. Advisory:
// the finding never stops writing, and no ledger row is made for it (open question
// 8). All text is invented; no model is called. The benchmark's control drift
// (metric 4) guards the thirteen controls end to end; here the cited variant of
// family 5 runs through every check and yields no such finding.
import { describe, expect, test } from "bun:test";
import { runChecks, supportList } from "@stemma/core";
import { type Corpus, loadCorpus } from "@stemma/records";
import { AT, citation, content, project, standard, VOLUME, type Rec } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-lagoon000001";
const NOTE = "nte-lagoon000001";
const LINK = "att-lagoon000001";
const WORDS = "Nothing more is known of the lagoon.";
const bytes = (text: string) => new TextEncoder().encode(text);
const created = { at: AT, by: { kind: "model", name: "invented-drafter" } };
const base = (kind: string, id: string) => ({ schema: "stemma.record/0", id, kind, created });
const review = { state: "unreviewed" };

const claim = (id = CLAIM, more: Rec = {}): Rec => ({ ...base("claim", id), text: WORDS, role: "claim", review, ...more });
const note = (id: string, passages: string[]): Rec => ({ ...base("note", id), type: "paraphrase", source: VOLUME, passages, body: "An invented note.", review });
const link = (id: string, of: string, evidence: string, stance = "supports"): Rec => ({ ...base("attestation", id), claim: of, evidence, stance, review });

const chain = (): Rec[] => {
  const { one } = standard();
  return [one, citation("cit-onepage00001", one), claim(), note(NOTE, [one.id]), link(LINK, CLAIM, NOTE)];
};

function corpus({ records = chain(), chapter }: { records?: Rec[]; chapter: string | null }): Corpus {
  const made = content(project({ records }));
  made.manuscript = chapter === null ? [] : [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

/** A chapter whose cited sentence sits between two sentences of its own paragraph, under two headings. */
const RICH = "# A chapter\n\n## An inner part\n\n"
  + "First sentence stands here. Second sentence stands too. "
  + `[${WORDS}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n\nAnother paragraph follows.\n`;

const implicit = (c: Corpus) => runChecks(c, {}).body.results.filter((r) => r.check === "reference.implicit");
const evidenceOf = (r: { evidence: { name: string; class: string; value: string }[] }, name: string) => r.evidence.find((e) => e.name === name)?.value;

describe("reference.implicit (SD-016 slice 4b)", () => {
  test("the bare chapter gives one finding on the claim record, naming the sentence and the exact match", () => {
    const found = implicit(corpus({ chapter: `# A chapter\n\n${WORDS}\n` }));
    expect(found).toHaveLength(1);
    const result = found[0]!;
    expect(result.outcome).toBe("fail");
    expect(result.reason_code).toBe("allusion");
    expect(result.subject).toBe(CLAIM);
    expect(result.open).toBe(true);
    expect(result.fixes).toContain("add_citation");
    expect(result.message).not.toBe("");
    // The template carries structured values only, never the manuscript's words.
    expect(result.message).not.toContain("lagoon");
    expect(evidenceOf(result, "locus")).toMatch(/^chp-[0-9a-z]+#[0-9a-f]{12}#0$/);
    // CONTRACT-002 C: the evidence names the match beside the locus.
    expect(evidenceOf(result, "match")).toBe("exact");
    expect(JSON.stringify(result)).not.toContain(WORDS);
  });

  test("a claim its chapter cites gives none, however bare its other sentences stand", () => {
    expect(implicit(corpus({ chapter: RICH }))).toEqual([]);
    // The allusion would fire if the citation left: the same words stand bare beside it.
    const freed = corpus({ chapter: RICH.replace(`[${WORDS}[@volume1850 page=\"2\"]]{.claim ids=\"${CLAIM}\"}`, WORDS) });
    expect(implicit(freed)).toHaveLength(1);
  });

  test("a rewording sharing six words at Jaccard 0.8 or better gives match near, and less gives nothing", () => {
    const near = implicit(corpus({ chapter: "# A chapter\n\nNothing more is known of the lagoon itself.\n" }));
    expect(near).toHaveLength(1);
    expect(evidenceOf(near[0]!, "locus")).toMatch(/^chp-[0-9a-z]+#[0-9a-f]{12}#0$/);
    expect(evidenceOf(near[0]!, "match")).toBe("near");
    // Five words fall under the six a near match needs; eight sharing only two stay well under the threshold.
    expect(implicit(corpus({ chapter: "# A chapter\n\nThe lagoon hums at dusk.\n" }))).toEqual([]);
    expect(implicit(corpus({ chapter: "# A chapter\n\nThe lagoon held deep water and little else.\n" }))).toEqual([]);
  });

  test("a sentence carrying any citation is not an allusion, even when it repeats the claim's words", () => {
    const cited = corpus({ chapter: `# A chapter\n\n${WORDS} [@volume1850 page="2"]\n` });
    expect(implicit(cited)).toEqual([]);
  });

  test("a citation record of a chapter that was read is history: the claim stays implicit here and in the list", () => {
    // The record names the claim, but the chapter it came from was read and no longer carries the citation.
    // Both outputs read current citations the same way, so neither hides the allusion the other reports.
    const { one } = standard();
    const held = chain().map((r) => (r.kind === "citation" ? citation("cit-onepage00001", one, { claims: [CLAIM], chapter: CHAPTER }) : r));
    const c = corpus({ records: held, chapter: `# A chapter\n\n${WORDS}\n` });
    expect(implicit(c).map((r) => r.subject)).toEqual([CLAIM]);
    expect(supportList(c).implicit.map((i) => i.claim)).toEqual([CLAIM]);
    expect(supportList(c).cited_claims).toBe(0);
    // Once the chapter carries the citation again, both stop reporting it.
    const carried = corpus({ records: held, chapter: RICH });
    expect(implicit(carried)).toEqual([]);
    expect(supportList(carried).implicit).toEqual([]);
  });

  test("the control-shaped chains give no reference.implicit result among every check's results", () => {
    // Family 5's cited variant and the prose chain both cite their claim, so the scan finds nothing to report;
    // the benchmark run holds the same guarantee for all thirteen controls (metric 4, zero control drift).
    for (const c of [corpus({ chapter: RICH }), corpus({ chapter: null }), corpus({ records: [], chapter: `# A chapter\n\n${WORDS}\n` })]) {
      const results = runChecks(c, {}).body.results;
      expect(results.filter((r) => r.check === "reference.implicit")).toEqual([]);
    }
  });
});
