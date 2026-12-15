// The first benchmark slice (review report section 5): 12 case families x 2
// variants = 24 cases, built in memory and run locally with Bun. Every text,
// record, model answer and verdict is invented; no model is called. The slice
// prints a paired expected-vs-observed table by stage plus totals, and records
// what Stemma misses today. It is advisory only: misses are part of the
// diagnosis, never a failure, and two runs give identical rows and counts.
//
//   bun scripts/benchmark-slice.ts        print the paired table and totals
import { renderTable, runBenchmark } from "../tests/benchmark/run-benchmark.ts";

console.log(renderTable(runBenchmark()));