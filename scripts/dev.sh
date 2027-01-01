#!/bin/sh
# One entry point for local work. Everything it fetches or caches stays in the
# git-ignored .tools/ and node_modules/ directories.
#   ./scripts/dev.sh check         the quick check, for while you work, and what
#                                  no argument runs: type check, report-check and
#                                  the tests tests/tiers.ts lists as quick. It
#                                  says last what it did not run
#   ./scripts/dev.sh all           every check, to run before merging to main and
#                                  before a release: tests, plugin-check,
#                                  docs-check, report-check and e2e at the same
#                                  time, after one build
#   ./scripts/dev.sh tests         type check and every test
#   ./scripts/dev.sh example [--originals <dir> | --fetch]
#                                  convert the worked example's originals again,
#                                  compare, and check it; --fetch downloads them
#                                  from the recorded addresses
#   ./scripts/dev.sh report        rebuild both worked examples' research reports
#                                  (examples/*/report/) with stemma build report,
#                                  and typeset each report.pdf with the pinned
#                                  Typst, which it fetches into .tools/ if missing.
#                                  It needs only the committed files, and says which
#                                  quotations it could not compare with source text
#   ./scripts/dev.sh report-check  fail if either report's generated files are stale.
#                                  It needs only the committed files, as report does
#   ./scripts/dev.sh report-rebuild <originals dir>
#                                  restore the PostgreSQL example's missing text
#                                  from original files in that folder, fetching no
#                                  source, then fail unless its report's files are
#                                  current, and typeset report.pdf. Unlike
#                                  report-check, it needs the text of every quoted work
#   ./scripts/dev.sh demo          build, then run the demo in a fresh temporary directory
#   ./scripts/dev.sh plugin-check  build, then install into an isolated Claude profile
#   ./scripts/dev.sh build         write dist/stemma.js and dist/release/
#   ./scripts/dev.sh release-file <dir>  write the command line as one file,
#                                  stemma.js, and stemma.js.sha256 into <dir>;
#                                  a pushed v<version> tag attaches them to its
#                                  GitHub release
#   ./scripts/dev.sh docs          regenerate website/generated/, diagrams included
#                                  (needs browsers)
#   ./scripts/dev.sh docs-check    fail if website/generated/ is stale
#   ./scripts/dev.sh record-example  rerun the worked examples' runs that the
#                                  site shows, into website/recorded/. One run of
#                                  the PostgreSQL example needs all its text, and
#                                  is left as it was where that is missing
#   ./scripts/dev.sh site          build the website into website/dist/
#   ./scripts/dev.sh preview       build the website and serve it on 127.0.0.1
#   ./scripts/dev.sh browsers      fetch the pinned headless Chromium into .tools/
#   ./scripts/dev.sh e2e           build the website and run the Playwright tests
#   ./scripts/dev.sh publish-plugin <dir>  build, then copy the plugin into a
#                                  checkout of DocumentDrivenDX/plugins (no push);
#                                  a pushed v<version> tag runs this and pushes
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
# `all` sets up, installs and builds once, then runs this script again for each
# check with STEMMA_DEV_BUILT set, so that none of them changes .tools/bun,
# node_modules/ or dist/ while the others use them.
[ -n "${STEMMA_DEV_BUILT:-}" ] || "$root/scripts/setup-bun.sh" >/dev/null
export BUN_INSTALL="$root/.tools/bun-home"
export BUN_INSTALL_CACHE_DIR="$root/.tools/bun-cache"
export BUN_RUNTIME_TRANSPILER_CACHE_PATH="$root/.tools/transpiler-cache"
export PLAYWRIGHT_BROWSERS_PATH="$root/.tools/playwright-browsers"
export PWTEST_CACHE_DIR="$root/.tools/playwright-cache"
bun="$root/.tools/bun"
# --no-install: no run-time package download. The other two stop Bun loading a
# working directory's .env and bunfig.toml (SEC-014).
run() { "$bun" --no-install --no-env-file --config=/dev/null "$@"; }

build() { [ -n "${STEMMA_DEV_BUILT:-}" ] || run scripts/build.ts >/dev/null; }

# Every time, so that a dependency added since the last run is there; with
# nothing to do it takes milliseconds.
[ -n "${STEMMA_DEV_BUILT:-}" ] ||
  "$bun" install --frozen-lockfile --ignore-scripts --registry=https://registry.npmjs.org >/dev/null

# The reports of the worked examples. $1 is an example's folder name; the rest
# are further options of build report.
report_of() {
  example=$1
  shift
  STEMMA_DATA="$root/.tools" run dist/stemma.js build report report "$@" --project "$root/examples/$example"
}
# Whether a folder of source text that the PostgreSQL example does not commit is
# missing here. Its .gitignore lists them.
postgres_text_missing() {
  for folder in $(sed -n 's|^\(sources/.*\)/$|\1|p' examples/postgres-web-apps/.gitignore); do
    [ -d "examples/postgres-web-apps/$folder" ] || return 0
  done
  return 1
}

case "${1:-check}" in
  check)
    # The quick check, for use while working: it has to finish within 20 seconds.
    # tests/tiers.ts says which test files it runs, and what it prints last.
    began=$(date +%s)
    files=$(run tests/tiers.ts files)
    build
    logs=$(mktemp -d "${TMPDIR:-/tmp}/stemma-check.XXXXXX")
    trap 'rm -rf "$logs"' EXIT
    # The type check and report-check run while the tests do. The type check keeps
    # what it learnt in .tools/, so that it looks again only at what changed.
    run node_modules/typescript/bin/tsc --project tsconfig.json \
      --incremental --tsBuildInfoFile .tools/tsc.tsbuildinfo >"$logs/typecheck.log" 2>&1 &
    typecheck=$!
    STEMMA_DEV_BUILT=1 "$root/scripts/dev.sh" report-check >"$logs/report-check.log" 2>&1 &
    reports=$!
    echo "== tests (quick)"
    # As in `tests` below, with times of their own.
    export STEMMA_TEST_DIST="$root/dist"
    status=0
    # shellcheck disable=SC2086 # one argument for each file; the names have no spaces
    run test $files --preload ./tests/cleanup.ts --parallel --timeout=30000 \
      --timings=.tools/quick-test-timings.json --update-timings || status=$?
    typed=0
    wait "$typecheck" || typed=$?
    reported=0
    wait "$reports" || reported=$?
    printf '\n== typecheck\n'
    cat "$logs/typecheck.log"
    [ "$typed" = 0 ] && echo "ok"
    echo "== report-check"
    cat "$logs/report-check.log"
    run scripts/browser-note.ts
    printf '\n'
    run tests/tiers.ts left-out
    printf '\n'
    failed=0
    for result in "tests $status" "typecheck $typed" "report-check $reported"; do
      [ "${result#* }" = 0 ] && said=passed || { said="FAILED (exit ${result#* })"; failed=1; }
      echo "${result% *}: $said"
    done
    echo "quick check: $(($(date +%s) - began)) s"
    exit "$failed"
    ;;
  tests)
    # Every test file, and the type check from the start.
    echo "== typecheck"
    run node_modules/typescript/bin/tsc --project tsconfig.json
    echo "ok"
    echo "== tests"
    build
    # A worker for each processor core, and the files that took longest last time
    # first, by the times kept in .tools/. Many tests run several commands in turn,
    # so they get longer than the 5-second default when workers share the machine.
    # The tests use that build rather than each making its own.
    export STEMMA_TEST_DIST="$root/dist"
    status=0
    run test ./tests --preload ./tests/cleanup.ts --parallel --timeout=30000 \
      --timings=.tools/test-timings.json --update-timings || status=$?
    # Last, so that skipped browser tests are not lost among the other lines.
    run scripts/browser-note.ts
    exit "$status"
    ;;
  all)
    run scripts/build.ts >/dev/null
    logs=$(mktemp -d "${TMPDIR:-/tmp}/stemma-all.XXXXXX")
    trap 'rm -rf "$logs"' EXIT
    checks="tests plugin-check docs-check report-check e2e"
    began=$(date +%s)
    for name in $checks; do
      (
        status=0
        STEMMA_DEV_BUILT=1 "$root/scripts/dev.sh" "$name" >"$logs/$name.log" 2>&1 || status=$?
        echo "$status $(($(date +%s) - began))" >"$logs/$name.status"
      ) &
    done
    wait
    for name in $checks; do
      printf '\n######## %s\n' "$name"
      cat "$logs/$name.log"
    done
    printf '\n'
    failed=0
    for name in $checks; do
      read -r status seconds <"$logs/$name.status"
      [ "$status" = 0 ] && said=passed || { said="FAILED (exit $status)"; failed=1; }
      echo "$name: $said after $seconds s"
    done
    echo "all five: $(($(date +%s) - began)) s"
    exit "$failed"
    ;;
  build) run scripts/build.ts ;;
  release-file) shift; run scripts/release-file.ts "$@" ;;
  example)
    shift
    run scripts/build.ts >/dev/null
    run dist/stemma.js ingest --project "$root/examples/coral-reefs" --reconvert --actor software:dev-example "$@" ;;
  report)
    run scripts/build.ts >/dev/null
    echo "== coral reefs"
    report_of coral-reefs --pdf
    echo "== PostgreSQL for web applications"
    report_of postgres-web-apps --pdf ;;
  report-check)
    build
    status=0
    echo "== coral reefs"
    report_of coral-reefs --check || status=$?
    echo "== PostgreSQL for web applications"
    report_of postgres-web-apps --check || status=$?
    exit "$status" ;;
  comments)
    base=${2:-origin/main}
    uv run --script skills/helix/scripts/check-comments.py --base "$base" ;;
  report-rebuild)
    originals=${2:-}
    [ -n "$originals" ] && [ -d "$originals" ] ||
      { echo "usage: $0 report-rebuild <folder of original files>" >&2; exit 2; }
    originals=$(cd "$originals" && pwd)
    build
    echo "== restore text from the originals"
    code=0
    run dist/stemma.js ingest --project "$root/examples/postgres-web-apps" \
      --originals "$originals" --actor software:dev-report-rebuild || code=$?
    # Exit 1 is a check with something to report, which a restored copy can have.
    # What was restored is tested next; any other code is a failure of the run.
    [ "$code" -le 1 ] || exit "$code"
    if postgres_text_missing; then
      echo "FAILED: some quoted works still have no text. The folder lacks their recorded originals, or they converted differently here." >&2
      exit 1
    fi
    echo "== the committed report's files are current"
    report_of postgres-web-apps --check
    echo "== typeset"
    report_of postgres-web-apps --pdf ;;
  demo) run scripts/build.ts >/dev/null && run scripts/demo.ts ;;
  plugin-check) build && run scripts/plugin-check.ts ;;
  publish-plugin) shift; run scripts/build.ts >/dev/null && run scripts/publish-plugin.ts "$@" ;;
  docs) run website/generate.ts ;;
  docs-check) run website/generate.ts --check ;;
  record-example) run website/record-example.ts ;;
  site) run website/build.ts ;;
  preview) run website/build.ts && run website/preview.ts ;;
  browsers) mkdir -p .tools/tmp && TMPDIR="$root/.tools/tmp" run --bun node_modules/.bin/playwright install --only-shell chromium ;;
  e2e) run website/build.ts && run --bun node_modules/.bin/playwright test --config website/playwright.config.ts ;;
  *) echo "usage: $0 check|all|tests|build|release-file|report|report-check|comments|report-rebuild|demo|plugin-check|docs|docs-check|example|record-example|site|preview|browsers|e2e|publish-plugin" >&2; exit 2 ;;
esac
