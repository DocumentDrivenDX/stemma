// The benchmark slice runs here as an advisory report, never as a gate (ADR-007
// and the report's section 5): this test checks the slice is whole and
// deterministic, prints the paired table for the record, and lets every miss
// stand. What would fail it is a broken harness — a case that throws, a stage
// count that drifts, two runs disagreeing, or a vocabulary holding a word no
// observer on these inputs can return — not Stemma missing a case today.
import { describe, expect, test } from "bun:test";
import { CASES, NO_WORD, type Expectation, VOCABULARY } from "./cases.ts";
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
    // 05b and 06b carry their named golds now; 12b keeps the wordless gold until slice 7 gives its
    // observer the detection, and 10b and 11b keep it for good (SD-016 section 5).
    const primaryOf = (id: string): Expectation => {
      const found = CASES.find((c) => c.id === id);
      if (found === undefined) throw new Error(`no case ${id}`);
      return found.expectations.find((e) => e.primary)!;
    };
    expect(primaryOf("paraphrase-05b").accept).toEqual(["flag:allusion_exact"]);
    expect(primaryOf("quotes-06b").accept).toEqual(["flag:two_key_quote"]);
    expect(primaryOf("numeric-12b").accept).toEqual([NO_WORD]);
    const wordless = CASES.filter((c) => c.expectations.some((e) => e.primary && e.accept.includes(NO_WORD))).map((c) => c.id);
    expect(wordless).toEqual(["heading-10b", "columns-11b", "numeric-12b"]);
    // The two bundle rows ride fixtures that already hold a claim-passage pair: 05b via rule 8, 08b via
    // its cited pair. The other four cases' rows arrive with slice 6b's fixtures.
    for (const id of ["paraphrase-05b", "locator-08b"]) {
      const found = CASES.find((c) => c.id === id);
      expect(found?.expectations.some((e) => e.stage === "bundle"), `${id} has no bundle row`).toBe(true);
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