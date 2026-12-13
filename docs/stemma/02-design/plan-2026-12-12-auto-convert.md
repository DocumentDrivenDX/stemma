---
ddx:
  id: stemma.auto-convert-plan
  type: plan
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.storage-layout-plan
    - stemma.data-design
    - stemma.adr-002
    - stemma.adr-010
    - stemma.adr-014
    - CONTRACT-001
    - CONTRACT-002
    - CONTRACT-007
---

# Plan: Automatic storage conversion

## Decision and rule

The owner decided: "Every project should convert to the new storage format as
stemma is used."

Automatic conversion runs through the exact same `planMigration` and
`writeMigration` path as `stemma migrate --list` and `migrate --apply <digest>`.
There is no second conversion path, and no safety check of `migrate` is
weakened. Where `migrate` refuses, automatic conversion refuses too, writes
nothing, leaves the project usable in the old format, and explains why once.

## Which commands convert and which never do

Automatic conversion runs only when a command holds the project write lock
(`.stemma/write.lock`), has validated its arguments, inputs, and target record
or source, and is about to write its first project content file
(`writeProjectFile`, `writeStaged`, or `writeSourceDirectory`). It runs at most
once per command invocation. When conversion succeeds before the first write,
the write lock restarts the command callback once so every planned write
(including source manifests, `text.md`, and `stemma.json`) is planned fresh
against the converted project; network and streaming commands (`ingest`,
`source refetch`, `source locate`, `resolve`) re-plan their source writes in
place so they never re-fetch or double-print. A command that fails validation
(for example, an unknown record ID or a damaged input file) or makes no change
never converts the project.

### Commands that convert

Every command that takes the project write lock to write records, source files,
or project governance/manuscript state beside them, once it reaches its first
project write:

- Record and evidence graph commands: `record add`, `record edit`, `retire`,
  `reviewed`, `annotate`, `key rename`, `resolve`, `import`, `ingest`,
  `takeover`, `rounds choose`, `review add`, `review import`,
  `specialist import`, `passage capture` (without `--input`, or with
  `--input --save`), `passage link`, `support record`, `setup`, `log add`,
  `ruling record`, `voice record`, `research record`, `research admit`,
  `research reject`, `research corpus --save`, `plan record`,
  `activity record`, `suggestion record`, `report record`, `restricted mark`,
  `audit record`.
- Source corpus commands: `source capture`, `source convert`, `source enrich`,
  `source tag`, `source title`, `source admit`, `source reject`,
  `source locate`, `source refetch`, `source label`, `source seal`,
  `source verify`, `source compare`.

### Commands and surfaces that never convert

- **Read-only CLI commands**: `version`, `doctor`, `status`, `validate`,
  `rules check`, `check`, `coverage`, `excerpt`, `ledger`, `record show`,
  `record search`, `record trace`, `source list`, `source history`,
  `source pages`, `review list`, `unreviewed list`, `annotate list`,
  `passage find`, `passage capture --input <file>` (without `--save`),
  `cite format`, `rounds status`, `support list`, `support prepare`,
  `research list`, `research corpus` (without `--save`), `research coverage`,
  `plan bundle`, `voice show`, `voice compare`, `ruling list`, `graph status`,
  `graph export`, `map arguments`, `map places`, `export`,
  `specialist export`, `spot-check`, `scan release`, `restricted get`,
  `originals list`, `build report --check`. `check` writes only its ignored
  local report `.stemma/reports/check.json` and takes no project write lock.
- **Served explorer (`browse`) and background workers** (`browse-worker`,
  `preview-worker`, `highlight-worker`): read-only views over the project; they
  take no write lock and never convert.
- **All MCP tools (`mcp`: `status`, `search`, `source_view`, `open`, `stop`)**:
  read-only agent tools and local explorer launch; they take no write lock and
  never convert.
- **Machine-local / outside-project commands**: `originals add`,
  `originals remove`, `restricted set` write only outside the project folder and
  take no write lock.
- **Output-only build and sheet commands**: `build draft`,
  `build camera-ready`, `build reviewer`, `build report` (without `--check`),
  and `ledger sheet`. They hold the write lock only to keep reads consistent
  while writing derived outputs; converting here would dirty a clean checkout
  right before `build` records `treeState`.
- **Formatter, lifecycle, explicit migration, and catalog maintenance**:
  `init`, `fmt`, `migrate --list`, `migrate --apply <digest>`, and
  `catalog discard-pending` (and future `catalog compact`,
  `catalog repair-merge`). `fmt` normalizes formatting without changing values
  and is the command `migrate` instructs authors to run on non-canonical legacy
  records before committing.
- **Failing commands and usage errors**: commands that fail argument parsing,
  missing `--actor`, unreadable `--input`, unknown target ID, or invalid plan
  exit before reaching any project write and never convert.
- **A checkout that is not writable (wholly or partly)**: read-only commands,
  `browse`, and MCP tools still work without writing (except `check`, which
  must write its report file). Before staging or writing `.stemma/journal.json`,
  `writeMigration` checks write access to `.stemma/` and to the parent folder of
  every file it will publish or remove (and on Windows, the files to replace or
  remove). If `.stemma/` itself cannot be locked, any write command fails before
  writing (`migration_storage`, exit 5). If only another legacy folder is
  unwritable, explicit `migrate --apply` fails before the first write
  (`migration_storage`, exit 5), while automatic conversion treats the failed
  precheck as a refusal (`not_writable`), explains why once, leaves nothing
  staged or journaled, and lets the command proceed in the old format
  (succeeding if its own target folder is writable, or failing before
  journaling if its own target folder is not, so reads keep working).

## Edge cases and safety checks

All migration safety checks live in `planMigration` and `writeMigration` so
explicit `migrate` and automatic conversion enforce the same rules. Automatic
conversion adds the branch-divergence and pause-after-undo guards on top.

| Condition | Behaviour |
|---|---|
| **Uncommitted changes** | `planMigration` checks `treeState` and verifies every input file against its committed Git blob. Any modified, staged, or untracked non-ignored file in the project refuses conversion, leaves the project in the old format, explains why once, and lets the command proceed on the old format. |
| **Merge or rebase in progress** | `planMigration` (and journal recovery in `moveMigration`) checks Git's per-worktree state files (`MERGE_HEAD`, `rebase-merge`, `rebase-apply`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`) via `git rev-parse --git-path`. Even when the working tree is clean (such as an interactive rebase paused at `edit`, or a `--no-commit` merge touching another subfolder), conversion refuses, explains why once, and leaves the project usable in the old format. On an already-converted project where a stopped rebase leaves a conflicted legacy file beside `catalog/`, automatic conversion does not run and `catalogSaveFiles` reports the mixed layout directly. |
| **Diverged branches and shared worktrees** | Before automatic conversion runs, `checkAutoConvertDivergence` checks upstream (`@{upstream}`) and default branches (`origin/HEAD`, `main`, `master`, `origin/main`, `origin/master`) in both directions for commits touching this project's `records/`, `sources/`, or `catalog/`, and checks every other local branch for unmerged commits touching those paths that `HEAD` lacks. If any peer branch has diverged record, source, or catalog commits, automatic conversion refuses (`diverged_branches`), says why once naming those branches, and leaves the project usable in the old format so branches can merge cleanly before converting (or use explicit `migrate`). A linked worktree (`git worktree add <dir> <branch>`) on a branch that has not diverged converts normally inside its own working tree, isolated by its own `.stemma/` directory without touching sibling worktrees. |
| **Sparse checkout** | `checkSparseInputs` refuses if any legacy record, source file, catalog file, `.gitattributes`, or `stemma.json` is hidden by skip-worktree (`S`). `checkMigrationSparseOutputs` refuses if any output (`catalog/seg-*.jsonl`, `sources/<name>/text.md`, `.gitattributes`) falls outside sparse-checkout rules. Recovery re-checks sparse output rules before publishing. Refused cleanly, explained once, old format kept. |
| **Ignore rules hiding new files** | `checkMigrationIgnores` checks every output file with `git check-ignore --no-index -v` across `.gitignore`, `.git/info/exclude`, and global excludes. If any output is ignored, conversion refuses, names each path and matching rule once, and leaves the project in the old format. Ignored legacy source files are left in place as `migrate` already does. |
| **Detached HEAD / detached worktree** | `pendingOrigin` sees an empty symbolic branch (`HEAD` detached). `planMigration` refuses (`detached_head`) because committing onto a detached HEAD is easy to lose and creating a branch afterwards (`git switch -c`) would leave `.stemma/pending-catalog.json` bound to the detached branch name. Explained once; old format kept. |
| **Two processes at once** | Both converting commands contend on `.stemma/write.lock` (`wx` exclusive create). One acquires the lock, converts, writes its change, and releases; the other gets `ProjectBusy` (exit 3, `busy`) and writes nothing. If the second starts after the lock is released, it sees no legacy files left and writes straight to the new catalog. A read-only command starting during the brief journal window sees `.stemma/journal.json` and exits 3 (`busy`) rather than reading a half-published tree; after a crash (`SIGKILL`), the next command finishes the journal safely. |
| **Full disk (`ENOSPC` / `EDQUOT`)** | Before `.stemma/journal.json` is written (during staging): partial staging files under `.stemma/staging/<token>` are removed, the working tree is untouched in the old format, and the command exits 5 (`migration_storage`) advising the user to free space and rerun. After `.stemma/journal.json` is written (during publication): the journal and staged files remain intact, the command exits 5 (`migration_storage`) confirming no records or source text were lost, and the next command recovers and finishes publication once space is freed. Storage errors outside `.stemma/write.lock` and migration are not relabelled as `migration_storage`. |
| **No Git repository at all** | `migrate` refuses because catalog history and rollback require Git. Automatic conversion also refuses and leaves the project in the old format quietly when no `.git` exists anywhere at or above the project (explicit `migrate` still refuses with exit 5). Inside a Git repository with no commits yet (unborn `HEAD`), automatic conversion refuses and explains once. |
| **Damaged/unheld sources, invalid legacy records, mixed layout, shallow clone** | Handled identically to `migrate`: damaged or unheld sources stay in place while eligible files convert (and convert automatically later once restored and committed); invalid, non-canonical, symlinked, unreadable, or duplicate legacy records, mixed layouts (`layout_both`), incomplete catalogs, or shallow clones with catalog history refuse conversion, explain why once, and leave the project in the old format. |

## Older Stemma versions and teammates who have not upgraded

When a project converts (either explicitly via `migrate --apply` or
automatically), `planMigration` raises `stemma.json` from `"format": 0` to
`"format": 1` (`CATALOG_PROJECT_FORMAT = 1`), keeping `"schema": "stemma.project/0"`
and record `"schema": "stemma.record/0"`. Stemma 0.0.30+ reads both `format: 0`
(legacy) and `format: 1` (converted), and rejects `format >= 2` with
`version_unsupported`.

Because Stemma 0.0.29 and earlier reject `format > 0`, an older Stemma opened on
a converted project **immediately exits 3 with `version_unsupported`**
(`"stemma.json was written by a newer Stemma. Update Stemma; nothing was changed."`)
on every read, check, and write command. It never misreads the empty `records/`
folder and never writes legacy record files beside `catalog/`.

**For teammates**:

- Until the converting author commits and pushes, teammates are unaffected.
- Once the conversion is pushed, teammates on 0.0.29 or earlier are stopped
  cleanly by `version_unsupported` and prompted to upgrade to 0.0.30+.
- Teammates with unmigrated diverged branches are protected from accidental
  separate conversions by `checkAutoConvertDivergence` and can merge cleanly in
  the legacy format (or follow the pre-migration merge/replay workflow in
  `plan-2026-12-11-storage.md` if `main` migrated explicitly).

## How the user is told and how to undo it

All automatic-conversion notices go to **standard error** (`stderr`), never
standard output (`stdout`), so `--format json` always emits exactly one JSON
document (CONTRACT-002 A).

- **On conversion**: Stemma prints one short notice to `stderr` giving:
  1. Counts of new, changed, and replaced legacy files (plus any files left in
     place and why).
  2. Reminder to commit the project changes together in Git, and that Stemma
     0.0.29 and earlier cannot open `format: 1` (`version_unsupported`) so
     teammates should upgrade before pulling.
  3. **Stemma-only undo commands** (never repo-wide `git reset --hard` or
     unscoped `git clean -fd`, so uncommitted or staged work outside the
     project folder or author-owned files in `catalog/` are never touched):
     - **Before committing**, from the project folder:
       - `git restore --source=HEAD --staged --worktree -- <only touched tracked Stemma paths, e.g. stemma.json records sources>`
       - `git clean -f -- <only added Stemma patterns/paths, e.g. 'catalog/seg-*.jsonl' 'sources/*/text.md' .gitattributes>`
     - **After committing**: `git revert <commit>` (an immediate revert restores
       the legacy layout and `format: 0` cleanly when no later catalog saves
       depend on it; see `plan-2026-12-11-storage.md`).
- **Clean undo without orphan pending saves**: The triggering command's own
  catalog save in the same invocation is tagged with the conversion's
  `migration` digest in `.stemma/pending-catalog.json`. When the author runs
  the printed undo commands (or `git stash -u`, or `git reset --hard HEAD~1`
  after committing), both the conversion's segments and the triggering
  command's segment are recognized as undone together, leaving the project
  immediately readable and writable in the old format with no
  `catalog discard-pending` step required. A separate write command run later
  before committing still keeps its own pending save so accidental loss of
  later work is still caught.
- **On refusal (said once)**: Stemma prints the exact reason from
  `planMigration` or `checkAutoConvertDivergence` to `stderr`, confirms the
  project remains usable in the old format, and records
  `(worktree, head, refusal_code)` in the ignored local file
  `.stemma/auto-convert-notice.json`. Repeated writes hitting the same refusal
  category on the same checkout stay quiet until the checkout changes, a
  different refusal occurs, or conversion succeeds (which deletes the notice
  file).
- **Pause after an explicit undo**: If `.stemma/migration-receipt.json` shows a
  conversion whose outputs were removed while its legacy inputs returned on the
  same branch **or** on a new branch created at the same commit (`origin.head`),
  or Git history records a reverted conversion on a legacy checkout, automatic
  conversion pauses rather than immediately fighting the undo on the next
  command. It prints a one-time notice telling the author to run
  `stemma migrate --list` and `stemma migrate --apply <digest>` when ready to
  convert again.

## Settled decisions and remaining open choices

The earlier five design choices are now settled as implemented:

1. `stemma.json` `format` is raised to `1` on conversion; 0.0.30+ reads both
   `0` and `1`, and 0.0.29 exits 3 with `version_unsupported`.
2. Undo pauses automatic conversion (including across a new branch created at
   the same commit), leaves the project immediately readable and writable with
   no leftover pending save from the triggering command, and prints Stemma-only
   `git restore` / `git clean` commands.
3. Excluded write-lock commands stay excluded, and conversion runs only at the
   first project write after target validation so failing commands convert
   nothing.
4. Linked worktrees on a branch convert only under the branch-divergence rule;
   diverged branches and worktrees require merging/aligning first or explicit
   `migrate`.
5. Non-Git directories stay quiet during automatic conversion while explicit
   `migrate` still refuses with exit 5.

**Remaining open choice**:

- **Brand-new `stemma init` projects**: `stemma init` currently writes
  `format: 0` with no `catalog/`, so a brand-new project in a fresh Git
  repository converts on its first write after its first commit (printing the
  conversion and teammate notice). Confirm whether `stemma init` should keep
  starting at `format: 0` or start directly in the new format in a follow-up
  change.
