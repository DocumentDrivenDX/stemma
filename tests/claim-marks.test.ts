// claim.inactive, cite.unlinked, draft.marked, quote.self and the .not-quote
// listing (CONTRACT-002 C). Each check has a seeded error and a clean input.
// All text here is invented.
import { describe, expect, test } from "bun:test";
import { label, planAnnotation, recordStates, renderReport, type Result, runChecks } from "@stemma/core";
import { canonical, type Corpus, loadCorpus } from "@stemma/records";
import { AT, citation, content, project, type Rec, standard } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-aaaaaaaaaaaa";
const SECOND = "clm-bbbbbbbbbbbb";
const bytes = (text: string) => new TextEncoder().encode(text);
const BY = { kind: "model", name: "m" };

const claim = (id: string, more: Rec = {}): Rec => ({
  schema: "stemma.record/0", id, kind: "claim", created: { at: AT, by: BY }, text: "An invented claim.", role: "claim",
  review: { state: "unreviewed" }, ...more,
});
const retired = { retired: { stamp: { at: AT, by: { kind: "person", name: "Author" } }, reason: "no longer held", replaced_by: SECOND } };
/** Eleven invented words, offered as the book's own argument. */
const OWN = "The invented reef grew only while the sea around it fell.";
const own = (more: Rec = {}): Rec => claim(CLAIM, { text: OWN, own: true, ...more });

interface Extra { unreadable?: string }

function corpus(chapter: string | undefined, records: Rec[] = [], extra: Extra = {}): Corpus {
  const made = content(project({ records }));
  if (chapter !== undefined) made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  if (extra.unreadable) made.records.push({ path: extra.unreadable, bytes: bytes("{ not a record") });
  return loadCorpus(made);
}
const text = (...paragraphs: string[]) => `# A chapter\n\n${paragraphs.join("\n\n")}\n`;
const run = (c: Corpus) => runChecks(c, {}).body;
const of = (c: Corpus, check: string) => run(c).results.filter((r) => r.check === check);
const verdicts = (c: Corpus, check: string) => of(c, check).map((r) => [r.outcome, r.reason_code, r.open]);
const value = (result: Result, name: string) => result.evidence.find((e) => e.name === name)?.value;
const PASS = ["pass", undefined, false];

/** A person dismisses the one open finding; says whether it stays dismissed in each corpus. */
function dismissal(check: string, make: (records: Rec[]) => Corpus, changed: (records: Rec[]) => Corpus): [boolean, boolean] {
  const before = make([]);
  const found = of(before, check).find((r) => r.open)!;
  const note = planAnnotation(before, run(before).results, {
    finding: found.finding_key, effect: "dismiss", reason: "an invented reason", actor: { kind: "person", name: "Author" },
    now: new Date(AT), token: () => "annotation0001",
  });
  const records = [JSON.parse(note.text) as Rec];
  const open = (c: Corpus) => of(c, check).some((r) => r.open);
  expect(run(make(records)).results.filter((r) => r.check === "record.valid" && r.open)).toEqual([]);
  return [!open(make(records)), !open(changed(records))];
}

describe("claim.inactive", () => {
  const chapter = text(`[The reef was old.[@volume1850 page="2"]]{.claim ids="${CLAIM}"}`);

  test("text linked to a claim in effect passes", () => {
    expect(verdicts(corpus(chapter, [claim(CLAIM)]), "claim.inactive")).toEqual([PASS]);
  });

  test("text linked to a retired claim fails, showing the words, the claim and why it was retired", () => {
    const body = run(corpus(chapter, [claim(CLAIM, retired), claim(SECOND)]));
    const [found] = body.results.filter((r) => r.check === "claim.inactive");
    expect([found!.outcome, found!.reason_code, found!.open, found!.subject]).toEqual(["fail", "claim_retired", true, PATH]);
    expect([value(found!, "manuscript_position"), value(found!, "marked_text"), value(found!, "points_at"), value(found!, "retired_because"), value(found!, "replaced_by")])
      .toEqual([`${PATH}, line 3, column 1`, "The reef was old.", CLAIM, "no longer held", SECOND]);
    expect(renderReport(body)).toContain("has been retired");
    // A span whose claim is retired still encloses its citation, so one cause is reported once.
    expect(body.results.filter((r) => r.check === "cite.unlinked").map((r) => r.outcome)).toEqual(["pass"]);
  });

  test("each claim of a span is judged, and an ID that names no claim is left to record.valid", () => {
    const two = text(`[The reef was old.]{.claim ids="${CLAIM} ${SECOND} clm-missing000001"}`);
    const body = run(corpus(two, [claim(CLAIM, retired), claim(SECOND)]));
    expect(body.results.filter((r) => r.check === "claim.inactive").map((r) => r.outcome).sort()).toEqual(["fail", "pass"]);
    expect(body.results.filter((r) => r.reason_code === "reference_dangling")).toHaveLength(1);
  });

  test("a dismissal ends when the marked sentence changes", () => {
    const made = (c: string) => (records: Rec[]) => corpus(c, [claim(CLAIM, retired), claim(SECOND), ...records]);
    expect(dismissal("claim.inactive", made(chapter), made(chapter.replace("was old", "was very old")))).toEqual([true, false]);
  });
});

describe("cite.unlinked", () => {
  test("a citation inside a claim span passes, one in a note held by the span included", () => {
    const chapter = text(`[The reef was old.[^n]]{.claim ids="${CLAIM}"}`, `[^n]: [@volume1850 page="2"]`);
    expect(verdicts(corpus(chapter, [claim(CLAIM)]), "cite.unlinked")).toEqual([PASS]);
  });

  test("a citation in no claim span is coverage, never open, with or without any claim in the project", () => {
    const chapter = text(`The reef was old.[@volume1850 page="2"]`);
    for (const records of [[], [claim(CLAIM)]]) {
      const body = run(corpus(chapter, records));
      const [found] = body.results.filter((r) => r.check === "cite.unlinked");
      expect([found!.outcome, found!.reason_code, found!.coverage_only, found!.open, value(found!, "key")])
        .toEqual(["unverifiable", "no_claim", true, false, "volume1850"]);
      expect(value(found!, "manuscript_position")).toContain("line 3");
      // It never affects the label.
      expect(label([found!], [])).toBe("checked_clean");
    }
  });

  test("the report lists unlinked citations in one coverage line saying how to link one; a key of ? is cite.key's alone", () => {
    const chapter = text(`One.[@volume1850]`, `Two.[@other1850]`, `Three.[@volume1850]`, `Four.[@? id="cit-takenover0001"]`);
    const body = run(corpus(chapter));
    expect(body.results.filter((r) => r.check === "cite.unlinked").map((r) => value(r, "key")).sort())
      .toEqual(["other1850", "volume1850", "volume1850"]);
    const shown = renderReport(body);
    const lines = shown.split("\n").filter((line) => line.includes("linked to no recorded claim"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('{.claim ids="clm-');
    expect(lines[0]).toEndWith(": other1850, volume1850");
    expect(shown.indexOf(lines[0]!)).toBeGreaterThan(shown.indexOf("Coverage, for information"));
    expect(shown).not.toContain("[cite.unlinked");
  });

  test("without a manuscript, a citation record that names no claim is listed the same way", () => {
    const { one } = standard();
    const without = citation("cit-onepage00001", one);
    const named = citation("cit-onepage00002", one, { claims: [CLAIM] });
    const body = run(corpus(undefined, [claim(CLAIM), one, without, named]));
    expect(body.results.filter((r) => r.check === "cite.unlinked").map((r) => [r.subject, r.outcome, r.reason_code, r.open]).sort())
      .toEqual([["cit-onepage00001", "unverifiable", "no_claim", false], ["cit-onepage00002", "pass", undefined, false]]);
    expect(renderReport(body)).toContain("names the claims it is cited for in `claims`");
    // The other two read only a manuscript.
    expect(body.results.filter((r) => ["claim.inactive", "draft.marked"].includes(r.check))).toEqual([]);
    // support.current runs, over the claim the record names, which reaches no passage.
    expect(body.not_run).toEqual([]);
    expect(body.results.filter((r) => r.check === "support.current").map((r) => r.reason_code)).toEqual(["no_source_passage"]);
  });
});

describe("draft.marked", () => {
  test("a marked passage with a key and a locator in it passes", () => {
    for (const written of [
      `[Trade fell.[@volume1850 page="2"]]{.needs-source}`,
      `[Trade fell.]{.needs-source}[@volume1850 page="2"]`,
    ]) expect(verdicts(corpus(text(written)), "draft.marked"), written).toEqual([PASS]);
  });

  test("a citation written elsewhere in the marked sentence does not clear the mark (SD-016 slice 8)", () => {
    for (const written of [
      `[Trade fell]{.needs-source} that year.[@volume1850 page="2"]`,
      `[Trade fell.]{.needs-source}, and the lamp is blue [@volume1850 page="2"]`,
    ]) {
      const [found] = of(corpus(text(written)), "draft.marked");
      expect([written, found!.outcome, found!.reason_code]).toEqual([written, "fail", "no_key_and_locator"]);
    }
  });

  test("a source in a discursive note marked in the passage's sentence counts", () => {
    const note = `[^1]: The survey says so.[@volume1850 page="2"]`;
    for (const written of ["[Trade fell]{.needs-source} that year.[^1]", "[Trade fell]{.needs-source}[^1] that year.", "[Trade fell.[^1]]{.needs-source}"]) {
      expect([written, ...verdicts(corpus(text(written, note)), "draft.marked")]).toEqual([written, PASS]);
    }
    // A note on another sentence does not.
    expect(verdicts(corpus(text("[Trade fell]{.needs-source} that year. It rose later.[^1]", note)), "draft.marked"))
      .toEqual([["fail", "no_key_and_locator", true]]);
  });

  test("one without a locator, without a bound key or without a citation fails and shows the words", () => {
    for (const written of ["[Trade fell.]{.needs-source}", "[Trade fell.]{.needs-source}[@volume1850]", `[Trade fell.]{.needs-source}[@? page="2" id="cit-takenover0001"]`,
      `[Trade fell.]{.needs-source} It rose later.[@volume1850 page="2"]`]) {
      const [found] = of(corpus(text(written)), "draft.marked");
      expect([written, found!.outcome, found!.reason_code, found!.open, value(found!, "marked_text")])
        .toEqual([written, "fail", "no_key_and_locator", true, "Trade fell."]);
    }
  });

  test("equal marked passages have their own findings, which edits elsewhere keep", () => {
    const keys = (c: string) => of(corpus(c), "draft.marked").map((r) => r.finding_key);
    const twice = keys(text("[Trade fell.]{.needs-source}", "[Trade fell.]{.needs-source}"));
    expect(new Set(twice).size).toBe(2);
    expect(keys(text("A new opening.", "[Trade fell.]{.needs-source}", "[Trade fell.]{.needs-source}")).sort()).toEqual([...twice].sort());
  });

  test("a dismissal ends when the marked words change", () => {
    const made = (words: string) => (records: Rec[]) => corpus(text(`[${words}]{.needs-source}`), records);
    expect(dismissal("draft.marked", made("Trade fell."), made("Trade rose."))).toEqual([true, false]);
  });
});

describe("quote.self", () => {
  const quoting = (words: string) => text(`The survey says "${words}".[@volume1850 page="2"]`);

  test("a quotation that is not in an own claim passes", () => {
    expect(verdicts(corpus(quoting("nothing more is known of it by any one of us"), [own()]), "quote.self")).toEqual([PASS]);
  });

  test("an own claim, whole or in part, presented as a quotation fails under quote-fold/0", () => {
    for (const words of [OWN, "invented reef grew only while the sea around it", "The invented reef grew only while  the sea around it fell."]) {
      const body = run(corpus(quoting(words), [own()]));
      const [found] = body.results.filter((r) => r.check === "quote.self");
      expect([words, found!.outcome, found!.reason_code, found!.open]).toEqual([words, "fail", "own_claim", true]);
      expect([value(found!, "claim_text"), value(found!, "profile")]).toEqual([OWN, "quote-fold/0"]);
      expect(value(found!, "own_claim")).toContain(CLAIM);
      expect(body.inputs.profiles).toContain("quote-fold/0");
    }
  });

  test("no change of words, of any case but the first letter's, and no part of a word", () => {
    for (const words of ["The Invented reef grew only while the sea around it fell.", "The invented reef grew only while the sea about it fell.",
      "nvented reef grew only while the sea around it fell"]) {
      expect(verdicts(corpus(quoting(words), [own()]), "quote.self")).toEqual([PASS]);
    }
  });

  test("the first letter's case may differ either way, and the result says so", () => {
    for (const words of ["the invented reef grew only while the sea around it fell", "Invented reef grew only while the sea around it fell"]) {
      const [found] = of(corpus(quoting(words), [own()]), "quote.self");
      expect([words, found!.outcome]).toEqual([words, "fail"]);
      expect(value(found!, "differences_allowed")).toContain("the case of the first letter");
    }
  });

  test("what a claim itself quotes is not the book's own words", () => {
    const quoted = "the reef grew only while the sea around it fell";
    for (const marks of [[`"`, `"`], ["“", "”"]]) {
      const thesis = claim(CLAIM, { role: "thesis", text: `The survey's line, ${marks[0]}${quoted}${marks[1]}, is the key to all that this invented book argues.` });
      expect(verdicts(corpus(quoting(quoted), [thesis]), "quote.self")).toEqual([PASS]);
      // Its own words around the quotation are still compared, and no match runs across what it quotes.
      expect(verdicts(corpus(quoting("is the key to all that this invented book argues"), [thesis]), "quote.self").map((r) => r[0])).toEqual(["fail"]);
      expect(verdicts(corpus(quoting("The survey's line, , is the key to all that this"), [thesis]), "quote.self")).toEqual([PASS]);
    }
  });

  test("seven words give no result and eight do", () => {
    expect(of(corpus(quoting("The invented reef grew only while the"), [own()]), "quote.self")).toEqual([]);
    expect(verdicts(corpus(quoting("The invented reef grew only while the sea"), [own()]), "quote.self")).toEqual([["fail", "own_claim", true]]);
  });

  test("own is what the claim records; unset, it is own only for the thesis", () => {
    const found = (more: Rec) => verdicts(corpus(quoting(OWN), [claim(CLAIM, { text: OWN, ...more })]), "quote.self").map((r) => r[0]);
    expect(found({ role: "thesis" })).toEqual(["fail"]);
    expect(found({ role: "thesis", own: false })).toEqual([]);
    expect(found({})).toEqual([]);
    expect(found({ own: true, ...retired })).toEqual([]);
  });

  test("a citation record's quotation is read where there is no manuscript", () => {
    const { one } = standard();
    const record: Rec = citation("cit-onepage00001", one, { quotation: OWN });
    const [found] = of(corpus(undefined, [own(), record]), "quote.self");
    expect([found!.outcome, found!.subject, found!.item?.record]).toEqual(["fail", record.id, record.id]);
    expect(recordStates(corpus(undefined, [own(), record])).records.get(record.id)).toContain("open_finding");
    expect(run(corpus(undefined, [own(), record])).not_run.map((n) => n.check)).not.toContain("quote.self");
  });

  test("a claim record that cannot be read makes it unverifiable, not a pass", () => {
    const unread = { unreadable: "records/claims/clm-cccccccccccc.json" };
    expect(verdicts(corpus(quoting(OWN), [], unread), "quote.self")).toEqual([["unverifiable", "record_unreadable", true]]);
    expect(verdicts(corpus(quoting(OWN), [own()], unread), "quote.self")).toEqual([["fail", "own_claim", true]]);
  });

  test("however many quotations it keeps from being compared, one unreadable claim file is one result", () => {
    const chapter = text(`It says "nothing more is known of it by any one of us".[@volume1850]`,
      `Another says "no other reef was seen by any of them that year".[@other1850]`);
    const found = of(corpus(chapter, [], { unreadable: "records/claims/clm-cccccccccccc.json" }), "quote.self");
    expect(found.map((r) => [r.subject, r.reason_code, r.open, value(r, "quotations_not_fully_compared"), value(r, "cannot_be_read")]))
      .toEqual([["project", "record_unreadable", true, "2", "records/claims/clm-cccccccccccc.json"]]);
  });

  test("words marked .not-quote are not a quotation, and the report lists where they are", () => {
    const body = run(corpus(text(`Call it ["${OWN}"]{.not-quote} for short.[@volume1850]`), [own()]));
    expect(body.results.filter((r) => r.check.startsWith("quote."))).toEqual([]);
    expect(body.not_quotes).toEqual([{ path: PATH, line: 3, column: 9 }]);
    const shown = renderReport(body);
    expect(shown).toContain("1 passage(s) marked .not-quote");
    expect(shown).toContain(`${PATH}, line 3, column 9`);
    // Places only: the marked words are not repeated.
    expect(canonical({ listed: body.not_quotes! })).not.toContain("reef");
  });

  test("a report with no such mark lists nothing", () => {
    expect("not_quotes" in run(corpus(text("Plain words.")))).toBe(false);
  });
});

describe("what claim spans reach", () => {
  test("an unreviewed claim in a span with no citation is listed; a retired one is not", () => {
    const chapter = text(`[The reef was old.]{.claim ids="${CLAIM}"}`);
    expect(run(corpus(chapter, [claim(CLAIM)])).unreviewed.map((u) => [u.record, u.reason, u.locations]))
      .toEqual([[CLAIM, "unreviewed", [`${PATH}, line 3, column 1`]]]);
    expect(run(corpus(chapter, [claim(CLAIM, retired)])).unreviewed).toEqual([]);
  });
});
