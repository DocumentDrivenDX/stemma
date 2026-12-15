// The context bundle around a citation (SD-016 slice 1): what reaches the bundle,
// its bounds, how it degrades instead of failing, and what the record keeps of it.
// All text is invented; no model is called. These tests do not repeat the bundle
// or record tests in support.test.ts: they cover the context fields, the caps, the
// digest, and that `context` travels through `support record` unstored.
import { describe, expect, test } from "bun:test";
import { escapeFenceRuns, NEIGHBOUR_KINDS, prepareContext, quotedText, CONTEXT_BOUNDS, planSupportRecord, prepareSupport, SourceTexts } from "@stemma/core";
import { canonical, type Corpus, loadCorpus, sha256 } from "@stemma/records";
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

const digestOf = (fields: Record<string, unknown>) => sha256(canonical(fields));

describe("the context bundle (SD-016 section 2)", () => {
  test("the bundle holds the sentence, both sides, the heading chain, an empty neighbour list, and its digest", () => {
    const c = corpus({ chapter: RICH });
    const made = prepareContext(c, CLAIM);
    expect(made.context_omitted).toBeUndefined();
    const context = made.context!;
    expect(context.sentence).toBe(WORDS);
    expect(context.before).toBe("First sentence stands here. Second sentence stands too.");
    expect(context.after).toBe("");
    expect(context.section).toEqual(["A chapter", "An inner part"]);
    expect(context.neighbours).toEqual([]);
    expect(context.context_sha256).toBe(digestOf({ sentence: context.sentence, before: context.before, after: context.after, section: context.section, neighbours: context.neighbours }));
  });

  test("same inputs give the same bytes, twice over", () => {
    const first = prepareContext(corpus({ chapter: RICH }), CLAIM).context!;
    const second = prepareContext(corpus({ chapter: RICH }), CLAIM).context!;
    expect(canonical(first)).toBe(canonical(second));
  });

  test("the neighbour kind enum is the closed list of SD-016 section 3", () => {
    expect(NEIGHBOUR_KINDS).toEqual(["explicit", "ibid", "pronoun", "named", "allusion"]);
  });

  test("a side keeps whole sentences nearest first, drops the furthest over the cap, and never exceeds 400 code points", () => {
    const near = `${"N".repeat(248)}.`;
    const far = `${"F".repeat(298)}.`;
    const chapter = `# A chapter\n\n${far} ${near} [${WORDS}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM).context!;
    expect(context.before).toBe(near);
    expect([...context.before].length).toBeLessThanOrEqual(CONTEXT_BOUNDS.side);
  });

  test("only the same paragraph reaches a side, and another paragraph stays out", () => {
    const chapter = `# A chapter\n\nOne stands here. Two stands here. [${WORDS}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n\nElsewhere stands.\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM).context!;
    expect(context.before).toBe("One stands here. Two stands here.");
    expect(context.after).toBe("");
  });

  test("a heading title over 120 code points is cut to 120, and the chain holds at most four headings", () => {
    const long = "H".repeat(150);
    const chapter = `# ${long}\n\n## B\n\n### C\n\n#### D\n\n[${WORDS}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM).context!;
    expect(context.section).toEqual(["H".repeat(120), "B", "C", "D"]);
    for (const title of context.section) expect([...title].length).toBeLessThanOrEqual(CONTEXT_BOUNDS.headingTitle);
  });

  test("a sentence over 600 code points degrades to no context, and preparation still works", () => {
    const long = Array.from({ length: 160 }, () => "word").join(" ");
    expect([...long].length).toBeGreaterThan(CONTEXT_BOUNDS.sentence);
    const chapter = `# A chapter\n\n[${long} [@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n`;
    const c = corpus({ chapter });
    expect(prepareContext(c, CLAIM)).toEqual({ context: null, context_omitted: "sentence_too_long" });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    expect(bundle.context).toBeNull();
    expect(bundle.context_omitted).toBe("sentence_too_long");
  });

  test("a pair cited nowhere gets no context and says not_cited", () => {
    const chapter = `# A chapter\n\n[${WORDS}]{.claim ids="${CLAIM}"}\n`;
    expect(prepareContext(corpus({ chapter }), CLAIM)).toEqual({ context: null, context_omitted: "not_cited" });
    expect(prepareContext(corpus({ chapter: null }), "clm-nothing000001")).toEqual({ context: null, context_omitted: "not_cited" });
  });

  test("without a manuscript, a recorded sentence gives the sentence alone", () => {
    const { one } = standard();
    const records = chain().map((r) => (r.kind === "citation" ? citation("cit-onepage00001", one, { claims: [CLAIM], sentence: { text: WORDS, sha256: sha256(WORDS) } }) : r));
    const context = prepareContext(corpus({ records, chapter: null }), CLAIM).context!;
    expect(context).toMatchObject({ sentence: WORDS, before: "", after: "", section: [], neighbours: [] });
  });

  test("quoted text is NFC and holds no control characters", () => {
    expect(quotedText("cafe\u0301")).toBe("caf\u00e9");
    expect(quotedText("a\u0007b\u0000c\t d\n e")).toBe("abc\t d\n e");
    expect(quotedText("x\u007Fy\u0085z")).toBe("xyz");
  });

  test("escapeFenceRuns escapes every run of the fence character so no line can close the fence", () => {
    expect(escapeFenceRuns("plain")).toBe("plain");
    expect(escapeFenceRuns("a ` b ``` c")).toBe("a \\` b \\``` c");
    expect(escapeFenceRuns("```\nx\n```")).toBe("\\```" + "\nx\n" + "\\```");
    expect(escapeFenceRuns("a ~~~ b", "~")).toBe("a \\~~~ b");
  });
});

describe("the record side of the context (FR-54; SD-016 section 2 rule 5)", () => {
  const answer = (): Rec => ({ model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" });
  let tokens = 0;
  const token = () => `invented${String(++tokens).padStart(12, "0")}`;

  test("a bundle carrying context records as before, and the record stores no context", () => {
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    expect(bundle.context).toMatchObject({ sentence: WORDS, section: ["A chapter", "An inner part"] });
    const made = planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token });
    const record = JSON.parse(made.text) as Rec;
    expect(record).not.toHaveProperty("context");
    expect(record).not.toHaveProperty("context_omitted");
    expect(record.claim_text).toBe(WORDS);
  });

  test("an input made before the context existed still records", () => {
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    const { context: _c, context_omitted: _o, ...old } = bundle;
    const made = planSupportRecord(c, { input: JSON.stringify({ ...old, ...answer() }), now: new Date(AT), token });
    expect((JSON.parse(made.text) as Rec).verdict).toBe("supported");
  });

  test("a changed sentence does not stale the record, because the digest is not compared (FR-54)", () => {
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    const record = JSON.parse(planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token }).text) as Rec;
    const edited = corpus({ chapter: RICH.replace("First sentence stands here.", "First sentence altered.") });
    const now = prepareSupport(edited, new SourceTexts(edited), CLAIM, "psg-onepage00001");
    expect(now.context!.context_sha256).not.toBe(bundle.context!.context_sha256);
    // Recording against the stale-looking input must not fail on the context: only the compared fields can.
    const made = planSupportRecord(edited, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token });
    expect(JSON.parse(made.text).claim_sha256).toBe(record.claim_sha256);
  });
});