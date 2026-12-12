---
ddx:
  id: stemma.storage-layout-plan
  type: plan
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.adr-002
    - stemma.adr-006
    - stemma.adr-010
    - stemma.adr-014
    - stemma.data-design
---

# Plan: Storage layout

## Accepted layout

The owner accepted three decisions on 2026-12-11. ADR-002, ADR-006, ADR-010, and ADR-014 record them. The field rules are CONTRACT-001 and CONTRACT-007. `record.clash` reports an unresolved same-record clash (CONTRACT-002).

Each source is one `text.md` plus `source.md`, now, not later. Records are immutable JSON Lines, one new file per save. A comparison stores only the parts that differ. Git keeps the official copy. Truss stays a derived working store. Packs are not a format.

The owner accepted these losses. There is no per-record file to open or hand-edit. Finding a record needs a reader. Two branches that change the same record merge silently in git, and Stemma must report the clash.

The million-citation runs were synthetic repeated sentences. They are not a forecast for long quotations. 25,000,000 citations were extrapolated from the 200,000-file row and from a 378-byte line. That tree was not built.

## Comparison inventory

The owner accepted ADR-014. The worked example's 28 comparison runs are 2,258,914 bytes.
All 10,044 page rows agree. Each of the 14 pairs shares one part-set digest and differs in tool version.
The later run in each pair is 1,129,415 bytes. Slimming each of the 28 runs to a digest and an empty page list measures 12,842 bytes.

The writer still stores a row per part, so that figure is not a product test.
ADR-014 keeps the second run, because the tool version differs. It does not change how many source files a conversion writes.

## Where the rules live

CONTRACT-001 owns catalog files, ancestry, integrity and compaction.
The marker, the digest window, and a body line that looks like a marker are CONTRACT-007, Marked text.
The comparison fields are CONTRACT-001. `record.clash` is the check that reports an unresolved clash.
The largest segment in the million-citation run was 50,327,590 bytes, under the 50,331,648 byte cap.

## Source text, measured earlier

The worked example is `examples/coral-reefs`: 14 sources, 5,022 part files, 12,824,216 bytes.
A marker line plus the part-file bytes sliced back to those bytes for all 5,022 parts, so the sliced bytes hash the same as the part file.
Identical part files are 36 extra copies, 7,815 bytes. Record files do not repeat: 212 files, 2,474,486 bytes.

| Layout | Files | `.git` bytes | Clone s | Two branches add |
|---|---:|---:|---:|---|
| today | 5,248 | 22,876,160 | 1.790 | Clean |
| textmd | 226 | 6,377,472 | 0.886 | Clean |
| packs | 5 | 6,082,560 | 0.868 | Conflict on the shared pack |
| jsonl | 81 | 5,791,744 | 0.873 | Conflict on one shared shard |

`textmd` and `jsonl` omitted 14 `source.md` files in that run. The other 5,008 files are the part files that became 14 `text.md` files.
This later catalog run includes those 14 manifests, and a `text.md`, in every layout.

## Catalog, measured 2026-12-11

Each row is 1,000 questions by 1,000 references, or a smaller today-layout prefix of the same shape. Every row includes 14 `source.md` files and 14 `text.md` files.
A citation line in a segment was 378 bytes. A one-file record was 322 bytes, and the largest of those files was 472 bytes.
The synthetic note repeats a short sentence with a unique id. `.git` sizes are not a forecast for records that hold long quotations.

Times are one local run. Clone is `git clone --no-local`. Find is the time to resolve one current record from the files. After the load, a memory lookup was under a microsecond.

| Layout | Citations | Files | Work tree | `.git` | Status s | Search s | Clone s | Load s | Find s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| today | 10,000 | 10,028 | 41,074,688 | 2,367,488 | 0.104 | 0.285 | 3.018 | 0.491 | <0.001 |
| today | 100,000 | 100,028 | 409,714,688 | 23,691,264 | 0.792 | 1.522 | 24.409 | 6.341 | <0.001 |
| today | 200,000 | 200,028 | 819,314,688 | 46,907,392 | 0.985 | 4.032 | 75.945 | 30.854 | <0.001 |
| segments, capped | 1,000,000 | 36 | 382,676,992 | 63,901,696 | 0.023 | 0.038 | 29.461 | 8.625 | 2.652 |
| segments, 100 per file | 1,000,000 | 10,028 | 409,714,688 | 60,354,560 | 0.065 | 0.157 | 10.905 | 8.586 | 3.015 |
| segments, 10 per file | 1,000,000 | 100,028 | 409,714,688 | 102,187,008 | 0.587 | 1.525 | 45.376 | 17.058 | 6.809 |
| packs, capped | 1,000,000 | 36 | 382,676,992 | 63,901,696 | 0.032 | 0.039 | 28.115 | 8.942 | 4.190 |

The capped row is one save split at 48 MiB, which made 8 catalog files. It is not the file count after many saves. The 100-per-file row is 10,000 catalog files. The 10-per-file row is 100,000 catalog files.
Packs at 100 per file and at 10,000 per file matched the segment file counts. Clone and status stayed within about 2 seconds of the segment row.

Today's work tree is mostly allocation: 200,000 files at about 4 KiB each account for the 819,314,688 bytes. The JSON itself is about 64 MB.
Free space stayed above 330 GiB. The synthetic repositories were deleted.

Two branches that add different records merged cleanly on today, on segments, and on packs.
Two branches that change the same record conflict on the one JSON file. They were tested at 2,000 citations and at 100,000.
On segments and on packs those two branches merge cleanly, and the reader reports two heads. They were tested at 2,000 citations and at 1,000,000, including the capped files and the 100-per-file and 10,000-per-file batches.

That compaction copied current heads and dropped earlier lines. That rule is withdrawn. Those merge timings are not evidence for the rule below. Compacting the capped million took 12.980 seconds, and compacting 10,000 segments of 100 citations took 14.323 seconds, both under the withdrawn rule.

Not built: today's layout at 1,000,000 citations, a corpus of 5,000 questions by 5,000 references, a network clone, Finder, or an editor watcher.
From the 200,000-file row, 500,000 citation files would be about 2.5 seconds of `git status`, 190 seconds to clone, 10 seconds to search, and 77 seconds to load. That rate was not remeasured at 500,000.
The same rate at 1,000,000 citation files is about 5 seconds of status, 380 seconds to clone, and about 4.1 GB of allocated blocks.

At 25,000,000 citation files the same rate is about 123 seconds of status, about 9,500 seconds to clone, and about 95 GiB of allocated blocks.
At 378 bytes per citation, 25 million lines occupy 9,450,000,000 bytes, about 188 segments for a single capped save. That tree was not built. At those same 9,450,000,000 bytes, the post-compaction bound is 2,407 catalog files. This is a calculated ceiling, before additional saves, and excludes source files.

## Git model, measured 2026-12-12

A standalone Python 3.15.3 model used temporary Git 2.56.1 repositories on
arm64 macOS 27.2.1. Each synthetic save was a real commit. File counts are
for HEAD and include two non-catalog project files. Git sizes are apparent bytes
after `git gc`. Cold reads start without an application cache. The OS disk
cache was left alone. The history read includes the selected tree, history
scan, and checks of removed blobs. These are model timings, with no product
writer or network clone. Temporary repositories were removed.

| 10,000 small saves | Tracked files | Catalog files | Largest file, bytes | `.git` bytes | Cold tree, ms | Cold tree and history, ms |
|---|---:|---:|---:|---:|---:|---:|
| No compaction | 10,002 | 10,000 | 464 | 71,169,085 | 288.99 | 6,183.61 |
| Separate compaction every 250 saves | 13 | 11 | 1,900,544 | 10,676,506 | 170.73 | 626.00 |

The compaction run peaked at 271 catalog files. Forty separate maintenance
commits joined 1,427 groups. The history read examined 10,152 removed blobs
holding 10,530,944 bytes. The append-only run found no removed blobs, but Git
still walked the growing trees. Git retained the replaced blobs. The model
did not isolate the causes of the size difference.

| Scratch Git case | Compaction in each save | Append-only saves with separate maintenance |
|---|---|---|
| Ordinary two-branch merges | 19 of 25 conflicted; 7 wrote conflict markers. All 19 were repaired from parent blobs, with every operation present | 0 of 25 conflicted |
| Both branches compact in separate commits | — | 0 of 25 conflicted; every operation survived |
| Cherry-pick, rebase-drop, revert, and merging again after a reverted merge | Unwanted operation present in 4 of 4 | Unwanted operation absent in 4 of 4 |
| Commit tracked paths only, then commit an unrelated edit | HEAD and its parent both lacked the segment. The reachable-history check detected the loss and cleared it after repair | The earlier save stayed committed, and the new segment stayed pending |

An explicit reintroduction made a subsequent unauthorized deletion detectable
despite the previous revert. Eight inputs containing the same four lines in
different orders compacted to an existing input path. The legacy-branch
fixture also reproduced a false clash when main had changed R before migrating and the old topic had changed
only T. Integrating the last pre-migration main into the topic, then replaying
only the remaining difference, kept main's R and the topic's T.

An earlier scratch Git model flagged 15 returned heads across both merge
directions, successive and criss-cross merges, squash, rebase, cherry-pick,
revert-of-revert, and exact blob recovery. It kept 11 expected clear states
clear and found four unauthorized losses.

A second Git model flagged all eight affected states and kept nine expected
clear states clear. It reproduced a returned ancestor with an unfetched
revert, an incomplete repair, and an unrelated field edit made after fetching
without showing the finding. It rejected an unshown acknowledgement. Two
branches acknowledging different digests hid both findings under a
record-wide union, even after an ordinary save joined the heads. The path
rule kept both findings until one save acknowledged both digests explicitly.
An acknowledgement distinguished a repeated body with the same predecessor.
The keep cases covered a passage, a retired record, clashing heads and an
older source with its own review mark. These results are from scratch models.

Network clone, Linux, Windows, peak memory, and a production-shaped corpus
remain untested. Count source files as well as segments against the
500,000-file goal.

## Migration and revert

`migrate storage` uses `migrate --list` and `migrate --apply <list digest>`
(CONTRACT-002 B). Under the project lock it pins the starting Git tree, stages
one root put per old record, and stages marked text for each source whose
listed parts can all be validated. A missing or damaged source keeps its old
manifest and parts, including their current availability. After the author
recovers the recorded bytes from the original, Git, or their files, restore
validates all old digests and publishes the new manifest and framed text in
one operation (CONTRACT-007 H). It never estimates a missing part length.
The migration leaves comparison records unchanged. It validates the staged
result before publishing and uses the journal for restart or rollback. A
successful repeat is a no-op. Before writing anything, refuse records with
no kind or an empty ID. On repeat migration after a revert, each new root put
lists every earlier reverted version of that record in `after_revert` so
successive migrations do not reintroduce a finding.

When main has migrated, merge its last pre-migration commit into the topic
while both trees use the legacy layout. Resolve any genuine editorial
conflicts there. Compare the result to that pre-migration tree. Start a new
topic at main's migration commit and replay only those remaining differences.
An edit or retirement extends the migrated record's head, and a new ID starts
a root. Carry source and manuscript changes, and preserve catalog-format edits
made on main after migration through the later merge.
For an edited legacy page, put its edited bytes in the corresponding marked
part of the migrated main's `text.md` and seal the new length and digest.
Keep the other parts' digests and replay the edited source and manifest
together. Resolve competing changes to the same part before sealing.

### Merge and history repair

For a two-parent Git merge with one merge base and a catalog conflict,
`catalog repair-merge` lists catalog paths in the base and both parents.
Keep base paths still in both parents and every path
added by either parent. Materialize those exact blobs from the parents.
Remove other catalog paths from the merge result, stage just the repaired
paths, and check hashes, ancestry and preservation of both parents' operations
before finishing the merge. An unexplained missing line still needs recovery
from a parent. Git's text conflict markers cannot be treated as segment data.

Reverting, dropping, or cherry-picking across a compaction can move file
contents from several saves together. To undo an edit already compacted, save
a correction against the current head. When transplanting work, replay the
save commits on a compatible base and run fresh compaction there as needed.
When rewriting a whole history range, leave out its maintenance commits and
rebuild the layout from the saved operations. Keep each compaction commit
separate from saves and other project changes.

For a deliberate tree revert, Git's revert commit identifies the original
commit, and the mainline parent when reverting a merge. Stemma checks the
removed operations against that change and checks surviving links
(CONTRACT-001). If the revert removes a predecessor of a surviving operation:

1. Use the finding's missing digest to locate the exact predecessor in the
   last valid commit. Restore its segment with
   `git restore --source=<valid-commit> --staged --worktree -- <segment-path>`.
   Repeat for missing ancestors. Inspect the staged paths with
   `git diff --cached --name-status`, then commit just the restored segment
   paths with `git commit --only -- <segment-paths>`. Run `stemma check`
   and confirm that the surviving links resolve before correcting the head.
2. Save the intended correction from the surviving current head, keeping any
   later changes the author wants. Use a normal clash resolution if multiple
   heads survive. Inspect the reverted versions and explicitly acknowledge
   them in the save. Restoring the missing predecessor alone leaves a finding.

After a private rebase or squash, reword the revert with the reachable
commit and parent in Git's revert format. In shared history, recover the
original line with a new commit and then save a correction. This avoids
rewriting a published commit.

An immediate migration revert can restore the legacy tree if no later
operations depend on it. Reverting a revert can bring back the old digest
and open a finding. After inspecting the versions, save the chosen content
with `record edit --keep <version-digest> --after-revert <reverted-digest>`
and a person actor. Add `--after-revert` for each reverted version the author
chooses to acknowledge. A later merge can still bring back an independent,
unacknowledged path.

## Implementation order

1. **Comparison writer.** Implement range scopes and reuse first. Add the
   fields to UMF and regenerate the product schema with the writer. Acceptance:
   pages 0 and 2 leave page 1 unexamined; a new source digest or other input
   makes a new run; exact repeats write nothing. Legacy reconversions retain
   tool-version and full-part freshness. `source.original` chooses the newest
   current full reconversion when a newer run is partial or stale.
2. **Reader and checks.** Validate committed history separately from pending
   saves. Derive removed-line and revert evidence from Git. Acceptance:
   detect loss followed by an unrelated commit and clear it after exact
   recovery. Detect reverted lines under current heads after normal, successive and
   criss-cross merges, squash, rebase, cherry-pick and revert-of-revert. Also detect a line still present after a revert of a commit that changed both a chapter and a record, when compaction came between them.
   Check unfetched, unshown, partial and divergent acknowledgements.
   A correction with explicit acknowledgement clears only the affected paths
   and digests it covers. If a returned line is later deleted without a
   revert, detect that loss. Check shallow copies, copies
   without Git, truncation, and clashes. A clash names its line locations,
   affected citations stay unchecked, and logical dumps agree across compaction.
3. **Writer, seal and maintenance.** Publish only the save's own capped
   segments through the project journal, with a separate pending-save record.
   Acceptance: a partial Git commit leaves the rest pending; a branch switch
   or stash does not hide committed loss; after an intentional discard the
   author can clear the pending entry and the unexplained-file finding names
   what remains. One `record edit --keep` with explicit acknowledgement
   saves unchanged content. Test a passage, a retired record
   and a clash. Keeping an older source uses its own review mark and logs
   changed details for `source.changed`. Compaction commits alone, preserves all
   operations, and reuses an output that equals an input. An edited early part
   may shift later markers. LF and CRLF give the same lengths, a literal marker
   stays inside its slice, ambiguous seal candidates leave files untouched, and
   trailing bytes fail. Update README, skill and command examples when the
   writer ships. Warn in README and the skill that dropping a save in a
   rebase while keeping a compaction that copied it can keep the dropped edit.
4. **Migration.** Ship before catalog compaction. Exercise interruption during staging, publishing and worktree
   update; replay of old topics after merging the last pre-migration main; immediate
   and dependent reverts; and later restoration of an old missing or damaged
   source. An old topic's edited page is replayed into `text.md` with a new
   length and digest. Verify passage addresses, digests, review and comparison freshness,
   and report results across the worked-example migration.
5. **Scale.** Measure total tracked paths and the largest files after many
   small saves and merges, full Git bytes after repeated maintenance, network
   clone, cold and warm lookup, and peak memory. Include shared and distinct
   sources and long quotations. Record Linux and Windows results when tested.
6. **Optional Truss adapter.** Git remains authoritative and Stemma owns the
   projection (ADR-006). Follow-up design must specify the TypeScript
   integration, deterministic dependency-ordered batches, destination identity,
   receipts and payload bounds. Acceptance: repeat and interrupted loads have
   the same result; a stale or partial projection is unavailable as current
   data; switching branches or reverting rebuilds it from Git. Truss
   `0.0.58` is the release examined, and the adapter remains untested.
7. **Truss write-back.** Separate follow-up. Design origin filtering, feed
   transaction identity and cursor recovery, retention, and concurrent edits
   before shipping it. Acceptance: an import cannot echo into Git, a restart
   cannot duplicate or drop an export, and a concurrent Git change remains a
   separate head.
