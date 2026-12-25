# Alignment and work queue, 2026-12-24

A HELIX `align` pass of the governing documents under `docs/stemma/` against the
code, tests, workflows, releases, open pull requests and issues on `main` at
20eda214 (plugin 0.0.31). It reads desired state as the vision, PRD, FEAT-001 to
FEAT-015 and their stories, ADR-001 to ADR-014, SD-001 to SD-016, CONTRACT-001
to CONTRACT-007, the flows, and the build plans in `04-build/`.

## Summary

1. The code matches its specifications closely, and the specifications mark
   unbuilt parts honestly. About 250 requirements, rules and contract clauses
   check as aligned. Every CLI command and option is in CONTRACT-002, and every
   check ID in CONTRACT-002 C exists in code and a test, apart from the declared
   `changelog.missing` stub.
2. The documents are behind the code in one place above all: the build plans
   and status lines. Four `04-build` plans read as open although they are built,
   `build-iterations.md` row 32 says `migrate` exits 2, and SD-016 still says
   "proposed, design only" after nine merged slices.
3. A few specified behaviours are missing or untested: `doctor` does not publish
   the fetch, archive and legacy-library limits; `build report` overwrites a
   manuscript named `report.md` (issue #30); capture limits, fetch redirects and
   the record loader's duplicate keys have no tests; tests cite almost no
   requirement or acceptance-criterion IDs.
4. Hosted CI has not run on `main` since 2026-11-30. The v0.0.31 tag run failed
   on Windows; the cause was fixed on `main` by 70c29d98 and has not been run
   there since. Pins are consistent with their records; `@umf/core` (0.10.19,
   latest 0.10.24) and `umf-visual` (0.7.0, latest 0.12.1) are behind.
5. Eight open issues: #32 is addressed by open PR #46; #30, #33, #34, #35 and
   #36 are ready work; #31 and #37 need the owner.

## In flight (not ours; slices below stay off these files)

| PR | Concern | Files that matter for collisions |
|---|---|---|
| #46 | Caller-relative paths in the launchers, clearer messages (fixes #32) | `packages/cli/src/{context,publish,sources,…}.ts`, `scripts/stemma.{sh,ps1}`, `skills/stemma/SKILL.md`, CONTRACT-002, `tests/tiers.ts` |
| #59 | Disposable clone spec and tests | `prd.md`, CONTRACT-002, FEAT-007, `tests/tiers.ts` |
| #60–#63, #70 | Comment removal | `packages/core`, `packages/cli`, `packages/intake`, `packages/cite`, `tests/` |
| #71 | Comment gate workflow | `.github/workflows/`, `AGENTS.md`, ADR-007 |
| #72 | SEC-005 and SEC-013 in `packages/workspace` | `packages/workspace/src/fetch.ts`, `tests/quote-page-and-fetch.test.ts` |

## Findings

Classes follow HELIX `align`: INCOMPLETE (specified, not built), UNTESTED
(built, no test), DIVERGENT (code and specification differ), SPEC_BEHIND (code
does what the specification does not say), STALE_PLAN, STALE_PIN, BROKEN.

### Code behind the specifications

- A1 INCOMPLETE. SD-002 "Hostile input limits" and CONTRACT-003 G say `doctor`
  publishes the caps. `doctor` (`packages/cli/src/commands/project.ts:17`)
  shows source, Word and PDF-manuscript limits, not `FETCH_LIMITS`
  (`packages/workspace/src/fetch.ts:4`), `ZIP_LIMITS`
  (`packages/extract/src/zip.ts:4`) or `LEGACY_LIMITS`
  (`packages/intake/src/legacy.ts:14`).
- A2 BROKEN (#30). `build report` never compares the manuscript name in
  `report.json` with its outputs (`packages/cli/src/publish.ts:79-97`), so a
  manuscript named `report.md` is overwritten by the build.
- A3 BROKEN (#33). `toTypst` (`packages/publish/src/report.ts:462`) supports
  paragraphs, headings, italics and links only; tables, lists, bold and code
  spans are escaped, and bold is mis-paired as italics.
- A4 INCOMPLETE (#35). `fetchBytes` has no retry for transient failures.
- A5 INCOMPLETE (#34). A word capture that fails in a source with table rows
  gives only the generic message (`packages/core/src/passage-batch.ts:95,109`).
- A6 INCOMPLETE (#36). The skill names `report.json` but never gives its fields
  or the template syntax (`skills/stemma/SKILL.md:461-467`).
- A7 INCOMPLETE. ADR-014 and CONTRACT-001 specify a short `comparison_run`
  (`scope`, `part_set_sha256`, only differing parts); the writer stores a row
  per part (`packages/core/src/capture.ts:408-440`). Schema change.
- A8 INCOMPLETE. US-008-AC1: source rights flags are recorded but never shown
  with the source.

### Specifications behind the code

- B1 STALE_PLAN. `04-build/explorer-record-browser-plan.md`,
  `manuscript-browser-plan.md` (its SQLite-index step superseded by ADR-012),
  `source-view-plan.md`, `note-claim-rules-plan.md` and
  `explorer-ux-adoption-plan.md` are built but read as open.
- B2 STALE_PLAN. `build-iterations.md` row 32 says `migrate` exits 2;
  `packages/cli/src/commands/migrate.ts` is built and tested
  (`tests/auto-convert.test.ts:116-265`). The header's "checked at 0.0.23" is
  eight releases old.
- B3 SPEC_BEHIND. SD-016 says "Status: proposed. Design only"; slices 1 to 9 are
  on `main` (`packages/core/src/support-context.ts`,
  `tests/support-context.test.ts`).
- B4 SPEC_BEHIND. CONTRACT-002 lists `catalog compact` and `catalog
  repair-merge` with no "not built" note; both exit 2
  (`packages/cli/src/commands/catalog.ts:27`) and the proof-status "Not built"
  list omits them. `catalog discard-pending` is absent from the skill.
- B5 DIVERGENT. UF-007 says `check --changed` reports changed records and
  dependants; CONTRACT-002 says `--changed` widens to the whole project.
  `architecture.md:326` and SD-007:69 still assume a changed scope.
- B6 SPEC_BEHIND. CONTRACT-001 proof status cites UMF SDK 0.10.13 and says no
  validator is generated; the pin is 0.10.19 and a generated table feeds the
  validator (`tests/records.test.ts:52`).
- B7 DIVERGENT. CONTRACT-004:44 says Antigravity gets no `mcp_config.json`;
  the repository ships a guarded one (`scripts/build.ts:138`,
  `tests/plugin.test.ts:97`).
- B8 DIVERGENT. ADR-008 still says the preview compiles Typst in the browser;
  the built preview is typeset by the local command (ADR-012, FEAT-012 PRV-01
  "not met").
- B9 SPEC_BEHIND. FEAT-011 IDX-03/04/06 and ENG-01..05 (SQLite index, engine)
  carry no as-built note; nothing is built and CONTRACT-005 says so.
- B10 DIVERGENT. `AGENTS.md:11` says hosted release-tag runs do not run the
  tests; `.github/workflows/tests.yml:34,96` runs them.
- B11 editorial. CONTRACT-004 C items are numbered out of order (11a, 14, 12).
- B12 DIVERGENT. KEY-03, US-016-AC3 and BR-310 promise a changeable citation
  style; `packages/core/src/project-start.ts:90` accepts only
  `chicago-notes-bibliography`.

### Specified and untested

- C1. Capture caps: parts over 5000, text over 100 MiB, page map over 5 MiB,
  input over 500 MiB (`packages/core/src/capture.ts:79,179,200`,
  `packages/cli/src/sources.ts:72`).
- C2. Fetch redirect cap, private address after a redirect, size cap and
  timeout (`packages/workspace/src/fetch.ts`). Waits for #72.
- C3. FEAT-005 security NFR: source text carrying instructions causes no review
  mark and no record change.
- C4. RUL-03 / US-003-AC4: takeover leaves a `rules.md` that `rules check`
  reads.
- C5. REC-04 duplicate keys in record files and REC-05 case-colliding record
  file names (`packages/records/src/json.ts:78`).
- C6. DESIGN.md UX-07 (320 px) and UX-11 (sticky panel at 600 px high), focus
  return on closing the source panel.
- C7. Traceability. Tests cite almost no FEAT requirement or US-001..US-106
  acceptance-criterion IDs, and only 5 of SEC-001..SEC-043.

### Broken or stale

- D1 BROKEN, fixed but unproved. The `tests` run for v0.0.31 failed on Windows
  (`tests/auto-convert.test.ts:409`, `tests/migration.test.ts:560`); 70c29d98
  fixed both on `main`. No hosted run on `main` since 2026-11-30.
- D2 STALE_PIN. `@umf/core` 0.10.19 (latest 0.10.24) and `umf-visual` 0.7.0
  (latest 0.12.1); both docs-time only (`website/lib/render-diagrams.ts`).
- D3 DIVERGENT from the stack decision on UMF. `scripts/generate-schema.ts`
  reads the UMF schema and emits a TypeScript table the validator uses, a
  build-time interpretation of UMF rather than a call into the shared core;
  `architecture.md:351` rejected the WebAssembly validator for size and speed.
- D4 STALE_DOC. `CHANGELOG.md` has only an Unreleased section, spanning
  releases.

### Simplification (advisory)

- The five finished `04-build` plans duplicate what `build-iterations.md` and
  the contracts now say. Marking them done and historical, rather than keeping
  them current, removes the most text a reader must reconcile.

## Queue

Size: S under a day, M one to three days, L more. Model is the one to build
with. Ready means no owner decision and no collision with an open PR.

| # | Slice | Closes | Proof | Size | Model | Depends on | Files | Ready |
|---|---|---|---|---|---|---|---|---|
| 1 | Mark finished build plans done; correct row 32 and the header; SD-016 status | B1, B2, B3 | Each status line cites the code and test it rests on; `dev.sh check` | S | Sonnet | — | `04-build/*-plan.md`, `build-iterations.md`, SD-016 | Now |
| 2 | `doctor` publishes fetch, archive and legacy-library limits | A1 | CLI test of text and JSON | S | Sonnet | — | `packages/cli/src/commands/project.ts`, a test | Now |
| 3 | `build report` refuses a manuscript named like one of its outputs | A2 (#30) | Test: the manuscript is unchanged, exit 5, nothing written | S | Sonnet | — | `packages/cli/src/publish.ts`, a test, CONTRACT-006 I line | Now (rebase on #46 if it merges first) |
| 4 | Test that instruction-bearing source text changes no record | C3 | New test | S | Sonnet | — | a test, `tests/tiers.ts` | Now |
| 5 | Capture-limit tests | C1 | New tests with small limits | S | Sonnet | — | tests, `tests/tiers.ts` | Now |
| 6 | Takeover `rules.md` test | C4 | New test | S | Sonnet | — | `tests/takeover.test.ts` | Owner Q11 |
| 7 | Record-loader duplicate-key and case-collision tests | C5 | New tests | S | Sonnet | — | `tests/records.test.ts` | Now |
| 8 | CONTRACT-002 not-built marks for `catalog compact`/`repair-merge`; skill lists `discard-pending`; UF-007, architecture and SD-007 say `--changed` widens | B4, B5 | Docs test that every `notYet` command is named not built | S | Sonnet | #46, #59 merged | CONTRACT-002, `SKILL.md`, UF-007, `architecture.md`, SD-007 | After #46, #59 |
| 9 | CONTRACT-001 proof status names the 0.10.19 pin and the generated validator table | B6 | Read against `package.json`, `tests/records.test.ts` | S | Sonnet | — | CONTRACT-001 | Now |
| 10 | Report files section in the skill, with the coral-reefs example | A6 (#36) | `dev.sh check`; example builds | S | Sonnet | #46 merged | `skills/stemma/SKILL.md` or a new mode file | After #46 |
| 11 | Table-row hint when a word capture fails | A5 (#34) | Test of the message | S | Sonnet | #46 merged (`sources.ts`) | `packages/core/src/passage-batch.ts`, `packages/cli/src/sources.ts`, a test | After #46 |
| 12 | Report Typst: bold, code spans, bullet lists, then tables | A3 (#33) | Typst-compile tests; `dev.sh report-check` regenerated with `dev.sh report` | M | Opus | — | `packages/publish/src/report.ts`, tests, examples' report files (regenerated) | Now |
| 13 | Bounded retry of transient fetch failures | A4 (#35) | Local-server tests for 429/503/timeout | M | Sonnet | #72 merged | `packages/workspace/src/fetch.ts`, a test | Owner Q12 |
| 14 | Fetch redirect, size and timeout tests | C2 | New tests | S | Sonnet | #72 merged | a test | After #72 |
| 15 | Replaced by 16: umf-visual 0.12.1 names umf-core 0.10.19 | D2 | — | — | — | — | — | — |
| 16 | Bump `umf-visual` to 0.12.1 and drop the `@umf/core` override | D2 | `dev.sh docs-check`, `tests/diagrams.test.ts` | S | Sonnet | — | `package.json`, `bun.lock`, ADR-004, DESIGN.md | Now |
| 17 | Tag tests with the AC and SEC IDs they exercise; a docs check lists untraced IDs | C7 | The check, run in `dev.sh check` | M | Sonnet | comment PRs #60–#63 merged | `tests/*.test.ts`, a script, `security-architecture.md` | After #60–#63 |
| 18 | Explorer narrow-width, short-height and focus-return browser tests | C6 | Playwright in the full tier | M | Sonnet | — | `tests/explorer-appearance.test.ts` | Now |
| 19 | Show source rights flags with the source, or "unstated" | A8 | Source-view test | M | Sonnet | — | core source view, explorer, a test | Now |
| 20 | Short `comparison_run` per ADR-014 | A7 | Second verify writes nothing; legacy runs read | L | Opus | Owner Q5 | `packages/core/src/capture.ts`, `packages/cli/src/sources.ts`, schema (regenerated) | Owner |
| 21 | Amend ADR-008 / FEAT-012 PRV-01 to the built preview | B8 | Doc review | S | Sonnet | Owner Q4 | ADR-008, FEAT-012, SD-012 | Owner |
| 22 | FEAT-011 as-built notes for the index and engine | B9 | Doc review | S | Sonnet | Owner Q6 | FEAT-011, US-088, US-089 | Owner |
| 23 | CONTRACT-004: guarded `mcp_config.json`; renumber C | B7, B11 | Doc review | S | Sonnet | Owner Q7 | CONTRACT-004 | Owner |
| 24 | Citation-style wording | B12 | Doc review | S | Sonnet | Owner Q3 | FEAT-003, US-016, SD-003 | Owner |
| 25 | `--check` exit code on layout warnings | #31 | Test | S | Sonnet | Owner Q2, #46 | `packages/cli/src/publish.ts`, CONTRACT-002 | Owner |

Slices 1 to 4 are built first, as draft pull requests.

Building the queue changed three slices:

- Slice 6 is not a missing test. `init` writes a `rules.md` with instructions
  and no rule (`packages/workspace/src/index.ts:240`), so a project taken over
  has no identified rule, while RUL-03, US-003-AC4 and SD-001 BR-105 say it has
  starter rules that restate the skill's obligations. DIVERGENT; owner question
  11.
- Slice 13 changes a public contract. CONTRACT-002 B says a refused or failed
  fetch is reported and nothing is retried another way, and
  `tests/upstream-locations.test.ts` pins each address being asked once. A
  bounded retry is held as an unpushed branch until owner question 12 is
  answered.
- Slice 15 is replaced by 16. umf-visual 0.12.1 names umf-core 0.10.19 itself,
  so 0.10.19 stays; moving umf-visual to 0.12.1 drops the override.

A downstream request that `passage find --source` refuse a citation key it
cannot resolve needs no slice: `main` refuses it with exit 5 and names the key
(`tests/source-names.test.ts:18`), and open PR #59 adds the test of the JSON
error a script reads.

## Questions for the owner

1. Hosted tests have not run on `main` since 2026-11-30 and the v0.0.31 tag run
   failed on Windows (fixed on `main`, unproved there). May the `tests`
   workflow be dispatched on `main` now, with its triggers left as ADR-007 has
   them? Recommendation: yes, dispatch once; keep the triggers.
2. Issue #31: should `build report --check` exit 0 when the files are current
   but quotation-layout warnings remain? Recommendation: yes; exit 1 only when a
   file is stale or missing, as CONTRACT-002 B reads.
3. KEY-03 and BR-310 promise a changeable citation style; one is built. Reword
   to "one style built", or build more? Recommendation: reword.
4. ADR-008 says the preview compiles Typst in the browser; the built preview
   is typeset by the local command (ADR-012). Amend ADR-008 and PRV-01 to the
   built approach? Recommendation: yes.
5. ADR-014's short `comparison_run` changes the record schema. Build it now?
   Recommendation: yes, as one Opus slice (queue 20).
6. Is the FEAT-011 SQLite index and engine deferred or dropped?
   Recommendation: deferred; mark it as such.
7. Keep the guarded `mcp_config.json` for Antigravity and change CONTRACT-004
   to say so? Recommendation: keep it.
8. `AGENTS.md:11` says release-tag runs do not run the tests; they do. Reword
   it? Recommendation: yes, "they run the tests, advisory only".
9. The record validator uses a table generated at build time from the UMF
   schema, not the UMF shared core. Keep that, and record it in an ADR as a
   build-time projection, or move to the UMF WebAssembly validator?
   Recommendation: keep it and record it; revisit when the WebAssembly
   interface is small and fast enough for a per-command validation.
10. Issue #37 asks for source tiers, price observations and estimates as new
    record kinds. Recommendation: park in `parking-lot.md` until a pilot needs
    them.
11. `init` writes a `rules.md` with no rule, but RUL-03 and BR-105 say every
    project, a taken-over one included, starts with identified rules that
    restate the skill's obligations. Write starter rules, or amend RUL-03,
    US-003-AC4 and BR-105 to say the starter holds none until the author writes
    one? Recommendation: amend; restated obligations add nothing the skill does
    not already hold, and `disclosure` already says when no rule has an ID.
12. Issue #35: may a fetch ask the same address again, unchanged, after no
    answer or a 429, 502, 503 or 504, at most three times within its 300 s and
    honouring `Retry-After` up to a minute? CONTRACT-002 B now says nothing is
    retried. Recommendation: yes, and say so in CONTRACT-002 B and SD-002.
