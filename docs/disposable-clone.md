# Running Stemma in a disposable clone

Authors never need this page. It is for a service that runs Stemma's commands
for someone else on a throwaway copy of a repository: it clones the repository
at a base commit, commits the files under review there, runs commands, collects
the files they changed, and deletes the copy. Nothing is pushed.

Stemma supports this, under the conditions below. The contract is CONTRACT-002 A,
"A disposable clone"; `tests/disposable-clone.test.ts` shows each row of the
table under "What differs", apart from what `project.binary` reports with no git.

A clone holds what git holds, and no more. Its checks give the repository's
results only as far as they rest on files git holds and on the ignore rules the
project commits. A result that rests on anything else can differ. "What a clone
lacks" below gives the differences seen, not every one there can be.

## What Stemma asks git

Stemma runs git only to read. No built command commits, stages, fetches, pushes
or changes git's configuration, so a clone's local commits stay local.
(`catalog compact` and `catalog repair-merge` would commit or stage; neither is
built.) A clone differs from the repository in what git answers to these:

| What | How | Which results depend on it |
|---|---|---|
| The project's files | `git ls-files --cached --others --exclude-standard`. With no repository git can read, Stemma walks the folders itself: `project.binary` leaves out hidden files and hidden, `build` and `node_modules` folders, while `scan release` leaves out only `.git`, `.stemma` and `node_modules` | `project.binary`, and the files `scan release` searches. Records, source files and chapters are read from their own folders, ignored by git or not; an ignored one is not in a clone |
| Uncommitted changes | `git status` of the project, and the commit checked out | `build.uncommitted`, in builds only; `check` does not run it |
| Pending saves | The branch and commit checked out, matched with `.stemma/pending-catalog.json`, where a write that adds catalog files records them, with the clone's real path, branch and commit, until git commits them | `catalog.incomplete` for catalog files not yet committed |
| Catalog history | Every commit reachable from the checked-out commit, with the earlier catalog files they removed | `catalog.incomplete`, `catalog.revert_resurrected` and the passing results of `record.clash` |

A build that writes to an output folder also asks whether git ignores each file
it would write there, and refuses if git would take one in. A camera-ready build
reads the time of the commit checked out. The conversion of a project in an older
storage format asks for more, the branch among it (see "Before you start" below).

## Set up the clone

1. **Clone with full history, always** (decided 2026-12-25). Do not use `--depth`.
   Do not copy the files into a new repository with one commit (see the table
   below). A blobless partial clone
   (`--filter=blob:none`) works while git can still fetch from its remote.
2. **Check out the base commit.** A detached HEAD is fine; no branch name, remote,
   or upstream is needed.
3. **Commit the files under review** on top of the base commit, as one local
   commit, with any author name and address. Files written into the clone and
   left uncommitted do not check the same (see the table).
4. **Run commands** with `--format json` and absolute paths, as CONTRACT-002 A says.
5. **Collect what changed** since your commit: `git status --porcelain
   --untracked-files=all` lists it. Catalog files are new files named by their hash; they are never
   edited in place. Leave out `.stemma/`. It holds Stemma's local working files
   (write lock, pending saves, reports, cached comparisons), and the project's
   `.gitignore` already ignores it.
6. **Delete the clone.** Nothing in it needs to survive. The next clone commits
   the files again.

## What a clone lacks

These were seen by comparing `check` in a repository with nothing uncommitted
and in a full clone of it at the same commit. Other results that need the same
missing files can differ too.

| Not in the clone | In the repository | In the clone |
|---|---|---|
| Originals kept in `.stemma/originals/`, which `init` has git ignore | `source.original` converts the original again, and fails with `conversion_differs` where the text differs from it | `source.original` makes no fresh conversion. Where no comparison is recorded it is `unverifiable`, `original_not_held`, coverage: the text was not compared with its original, and the report and evidence say how to make `check` compare it (`ingest --fetch` fetches the recorded original from its address; `source verify <text id> --original <file>` records a comparison of a copy on this computer). A comparison recorded in the project is still used: a difference it holds fails in the clone too, one made before the text last changed is `unverifiable`, `comparison_stale`, and a current one gives the result it gives in the repository |
| Source text kept out of git ([FR-104](stemma/01-frame/prd.md)) | The checks read the text | `source.pages` is `unverifiable`, `not_held`; `source.changed` is `unverifiable`, `record_unreadable`; `meta.source`, `source.held`, `source.original` and `locator.extent` are `unverifiable`, `text_not_held`; `quote.present`, `number.present` and `support.current` are `unverifiable`, `text_unavailable`; `meta.resolver` can be `unverifiable`, `set_date` where it passes in the repository; `quote.page`, `source.labels` and `source.footnotes` give no result; `record.valid` gives no result for the text, page and section files that are absent, so one passing result fewer for each such file |
| Picture files in an ignored folder, such as `images/` | `image.resolution` and `image.metadata` read the picture | Both are `unverifiable`, `image_unreadable` |
| The store of restricted locations' values, in the user's configuration folder | `restricted.leak` fails with `value_found` where a file of the project holds a stored value | Checked by a user who does not have the store, `restricted.leak` is `unverifiable`, `store_absent`, where a location needs it, and the value is not reported |
| Ignore rules in the repository's `.git/info/exclude` | Where such a rule matches catalog files, `catalog.incomplete` fails with `ignored_segment` for each | `catalog.incomplete` passes |

A user-wide ignore file belongs to whoever runs the check, not to the repository.
The same user gets the same `ignored_segment` findings in the repository and in
the clone. Where the service runs as another user or on another computer, they
can appear in one and not in the other.

A clone does not cover these results. For the first four rows it does if the
service supplies the missing files at the same paths; where it does not,
`source.original` in the clone says the original is not held, as coverage,
where no comparison is recorded, instead of passing.

## What differs

Each row is compared with `check` run on the repository itself at the same
commit, apart from what a clone lacks (above), for a project in the current storage format, which keeps its records in
`catalog/`. A project still in the older format, with no catalog in its history,
gets no result from the `catalog` checks or `record.clash` in any copy.

Checks not named here give the same results in every row, with one exception.
Where files are left uncommitted and records are not read, no check gives a
result for those records, and a check on something that refers to one treats it as
missing: `cite.key` fails with `key_unknown` for a citation of such a source.

`catalog.revert_resurrected` never passes: it gives no result when it finds
nothing.

| How the copy is made | `catalog.incomplete`, `catalog.revert_resurrected` | `record.clash` | `build.uncommitted` |
|---|---|---|---|
| Full clone, base commit checked out, files under review committed locally | As in the repository | As in the repository | Passes, and names the local commit, which exists only in the clone |
| The same, with the files under review written in and **not committed** | A catalog file Stemma did not write in this clone fails `catalog.incomplete` (the path is outside HEAD and the pending saves), and the records in it are not read. Files Stemma itself wrote there are pending saves and pass | With such a catalog file there, only clashes among the records read are reported; no passing result for any record | Fails with `uncommitted_changes` and lists the files |
| Shallow clone (`--depth`) | `unverifiable`, `history_unavailable`, where the copy holds catalog files (see below) | Only clashes are reported; no passing result for any record | As in the first row |
| Blobless clone whose remote cannot be reached | `unverifiable`, `history_unavailable` once the history check needs an earlier file it does not hold, where the copy holds catalog files (see below); otherwise as in the repository | Once the history is unverifiable, only clashes are reported; otherwise as in the repository | As in the first row |
| No `.git` at all | `unverifiable`, `history_unavailable`, where the copy holds catalog files (see below) | Only clashes are reported | Fails with `no_commit`. `project.binary` also reports binary files in the copy that git would ignore, and does not look at hidden files, or in hidden, `build` or `node_modules` folders, so a tracked binary file there is reported in the repository and not in the copy |
| **A new repository with one commit of the files** | **`catalog.incomplete` passes, but only over that one commit**: a catalog line lost earlier in the real history is not found, and `catalog.revert_resurrected` sees that commit only | **Records pass that would not in the repository**, which gives no passing result after such a loss | As in the first row |

Where the commit checked out holds no catalog file and earlier ones did, the
repository reports the loss with `catalog.incomplete`, but that check gives no
result in a shallow clone, in a blobless clone cut off from its remote, or with no
git. `catalog.revert_resurrected` is then `unverifiable` in a clone whose history
shows the removal, and gives no result in the others. No result from these checks
is not a sign that nothing was lost.

The last row of the table is the one to avoid: its passes look like the
repository's, but they cover none of its history. Stemma cannot tell such a copy from a new
project that has one commit, and does not try to detect it (decided
2026-12-25): the service clones with full history instead.

A blobless clone that fetches earlier files from its remote is using the
network, even when the command itself is one that works offline. Clone with the
blobs where the service cannot reach the remote.

## Before you start

Each project still in the older storage format (`"format": 0` in `stemma.json`)
is converted once, as its own reviewed change, before the worker writes to it
(decided 2026-12-25). On a branch, with everything committed, run
`stemma migrate --list`, then `stemma migrate --apply <digest>`. Both are refused
on a detached HEAD.

Without that, what a write does depends on the clone. With a detached HEAD, the
project is not converted: the write is saved in the older format, and standard
error says once why conversion did not run. On a branch, the first write in a
clean clone converts the project, unless `migrate` would refuse, the branch has
diverged from another, or an earlier conversion was undone. That rewrites most of
its records and source files, among the files under review, and standard error
says so. No switch turns conversion off.

## Which copy of Stemma to run

A worker that runs `passage find`, `passage capture` or `source convert` runs
them from the plugin tree, `dist/stemma.js` with the files beside it (decided
2026-12-25). The single file attached to each release supports only `check`,
`doctor` and `version` ([release-file.md](release-file.md)).

## Naming a source

Wherever a command takes `--source`, give the source's record ID or one of its
citation keys. A name that matches no source exits 5 with `invalid_input`, and
with `--format json` standard output is one error document naming it. It is
never read as a source with no text. In `passage capture --input`, such an entry
is listed as `refused` with the same message, and the others are captured.
