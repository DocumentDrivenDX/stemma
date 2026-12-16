// The context bundle around a citation (SD-016 slice 1): what reaches the bundle,
// its bounds, how it degrades instead of failing, and what the record keeps of it.
// All text is invented; no model is called. These tests do not repeat the bundle
// or record tests in support.test.ts: they cover the context fields, the caps, the
// digest, the ledger fields (slice 2), the hint plumbing (slice 3c), the record-time digest check (slice 5a), and that `context` travels through `support record` unstored.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { escapeFenceRuns, foldName, NEIGHBOUR_KINDS, prepareContext, quotedText, fit, claimSupport, CONTEXT_BOUNDS, planSupportRecord, prepareSupport, SourceTexts, StaleSupport, type Neighbour, type NeighbourHint, type NeighbourKind } from "@stemma/core";
import { canonical, type Corpus, loadCorpus, sha256 } from "@stemma/records";
import { type Document, type Paragraph, matchAuthorDate } from "../packages/intake/src/index.ts";
import { fold } from "../packages/intake/src/text.ts";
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

  describe("the allusive sentence of a bare claim (SD-016 section 2 rule 8, slice 4)", () => {
    // The benchmark's paraphrase-05b chain built here as its case builds it: the same records, with the chapter
    // letting the claimed words stand bare, carrying no markup at all.
    const BARE = `# A chapter\n\n${WORDS}\n`;

    test("paraphrase-05b's inputs give the rule-8 context with an allusion neighbour of match exact", () => {
      const made = prepareContext(corpus({ chapter: BARE }), CLAIM);
      expect(made.context_omitted).toBeUndefined();
      const context = made.context!;
      expect(context.sentence).toBe(WORDS);
      expect(context.before).toBe("");
      expect(context.after).toBe("");
      expect(context.section).toEqual([]);
      expect(context.ledger).toBeUndefined();
      expect(context.neighbours).toEqual([{ kind: "allusion", match: "exact" }]);
      expect(context.context_sha256).toBe(digestOf({ sentence: context.sentence, before: context.before, after: context.after, section: context.section, neighbours: context.neighbours }));
    });

    test("a rewording sharing at least six words at Jaccard 0.8 or better gives match near, and less gives nothing", () => {
      // Eight words against the claim's seven: one word apart, so the sets overlap at 7/8 and both hold six or more.
      const near = prepareContext(corpus({ chapter: `# A chapter\n\nNothing more is known of the lagoon itself.\n` }), CLAIM);
      expect(near.context!.neighbours).toEqual([{ kind: "allusion", match: "near" }]);
      expect(near.context!.sentence).toBe("Nothing more is known of the lagoon itself.");
      // Five words fall under the six a near match needs, so whatever they share gives no neighbour.
      const below = prepareContext(corpus({ chapter: `# A chapter\n\nThe lagoon hums at dusk.\n` }), CLAIM);
      expect(below).toEqual({ context: null, context_omitted: "not_cited" });
      // This one holds eight words but shares only two with the claim, well under the threshold.
      const few = prepareContext(corpus({ chapter: `# A chapter\n\nThe lagoon held deep water and little else.\n` }), CLAIM);
      expect(few).toEqual({ context: null, context_omitted: "not_cited" });
    });

    test("an exact match stands nearest, ahead of a near one further back", () => {
      const chapter = `# A chapter\n\nNothing more is known of the lagoon itself. ${WORDS}\n`;
      const context = prepareContext(corpus({ chapter }), CLAIM).context!;
      expect(context.sentence).toBe(WORDS);
      expect(context.neighbours).toEqual([{ kind: "allusion", match: "exact" }]);
    });

    test("repeated words count once in the union, so a near match with a repeat still comes (SD-016 slice 4 review)", () => {
      // The claim and the sentence each repeat "the" and "rose": seven distinct words against eight, sharing
      // seven, so the sets reach Jaccard 7/8. List lengths would put the union at 10 + 11 - 7 = 14 and lose it.
      const tide = "The tide rose and the water rose over the weir.";
      const records = chain().map((rec) => (rec.kind === "claim" ? { ...rec, text: tide } : rec));
      const made = prepareContext(corpus({ records, chapter: `# A chapter\n\nThe tide rose and the water rose over the weir again.\n` }), CLAIM);
      expect(made.context_omitted).toBeUndefined();
      expect(made.context!.sentence).toBe("The tide rose and the water rose over the weir again.");
      expect(made.context!.neighbours).toEqual([{ kind: "allusion", match: "near" }]);
    });
  });

  test("the allusion matcher stands alone and quotedText stays a core export (SD-016 slice 4a2)", () => {
    // The matcher moved out of support-context.ts into packages/core/src/allusion.ts so the check a later
    // slice registers in run.ts can import it without closing the cycle run -> check -> support-context ->
    // ledger -> run: the module imports neither ledger.ts nor run.ts. `quotedText` rode with it and stays a
    // public core export through support-context.ts's re-export, so intake's context-hints import never
    // changes; the rule-8 tests above run it through real bundles.
    const source = readFileSync(new URL("../packages/core/src/allusion.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/gu)].map((m) => m[1]!);
    expect(imports).not.toContain("./ledger.ts");
    expect(imports).not.toContain("./run.ts");
    expect(typeof quotedText).toBe("function");
    expect(quotedText("cafe\u0301")).toBe("caf\u00e9");
    expect(quotedText("x\u007Fy\u0085z")).toBe("xyz");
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

  test("the ledger rides inside the bundle but out of the digest, so a moved row does not stale an earlier bundle (SD-016 slice 5a review)", () => {
    const held = prepareContext(corpus({ chapter: RICH }), CLAIM).context!;
    const moved = prepareContext(corpus({ chapter: RICH.replace('page="2"', 'page="3"') }), CLAIM).context!;
    expect(moved.ledger!.passage_place).not.toBe(held.ledger!.passage_place);
    // The words around the citation never moved, so the digest stands: recording mutates the ledger, and a
    // bundle prepared before an earlier recording must still record (the review of 1d9968aa).
    expect(moved.context_sha256).toBe(held.context_sha256);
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
  // Records for the shared agreement list below: an apostrophe family, a diacritic family listed as Müller
  // against the prose's Muller, and a family of fewer than three letters.
  const ONEILS = source("src-oneil00000003", "oneil2024", { contributions: [{ lid: "o", role: "author", as_printed: { family: "O'Neil", given: "P." } }] });
  const MULLERS = source("src-muller00000004", "muller2024", { contributions: [{ lid: "m", role: "author", as_printed: { family: "Müller", given: "A." } }] });
  const ZUS = source("src-zu00000005", "zu2024", { contributions: [{ lid: "z", role: "author", as_printed: { family: "Zu", given: "K." } }] });
  const withAllNames = (chapter: string) => corpus({ records: [...chain(), VENNS, ONEILS, MULLERS, ZUS], chapter });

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

  test("a wild neighbour field rides through quotedText and stays under the field bound, and the context still comes (SD-016 slice 3f review)", () => {
    // A locator value holding a bidi override, a bell, and four hundred code points: the review caught these
    // reaching the bundle intact. Truncation keeps the bundle small, so the fit check still passes.
    const wild = "\u202E\u0007" + "W".repeat(400);
    const chapter = "# A chapter\n\nAn early sentence cites [@volume1850 page=\"" + wild + "\"]. "
      + `[${WORDS}[@venn2024 page="3"]]{.claim ids="${CLAIM}"}\n`;
    const made = prepareContext(withVenn(chapter), CLAIM);
    expect(made.context_omitted).toBeUndefined();
    const context = made.context!;
    const neighbour = context.neighbours.find((n) => n.kind === "explicit" && n.key === "volume1850");
    expect(neighbour).toBeTruthy();
    expect(neighbour!.locator!.label).toBe("page");
    expect(neighbour!.locator!.value).toBe("W".repeat(CONTEXT_BOUNDS.neighbourField));
    expect([...(neighbour!.locator!.value as string)].length).toBeLessThanOrEqual(CONTEXT_BOUNDS.neighbourField);
    // No control or bidi character survives anywhere in the bundle, and the digest still covers the fields.
    const json = canonical(context);
    expect(json.includes("\u202E")).toBe(false);
    expect(json.includes("\u0007")).toBe(false);
    expect(context.context_sha256).toBe(digestOf({ sentence: context.sentence, before: context.before, after: context.after, section: context.section, neighbours: context.neighbours }));
  });

  test("a capitalized family name used as attribution becomes a named neighbour; a lowercase form, an unlisted name, and a verbless opening give none",
    () => {
      const chapter = "# A chapter\n\n"
        // The probes ride around the claim's sentence, inside the two-sentence window the sides show.
        + "Venn disagrees with the method. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"} `
        + "Hunt for the lamp. venn disputes it too.\n";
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

  test("explicit neighbours come nearest first when the distances differ, sorted by distance then reading order",
    () => {
      const chapter = "# A chapter\n\n"
        + "An early sentence cites [@other1850 page=\"9\"]. A further sentence cites [@volume1850 page=\"8\"]. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"} `
        + "A late sentence cites [@other1850 page=\"7\"].\n";
      const context = prepareContext(corpus({ chapter }), CLAIM).context!;
      expect(context.neighbours).toEqual([
        { kind: "explicit", key: "volume1850", locator: { label: "page", value: "8" } },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "7" } },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "9" } },
      ]);
    });

  test("more candidates than the cap fill it nearest first, and the furthest drops out",
    () => {
      const chapter = "# A chapter\n\n"
        + "A far sentence cites [@other1850 page=\"5\"]. A closer-before sentence cites [@venn2024 page=\"3\"]. "
        + `[${WORDS}[@volume1850 page=\"2\"] [@other1850 page=\"7\"]]{.claim ids="${CLAIM}"} `
        + "A near sentence cites [@other1850 page=\"9\"]. A farther sentence cites [@other1850 page=\"6\"].\n";
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([
        // The held citation's twin occurrence rides at distance 0, ahead of the nearer sentences; it cites
        // the claim's own source, so it carries the claim id.
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "7" }, claim: CLAIM },
        { kind: "explicit", key: "venn2024", locator: { label: "page", value: "3" } },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "9" } },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "5" } },
        // The farther sentence at distance two stands last in reading order and drops out of the cap.
      ]);
    });

  test("a folded name meets its diacritic listing: Muller in the prose attributes the source whose family is Müller",
    () => {
      const chapter = `# A chapter\n\nMuller argues the weir survey holds. [${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withAllNames(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([{ kind: "named", key: "muller2024" }]);
    });

  test("within one sentence a bare name written before a bracket stands ahead of it, in reading order not ordinal (SD-016 slice 3b review)",
    () => {
      // The tie-break that mixes units would put the bracket first: its ordinal counts equal occurrences (0),
      // while the name stands at character 0 of the sentence. Reading order puts Muller ahead.
      const chapter = "# A chapter\n\nMuller argues the reading [@venn2024 page=\"3\"]. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids=\"${CLAIM}\"}\n`;
      const context = prepareContext(withAllNames(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([
        { kind: "named", key: "muller2024" },
        { kind: "explicit", key: "venn2024", locator: { label: "page", value: "3" } },
      ]);
    });

  test("a bracket wrapped onto a later source line keeps reading order against a name written after it (SD-016 slice 1 review)",
    () => {
      // The paragraph wraps across three source lines: the bracket stands on the second line and Venn is
      // written on the third. Whole-line strides put the bracket behind the name and reverse reading order;
      // measured as characters of the sentence text, the bracket stands ahead.
      const chapter = "# A chapter\n\nEarly words say much and\nmore about the weir [@other1850 page=\"9\"] and\nlater Venn argues the point. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids=\"${CLAIM}\"}\n`;
      const context = prepareContext(withAllNames(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "9" } },
        { kind: "named", key: "venn2024" },
      ]);
    });

  test("a listed name opening a verbless sentence gives none: Venn is quiet today",
    () => {
      const chapter = `# A chapter\n\nVenn is quiet today. [${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([]);
    });

  test("when two shown sentences repeat a family, the nearer mention rides and sorts by its own distance",
    () => {
      // Section 3 lists every match once; the review fix keeps the minimum distance per family, so the
      // nearer stand wins even though the farther one stands first in the block.
      const chapter = "# A chapter\n\n"
        + "Venn says the lamps are dim [@other1850 page=\"9\"]. Venn holds the method. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([
        { kind: "named", key: "venn2024" },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "9" } },
      ]);
    });

  test("neighbours ride only on the shown sentences: a third sentence back contributes none",
    () => {
      const chapter = "# A chapter\n\n"
        + "A far sentence cites [@other1850 page=\"8\"]. An early sentence cites [@other1850 page=\"9\"]. "
        + "Venn says the lamps are dim. "
        + `[${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      // The sides show the two sentences nearest the claim; the far sentence's citation stays out of the bundle.
      expect(context.neighbours).toEqual([
        { kind: "named", key: "venn2024" },
        { kind: "explicit", key: "other1850", locator: { label: "page", value: "9" } },
      ]);
    });

  test("the self-skip drops only the citation being prepared, leaving its twin occurrence in the held sentence",
    () => {
      const held = `${WORDS.replace(/\.$/, "")} [@venn2024 page=\"3\"] and again [@venn2024 page=\"3\"]`;
      const chapter = `# A chapter\n\n[${held}]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withVenn(chapter), CLAIM).context!;
      expect(context.neighbours).toEqual([{ kind: "explicit", key: "venn2024", locator: { label: "page", value: "3" }, claim: CLAIM }]);
    });

  // One shared list of sentences runs through both detectors (SD-016 §3: slice 3b's test runs the sentence
  // through both and fails if their answers differ). Each entry carries the manuscript prose core reads and
  // the intake paragraph reading the same sentence, because the two packages take different markup for a
  // bracket; KEY_OF maps each offered surface name to the source key core reports, so the two answers
  // compare as name sets. The benchmark's 03a decision stays `none` until slice 6b counts these at import;
  // what agrees here is the matcher output, not the import decision.
  const KEY_OF: Record<string, string> = { Venn: "venn2024", "O'Neil": "oneil2024", Muller: "muller2024" };
  const SHARED: { prose: string; doc: string; names: string[] }[] = [
    { prose: "Venn disagrees with the method.", doc: "Venn disagrees with the method.", names: ["Venn"] }, // first word behind an attribution verb
    { prose: "Venn is quiet today.", doc: "Venn is quiet today.", names: [] }, // a listed name opening a verbless sentence
    { prose: "venn disputes it too.", doc: "venn disputes it too.", names: [] }, // a lowercase form is no attribution
    { prose: "The report by Zu found it.", doc: "The report by Zu found it.", names: [] }, // a family under three letters
    { prose: "Venn disputes the method [@venn2024 page=\"4\"].", doc: "Venn disputes the method (Venn 2024).", names: [] }, // a keyed citation already names the source
    { prose: "The report by O'Neil found it.", doc: "The report by O'Neil found it.", names: ["O'Neil"] }, // an apostrophe name, mid-sentence
    { prose: "Muller argues the weir survey holds.", doc: "Muller argues the weir survey holds.", names: ["Muller"] }, // Muller against the listed Müller
  ];

  test("one shared list of sentences gives the same name sets through core and through intake's slice 3a matcher", () => {
    const entries = [
      "Venn, E. 2024. Quiet Lamps. Vale Press.",
      "O'Neil, P. 2021. Weirs. Vale Press.",
      "Müller, A. 2019. Dim Lamps. Vale Press.",
      "Zu, K. 2020. Quiet Lamps. Vale Press.",
    ];
    for (const item of SHARED) {
      const chapter = `# A chapter\n\n${item.prose} [${WORDS}[@volume1850 page=\"2\"]]{.claim ids="${CLAIM}"}\n`;
      const context = prepareContext(withAllNames(chapter), CLAIM).context!;
      const coreNames = context.neighbours.filter((one) => one.kind === "named").map((one) => one.key!).sort();
      const intakeDoc: Document = {
        file: "one.docx",
        paragraphs: [
          { text: item.doc, location: "body" },
          { text: "References", location: "body", headingLevel: 1 },
          ...entries.map((text): Paragraph => ({ text, location: "body" })),
        ],
      };
      const intakeNames = matchAuthorDate([intakeDoc]).namedAttributions.map((n) => n.text).sort();
      const expected = [...item.names].sort();
      expect(intakeNames).toEqual(expected);
      expect(coreNames).toEqual(expected.map((name) => KEY_OF[name]!).sort());
      // The two agree as name sets once each surface name reads through its own package's key.
      expect(intakeNames.map((text) => KEY_OF[text]!).sort()).toEqual(coreNames);
    }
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

  test("a changed sentence between prepare and record stales the bundle, while the record made before the change stays current (SD-016 section 2 rule 5; FR-54)", () => {
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001");
    const record = JSON.parse(planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token }).text) as Rec;
    const edited = corpus({ records: [...chain(), record], chapter: RICH.replace("First sentence stands here.", "First sentence altered.") });
    const now = prepareSupport(edited, new SourceTexts(edited), CLAIM, "psg-onepage00001");
    expect(now.context!.context_sha256).not.toBe(bundle.context!.context_sha256);
    // The words moved between `prepare` and this `record`, so the judge would answer about text the project
    // no longer holds: the digest comparison refuses the bundle with stale_input (slice 5a).
    expect(() => planSupportRecord(edited, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token })).toThrow(StaleSupport);
    // But the record made before the change stays current: FR-54 — nothing it compares has changed, because
    // the digest is never stored and never joins `differences()`.
    const support = claimSupport(edited, new SourceTexts(edited)).find((s) => s.id === CLAIM)!;
    const pair = support.pairs.find((p) => p.passage.id === "psg-onepage00001")!;
    expect(pair.status).toBe("supported");
    expect(pair.current.map((r) => r.changed)).toEqual([[]]);
  });
});

// SD-016 slice 3c: the hints plumbing. Core classifies nothing: intake hands over what it detected (slices 3d
// and 3e fill the list), and `prepareContext` folds each hint into the neighbours behind the detected ones.
// These tests hand-make the hints the design asks for and check that they reach the bundle and that
// `support record` accepts them; whether the recomputed digest matches is slice 5a's test, below.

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
    // This proves the hints argument is accepted on the way through, as slice 3c asks; the describe below
    // (slice 5a) proves the digest comparison honors them.
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001", hints);
    const made = planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token, hints });
    expect((JSON.parse(made.text) as Rec).verdict).toBe("supported");
  });
});

// SD-016 slice 5a: the record side verifies the digest. `planSupportRecord` recomputes the bundle through the
// same hints `save()` builds (CONTRACT-002 H), and refuses when the recomputed context digest differs from the
// bundle's: the manuscript moved between `prepare` and `record`, so the answer would describe words the project
// no longer holds. The digest is never stored and never joins `differences()`, so a record stays current when
// only the sentence changes afterwards (FR-54); the race test itself lives with the record side above.

describe("the race check at record time (SD-016 section 2 rule 5, slice 5a)", () => {
  const hints: NeighbourHint[] = [{ kind: "ibid", ambiguous: true, candidates: ["volume1850", "other1850"] }];
  const answer = (): Rec => ({ model: "invented-judge", separate_context: true, verdict: "supported", quoted: "nothing more is known" });
  let tokens = 0;
  const token = () => `invented${String(++tokens).padStart(12, "0")}`;

  test("a bundle carrying an ibid neighbour records successfully, and the same bundle without the hints stales", () => {
    const c = corpus({ chapter: RICH });
    const bundle = prepareSupport(c, new SourceTexts(c), CLAIM, "psg-onepage00001", hints);
    // Recorded with the hints `save()` builds: the recomputed context matches the bundle's, digest and all.
    const made = planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token, hints });
    expect((JSON.parse(made.text) as Rec).verdict).toBe("supported");
    // The comparison is real: without the hints the recomputed context lacks the ibid neighbour, the digests
    // differ, and the record is refused rather than saved against words the bundle never described.
    expect(() => planSupportRecord(c, { input: JSON.stringify({ ...bundle, ...answer() }), now: new Date(AT), token })).toThrow(StaleSupport);
  });
});
// SD-016 slice 3b review nit: core folds names with `foldName` (checks/metadata.ts) and intake with `fold`
// (intake text.ts). The two agree on case and diacritics and part ways on hyphens and apostrophes: core
// parts punctuation into words, intake keeps it inside the word. Each detector folds its tokens and its
// listed names through its own folder, so each agrees with itself, and the shared agreement list above shows
// where they meet in practice. Unifying the folders is a decision for a later slice, not a fix smuggled in here.
describe("folding across the two detectors (SD-016 section 3)", () => {
  test("foldName and intake's fold agree on case and diacritics, and part on hyphens and apostrophes", () => {
    expect(foldName("Müller")).toBe("muller");
    expect(fold("Müller")).toBe("muller");
    expect(foldName("Müller")).toBe(foldName("Muller"));
    expect(fold("Müller")).toBe(fold("Muller"));
    expect(foldName("O'Neil")).toBe("o neil");
    expect(fold("O'Neil")).toBe("o'neil");
    expect(foldName("Smith-Jones")).toBe("smith jones");
    expect(fold("Smith-Jones")).toBe("smith-jones");
    // Within each detector the folded token meets the folded listing; across them, an ordinary name folds
    // to the same word either way, which is where the detectors answer alike.
    expect(foldName("Smith")).toBe(fold("Smith"));
  });
});
