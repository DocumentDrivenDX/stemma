// Runs the benchmark slice and prints the paired expected-vs-observed table.
// Pure TypeScript on Bun, in memory, no model called and nothing written: the
// same inputs always give the same rows, so running it twice must give identical
// counts. A miss is a row of this report, not a failure: the slice diagnoses
// mechanisms today and says nothing about population rates (report section 5).
import { CASES, NO_WORD, type Case } from "./cases.ts";

/** One printed line: a case's stage, its gold decision, what the stage showed, and whether they agree. */
export interface Row {
  id: string;
  family: string;
  change: string;
  stage: string;
  expected: string;
  observed: string;
  match: boolean;
  primary: boolean;
}
export interface Totals {
  cases: number;
  families: number;
  stages: number;
  matchedCases: number;
  missedCases: number;
  missedIds: string[];
  /** Cases whose gold has no producible word yet; reported apart from the misses above. */
  noWordIds: string[];
}
export interface BenchmarkRun { rows: Row[]; totals: Totals }

/** Runs every case once. Observations are deterministic, so this is repeatable. */
export function runBenchmark(): BenchmarkRun {
  const rows: Row[] = [];
  for (const testCase of CASES) {
    const observations = testCase.observe();
    if (observations.length !== testCase.expectations.length) {
      throw new Error(`${testCase.id} has ${testCase.expectations.length} expectations but ${observations.length} observations`);
    }
    testCase.expectations.forEach((expectation, index) => {
      const observation = observations[index]!;
      if (observation.stage !== expectation.stage) {
        throw new Error(`${testCase.id} stage ${index} is ${observation.stage}, expected ${expectation.stage}`);
      }
      rows.push({
        id: testCase.id,
        family: testCase.family,
        change: testCase.change,
        stage: observation.stage,
        expected: expectation.accept.join(" | "),
        observed: observation.value,
        match: expectation.accept.includes(observation.value),
        primary: expectation.primary,
      });
    });
  }
  const byCase = new Map<string, Row[]>();
  for (const row of rows) byCase.set(row.id, [...(byCase.get(row.id) ?? []), row]);
  const missedIds = [...byCase.entries()].filter(([, caseRows]) => caseRows.some((row) => row.primary && !row.match)).map(([id]) => id);
  const noWordIds = [...byCase.entries()].filter(([, caseRows]) => caseRows.some((row) => row.primary && !row.match && row.expected.includes(NO_WORD))).map(([id]) => id);
  const totals: Totals = {
    cases: CASES.length,
    families: new Set(CASES.map((testCase: Case) => testCase.family)).size,
    stages: rows.length,
    matchedCases: CASES.length - missedIds.length,
    missedCases: missedIds.length,
    missedIds,
    noWordIds,
  };
  return { rows, totals };
}

const cell = (value: string, width: number) => value + " ".repeat(Math.max(0, width - visibleWidth(value)));

/** Code-point width, so the table lines up even where a glyph is wide or an emoji surrogate pair appears. */
function visibleWidth(value: string): number {
  return Array.from(value).length;
}

/** Whether this row matched, and how the last column names it: a miss, or a gold with no word yet. */
function verdictFor(row: Row): string {
  if (row.match) return row.primary ? "gold ok" : "ok";
  if (row.expected.split(" | ").includes(NO_WORD)) return "no word";
  return row.primary ? "MISS" : "miss";
}

/** The paired failure table: one line per stage, grouped by family, with the totals last. */
export function renderTable(run: BenchmarkRun): string {
  const header = ["CASE", "CHANGE", "STAGE", "GOLD", "OBSERVED", ""];
  const body = run.rows.map((row) => [row.id, row.change, row.stage, row.expected, row.observed, verdictFor(row)]);
  const widths = header.map((_unused, column) => {
    let width = visibleWidth(header[column] ?? "");
    for (const line of body) width = Math.max(width, visibleWidth(String(line[column] ?? "")));
    return width;
  });
  const line = (cells: string[]) => cells.map((text, column) => cell(text, widths[column]!)).join("  ");
  const out: string[] = [
    "BENCHMARK SLICE — first slice (report section 5): 12 families x 2 variants, invented inputs, no model called.",
    "The last column says gold ok when the case's one gold decision matched, MISS when it did not and the stage has words",
    "for it, and 'no word' when the gold names something no observer can return yet; ok and miss mark the other stages.",
    "A miss or a 'no word' is recorded, never failed.",
    "",
    line(header),
    line(widths.map((width) => "-".repeat(width))),
  ];
  let lastFamily = "";
  for (const row of run.rows) {
    if (row.family !== lastFamily) {
      lastFamily = row.family;
      out.push("");
      out.push(`family: ${row.family}`);
    }
    out.push(line([row.id, row.change, row.stage, row.expected, row.observed, verdictFor(row)]));
  }
  const { totals } = run;
  out.push("");
  out.push(line(["TOTALS", "", "", "", "", ""]));
  out.push(`cases: ${totals.cases}   families: ${totals.families}   stage rows: ${totals.stages}`);
  out.push(`matched: ${totals.matchedCases}   missed: ${totals.missedCases}`);
  out.push(`missed cases: ${totals.missedIds.join(", ") || "none"}`);
  out.push(`of these, no word yet: ${totals.noWordIds.join(", ") || "none"}`);
  out.push("");
  out.push("Advisory only: misses are part of the diagnosis. Running twice gives identical rows and totals.");
  return out.join("\n");
}

if (import.meta.main) console.log(renderTable(runBenchmark()));