// Which test files `./scripts/dev.sh check`, the quick check, runs, and which
// only the full tier runs (`./scripts/dev.sh all`, or `tests` for the test
// files alone). The full tier runs everything under tests/. Every test file is
// listed here once, in FAST or in FULL_ONLY; tests/tiers.test.ts and the quick
// check fail while one is not.
//
// The quick check has to finish within 20 seconds, so a file belongs in FAST
// when it catches likely regressions for the time it takes: every package under
// packages/ has some of its tests there. What is left out is long because it
// waits on real time limits, drives a browser through many pages, or runs the
// command line very many times.
import { existsSync } from "node:fs";
import { join, relative } from "node:path";

export const FAST: string[] = [
  "annotate-list",
  "arras",
  "audit-disclosure",
  "author-date-report",
  "benchmark/benchmark",
  "binaries",
  "book-layout",
  "browse-altered",
  "browse-proof",
  "browse-retry",
  "chapter-build",
  "chapter-view",
  "checks",
  "check-views",
  "cite",
  "claim-marks",
  "cli-commands",
  "cli.e2e",
  "closest",
  "composition",
  "suggestions",
  "constructs",
  "context-hints",
  "conversion-rules",
  "converters",
  "diagrams",
  "distribution",
  "documents",
  "example",
  "graph",
  "highlight",
  "highlight-estimate",
  "images",
  "import-boundaries",
  "intake",
  "ledger-attribution",
  "legacy",
  "legacy-export",
  "library-cli",
  "link-writes",
  "manuscript",
  "manuscript-blocks",
  "manuscript-checks",
  "maps",
  "matcher-marks",
  "mcp-discovery",
  "notes-claims",
  "outside-documents",
  "originals",
  "page-labels",
  "record-list",
  "reviewers",
  "passage-link",
  "pdf-code",
  "pdf-facts",
  "pdf-lists",
  "pdf-manuscript",
  "pdf-memory",
  "pdf-rules-pinned",
  "places",
  "pinned-versions",
  "project-start",
  "pdf-takeover",
  "postgres-example",
  "preview",
  "quote-fold",
  "quote-page-and-fetch",
  "quoted-blocks",
  "record-changes",
  "record-reading",
  "records",
  "reference-implicit",
  "report-links",
  "report-records",
  "repository-files",
  "research",
  "research-admission",
  "right-to-left",
  "restricted-sites",
  "reviewer",
  "rulings",
  "runtime",
  "search-fold",
  "site-furniture",
  "source-view",
  "source-view-browser",
  "source-view-export",
  "sources-capture",
  "sources-ingest",
  "source-text-kept",
  "stamps",
  "support",
  "support-accuracy",
  "support-context",
  "takeover",
  "takeover-binding",
  "takeover-layout",
  "technical-checks",
  "technical-citations",
  "tiers",
  "typeset-pages",
  "voice",
  "word",
  "write-lock",
].map((name) => `tests/${name}.test.ts`);

/** The rest, each with what it covers, which the quick check therefore does not. */
export const FULL_ONLY: Record<string, string> = Object.fromEntries(
  Object.entries({
    "browse-browser": "the served explorer in a browser, from launch to a source",
    "browse-cli": "how `browse` runs and ends",
    "chapter-build-cli": "`build draft` and `build camera-ready` typeset by the pinned Typst",
    "chapter-view-browser": "the chapter files in the manuscript browser, in a browser",
    "browse-freshness": "served data kept current with the files",
    "browse-rebuild": "rebuilding while serving",
    "browse-server": "the local server's limits and refusals",
    "browse-takeover": "another program taking the server's port",
    "caller-paths": "relative paths read from where the command was run, through the built command line",
    "documents-browser": "the documents view in a browser, offline and served, by keyboard, on a phone and with thousands of sources",
    enrich: "enriching records from lookups",
    "few-words": "the warning for a web page with almost no content, through the built command line",
    evidence: "evidence labels in built reports",
    explorer: "the offline explorer page in a browser",
    "explorer-appearance": "the explorer in light, dark and on a phone",
    "graph-cli": "`graph export` and its page",
    "highlight-browser": "marks on originals against drawn pixels",
    "images-cli": "figures' images typeset by the pinned Typst, and `scan release` over picture files",
    ledger: "citation ledger projection and `docsync.sheet/1` export/refresh",
    "catalog-reader": "reading converted projects and preserving legacy catalogs",
    "auto-convert": "automatic storage conversion, safety refusals, worktrees, concurrency, full disk and undo",
    migration: "conversion, recovery after interruption, and repeat migration after reverts",
    "maps-browser": "the argument map and places map drawn in a browser, offline and served",
    "mcp-browser": "the MCP server's page in a browser",
    mcp: "the MCP protocol and command process, including input and shutdown",
    "mcp-tools": "the MCP tools over a whole project",
    "originals-browser": "original pages in a browser",
    "originals-places": "machine-local saved originals places in `originals`, `browse`, and MCP `open`",
    "passage-batch": "capturing many passages from one input, and table rows by label",
    "passage-link-browser": "a taken-over chapter's quotations linked, then highlighted in a browser",
    pdf: "PDF conversion, page maps, quotation and page checks",
    "pdf-takeover-cli": "takeover of PDF files that are not read, Word and PDF of one text, and repeat runs",
    plugin: "the plugin's files and launcher",
    refetch: "fetching captured web pages again and comparing the versions",
    "release-file": "the command line as one release file, built twice and run alone with `check`",
    report: "the coral report's committed output and stale findings",
    "report-view": "the manuscript view of a report",
    "report-view-browser": "the manuscript view in a browser",
    scale: "run time growing in proportion to a project",
    "search-browser": "served search in a browser",
    rounds: "resolution rounds over a taken-over chapter",
    "search-served": "served search against a brute-force scan",
    "source-names": "naming sources by citation key, and copying captured titles",
    "source-view-cli": "`excerpt` showing a quotation in its source",
    specialist: "targeted specialist question batch export and import",
    "spot-check": "`spot-check` working PDF typeset by the pinned Typst with embedded original pages",
    "preview-cli": "previews typeset by the pinned Typst",
    "reviewer-build-cli": "`build reviewer` typeset by the pinned Typst, and a reviewer's comments from the offline page to `review import`",
    status: "the JSON status of passages and sources for scripts",
    "typeset-pages-browser": "a preview and a build's linked pages typeset by the pinned Typst, and the sentence trail in a browser",
    "sources-metadata": "metadata and identifier checks",
    "sources-review": "comparisons, reviews and annotations",
    "sources-structure": "structure checks on source files",
    "upstream-locations": "several upstream locations and text not held",
    website: "the website's generated and recorded content",
  }).map(([name, covers]) => [`tests/${name}.test.ts`, covers]),
);

/** The names `bun test` takes as test files. */
const TEST_FILE = /(\.test|_test|\.spec|_spec)\.[cm]?[jt]sx?$/;

/** Every test file in the checkout at `root`, new and not yet committed ones too. */
export function testFiles(root: string): string[] {
  const listed = Bun.spawnSync(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root });
  if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
  return listed.stdout.toString().split("\0").filter((path) => TEST_FILE.test(path) && existsSync(join(root, path))).sort();
}

/** What is wrong with the lists, given the test files there are. Nothing, when each is in exactly one tier. */
export function tierProblems(files: string[], fast: string[] = FAST, fullOnly: string[] = Object.keys(FULL_ONLY)): string[] {
  const problems: string[] = [];
  for (const file of files) {
    if (!file.startsWith("tests/")) problems.push(`${file} is outside tests/, so neither tier runs it. Move it there.`);
    else if (!fast.includes(file) && !fullOnly.includes(file)) problems.push(`${file} is in neither tier. Add it to FAST or FULL_ONLY in tests/tiers.ts.`);
  }
  for (const file of new Set([...fast, ...fullOnly])) {
    if (!files.includes(file)) problems.push(`${file} is listed in tests/tiers.ts and is not there.`);
    if (fast.filter((f) => f === file).length + fullOnly.filter((f) => f === file).length > 1) problems.push(`${file} is listed more than once in tests/tiers.ts.`);
  }
  return problems;
}

/** What the quick check says last, so that a pass is not read as covering everything. */
export function leftOut(): string {
  const files = Object.entries(FULL_ONLY).map(([file, covers]) => `  ${relative("tests", file)}: ${covers}`);
  return [
    `THIS WAS THE QUICK CHECK. It ran ${FAST.length} of ${FAST.length + files.length} test files. NOT RUN, these ${files.length}:`,
    ...files,
    "NOT RUN either: plugin-check (a first-time plugin install), docs-check (the website's generated content) and e2e (the website in a browser).",
    "Before merging to main and before a release, run every check: ./scripts/dev.sh all",
  ].join("\n");
}

// `files` gives the quick check its test files, one to a line, after testing the
// lists; `left-out` prints what it did not run.
if (import.meta.main) {
  if (process.argv[2] === "left-out") console.log(leftOut());
  else {
    const problems = tierProblems(testFiles(join(import.meta.dir, "..")));
    if (problems.length > 0) {
      console.error(`The test tiers are wrong:\n  ${problems.join("\n  ")}`);
      process.exit(1);
    }
    console.log(FAST.map((file) => `./${file}`).join("\n"));
  }
}
