// The benchmark slice runs here as an advisory report, never as a gate (ADR-007
// and the report's section 5): this test checks the slice is whole and
// deterministic, prints the paired table for the record, and lets every miss
// stand. What would fail it is a broken harness — a case that throws, a stage
// count that drifts, two runs disagreeing, or a vocabulary holding a word no
// observer on these inputs can return — not Stemma missing a case today.
import { describe, expect, test } from "bun:test";
import { type SupportContext } from "../../packages/core/src/index.ts";
import { bundleInputs, CASES, NO_WORD, stubJudgeVerdict, type Expectation, VOCABULARY } from "./cases.ts";
import { renderTable, runBenchmark } from "./run-benchmark.ts";

describe("benchmark slice (advisory)", () => {
  const first = runBenchmark();

  test("the slice is 12 families x 2 variants, each with one gold decision", () => {
    expect(CASES).toHaveLength(24);
    expect(new Set(CASES.map((c) => c.family)).size).toBe(12);
    for (const family of new Set(CASES.map((c) => c.family))) {
      const members = CASES.filter((c) => c.family === family);
      expect(members).toHaveLength(2);
      expect(new Set(members.map((c) => c.id)).size).toBe(2);
    }
    for (const testCase of CASES) {
      expect(testCase.expectations.filter((e) => e.primary)).toHaveLength(1);
      expect(testCase.expectations.length).toBeGreaterThan(0);
    }
  });

  test("running twice gives identical rows and totals", () => {
    expect(runBenchmark()).toEqual(first);
  });

  test("every accepted and observed word is producible by its stage's observers", () => {
    const producible = (stage: string, word: string) =>
      word === NO_WORD || (VOCABULARY[stage] ?? []).some((entry) => (typeof entry === "string" ? entry === word : entry.test(word)));
    for (const testCase of CASES) {
      for (const expectation of testCase.expectations) {
        expect(VOCABULARY[expectation.stage], `${testCase.id}: stage ${expectation.stage} has no vocabulary`).toBeDefined();
        for (const word of expectation.accept) {
          expect(producible(expectation.stage, word), `${testCase.id} ${expectation.stage} accepts unproducible word ${word}`).toBe(true);
        }
      }
    }
    // The observed words are the rows of the run this test already holds; no third pass needed.
    for (const row of first.rows) {
      expect(producible(row.stage, row.observed), `${row.id} observed unproducible word ${row.observed}`).toBe(true);
    }
  });

  test("the vocabulary holds no word an observer on these inputs cannot return", () => {
    // States this slice's fixtures can never drive an observer to: a freshly built ledger row is
    // never retired (retirement arrives by merging into an already written file), every case's
    // corpus holds its one cited claim so a row always exists, and the one queued chain queues
    // exactly one pair. A gold naming such a word could never match, so the slice drops them and
    // this test rejects their return.
    const unreachable = [/^flagged:retired/, /^no_row$/, /^\d+_queued$/];
    for (const [stage, entries] of Object.entries(VOCABULARY)) {
      for (const entry of entries) {
        if (typeof entry !== "string") continue;
        for (const pattern of unreachable) {
          expect(pattern.test(entry), `${stage} vocabulary holds ${entry}, which no observer here can return`).toBe(false);
        }
      }
    }
    // And no case accepts one either, even though the vocabulary no longer lists it.
    for (const testCase of CASES) {
      for (const expectation of testCase.expectations) {
        for (const word of expectation.accept) {
          for (const pattern of unreachable) {
            expect(pattern.test(word), `${testCase.id} ${expectation.stage} accepts ${word}, which no observer here can return`).toBe(false);
          }
        }
      }
    }
  });

  test("slice 6a names the three flag words and migrates the 05b and 06b golds", () => {
    // The three `flag:` words sit in the vocabulary beside the stages whose observers return them.
    const holds = (stage: string, word: string): boolean => (VOCABULARY[stage] ?? []).includes(word);
    expect(holds("support", "flag:allusion_exact")).toBe(true);
    expect(holds("manuscript", "flag:two_key_quote")).toBe(true);
    expect(holds("numbers", "flag:figure_on_wrong_page")).toBe(true);
    // 05b and 06b carry their named golds now; 10b and 11b keep the wordless gold for good (SD-016
    // section 5), and 12b's migration is slice 7's, tested below.
    const primaryOf = (id: string): Expectation => {
      const found = CASES.find((c) => c.id === id);
      if (found === undefined) throw new Error(`no case ${id}`);
      return found.expectations.find((e) => e.primary)!;
    };
    expect(primaryOf("paraphrase-05b").accept).toEqual(["flag:allusion_exact"]);
    expect(primaryOf("quotes-06b").accept).toEqual(["flag:two_key_quote"]);
    const wordless = CASES.filter((c) => c.expectations.some((e) => e.primary && e.accept.includes(NO_WORD))).map((c) => c.id);
    expect(wordless).toEqual(["heading-10b", "columns-11b"]);
    // The two bundle rows ride fixtures that already hold a claim-passage pair: 05b via rule 8, 08b via
    // its cited pair. The other four cases' rows arrive with slice 6b's fixtures.
    for (const id of ["paraphrase-05b", "locator-08b"]) {
      const found = CASES.find((c) => c.id === id);
      expect(found?.expectations.some((e) => e.stage === "bundle"), `${id} has no bundle row`).toBe(true);
    }
  });

  test("slice 6b adds the four remaining bundle rows on new fixtures", () => {
    // Each of the four holds only intake, note-binding or reader input; its fixture gives it an invented
    // cited claim-passage pair and manuscript, and the bundle row reads one word from real detection on it.
    const expectedBundle: Record<string, string> = {
      "attrib-03a": "neighbour:named",
      "attrib-03b": "neighbour:pronoun_no_antecedent",
      "ibid-04b": "neighbour:ibid_ambiguous",
      "quotes-06b": "neighbour:explicit_x2",
    };
    for (const [id, word] of Object.entries(expectedBundle)) {
      const found = CASES.find((c) => c.id === id);
      const row = found?.expectations.find((e) => e.stage === "bundle");
      expect(row?.accept, `${id} bundle gold`).toEqual([word]);
      expect(row?.primary).toBe(false);
      // And the run observes that word from the fixture's own corpus, not from a lookup by case id.
      const observed = first.rows.find((r) => r.id === id && r.stage === "bundle");
      expect(observed?.observed, `${id} observed`).toBe(word);
    }
    // Slice 6b also wires the matcher's named attributions into the intake decision (SD-016 slices 3a and 6b):
    // a bare family name with entries and no bracket stands as a candidate, which closes 03a's primary.
    expect(first.rows.find((r) => r.id === "attrib-03a" && r.stage === "intake")?.observed).toBe("candidate");
  });

  test("slice 7 gives number.present its cited-page detection and migrates the 12b gold", () => {
    // 12b's figure survives only in an appendix listing machines, on a page the citation does not name.
    // The observer returns the flag word from the check's own reading of the fixture's corpus, never a
    // constant or a lookup by case id.
    const primaryOf = (id: string): Expectation => {
      const found = CASES.find((c) => c.id === id);
      if (found === undefined) throw new Error(`no case ${id}`);
      return found.expectations.find((e) => e.primary)!;
    };
    expect(primaryOf("numeric-12b").accept).toEqual(["flag:figure_on_wrong_page"]);
    expect(first.rows.find((r) => r.id === "numeric-12b" && r.stage === "numbers")?.observed).toBe("flag:figure_on_wrong_page");
    // The controls keep their words: their figures sit on the page each citation names (metric 6, zero false flags).
    for (const id of ["numeric-12a", "heading-10a", "columns-11a"]) {
      expect(first.rows.find((r) => r.id === id && r.stage === "numbers")?.observed, `${id} control drift`).toBe("figures_found");
    }
    // 10b and 11b keep their wordless golds: their tables' figures need a table reading, deferred.
    const wordless = CASES.filter((c) => c.expectations.some((e) => e.primary && e.accept.includes(NO_WORD))).map((c) => c.id);
    expect(wordless).toEqual(["heading-10b", "columns-11b"]);
  });

  test("the stub judge's verdict reacts to every routed field (SD-016 section 5 ablation)", () => {
    // Drop one field at a time from each bundle-stage input and require the verdict to change: a field that
    // reaches no bundle would leave the verdict standing, and the ablation would fail. An absent field has
    // nothing to drop and stands aside; the digest field is derived from the others and is not routed content.
    const fields: Array<keyof SupportContext> = ["sentence", "before", "after", "section", "neighbours", "ledger"];
    for (const { id, context: prepared } of bundleInputs()) {
      // Adjacent prose is present in the routing contract even when today's six prepared
      // fixtures happen to leave `after` empty. Force one real value through the stub.
      const context = id === "attrib-03a" ? { ...prepared, after: "The next sentence supplies adjacent context." } : prepared;
      const full = stubJudgeVerdict(context);
      expect(full, `${id}: the stub abstains`).not.toBe("abstain:no_context");
      for (const field of fields) {
        if (context[field] === undefined) continue;
        const copy = { ...context } as Record<string, unknown>;
        delete copy[field];
        expect(stubJudgeVerdict(copy as unknown as SupportContext), `${id}: dropping ${field} left the verdict standing`).not.toBe(full);
      }
      if (id === "attrib-03a") {
        expect(context.after).toBe("The next sentence supplies adjacent context.");
        const withoutAfter = { ...context } as Record<string, unknown>;
        delete withoutAfter.after;
        expect(stubJudgeVerdict(withoutAfter as unknown as SupportContext)).not.toBe(full);
      }
    }
  });

  test("prints the paired table, and misses are recorded rather than failed", () => {
    console.log(renderTable(first));
    const { totals } = first;
    expect(totals.cases).toBe(24);
    expect(totals.families).toBe(12);
    expect(totals.stages).toBe(first.rows.length);
    expect(totals.matchedCases + totals.missedCases).toBe(24);
    // Every observation is a decided word from the closed vocabulary, never empty.
    for (const row of first.rows) {
      expect(row.observed.length).toBeGreaterThan(0);
      expect(row.expected.length).toBeGreaterThan(0);
    }
    // A miss on the gold decision is the point of the slice; nothing here fails on it.
    // Cases with no word for their gold yet are reported apart from the misses.
    for (const id of totals.noWordIds) expect(totals.missedIds).toContain(id);
  });
});
