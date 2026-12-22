// Pure TypeScript on Bun, in memory, no model called and nothing written: the
// mechanisms today and says nothing about population rates (report section 5).
//
// the accept thresholds against a saved baseline run and prints each with pass or
// fail. The gate stays advisory, like the run above it: a missed threshold fails
import { readFileSync } from "node:fs";
import {
  CONTEXT_BOUNDS,
  prepareSupport,
  SourceTexts,
  type SupportContext,
} from "../../packages/core/src/index.ts";
import {
  canonical,
  loadCorpus,
  sha256,
  type Corpus,
} from "../../packages/records/src/index.ts";
import {
  AT,
  citation,
  content,
  project,
  standard,
  VOLUME,
} from "../source-view-fixture.ts";
import { bundleInputs, CASES, NO_WORD, type Case } from "./cases.ts";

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
export interface BenchmarkRun {
  rows: Row[];
  totals: Totals;
}

/** Runs every case once. Observations are deterministic, so this is repeatable. */
export function runBenchmark(): BenchmarkRun {
  const rows: Row[] = [];
  for (const testCase of CASES) {
    const observations = testCase.observe();
    if (observations.length !== testCase.expectations.length) {
      throw new Error(
        `${testCase.id} has ${testCase.expectations.length} expectations but ${observations.length} observations`,
      );
    }
    testCase.expectations.forEach((expectation, index) => {
      const observation = observations[index]!;
      if (observation.stage !== expectation.stage) {
        throw new Error(
          `${testCase.id} stage ${index} is ${observation.stage}, expected ${expectation.stage}`,
        );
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
  for (const row of rows)
    byCase.set(row.id, [...(byCase.get(row.id) ?? []), row]);
  const missedIds = [...byCase.entries()]
    .filter(([, caseRows]) => caseRows.some((row) => row.primary && !row.match))
    .map(([id]) => id);
  const noWordIds = [...byCase.entries()]
    .filter(([, caseRows]) =>
      caseRows.some(
        (row) => row.primary && !row.match && row.expected.includes(NO_WORD),
      ),
    )
    .map(([id]) => id);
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

const cell = (value: string, width: number) =>
  value + " ".repeat(Math.max(0, width - visibleWidth(value)));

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
  const body = run.rows.map((row) => [
    row.id,
    row.change,
    row.stage,
    row.expected,
    row.observed,
    verdictFor(row),
  ]);
  const widths = header.map((_unused, column) => {
    let width = visibleWidth(header[column] ?? "");
    for (const line of body)
      width = Math.max(width, visibleWidth(String(line[column] ?? "")));
    return width;
  });
  const line = (cells: string[]) =>
    cells.map((text, column) => cell(text, widths[column]!)).join("  ");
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
    out.push(
      line([
        row.id,
        row.change,
        row.stage,
        row.expected,
        row.observed,
        verdictFor(row),
      ]),
    );
  }
  const { totals } = run;
  out.push("");
  out.push(line(["TOTALS", "", "", "", "", ""]));
  out.push(
    `cases: ${totals.cases}   families: ${totals.families}   stage rows: ${totals.stages}`,
  );
  out.push(`matched: ${totals.matchedCases}   missed: ${totals.missedCases}`);
  out.push(`missed cases: ${totals.missedIds.join(", ") || "none"}`);
  out.push(`of these, no word yet: ${totals.noWordIds.join(", ") || "none"}`);
  out.push("");
  out.push(
    "Advisory only: misses are part of the diagnosis. Running twice gives identical rows and totals.",
  );
  return out.join("\n");
}

/** Section 4 group A, the seven judge-context cases. Six take a `bundle` row; prose-07b takes none. */
export const A_CASES = [
  "attrib-03a",
  "attrib-03b",
  "ibid-04b",
  "paraphrase-05b",
  "quotes-06b",
  "prose-07b",
  "locator-08b",
];
/** Section 4 group C, the thirteen controls: their observations must not change between the two runs. */
export const CONTROLS = [
  "reflist-01a",
  "reflist-01b",
  "device-02a",
  "device-02b",
  "ibid-04a",
  "paraphrase-05a",
  "quotes-06a",
  "prose-07a",
  "locator-08a",
  "marks-09a",
  "heading-10a",
  "columns-11a",
  "numeric-12a",
];
/** The five cases whose gold was `no word for this` at baseline (section 4). Three close by slice 9; the
 * other two keep their wordless golds, which section 5 names. Used only when no baseline run is given. */
export const NO_WORD_CASES = [
  "paraphrase-05b",
  "quotes-06b",
  "heading-10b",
  "columns-11b",
  "numeric-12b",
];
/** Metric 6's inputs: the faithful baselines that must never flag. 07a = 08a and 10a = 11a share one input
 * each, so the five cases stand for four distinct inputs. */
export const FALSE_FLAG_CASES = [
  "prose-07a",
  "locator-08a",
  "numeric-12a",
  "heading-10a",
  "columns-11a",
];

/** One measured threshold: what it counted, what the design requires, and whether it holds. */
export interface GateMetric {
  id: string;
  label: string;
  value: string;
  required: string;
  pass: boolean;
  detail?: string;
}
export interface GateReport {
  metrics: GateMetric[];
  allPass: boolean;
}

/** The case's one gold decision row, when it has one. */
function primaryRow(run: BenchmarkRun, id: string): Row | undefined {
  return run.rows.find((row) => row.id === id && row.primary);
}

/** Every observation of one run keyed by case and stage, for the drift comparison. */
function observationsByCell(run: BenchmarkRun): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of run.rows)
    map.set(`${row.id}\u0000${row.stage}`, row.observed);
  return map;
}

/** The bounds of section 2 measured against one prepared bundle: one phrase per violation, empty when the
 * bundle fits. The whole-bundle caps measure the canonical JSON of the fields with `ledger` in and
 * `context_sha256` out, the shape `CONTEXT_BOUNDS` documents; the neighbour count comes from section 2's
 * table, which the bounds constant does not carry. */
export function boundViolations(id: string, context: SupportContext): string[] {
  const bad: string[] = [];
  const cps = (text: string): number => [...text].length;
  if (cps(context.sentence) > CONTEXT_BOUNDS.sentence)
    bad.push(
      `${id}: sentence ${cps(context.sentence)} > ${CONTEXT_BOUNDS.sentence}`,
    );
  if (cps(context.before) > CONTEXT_BOUNDS.side)
    bad.push(`${id}: before ${cps(context.before)} > ${CONTEXT_BOUNDS.side}`);
  if (cps(context.after) > CONTEXT_BOUNDS.side)
    bad.push(`${id}: after ${cps(context.after)} > ${CONTEXT_BOUNDS.side}`);
  if (context.section.length > CONTEXT_BOUNDS.headings)
    bad.push(
      `${id}: ${context.section.length} headings > ${CONTEXT_BOUNDS.headings}`,
    );
  context.section.forEach((title, index) => {
    if (cps(title) > CONTEXT_BOUNDS.headingTitle)
      bad.push(
        `${id}: heading ${index} ${cps(title)} > ${CONTEXT_BOUNDS.headingTitle}`,
      );
  });
  if (context.neighbours.length > 4)
    bad.push(`${id}: ${context.neighbours.length} neighbours > 4`);
  const findings = context.ledger?.findings.length ?? 0;
  if (findings > CONTEXT_BOUNDS.ledgerFindings)
    bad.push(
      `${id}: ${findings} ledger findings > ${CONTEXT_BOUNDS.ledgerFindings}`,
    );
  const json = canonical({
    sentence: context.sentence,
    before: context.before,
    after: context.after,
    section: context.section,
    neighbours: context.neighbours,
    ledger: context.ledger ?? null,
  });
  const codePoints = cps(json);
  const bytes = new TextEncoder().encode(json).length;
  if (codePoints > CONTEXT_BOUNDS.bundleCodePoints)
    bad.push(
      `${id}: bundle ${codePoints} code points > ${CONTEXT_BOUNDS.bundleCodePoints}`,
    );
  if (bytes > CONTEXT_BOUNDS.bundleBytes)
    bad.push(`${id}: bundle ${bytes} bytes > ${CONTEXT_BOUNDS.bundleBytes}`);
  return bad;
}

const GATE_CLAIM = "clm-lagoon000001";
const GATE_NOTE = "nte-lagoon000001";
const GATE_LINK = "att-lagoon000001";
const GATE_WORDS = "Nothing more is known of the lagoon.";
const GATE_INVERTED = "Everything is known of the lagoon.";
const GATE_PATH = "manuscript/chp-aaaaaaaaaaaa.md";

/** Mirrors `proseChain`'s record chain and chapter markup in cases.ts, down to the chain without its judge
 * record: metric 5 reads the bundles `prepareSupport` gives these corpora, and the judgement record sits on
 * top of them, so it changes nothing the bounds measure. Kept beside the metric instead of exported from
 * cases.ts, because slice 9 touches run-benchmark.ts and the baseline file only. */
function gatePreCorpus(
  words: string,
  page: string,
  citationId: string,
): Corpus {
  const { one } = standard();
  const created = { at: AT, by: { kind: "model", name: "invented-drafter" } };
  const base = (kind: string, id: string) => ({
    schema: "stemma.record/0",
    id,
    kind,
    created,
  });
  const review = { state: "unreviewed" };
  const chain = [
    one,
    citation(citationId, one, {
      sentence: { text: words, sha256: sha256(words) },
    }),
    {
      ...base("claim", GATE_CLAIM),
      text: words,
      role: "claim",
      review,
      confidence: "low",
      reason: "An invented reason.",
    },
    {
      ...base("note", GATE_NOTE),
      type: "paraphrase",
      source: VOLUME,
      passages: [one.id],
      body: "An invented note.",
      review,
    },
    {
      ...base("attestation", GATE_LINK),
      claim: GATE_CLAIM,
      evidence: GATE_NOTE,
      stance: "supports",
      review,
    },
  ];
  const chapter = `# A chapter\n\n[${words}[@volume1850 page="${page}" id="${citationId}"]]{.claim ids="${GATE_CLAIM}"}\n`;
  const made = content(project({ records: chain }));
  made.manuscript = [
    { path: GATE_PATH, bytes: new TextEncoder().encode(chapter) },
  ];
  return loadCorpus(made);
}

/** The bundles metric 5 counts beyond the six bundle-stage inputs: the three distinct chains the prose and
 * locator families reach `prepareSupport` through while their fixtures build (cases.ts `proseChain`). */
function fixtureBundles(): Array<{
  id: string;
  context: SupportContext | null;
}> {
  const prepare = (
    id: string,
    words: string,
    page: string,
    citationId: string,
  ) => {
    const corpus = gatePreCorpus(words, page, citationId);
    return {
      id,
      context:
        prepareSupport(
          corpus,
          new SourceTexts(corpus),
          GATE_CLAIM,
          "psg-onepage00001",
        ).context ?? null,
    };
  };
  return [
    prepare(
      "prose-07a/locator-08a fixture",
      GATE_WORDS,
      "2",
      "cit-faithful000001",
    ),
    prepare("prose-07b fixture", GATE_INVERTED, "2", "cit-reversed000001"),
    prepare("locator-08b fixture", GATE_WORDS, "1", "cit-movedpage0001"),
  ];
}

/** Parses the machine-readable rows appendix of a baseline file: the first line beginning `{` after the
 * table. Throws with a plain reason when the file holds none. */
export function parseBaseline(text: string): BenchmarkRun {
  const line = text.split("\n").find((candidate) => candidate.startsWith("{"));
  if (line === undefined)
    throw new Error(
      "baseline file holds no machine-readable rows (expected a line starting with '{')",
    );
  return JSON.parse(line) as BenchmarkRun;
}

/** Measures the metrics of section 5 against one branch run and, when given, the baseline run.
 * `identicalRuns` reports whether two branch runs gave byte-identical tables. Nothing here tunes or
 * re-decides anything: each metric compares a counted number with the fixed threshold of section 5. */
export function computeGateMetrics(
  branch: BenchmarkRun,
  baseline: BenchmarkRun | null,
  identicalRuns: boolean,
): GateReport {
  const metrics: GateMetric[] = [];

  // Metric 1: primary match of 24, at least 21 (baseline 16).
  const matched = branch.totals.matchedCases;
  const details: string[] = [];
  if (baseline !== null) {
    const gained = baseline.totals.missedIds.filter(
      (id) => !branch.totals.missedIds.includes(id),
    );
    details.push(
      `baseline matched ${baseline.totals.matchedCases} of ${baseline.totals.cases}; newly matched: ${gained.join(", ") || "none"}; still missed: ${branch.totals.missedIds.join(", ") || "none"}`,
    );
  }
  metrics.push({
    id: "1",
    label: "primary match",
    value: `${matched} of ${branch.totals.cases}`,
    required: "at least 21 of 24",
    pass: matched >= 21,
    ...(details.length > 0 ? { detail: details.join("; ") } : {}),
  });

  // Metric 2: A-case primary match of 7 (6 of 7, all but prose-07b) and bundle rows of 6.
  const aMissed = A_CASES.filter((id) => {
    const row = primaryRow(branch, id);
    return row === undefined || !row.match;
  });
  metrics.push({
    id: "2a",
    label: "A-case primary match",
    value: `${A_CASES.length - aMissed.length} of ${A_CASES.length}`,
    required: "6 of 7 (all but prose-07b)",
    pass: A_CASES.length - aMissed.length >= 6,
    ...(aMissed.length > 0 ? { detail: `missed: ${aMissed.join(", ")}` } : {}),
  });
  const bundleRows = branch.rows.filter((row) => row.stage === "bundle");
  const bundleMatched = bundleRows.filter((row) => row.match).length;
  metrics.push({
    id: "2b",
    label: "bundle rows matched",
    value: `${bundleMatched} of ${bundleRows.length}`,
    required: "6 of 6",
    pass: bundleRows.length === 6 && bundleMatched === 6,
  });

  // Metric 3: no-word closed of 5, at least 3. A case closes when the baseline held its gold without a word
  // and the branch's observer now returns one that matches.
  const wordless =
    baseline !== null ? baseline.totals.noWordIds : NO_WORD_CASES;
  const closed = wordless.filter((id) => {
    const row = primaryRow(branch, id);
    return row !== undefined && row.match;
  });
  const open = wordless.filter((id) => !closed.includes(id));
  const detail3 = [
    `closed: ${closed.join(", ") || "none"}; still wordless: ${open.join(", ") || "none"}`,
  ];
  if (baseline !== null && wordless.join(",") !== NO_WORD_CASES.join(",")) {
    detail3.push(
      `baseline names ${wordless.join(", ")}, where section 4 expects ${NO_WORD_CASES.join(", ")}`,
    );
  }
  metrics.push({
    id: "3",
    label: "no-word closed",
    value: `${closed.length} of ${wordless.length}`,
    required: "at least 3 of 5",
    pass: closed.length >= 3,
    detail: detail3.join("; "),
  });

  // Metric 4: control drift of 13, required 0. Needs both runs: drift is an observation that moved.
  if (baseline === null) {
    metrics.push({
      id: "4",
      label: "control drift",
      value: "unmeasured",
      required: "0 of 13",
      pass: false,
      detail: "needs a baseline run (--baseline)",
    });
  } else {
    const before = observationsByCell(baseline);
    const after = observationsByCell(branch);
    const drifted = CONTROLS.filter((id) => {
      const keys = [...before.keys(), ...after.keys()].filter((key) =>
        key.startsWith(`${id}\u0000`),
      );
      return keys.some((key) => before.get(key) !== after.get(key));
    });
    metrics.push({
      id: "4",
      label: "control drift",
      value: `${drifted.length} of ${CONTROLS.length}`,
      required: "0 of 13",
      pass: drifted.length === 0,
      ...(drifted.length > 0
        ? { detail: `drifted: ${drifted.join(", ")}` }
        : {}),
    });
  }

  // Metric 5: bound violations over the six bundle-stage inputs and every case reaching prepareSupport.
  const bundles: Array<{ id: string; context: SupportContext | null }> = [
    ...bundleInputs().map(({ id, context }) => ({
      id,
      context: (context ?? null) as SupportContext | null,
    })),
    ...fixtureBundles(),
  ];
  const violations = bundles.flatMap(({ id, context }) =>
    context === null ? [] : boundViolations(id, context),
  );
  const omitted = bundles
    .filter(({ context }) => context === null)
    .map(({ id }) => id);
  metrics.push({
    id: "5",
    label: "bound violations",
    value: `${violations.length} over ${bundles.length} prepared bundles`,
    required: "0",
    pass: violations.length === 0,
    detail: [
      ...violations,
      ...(omitted.length > 0
        ? [`degraded to null, within rule 2: ${omitted.join(", ")}`]
        : []),
    ].join("; "),
  });

  // Metric 6: false flags over the faithful baselines, required 0.
  const flagged = FALSE_FLAG_CASES.filter((id) =>
    branch.rows.some(
      (row) =>
        row.id === id &&
        (row.observed.startsWith("flag:") ||
          row.observed.startsWith("flagged:")),
    ),
  );
  metrics.push({
    id: "6",
    label: "false flags",
    value: `${flagged.length}`,
    required: "0",
    pass: flagged.length === 0,
    ...(flagged.length > 0 ? { detail: `flagged: ${flagged.join(", ")}` } : {}),
  });

  // Threshold: two runs byte-identical.
  metrics.push({
    id: "7",
    label: "two runs byte-identical",
    value: identicalRuns ? "yes" : "no",
    required: "yes",
    pass: identicalRuns,
  });

  return { metrics, allPass: metrics.every((metric) => metric.pass) };
}

/** The gate report as plain lines: one per threshold, then the summary. */
export function renderGate(report: GateReport): string {
  const out = [
    "GATE — SD-016 section 5 thresholds (advisory: a missed threshold fails review, never the run).",
  ];
  for (const metric of report.metrics) {
    out.push(
      `${metric.pass ? "PASS" : "FAIL"}  metric ${metric.id}  ${metric.label.padEnd(26)} ${metric.value.padEnd(30)} need ${metric.required}`,
    );
    if (metric.detail !== undefined) out.push(`      ${metric.detail}`);
  }
  out.push("");
  const failed = report.metrics.filter((metric) => !metric.pass);
  out.push(
    failed.length === 0
      ? "Every threshold passes; nothing was tuned and no threshold changed."
      : `Thresholds missed: ${failed.map((metric) => metric.id).join(", ")}. Not fixed here: report which and why.`,
  );
  return out.join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const baselineIndex = args.indexOf("--baseline");
  if (baselineIndex === -1) {
    console.log(renderTable(runBenchmark()));
  } else {
    const baselinePath = args[baselineIndex + 1];
    if (baselinePath === undefined)
      throw new Error("--baseline needs a path to a baseline file");
    const baseline = parseBaseline(readFileSync(baselinePath, "utf8"));
    const first = runBenchmark();
    const second = runBenchmark();
    const identical = renderTable(first) === renderTable(second);
    console.log(renderTable(first));
    console.log("");
    console.log(renderGate(computeGateMetrics(first, baseline, identical)));
  }
}
