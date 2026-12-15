// The benchmark slice runs here as an advisory report, never as a gate (ADR-007
// and the report's section 5): this test checks the slice is whole and
// deterministic, prints the paired table for the record, and lets every miss
// stand. What would fail it is a broken harness — a case that throws, a stage
// count that drifts, or two runs disagreeing — not Stemma missing a case today.
import { describe, expect, test } from "bun:test";
import { CASES } from "./cases.ts";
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
  });
});