// The context bundle around a citation (SD-016 slice 1): what reaches the bundle,
// its bounds, how it degrades instead of failing, and what the record keeps of it.
// All text is invented; no model is called. These tests do not repeat the bundle
// or record tests in support.test.ts: they cover the context fields, the caps, the
// digest, the ledger fields (slice 2), the hint plumbing (slice 3c), and that `context` travels through `support record` unstored.
import { describe, expect, test } from "bun:test";
import { escapeFenceRuns, NEIGHBOUR_KINDS, prepareContext, quotedText, fit, claimSupport, CONTEXT_BOUNDS, planSupportRecord, prepareSupport, SourceTexts, type Neighbour, type NeighbourHint, type NeighbourKind } from "@stemma/core";
import { canonical, type Corpus, loadCorpus, sha256 } from "@stemma/records";
import { type Document, matchAuthorDate } from "../packages/intake/src/index.ts";
import { AT, citation, content, project, source, standard, VOLUME, type Rec } from "./source-view-fixture.ts";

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
    expect(context.context_sha256).toBe(digestOf({ sentence: context.sentence, before: context.before, after: context.after, section: context.section, neighbours: context.neighbours, ledger: context.ledger }));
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

  test("a sentence repeated under another heading takes its neighbours from the occurrence the citation marks", () => {
    const shared = "The lagoon hums.";
    const chapter = "# Heading one\n\nAlpha precedes. Beta follows.\n\n" + shared + "\n\n# Heading two\n\nGamma precedes. Delta follows. "
      + `[${shared}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM).context!;
    expect(context.sentence).toBe(shared);
    expect(context.before).toBe("Gamma precedes. Delta follows.");
    expect(context.section).toEqual(["Heading two"]);
  });

  describe("how fit degrades an over-cap bundle (SD-016 section 2 rule 2)", () => {
    const titles = Array.from({ length: 4 }, (_, i) => `${"H".repeat(117)}${i}`);

    test("over the cap, it drops section first and stops as soon as the bundle fits", () => {
      const fields = { sentence: "S".repeat(1200), before: "B".repeat(800), after: "A".repeat(800), section: titles, neighbours: [] };
      const made = fit(fields);
      expect(made.context_omitted).toBeUndefined();
      expect(made.context!.section).toEqual([]);
      expect(made.context!.before).toBe(fields.before);
      expect(made.context!.after).toBe(fields.after);
      expect(made.context!.sentence).toBe(fields.sentence);
    });

    test("still over after section, it drops after next and keeps before", () => {
      const fields = { sentence: "S".repeat(1400), before: "B".repeat(900), after: "A".repeat(900), section: titles, neighbours: [] };
      const made = fit(fields);
      expect(made.context!).toBeTruthy();
      expect(made.context!.section).toEqual([]);
      expect(made.context!.after).toBe("");
      expect(made.context!.before).toBe(fields.before);
    });

    test("still over after section and after, it drops before and stops", () => {
      const fields = { sentence: "S".repeat(1600), before: "B".repeat(1400), after: "A".repeat(50), section: titles, neighbours: [] };
      const made = fit(fields);
      expect(made.context!).toBeTruthy();
      expect(made.context!.section).toEqual([]);
      expect(made.context!.after).toBe("");
      expect(made.context!.before).toBe("");
      expect(made.context!.sentence).toBe(fields.sentence);
    });

    test("over only by neighbours, it trims them to the nearest two last", () => {
      // Reaching the neighbour step means section, after and before are already gone and it is still over.
      const far = (kind: NeighbourKind, key: string): Neighbour => ({ kind, key });
      const fields = { sentence: "S".repeat(1500), before: "B".repeat(1300), after: "A".repeat(50), section: [], neighbours: [far("explicit", "K".repeat(600)), far("ibid", "K".repeat(600)), far("pronoun", "K".repeat(600))] };
      const made = fit(fields);
      expect(made.context!).toBeTruthy();
      expect(made.context!.neighbours).toHaveLength(2);
      expect(made.context!.neighbours.map((n) => n.key)).toEqual(["K".repeat(600), "K".repeat(600)]);
      expect(made.context!.before).toBe("");
      expect(made.context!.after).toBe("");
      expect(made.context!.sentence).toBe(fields.sentence);
    });

    test("still over after every step, it gives up with bundle_too_large", () => {
      const made = fit({ sentence: "S".repeat(3100), before: "", after: "", section: [], neighbours: [] });
      expect(made).toEqual({ context: null, context_omitted: "bundle_too_large" });
    });

    test("an astral-heavy bundle under 3,000 code points cannot carry 12,000 bytes, so the byte cap alone never bites", () => {
      // Every code point costs at most 4 UTF-8 bytes, so a canonical JSON under 3,000 code points is at most
      // 12,000 bytes, and its keys and quotes keep it strictly below; a bytes-only bundle cannot be built.
      const fields = { sentence: "\u{1D400}".repeat(2900), before: "", after: "", section: [], neighbours: [] };
      const json = canonical(fields);
      expect([...json].length).toBeLessThanOrEqual(CONTEXT_BOUNDS.bundleCodePoints);
      expect(new TextEncoder().encode(json).length).toBeLessThanOrEqual(CONTEXT_BOUNDS.bundleBytes);
      const made = fit(fields);
      expect(made.context_omitted).toBeUndefined();
      expect(made.context).toEqual(fields);
    });
  });

  test("quoted text is NFC and holds no control characters", () => {
    expect(quotedText("cafe\u0301")).toBe("caf\u00e9");
    // Controls go before NFC, so a mark still joins what is left of the word: e, BEL, combining acute becomes é.
    expect(quotedText("e\u0007\u0301")).toBe("\u00e9");
    expect(quotedText("a\u0007b\u0000c\t d\n e")).toBe("abc\t d\n e");
    expect(quotedText("x\u007Fy\u0085z")).toBe("xyz");
    // ZWNJ and ZWJ survive: they carry meaning in Persian, Indic scripts and emoji sequences.
    const persian = "\u0646\u0645\u0647\u200C\u0646\u06AF\u0627\u0631";
    expect(quotedText(persian)).toBe(persian);
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(quotedText(family)).toBe(family);
  });

  test("quoted text turns \r\n and \r into \n, so the text shown and the text hashed agree", () => {
    expect(quotedText("a\r\nb\rc\t\nd")).toBe("a\nb\nc\t\nd");
  });

  test("escapeFenceRuns escapes every run of the fence character so no line can close the fence", () => {
    expect(escapeFenceRuns("plain")).toBe("plain");
    expect(escapeFenceRuns("a ` b ``` c")).toBe("a \\` b \\``` c");
    expect(escapeFenceRuns("```\nx\n```")).toBe("\\```" + "\nx\n" + "\\```");
    expect(escapeFenceRuns("a ~~~ b", "~")).toBe("a \\~~~ b");
  });

  test("no line of the escaped text can close a fence, whatever adversarial input it holds", () => {
    const adversarial = ["x\\\n```", "\r```", " \t```", "   ``` y", "a\u2028```", "```\u2029b", "````", " \\ ```", "\r\n   ````\t "];
    const out = escapeFenceRuns(adversarial.join("\n"));
    const lines = out.split(/\r\n|\r|\n|\u2028|\u2029/u);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line).not.toMatch(/^ {0,3}`{3,}[ \t]*$/);
  });
});

describe("the ledger fields in context (SD-016 slice 2)", () => {
  test("a cited, judged pair at the held page carries the quiet ledger row: current, no findings, place ok", () => {
    // The same shape as the benchmark's faithful baseline: a complete claim, cited at the page holding
    // its passage, with a recorded judgment on top, so the row is quiet and current.
    const { one } = standard();
    const records = [one, citation("cit-onepage00001", one), claim(CLAIM, { confidence: "low", reason: "An invented reason." }), note(NOTE, [one.id]), link(LINK, CLAIM, NOTE)];
    const pre = corpus({ records, chapter: RICH });
    const bundle = prepareSupport(pre, new SourceTexts(pre), CLAIM, "psg-onepage00001");
    let tokens = 0;
    const made = planSupportRecord(pre, {
      input: JSON.stringify({ ...bundle, model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" }),
      now: new Date(AT),
      token: () => `invented${String(++tokens).padStart(12, "0")}`,
    });
    const c = corpus({ records: [...records, JSON.parse(made.text) as Rec], chapter: RICH });
    expect(prepareContext(c, CLAIM).context!.ledger).toEqual({ status: "current", findings: [], passage_place: "ok" });
  });

  test("a citation whose place disagrees reports wrong_place, with the row's own finding codes and ids only", () => {
    // The held words lie on page 2; the citation names page 3, so the place comparison fails.
    const chapter = `# A chapter\n\n[${WORDS}[@volume1850 page="3"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM).context!;
    expect(context.ledger!.passage_place).toBe("wrong_place");
    expect(context.ledger!.status).toBe("stale");
    expect(context.ledger!.findings.some((f) => f.code === "support.passage_place:fail:wrong_place" && f.id.startsWith("support.passage_place:"))).toBe(true);
    // Codes and ids are structural strings: no message, extract or free text travels (rule 4).
    for (const finding of context.ledger!.findings) expect(Object.keys(finding).sort()).toEqual(["code", "id"]);
    expect(canonical(context.ledger)).not.toContain("nothing more is known");
  });

  test("the ledger facts ride inside the digest, so a changed row changes the bundle bytes", () => {
    const held = prepareContext(corpus({ chapter: RICH }), CLAIM).context!;
    const moved = prepareContext(corpus({ chapter: RICH.replace('page="2"', 'page="3"') }), CLAIM).context!;
    expect(moved.ledger!.passage_place).not.toBe(held.ledger!.passage_place);
    expect(moved.context_sha256).not.toBe(held.context_sha256);
    // The same inputs give the same bytes again, ledger included.
    expect(prepareContext(corpus({ chapter: RICH }), CLAIM).context!.context_sha256).toBe(held.context_sha256);
  });
});

// SD-016 slice 3b: the core detector for explicit and named neighbours, over an invented fixture of
// its own (section 6): a chapter with two keyed citations around the claim's sentence, and unbracketed
// family names. The 03a benchmark input holds no cited pair or manuscript, so the fixture invents both.
describe("core neighbours: explicit and named (SD-016 slice 3b)", () => {
  // A source record whose printed family is Venn, keyed venn2024; the fixture's other sources stay as they are.
  const VENNS = source("src-venn00000002", "venn2024", { contributions: [{ lid: "v", role: "author", as_printed: { family: "Venn", given: "E." } }] });
  const withVenn = (chapter: string) => corpus({ records: [...chain(), VENNS], chapter });

  test("the other keyed citations of the block become explicit neighbours, nearest first, and the citation itself is not one",
    () => {
      const chapter = "# A chapter\n\n"
        + "An early sentence cites [@volume1850 page=\"2\"]. "
        + `[${WORDS}[@venn2024 page=\"3\"]]{.claim ids="${CLAIM}"} `
        + "A late sentence cites [@other1850 page=\"7\"].\n";
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([
        { kind: "explicit", key: "volume1850", locator: { label: "page", value: "2" } },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "7" } },
      ]);
    });

  test("a capitalized family name used as attribution becomes a named neighbour; a lowercase form, an unlisted name, and a verbless opening give none",
    () => {
      const chapter = "# A chapter\n\n"
        + "Venn disagrees with the method. Hunt for the lamp. venn disputes it too. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      // `Wood says...` is kept and `Wood is hard.` and `Hunt for the lamp.` are dropped, as section 3 asks:
      // the first word attributes only behind a verb from the shared list, and Hunt names no source record.
      expect(context.neighbours).toEqual([{ kind: "named", key: "venn2024" }]);
    });

  test("a keyed citation in the sentence already naming the source drops the bare name, and the bracket still shows as explicit",
    () => {
      const chapter = "# A chapter\n\n"
        + "Venn disputes the method [@venn2024 page=\"4\"]. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([{ kind: "explicit", key: "venn2024", locator: { label: "page", value: "4" } }]);
    });

  test("the 03a sentence gives the same answer through core and through intake's slice 3a matcher", () => {
    // SD-016 section 3: 3a (intake, over a document's own reference list) and 3b (core, over source
    // records) are two implementations of one idea and may disagree; on the 03a sentence they agree.
    // Both apply the same capitalization rule and the same verb list (`attribution-verbs.ts`, defined in
    // core and imported by intake), so each reads "Venn disagrees with the method." as an attribution of
    // Venn, and each reads "venn disputes it too." as none. The shapes differ: intake offers the entries
    // of the document's own list (its 03a decision stays `candidate` until the benchmark observer counts
    // these in slice 6b), while core names the source record's key in the bundle.
    const sentence = "Venn disagrees with the method.";
    const chapter = `# A chapter\n\n${sentence} [${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(withVenn(chapter), CLAIM).context!;
    expect(context.neighbours).toEqual([{ kind: "named", key: "venn2024" }]);
    const intakeDoc: Document = {
      file: "one.docx",
      paragraphs: [
        { text: sentence, location: "body" },
        { text: "venn disputes it too.", location: "body" },
        { text: "References", location: "body", headingLevel: 1 },
        { text: "Venn, E. 2024. Quiet Lamps. Vale Press.", location: "body" },
      ],
    };
    const r = matchAuthorDate([intakeDoc]);
    expect(r.namedAttributions.map((n) => n.text)).toEqual(["Venn"]);
    expect(r.namedAttributions[0]!.sentence).toBe(sentence);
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
    const edited = corpus({ records: [...chain(), record], chapter: RICH.replace("First sentence stands here.", "First sentence altered.") });
    const now = prepareSupport(edited, new SourceTexts(edited), CLAIM, "psg-onepage00001");
    expect(now.context!.context_sha256).not.toBe(bundle.context!.context_sha256);
    // Recording against the stale-looking input must not fail on the context: only the compared fields can.
    const made = planSupportRecord(edited, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token });
    expect(JSON.parse(made.text).claim_sha256).toBe(record.claim_sha256);
    // And the recorded judgment is current on the edited corpus: nothing it compares has changed.
    const support = claimSupport(edited, new SourceTexts(edited)).find((s) => s.id === CLAIM)!;
    const pair = support.pairs.find((p) => p.passage.id === "psg-onepage00001")!;
    expect(pair.status).toBe("supported");
    expect(pair.current.map((r) => r.changed)).toEqual([[]]);
  });
});

// SD-016 slice 3c: the hints plumbing. Core classifies nothing: intake hands over what it detected (slices 3d
// and 3e fill the list), and `prepareContext` folds each hint into the neighbours behind the detected ones.
// These tests hand-make the hints the design asks for and check that they reach the bundle and that
// `support record` accepts them; comparing the recomputed context digest is slice 5a's test.

describe("hint plumbing: ibid and pronoun neighbours (SD-016 slice 3c)", () => {
  const hints: NeighbourHint[] = [
    { kind: "ibid", ambiguous: true, candidates: ["volume1850", "other1850"] },
    { kind: "pronoun", antecedent: null },
  ];
  const answer = (): Rec => ({ model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" });
  let tokens = 0;
  const token = () => `invented${String(++tokens).padStart(12, "0")}`;

  test("a hand-made ibid hint appears in the prepared bundle, and rides inside the digest", () => {
    const c = corpus({ chapter: RICH });
    const plain = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    expect(plain.context!.neighbours).toEqual([]);
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001", hints);
    expect(bundle.context!.neighbours).toEqual(hints);
    // The hints ride in the canonical JSON the digest covers, so a later comparison sees them.
    expect(bundle.context!.context_sha256).not.toBe(plain.context!.context_sha256);
  });

  test("the hints ride behind the detected neighbours, a repeated one drops, and the cap holds the list at four", () => {
    const chapter = "# A chapter\n\n"
      + "An early sentence cites [@other1850 page=\"7\"]. "
      + `[${WORDS}[@volume1850 page="2"]]{.claim ids="${CLAIM}"}\n`;
    const context = prepareContext(corpus({ chapter }), CLAIM, [
      { kind: "ibid", key: "volume1850" },
      { kind: "pronoun", antecedent: null },
      { kind: "ibid", key: "volume1850" },
      { kind: "ibid", ambiguous: true, candidates: ["other1850"] },
      { kind: "ibid", key: "other1850" },
    ]).context!;
    // The third hint repeats the first and drops; the fifth never enters, because the capped list stays at four.
    expect(context.neighbours).toEqual([
      { kind: "explicit", key: "other1850", locator: { label: "page", value: "7" } },
      { kind: "ibid", key: "volume1850" },
      { kind: "pronoun", antecedent: null },
      { kind: "ibid", ambiguous: true, candidates: ["other1850"] },
    ]);
  });

  test("`support record` of a bundle prepared with hints succeeds: the hints argument is accepted", () => {
    // Nothing is compared here yet — slice 5a makes `planSupportRecord` check the recomputed context digest —
    // so this only proves the hints argument is accepted on the way through, as slice 3c asks.
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001", hints);
    const made = planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token, hints });
    expect((JSON.parse(made.text) as Rec).verdict).toBe("supported");
  });
});