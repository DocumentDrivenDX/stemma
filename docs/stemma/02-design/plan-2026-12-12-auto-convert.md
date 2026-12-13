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
(`.stemma/write.lock`), has validated its command-line arguments and inputs, and
is about to open the corpus to mutate the project's stored records or source
files. It runs at most once per command invocation, before the command reads the
corpus, so the command's own write lands directly in the converted format.

### Commands that convert

Every command that takes the project write lock to write records, source files,
or project governance/manuscript state beside them:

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
- **Usage errors**: commands that fail argument parsing, missing `--actor`, or
  unreadable `--input` exit before opening the corpus and never convert.
- **A checkout that is not writable**: read-only commands, `browse`, and MCP
  tools still work without writing (except `check`, which must write its report
  file). Write commands fail cleanly before mutating the project (`EROFS`,
  `EACCES`, `EPERM`) with plain advice to make the folder writable, leaving the
  project untouched and usable in the old format.

## Edge cases and safety checks

All safety checks live in `planMigration` and `writeMigration` so explicit
`migrate` and automatic conversion enforce the same rules.

| Condition | Behaviour |
|---|---|
| **Uncommitted changes** | `planMigration` checks `treeState` and verifies every input file against its committed Git blob. Any modified, staged, or untracked non-ignored file in the project refuses conversion, leaves the project in the old format, explains why once, and lets the command proceed on the old format. |
| **Merge or rebase in progress** | `planMigration` (and journal recovery in `moveMigration`) checks Git's per-worktree state files (`MERGE_HEAD`, `rebase-merge`, `rebase-apply`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`) via `git rev-parse --git-path`. Even when the working tree is clean (such as an interactive rebase paused at `edit`, or a `--no-commit` merge touching another subfolder), conversion refuses, explains why once, and leaves the project usable in the old format. |
| **Sparse checkout** | `checkSparseInputs` refuses if any legacy record, source file, catalog file, `.gitattributes`, or `stemma.json` is hidden by skip-worktree (`S`). `checkMigrationSparseOutputs` refuses if any output (`catalog/seg-*.jsonl`, `sources/<name>/text.md`, `.gitattributes`) falls outside sparse-checkout rules. Recovery re-checks sparse output rules before publishing. Refused cleanly, explained once, old format kept. |
| **Ignore rules hiding new files** | `checkMigrationIgnores` checks every output file with `git check-ignore --no-index -v` across `.gitignore`, `.git/info/exclude`, and global excludes. If any output is ignored, conversion refuses, names each path and matching rule once, and leaves the project in the old format. Ignored legacy source files are left in place as `migrate` already does. |
| **Detached HEAD / detached worktree** | `pendingOrigin` sees an empty symbolic branch (`HEAD` detached). `planMigration` refuses (`detached_head`) because committing onto a detached HEAD is easy to lose and creating a branch afterwards (`git switch -c`) would leave `.stemma/pending-catalog.json` bound to the detached branch name and flag new segments as unexplained. Explained once; old format kept. |
| **Shared (linked) worktree** | A linked Git worktree (`git worktree add <dir> <branch>`) on a named branch converts normally inside its own working tree, isolated by its own `.stemma/` directory (`write.lock`, `journal.json`, `pending-catalog.json` keyed by native real path) without touching sibling worktrees. A detached linked worktree (`--detach`) is refused by the detached-HEAD rule. Note: converting two diverged branches independently in separate worktrees carries the same merge-clash trade-off as two teammates converting separate branches (Storage plan, Migration and revert). |
| **Two processes at once** | Both converting commands contend on `.stemma/write.lock` (`wx` exclusive create). One acquires the lock, converts, writes its change, and releases; the other gets `ProjectBusy` (exit 3, `busy`) and writes nothing. If the second starts after the lock is released, it sees no legacy files left and writes straight to the new catalog. A read-only command starting during the brief journal window sees `.stemma/journal.json` and exits 3 (`busy`) rather than reading a half-published tree; after a crash (`SIGKILL`), the next command finishes the journal safely. |
| **Full disk (`ENOSPC` / `EDQUOT`)** | Before `.stemma/journal.json` is written (during staging): partial staging files under `.stemma/staging/<token>` are removed, the working tree is untouched in the old format, and the command exits 5 (`migration_storage`) advising the user to free space and rerun. After `.stemma/journal.json` is written (during publication): the journal and staged files remain intact, the command exits 5 (`migration_storage`) confirming no records or source text were lost, and the next command recovers and finishes publication once space is freed. |
| **No Git repository at all** | `migrate` refuses because catalog history and rollback require Git. Automatic conversion also refuses and leaves the project in the old format; when no `.git` exists anywhere at or above the project, it stays quiet so scratch/non-Git folders are not nagged on every fresh `init` + write (explicit `migrate` still refuses with exit 5). Inside a Git repository with no commits yet (unborn `HEAD`), automatic conversion refuses and explains once. |
| **Damaged/unheld sources, invalid legacy records, mixed layout, shallow clone** | Handled identically to `migrate`: damaged or unheld sources stay in place while eligible files convert (and convert automatically later once restored and committed); invalid, non-canonical, symlinked, unreadable, or duplicate legacy records, mixed layouts (`layout_both`), incomplete catalogs, or shallow clones with catalog history refuse conversion, explain why once, and leave the project in the old format. |

## Older Stemma versions and teammates who have not upgraded

In 0.0.30, `stemma.json` remains `"schema": "stemma.project/0"`, `"format": 0`,
and record bodies remain `"schema": "stemma.record/0"`. Migration removes
`records/<kind>/<id>.json`, writes `catalog/seg-<sha256>.jsonl`, and rewrites
converted `sources/<name>/source.md` manifests to point at `text.md` with byte
lengths.

Because `stemma.json` stays at `format: 0`, an older Stemma (0.0.29 and earlier)
**does not** exit 3 with `version_unsupported`. Instead:

- It ignores `catalog/` and sees `records/` as empty (all non-manifest records
  appear missing).
- It reads converted `sources/<name>/source.md` files pointing to `text.md` and
  reports `source.pages` damage (`part_index`, `part_edited`, `part_unreadable`)
  and dangling references.
- If run on a write command, it writes new legacy files under `records/` beside
  `catalog/`, producing a mixed layout (`layout_both`) that newer Stemma flags
  as `catalog.incomplete`.

**For teammates**:

- Until the converting author commits and pushes, teammates are unaffected.
- Once the conversion is pushed, teammates on 0.0.29 or earlier must upgrade to
  0.0.30+ before pulling or writing on that branch.
- Teammates with unmigrated topic branches should upgrade and follow the
  pre-migration merge/replay workflow in `plan-2026-12-11-storage.md` rather
  than converting diverged branches independently.

## How the user is told and how to undo it

All automatic-conversion notices go to **standard error** (`stderr`), never
standard output (`stdout`), so `--format json` always emits exactly one JSON
document (CONTRACT-002 A).

- **On conversion**: Stemma prints one short notice to `stderr` giving:
  1. Counts of new, changed, and replaced legacy files (plus any files left in
     place and why).
  2. Reminder to commit the project changes together in Git, and that older
     Stemma versions cannot read the converted layout so teammates should
     upgrade before pulling.
  3. Undo steps:
     - **Before committing**: `git reset --hard HEAD` and `git clean -fd`.
       This restores the legacy files and also discards uncommitted changes made
       by the same command. If that command also saved a new record segment
       after conversion, `stemma check` reports that discarded pending save and
       names the `stemma catalog discard-pending <save-id>` command to clear it.
     - **After committing**: `git revert <commit>` (an immediate revert restores
       the legacy layout cleanly when no later catalog saves depend on it; see
       `plan-2026-12-11-storage.md`).
- **On refusal (said once)**: Stemma prints the exact reason from
  `planMigration` to `stderr`, confirms the project remains usable in the old
  format, and records `(worktree, head, refusal_code)` in the ignored local file
  `.stemma/auto-convert-notice.json`. Repeated writes hitting the same refusal
  category on the same checkout stay quiet until the checkout changes, a
  different refusal occurs, or conversion succeeds (which deletes the notice
  file).
- **After an explicit undo**: If `.stemma/migration-receipt.json` shows a
  conversion whose outputs were removed while its legacy inputs returned (from
  `git reset --hard && git clean -fd` or `git stash`), or Git history records a
  reverted conversion on a legacy checkout, automatic conversion pauses rather
  than immediately fighting the undo on the next command. It prints a one-time
  notice telling the author to run `stemma migrate --list` and
  `stemma migrate --apply <digest>` when ready to convert again.

## Design choices for owner confirmation

1. **`stemma.json` `format` version (`0` vs `1`)**: Keeping `format: 0` matches
   0.0.30's existing `migrate` and `init`, but means older Stemma (<= 0.0.29)
   misreads a converted project instead of refusing with `version_unsupported`.
   Confirm whether to keep `format: 0` or bump `Project.format` on converted
   projects.
2. **Pause after explicit undo**: After `git reset --hard && git clean -fd` or
   `git revert`, automatic conversion pauses and tells the author to use
   explicit `migrate` when ready, instead of re-converting on the very next
   write command. Confirm this behaviour.
3. **Excluded write-lock commands**: `fmt`, `build draft`,
   `build camera-ready`, `build report`, `build reviewer`, `ledger sheet`,
   `migrate`, and `catalog discard-pending` do not trigger automatic conversion.
   Confirm this boundary.
4. **Linked (shared) worktrees**: Allowed on a named branch (isolated per
   worktree); detached worktrees are refused. Confirm whether linked worktrees
   should convert or also require explicit `migrate`.
5. **Non-Git directories**: Projects with no `.git` anywhere above them stay in
   the old format quietly during automatic conversion (explicit `migrate` still
   refuses with exit 5). Confirm whether non-Git directories should instead
   emit a one-time stderr notice.
