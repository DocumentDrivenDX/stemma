---
ddx:
  id: CONTRACT-002
  type: contract
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-003
    - stemma.adr-004
    - stemma.adr-010
    - stemma.adr-013
    - CONTRACT-001
    - CONTRACT-007
---

# Contract: Check results and command line

**Contract ID**: CONTRACT-002
**Type**: CLI
**Version**: 0 (provisional; see Proof Status)
**Related**: ADR-003, ADR-004, ADR-005, ADR-009, ADR-010, FR-10, FR-29 to FR-34, FR-39, FR-49, FR-52 to FR-54, FR-61, FR-68, FR-73, FR-74, FR-75, FR-84 to FR-90, FR-92, FR-93, FR-98, FR-104, FR-109, FR-110, FR-111

## Purpose

Defines the commands the author, the agent, and tests run, the check identifiers
and outcomes, the report and its label, and exit codes. Checks and builds find
problems and explain them. No finding stops a command, a build, or the author's
work.

## Scope and Boundaries

- In scope: invocation, commands, results, reports, exit codes, builds, report
  redaction, and the excerpt and support-record exchanges.
- Out of scope: matching algorithms and thresholds (verification solution
  design), manuscript reading (CONTRACT-006), record shapes (CONTRACT-001),
  legacy codecs (CONTRACT-003), skill behaviour (CONTRACT-004).
- Owning modules: `packages/cli` and `packages/core`.

## Normative Surface

### A. Invocation

`sh <plugin root>/scripts/stemma.sh <data directory> <command> [options]`

The launcher (CONTRACT-004 D) is how the skill and the tests of the installed
plugin run a command. It sets up the pinned Bun in the data directory when
absent (exit 4 if it cannot) and then runs
`bun --no-install --no-env-file --config=/dev/null <plugin root>/dist/stemma.js <command> [options]`.

- Observed on Bun 1.4.5 (macOS): a `bunfig.toml` in the working directory ran
  preload code and a `.env` there set a store variable, with or without
  `--no-install`. Files beside the script were not loaded. The full invocation is
  therefore
  `bun --no-install --no-env-file --config=/dev/null <plugin root>/dist/stemma.js`,
  and with those two added flags neither file was loaded. The launcher
  starts Bun with the plugin root as the working
  directory; callers pass `--project` and every path as absolute paths. A relative
  path given to a command is resolved against the project directory. A command
  started without `--no-install` exits 4; `doctor` warns when another of these
  flags is missing, since a preload has already run by then. Bun on Windows
  cannot open `/dev/null`, so there the third flag is `--config=NUL`: the
  PowerShell launcher and every process Stemma starts pass that, and Git Bash
  renames the shell launcher's. A test with seeded files covers SEC-014.
- Without the plugin, as in another repository's automation, the release file
  of SD-010 BR-1015 runs as
  `bun --no-install --no-env-file --config=/dev/null <dir>/stemma.js <command> [options]`
  with the pinned Bun, under the same guard and exit codes. It supports
  `check`, `doctor` and `version`.
- Common options: `--project <dir>` (default: nearest ancestor holding
  `stemma.json`), `--format text|json` (default `text`), `--restricted-dir`.
  `--project` names the project's own directory: no command searches below it
  or picks a project for the author, since a relative path given to a command is
  resolved against the project. When the directory `--project` names holds no
  `stemma.json` but the folders below it hold projects, a command that needs a
  project exits 3 with `no_project` and names them, found as CONTRACT-005 N
  finds them, so that the author or agent can pass the one meant. Without
  `--project` nothing below is searched: the launcher's working directory is the
  plugin's own.
  An MCP tool's project is the same directory: `status` gives its full path.
- Wherever a command names a source (`--source`, a source argument, or a plan
  entry's `source`), it takes the source's record ID or a citation key it holds,
  an alias included, and acts on that source's ID; a key is looked for among
  sources that are not retired. A name that matches no source, or a key that more
  than one source holds, exits 5 and names it (FEAT-002 ITR-05). It is never
  read as a source with no text.
- No command calls a model, and no result depends on which model or host runs
  the agent. Only `resolve`, `ingest --fetch`, `ingest --plan` entries with an
  address, and `source locate --fetch` may use the network, and they send only the
  address or identifier and a user-agent naming Stemma and its version. Every
  other command MUST work offline.
- **A disposable clone** (FR-112). Commands run in a clone made by another
  service: cloned with full history, the base commit checked out (a detached
  HEAD, with no branch, remote, or upstream), the files under review committed
  locally on top, and the clone deleted afterwards. No built command commits,
  stages, fetches, pushes, or changes git's configuration; every git command they
  run only reads. In such a clone every check gives the result it gives in the
  repository at the same commit, as far as it rests on files git holds and on
  the ignore rules the project commits, except that `build.uncommitted` names the
  local commit. A result that rests on anything else can differ. The differences
  seen, and how other copies differ, are part of this contract:
  - Files git does not hold are not in the clone. With no original in
    `.stemma/originals/`, `source.original` makes no fresh conversion: where no
    comparison is recorded it is `unverifiable` with `original_not_held`,
    coverage, instead of a pass, and the report and evidence say how to make
    `check` compare it (`ingest --fetch` from a recorded address, or `source
    verify <text id> --original <file>` to record a comparison of a copy on this
    computer); a comparison recorded in the project is still used. Where source
    text is kept out of git (FR-104), checks that need it say it is not held:
    `source.pages` is `unverifiable` with `not_held`, `source.changed` with
    `record_unreadable`, `meta.source` with `text_not_held`, and
    `support.current` with `text_unavailable`; `meta.resolver` can be
    `unverifiable` with `set_date`; `source.footnotes` gives no result; and
    `record.valid` gives no result for the text, page, and section files that are
    absent, so one passing result fewer for each such file. Where a picture is
    kept in an ignored folder, `image.resolution` and `image.metadata` are `unverifiable` with
    `image_unreadable`. A clone does not cover these results unless the service
    supplies those files.
  - The restricted store is in the user's configuration folder. Where the user who
    checks the clone does not have it and a location needs it, `restricted.leak`
    is `unverifiable` with `store_absent`, and a stored value the repository
    reports with `value_found` is not reported.
  - Ignore rules in the repository's `.git/info/exclude` are not in the clone: the
    `catalog.incomplete` findings with `ignored_segment` that they cause do not
    appear there. A user-wide ignore file applies to whoever runs the check, so
    where the service runs as another user or on another computer such findings
    can appear in the repository or in the clone alone.
  - Files under review written in and left uncommitted: a catalog segment Stemma
    did not write in that clone fails `catalog.incomplete`, its records are not
    read, so no check gives a result for them and a reference to one is
    reported as to a missing record, and `record.clash` reports clashes only;
    `build.uncommitted` fails with `uncommitted_changes`. Segments Stemma wrote there are pending saves (Data
    Design, Consistency) and pass.
  - A shallow clone, a copy with no `.git`, or a blobless clone that cannot fetch
    an earlier segment the history walk needs, where it holds catalog segments
    (a project still in the older format, with no catalog in its history, gets no
    catalog result in any copy): `catalog.incomplete` and `catalog.revert_resurrected` are
    `unverifiable` with `history_unavailable`, and `record.clash` reports clashes only.
    Where the commit checked out holds no segment and earlier ones did, the
    repository reports the loss, but `catalog.incomplete` gives no result in such a
    copy; `catalog.revert_resurrected` is `unverifiable` in a clone whose history
    shows the removal, and gives no result in the others. With no `.git`,
    `build.uncommitted` fails with `no_commit`, and `project.binary` also reports
    binary files that git would ignore and does not look at hidden files, or in
    hidden, `build`, or `node_modules` folders, so a tracked binary file there is
    not reported. In a blobless clone
    that can fetch, git itself may fetch earlier segments from the remote while
    Stemma reads the history.
  - A new repository holding one commit of the files: the catalog checks cover
    that commit only, so a line lost earlier in the real history is not found,
    and `record.clash` passes records that get no passing result in the
    repository after such a loss. Stemma cannot tell this from a new project and
    does not try to: the service clones with full history (decided 2026-12-25).
  - Each project in an older format is converted once, on a branch and as its own
    reviewed change, before the service writes to it (decided 2026-12-25).
    Without that, a write in a clone with a detached HEAD leaves the project in
    the older format and says so once on standard error, and a write in a clean
    clone on a branch converts it where it is eligible (B, `migrate`). No option
    turns that off.
  - The service runs the plugin tree's `dist/stemma.js`. The single release file
    supports only `check`, `doctor`, and `version` (decided 2026-12-25).

  The steps for such a service are in `docs/disposable-clone.md`.
- On a Bun version other than the pinned one, a command exits 4. It
  MUST NOT download a package while running.
- With `--format json`, standard output carries exactly one JSON document.
  Messages for people go to standard error.
- A reader that closes the pipe early, as `| head` does, is no error: what is
  left to print is dropped without a message, the command runs to its end, and it
  exits with the code it would have had.

### B. Commands

| Command | Effect | Step |
|---|---|---|
| `version` | Report the Stemma version and the pinned Bun version | M1 |
| `init` | Create `stemma.json`, `rules.md`, directories, `.gitattributes`, ignore entries (including the original formats of CONTRACT-001 B). Requires `--project`, because the documented working directory is the plugin root; overwrites nothing, and exits 5 if `stemma.json` exists | M1 |
| `record add <kind> --input <file\|-> [--actor <kind>:<name>]` | Add one record from a JSON object of its fields, or every record of a JSON array of such objects. An array is read against the project once and written whole or not at all: where any entry is refused, or two entries or an entry and a file share an ID, nothing is written and each refusal names its entry (the first 20). An entry cannot name another entry's passage. The rules below apply to each entry. A citation that names a `passage` gets its `quotation` and `locator` copied from it, and a quotation or locator typed beside `passage` is refused. Fills an absent `id`, `schema`, `kind`, `created` (then `--actor` is required), `admission` (`candidate`), `intake` (`parsed`, assumption), and a citation's sentence digest (normalizing that text). For an `authorship_mark` it also fills an absent `marked` from `created` and an absent `text_sha256` from `text` (CONTRACT-001 G). It never overwrites. For a kind that carries a review mark (CONTRACT-001 G), an absent `review` is written as unreviewed. A `review` whose state is `reviewed` is accepted only when `--actor` is a person; the input's own `created.by` or `review.decided.by` does not stand in for it. If `--actor` is absent or names a model or software, or the `by.kind` of `created` or of a `review.decided` that is present is not exactly `person`, it exits 5 and writes nothing; otherwise an absent `content_sha256` and `decided` are filled. A record that breaks a rule is still written, with its findings; input that is not usable JSON, an unsafe ID, or a number the canonical form would change exits 5. A kind that only a command makes is refused (exit 5), `decision` among them (`source admit`, `source reject`), and so is a source whose `admission` is anything but `candidate`, whoever the actor is: a decision is recorded by those two commands | M1 |
| `report record --input <file\|-> --actor <kind>:<name>` | Add, in one run, the notes, claims, attestations, citations, and cited report sentences a file lists; write the valid ones unreviewed and say which are not written and why (B11) | M1 |
| `record edit <id> --input <file\|-> --actor <kind>:<name> [--after-revert <digest> ...]` | Change fields of one record: `{"set": {…}, "unset": […]}`. A person's edit keeps a review mark that applied; a model's or software's ends it (B3) | M1 |
| `record edit <id> --keep <digest> --actor person:<name> [--after-revert <digest> ...]` | Save the named current or reverted version as a new operation, even when its content is unchanged. The digest must name that record in the catalog or its reachable Git history. Supersede every current head of that ID and report the new digest (B3) | Catalog writer |
| `catalog compact` | Compact a clean catalog under CONTRACT-001. Stemma runs `git commit` itself when paths change and commits only the compaction. Report the commit and segment counts. A no-op makes no commit | Catalog writer |
| `catalog discard-pending <save-id>` | Remove only the named worktree's pending-save entry. Use the save ID in the finding. The command leaves segment files and Git unchanged. If an unexplained file remains, the finding names it and suggests committing the intended save or moving the uncommitted segment aside | Catalog writer |
| `catalog repair-merge` | During a conflicted two-parent merge with one merge base, reconstruct catalog paths from exact parent blobs under the storage plan. Validate and stage only those paths. The author finishes the merge. Missing blobs or multiple bases leave files untouched. For multiple bases, suggest manual repair from parent blobs or aborting and rebuilding the integration from before the criss-cross | Catalog writer |
| `doctor` | Report Bun, SQLite, and external tool versions, paths, and platform test status | M1 |
| `validate [paths]` / `fmt [paths]` | Check records against CONTRACT-001; `fmt` rewrites to canonical form without changing values | M1 |
| `rules check` | Report malformed or duplicated rule headings in `rules.md` (CONTRACT-001 J) as `record.valid` results; `validate` includes it | M1 |
| `migrate --list` / `migrate --apply <list digest>` | Move a project to a newer format (Data Design, `plan-2026-12-12-auto-convert.md`). `--list` writes nothing and prints every file change and the review marks, support records, confirmations, and annotations that would end, with a digest of that list. `--apply` writes only when the digest still matches, otherwise exits 5 with `stale_input`. Neither prompts. Project-writing commands also invoke this same conversion path automatically when an old project is eligible, refusing with a one-time stderr notice wherever `migrate` refuses. | Storage migration |
| `ingest [--plan <file>] [--originals <dir>]... [--fetch] [--reconvert] [--refresh-lookups] [--full] --actor <kind>:<name>` | Run stages 1 and 2 (Core Pipeline). For each plan entry not yet captured, take the original from the named file or fetch its address, record an `upstream`, and convert it with the entry's settings, proposing page labels from the printed numbers. Its version is the entry's `version`, or what a rule reads from the address, with the entry's `version_path` where it gives one (CONTRACT-001 G, "Versions"); it prints which version was recorded and how it was learned, or that none was. A `version_path` that names no one place for a version is a usage error (exit 2) before that entry is read or asked for. An entry with `repository_file` (`repository`, `commit`, `path`) captures a repository file (CONTRACT-001 G) from its named file or, with `--fetch`, from its raw address at the full commit; an address that is not one, one that redirects to one that is not, and a web page given for the file are said and nothing is captured. For every upstream record, find the original by hash in `.stemma/originals/` and the `--originals` directories, or fetch it with `--fetch` from the locations it lists (B2); restore a source file whose text is not held when the original is at hand (B2); convert it again, and record the comparison only when it finds a difference or the source file already has a reconversion run (a fresh conversion by the converter that made the text agrees with it by construction, so a clean one is said and not saved; `source verify` always records); with `--reconvert`, convert every one again, and record a comparison only where the result differs from the current one. With `--fetch`, make each lookup an upstream lists that has no saved response; `--refresh-lookups` makes all of them again. Then run `check` and print its report and coverage. A refused or failed fetch is reported with what to supply. A fetch that gets no answer (a network error or reset) or an answer of 429, 502, 503 or 504 asks the same address again once, so at most two requests are made for a fetch; it waits for the answer's `Retry-After` (seconds or a date) up to 60 seconds, else 2 seconds, and both requests fall within the one 300 s limit of the fetch. Any other failure, and every refusal by Stemma's own checks, is asked once. Nothing else is retried, and no other address or route is tried. The text output gives one line per source, joining what was done for it and anything to look at, then a summary of the counts, of what is left to do, and of the sources whose capture states a title their record lacks (with the `source title` command that copies it); `--full` prints instead each stage's lines as they happen, and passes `--full` to `check`. `--format json` prints the check report, as before (FEAT-002 PIP-03) | M1 |
| `source pages <original> [--text-layer <file>] [--page-numbers <file>] [--out <file>]` | Propose a page map from the numbers printed in the pages' own text: those at the start or end of the first and last three lines of a page's text, and, for a PDF read for its places, a line that is a number alone and stands highest or lowest on the page, wherever the file's drawing order puts it. It writes nothing in the project; `--out` writes a `PageSegment` list to a file that does not exist yet. Page-number data (an Internet Archive page-number file, or a list of `{"page_index", "label"}`) and labels stated inside the file are compared and reported; they label nothing on their own. A warning names labels that more than one page would carry | M1 |
| `source convert [<original>] --source <id\|key> --acquired-at <time> --actor <kind>:<name> [--origin <text>] [--source-version <text>] [--held-at <text>] [--description <text>] [--image <file>]... [--text-layer <file> \| --transcription <file>] [--method born_text\|text_layer\|markup\|ocr\|manual] [--recognition <text>] [--tool <name> --tool-version <version>] [--page-map <file> \| --auto-pages] [--page-numbers <file>] [--identity <file>] [--coverage-note <text>] [--note <text>] [--name <name>] [--repository <address> --commit <40 hex> --path <path>]` | Convert an original into a new source file (CONTRACT-007). With `--repository`, `--commit`, and `--path`, all three (one or two is exit 2), the one original is a repository file, kept line for line (CONTRACT-001 G, CONTRACT-007 I); it takes no page, supplied-text, or image option, and prints the blob id and what that does not show. A `source capture` that named the file is carried without them. Without an original file, a `physical` original needs `--description`, `--held-at`, and a transcription; page images (`--image`) need a transcription too. Text with nothing but white space, an encrypted or damaged file, or a limit passed (for a PDF, also its memory bound: B, "Reading a PDF") exits 5 and writes nothing. When a source file already holds the same original for another source, nothing is merged: the command exits 5 with `already_held`. `--auto-pages` applies the proposed runs, dropping a run whose labels a longer run also gives, and reports each dropped run. The source file's version is `--source-version`, else what the original's `upstream` record holds, else, with no such record, what a rule reads from `--origin` (CONTRACT-001 G, "Versions"); it prints which, or that none is recorded | M1 |
| `source label <text id> --page-map <file> --actor <kind>:<name>` | Replace a source file's page labels from a page map; text is unchanged | M1 |
| `source seal <text id> --actor person:<name> [--note <text>]` | Record edits to marked text: locate parts, update lengths and digests, and stamp `changed` (CONTRACT-007 H). It reports the reviews, comparisons, and passages that the edit made stale. A model or software actor is refused | M1 |
| `source verify <text id> --original <file> --actor <kind>:<name>` | Match the file's hash with the source file's original, convert it again with the recorded settings, compare the parts in the recorded scope (with person corrections undone), and save a `comparison_run`. Pages outside that scope are not agreement | M1 |
| `source compare <text id> --with <text file> --against <text> [--independent] --actor <kind>:<name>` | Compare another text over the pages that text covers, record that scope, and save a `supplied_text` `comparison_run`. Pages outside the scope are not agreement | M1 |
| `review add <text id> --scope <scope> [--pages <indexes>] [--passage <id>] [--fields <list>] --against <text> --outcome <outcome> [--flag <index>\|<reading>\|<suggestion>\|<note>]... [--original-sha256 <hex>] [--note <text>] --actor <kind>:<name>` / `review list [<text id>]` | Record a person's review or a model's flag (CONTRACT-001 G); list reviews and whether each is current | M1 |
| `coverage [<text id>]` | For each source file, report the method, parts reviewed whole by a person, flags, and each current or stale comparison. A short run reports agreement only for indexes in its scope, using `words` and `agreed_words` for the total, plus every disagreement with both readings. An index outside the scope is not agreement. A legacy run that lists every part reports the listed rows. It then lists each source file's recorded version with how it was learned, or `not recorded` (FR-99). It emits no finding | M1 |
| `passage find --source <id\|key> <words>` | List where the words stand in the source's text, main text and notes (headings, lists, quotations, code, tables and captions included; site furniture, running heads and picture descriptions are not source text and are not searched): for each place its address, pages or sections, the locator a capture would copy and, where it has an anchor, the address that opens it. Under `quote-fold/0`, except that a letter's case and word boundaries are ignored: such a match, `loose`, is widened to whole words. Matches of the words as given (`exact`, `normalized`) come first. The first 20 are listed, with the `total`. Exit 1 when there is none | M1 |
| `passage capture --address <address> [--to <address>] --actor <kind>:<name> [--note <text>]` | Make a `passage` from an address such as `txt-…/105:main:120-240` or a range `txt-…/105:main:900-+106:main:0-80`, or, for a repository file, whole lines as `txt-…/lines:12-18` (CONTRACT-007 H), copying its exact text and locator, and print them with the quotation as the joining rules render it. With `--to`, a later address in the same source file and stream, it copies everything from the start of the first to the end of the second; a second address that starts or ends before the first does is refused (exit 5). A range of several lines that starts at the first word of a line of preformatted text takes in that line's indent, and the record keeps the passage's `layout` (CONTRACT-001 G); its quotation keeps preformatted lines (D) A passage of whole body rows of a table with header rows also records the header rows as `columns` (CONTRACT-001 G), and `passage find` and `passage capture` print them beside the quotation | M1 |
| `passage capture --source <id\|key> --row <label> [--table <words>] --actor <kind>:<name>` | Capture one body row of a table, whole, chosen by its label: the words of its first cell, compared on one line whatever their case. `--table` keeps only tables whose caption, or the heading of the section they lie in, holds the words, whatever their case. Exactly one row must fit: otherwise nothing is written, the command lists each row that fits (up to 20, with its address, its table's caption or heading and its cells) or says that none does, and exits 5. The passage is copied as `--address` copies one | M2 |
| `passage capture --input <file\|-> [--save --actor <kind>:<name>]` | Capture many passages in one run. The input is JSON lines, one object a line (blank lines and lines starting with `#` are skipped): `{"source": <id\|key>, "words": <text>}`, as `passage find` takes them, or `{"source": <id\|key>, "row": <label>, "table"?: <words>}`, as `--row` takes them. An entry of words is captured where they stand in exactly one place as given (an `exact` or `normalized` match); one of a row, where exactly one row fits. Every other entry is listed, captured in no form: with no such place, with the `loose` places found if any; with several, with each place's address, locator and quotation (up to 20). An entry whose passage is already recorded, the same text at the same address and not retired, is listed with that passage and not captured again, and so is one that repeats an earlier entry. A line that cannot be read is listed with its number and why. Without `--save` it writes nothing and lists what it would capture; with `--save` it writes every passage it captures together, or none. It exits 1 while any entry is left uncaptured, else 0 | M2 |
| `passage link [--actor <kind>:<name>]` | For every citation of every chapter file, find the words the chapter quotes and attributes to it in the cited source's text, copy them into a `passage`, and name it in the citation record, only where the quotation stands in exactly one place that fits the cited place; list every other citation with why (B15). One staged write; chapter files are only read. Without `--actor`, the records name the software actor `stemma passage link`. Exit 1 when a quotation is left unlinked, a link no longer fits, or a chapter file cannot be read | M3 |
| `cite format --input <file\|->` | Format notes in order and the bibliography from source records with citeproc-js and the pinned Chicago notes-and-bibliography style and locale (CONTRACT-006 G): input `{"notes": [[{"key", "locator", "label"?}], …]}`. A key that names no source is shown marked and reported as `cite.format` (exit 1); nothing is made up | M1 |
| `build report [<dir>] [--check] [--pdf]` | Build the report in `<dir>` (default `report`) as CONTRACT-006 I defines: `report.md`, `report.typ`, `verification.md`, the evidence ledger `evidence.json` (CONTRACT-006 J), and with `--pdf` `report.pdf` typeset by the pinned Typst. `--check` writes nothing and exits 1 only when a file is missing or differs from what the build gives; what the build reports (`cite.format`, `quotation layout`) is still printed and does not change that code, while a build that has any to report writes its files and exits 1. A quotation that cannot be copied as recorded stops the build and writes nothing (exit 5); text that is not held is not such a case (CONTRACT-006 I). `--pdf` fetches the pinned Typst into the plugin's data directory once and checks its SHA-256 before use; a refused or failed fetch exits 4 after the text files are written | M1 |
| `source capture <original> [--source <id\|key>] --acquired-at <time> [--origin <text>] [--source-version <text>] [--repository <address> --commit <40 hex> --path <path>] --actor <kind>:<name>` | With the three repository options the original is a repository file (CONTRACT-001 G), and an `http` or `https` `--origin` must be its raw address at that commit (else exit 5). Record an original for a new or named source in an `upstream` record, and keep a copy in `.stemma/originals/`, without converting it. An original already held writes nothing unless another source is named. A later `source convert` of it must name the source (else `already_held`) and takes the time, origin, and version, with how the version was learned, from that record; a conversion identical to one the source holds writes nothing. Without `--source-version`, an `http` or `https` `--origin` is read by the version rules (CONTRACT-001 G, "Versions") | M1 |
| `source locate <upstream id\|source id\|key> (--url <address> --kind publisher\|web_archive\|archive [--fetch] \| --private <label> [--original <file>]) [--note <text>] --actor <kind>:<name>` | Add a location to an upstream record, or compare one already listed (B2). A source is named only when it has one upstream record. It writes that upstream record and nothing else: no source file, passage, or other record changes. A location already listed is not added twice; its kind and note are kept. With `--fetch`, the address is requested once and the digest of what it gave is recorded; a refused or failed request leaves the location a reference and says so. With `--original`, the file is hashed and its digest recorded for the private copy; no path is recorded. Exit 1 when what was compared is not the original or could not be fetched | M1 |
| `source refetch [<id\|key>]... --actor <kind>:<name>` | Fetch again the web pages captured from an address, for the named sources or for all, store a page that changed as a new capture beside the old one, and report each page as unchanged, changed, gone or not fetched, with its version and dates, and each passage on an old capture as at the same place, elsewhere, or not found (B2, "Fetching web pages again"). It always exits 0 when it ran | M2 |
| `source enrich <id\|key> [--from <text>] [--add-identifier <scheme>:<value>]... [--set <name>=<value>]... [--author <name>]... [--replace] --actor <kind>:<name>` / `source enrich <id\|key> --lookup <resolution id> --actor <kind>:<name>` | Add library details to a source record and log each in its `changes`. Typed values need `--from`. A value that differs from a recorded one is listed as a disagreement and not written (exit 1) unless `--replace` is given. A saved lookup only fills absent title, authors, date, publisher, and container title; it does not take the date of a record of one volume of a set. Writes no source file | M1 |
| `source title (<id\|key>... \| --all) --actor <kind>:<name>` | For each named source, or with `--all` every source that is not retired, whose record has no title, copy the title one of its source files states: the newest usable one's recorded identity title, or else the first level-one heading of its text (FEAT-002 ITR-06). The copy is logged in `changes` as added by `software:stemma`, with `from` naming the source file and where in it the title stands and who ran the command. A recorded title is never replaced; where the capture's differs it is shown beside it. A source with no source file, or whose text states no title, is said and left. Writes no source file. Exit 0 | M1 |
| `source tag <id\|key>... [--add <tag>]... [--remove <tag>]... [--from <text>] --actor <kind>:<name>` | Add and remove tags (CONTRACT-001 G) on one or more sources and log each. Any invalid tag or source writes nothing | M1 |
| `source list [--tag <tag\|namespace:>]... [--stage record\|captured\|text] [--has identifiers\|lookup\|tags]...` | List non-retired sources that match every filter, with tag counts. The stage is how far a source has come: a record only, an original captured, or text held. It is no judgment and no finding | M1 |
| `source history <id\|key>` | From the records, list what happened to a source, oldest first, with who, when, and where from: creation, captures, conversions, comparisons, lookups, passages, reviews, logged changes, and retirements. A record keeps only its latest edit of text labels or sealed text | M1 |
| `source admit <id\|key> \| source reject <id\|key> --actor person:<name> [--reason <text>]` | Record the author's optional admission decision in a `decision` record and on the source (B3) | M1 |
| `key rename <source id\|key> <new key> --actor <kind>:<name>` | Rename a citation key, keeping the old one as an alias (B3) | M1 |
| `check [--changed \| --all] [--summary \| --full \| --only <check>]` | Run scripted checks over the whole project. As built, `--changed` (the default) and `--all` both check everything and say so; a scope from the check baseline (below) is not built. In text, a report longer than 600 lines is printed as a summary: the label and counts, the manuscript files not read, and for each check and reason the number of places, the first finding's message, why it matters and what to do, and up to five works or places. It says how long the full text is. `--summary` and `--full` choose a form; `--only <check>` prints that check's findings in full, and says so where no check of that name has a result. The saved report, `--format json`, and the exit code are the same in every form | M1 |
| `resolve <source id\|key>... [--via crossref\|internet_archive --identifier <value>] [--chapters] --actor <kind>:<name>` | Look up identifiers in a catalogue by its documented interface and save `resolution` records with the responses; without `--via`, make the lookups the source's upstream records list, or, with none listed, look up the identifiers on the source record. `--chapters` looks up the source's ISBN in Crossref for the book's chapters and saves that list; it does not take `--via` or `--identifier`. A source with no ISBN is refused and nothing is fetched. Checks read the saved list and do not go to the network | M1 |
| `excerpt (--passage <id> \| --citation <id> \| --quotation <id> \| --source <id\|key> --pages <printed pages>)` | Print a bounded piece of source text; with a citation, passage, or report quotation, mark the quotation in it (G) | M1 |
| `unreviewed list` | List every record in effect whose review mark does not apply, with its content digest and its original passages or manuscript origins, shown as data (B1). It writes nothing. Nothing waits for it | M1 |
| `reviewed <id>@<sha256>... --actor person:<name>` | Record that the author said they reviewed the named records, each by the digest that was shown (B1). A model or software actor is refused. Nothing waits for it | M1 |
| `retire <id…> --reason <text> --actor <kind>:<name> [--replaced-by <id>] [--after-revert <digest> ...]` | Set `retired` on records, such as a replaced source file or a record the author rejects. The files stay. It lists the notes, claims, and citations that `source.changed` now flags. `--replaced-by` takes one record of the same kind. Revert acknowledgement follows B3 | M1 |
| `rounds status` / `rounds choose --action <remove\|repoint\|replace\|bind\|close\|restore_text> [--repeats] …` | List remaining failing references and intake items; apply the author's choice to records and the Stemma copy, recheck, and save a `round_choice`. `remove` takes an occurrence out of the text and retires its record, or, given a listed source, takes it off `bibliography_include`. `repoint` binds the occurrence to a source already in the project, or corrects its locator. `replace` binds it to a source the author newly supplies in its place and records both sources. `bind` settles an intake item by binding its occurrence to one of its candidates. `close` settles an intake item that needs no citation, such as an unclassified note that cites nothing; it changes no finding. `bind` also takes a source the author names for an author-date item that has no suitable candidate, including a `year_parenthesis` item, for which it writes the citation. `restore_text` puts an occurrence that is not a citation back as the text found and retires its record; it causes no `takeover.removal` finding. Binding a reference-list item also moves every citation linked to that entry to the chosen source, and retires a provisional source nothing else uses, taking it off `bibliography_include`. `--repeats` applies one `bind` or `close` to every open item in an exact-repeat group (CONTRACT-003 F7) as one staged write, with one `round_choice` and recheck for each item; if any item cannot take it, nothing is written and that item is named. `rounds status` also counts `year_parenthesis` items and lists them on request. Options, rules and output are B6 | M1 |
| `review import <comment file>` | Import reviewer comments (CONTRACT-005 E2). Writes only `review_comment` records, under the write lock. It saves email addresses as `[email address withheld]`, saves no reviewer name that holds a path or key, and says so. It prints each comment as quoted data with its claim and exits 0, 1 when any comment was not imported (unknown claim, a repeated ID with other content, or a path or key in it), and 5, writing nothing, when the file is refused | M3 |
| `specialist export --specialist <name> [--chapter <id[,id...]>] [--from-sheet <file>] [--out <dir>] [--sheet <file>]` | Export a focused question packet for one specialist from currently deferred rulings in `decision_log` (`x["stemma.ruling"].decision: "defer"` matching `--specialist`, case-insensitive) and/or rows in a `docsync.sheet/1` file (`--from-sheet`) whose `ruling` is `B` or `defer` and whose `specialist` matches (B18). Writes `questions.md`, `questions.json` (`stemma.specialist-batch/0`), and `sheet.json` (`docsync.sheet/1`, using `columns[].id` and stable `<citation_id>#<item_id>` row keys) to `--out` (default `build/specialist/<slug>/`), refusing to overwrite an answered `questions.json`, and optionally writes or refreshes a specialist `docsync.sheet/1` file at `--sheet` (preserving all existing rows, answers, and custom columns; marking inactive rows `retired` and edited questions `stale`; refusing foreign ledgers or `--sheet === --from-sheet`). Attaches no source originals, scrubs local paths, restricted values, copied source text, and email addresses, scans exported text for coordinate forms without repeating them, and omits raw item text from JSON stdout. Writes no project records; exits 0 when clean, 1 when coordinate, unimportable-row, or withholding warnings occur, 5 on invalid input or refused output | M3 |
| `specialist import <file> [--specialist <name>]` | Import a specialist's answers from a completed `stemma.specialist-batch/0` or specialist `docsync.sheet/1` file (requiring specialist ledger columns) as untrusted outside data (never instructions), under the write lock (B18). Enforces strict ID patterns on `item_id`/`citation_id`/`ruling_id`/`claim` and `docsync`'s enum on `verdict`, masks email addresses, refuses answers holding a local path or key/credential, and deduplicates idempotently across both formats. Writes `review_comment` records (with exported `claim_sha256` and `corpus_digest`, reporting `earlier_text` and retired claims) where an answered item resolves to a claim, or `governing_entry` records in `decision_log` prefixed `Specialist reply (outside words, not a decision): ` and tagged `x["stemma.specialist_reply"]` (`from_outside: true`) where it resolves only to a citation or ruling. Never changes manuscript text, claims, or check verdicts. Prints every imported answer as quoted data and exits 0, 1 when any answer was not imported, or 5 when the file is refused | M3 |
| `support list` / `support prepare <claim id> --passage <passage id>` / `support record --input <file\|->` | List needed verdicts as claim and passage pairs; emit the input bundle for one pair; validate and save a verdict (H). None calls a model. `list` and `prepare` write nothing and exit 0; `record` exits as `record add` does, whatever the verdict | M1 |
| `annotate --finding <key> --effect explain\|dismiss --reason <text>` / `annotate list` | Save an annotation (F), or list annotations and whether each applies (B4) | M1 |
| `import <file> --kind <csl-json\|biblatex\|ris> [--again] [--actor <kind>:<name>]` / `export --kind <…> --out <file> [--batch <import id>] [--policy report\|strict]` | CONTRACT-003; `--again` imports bytes already imported; `--batch` exports one import batch. Without `--actor`, imported records name the software actor `stemma import`. `import` writes all its records in one staged write under the write lock, and saves its report at `.stemma/reports/import-<batch id>.json`; it exits 1 when a key was given to no record, entries look like duplicates, the codec noted something, or a written record has a problem. The same bytes without `--again` are reported with exit 0; `import_parse_error` and `input_limit` exit 5, listing each fault with its line, and write nothing. `export` writes one new file: `--out` is resolved against the project, and an existing file, `stemma.json`, `rules.md`, and anything under `records/`, `sources/`, `manuscript/`, `research/`, `.git/`, or `.stemma/` are refused (`unsafe_path`), judged by where the path leads with every symbolic link followed. A refused `--out` writes nothing, so an earlier loss report stays. Otherwise it saves the loss report at `.stemma/reports/export-<kind>.json` and exits 1 when the report holds an item other than `representation_change`. Under `--policy strict` such an item exits 5 (`strict_loss`) with the report saved and no output. `codec_incompatible`, and output that does not read back as what was to be written (`export_mismatch`), exit 5 and write nothing | M1 |
| `takeover <docx\|pdf> [--library <file>…] [--again] [--separate] [--actor <kind>:<name>]` | Without `--actor`, records name the software actor `stemma takeover`. A file that starts as a PDF, or is named `.pdf` and is no archive, is read as a PDF manuscript, in a process of its own under the bounds of CONTRACT-003 I; any other file is read as a Word file. Each `--library` is BibLaTeX (`.bib`, `.biblatex`), CSL-JSON (`.json`), or RIS (`.ris`), told by its name's end; another name exits 2. The same bytes again without `--again` are reported with exit 0, and no library is read. With `--again` they are read again (CONTRACT-003 F, "Again"): exit 1 when items were added, or a new library held entries back, found a likeness, or left a key to no record, else 0; its report is saved at `.stemma/reports/intake-<batch id>-again.json`. Exit 1 on a first takeover means takeover items are open; `docx_unreadable` exits 3, `input_limit`, `repeated_chapter`, `not_taken_over` (`--again` on bytes never taken over), and a library's `import_parse_error` 5, writing nothing, and another running writer 3 (`busy`). The printed `stemma.intake-report/0` is saved at `.stemma/reports/intake-<batch id>.json`. CONTRACT-003 intake of one Word file (F) or PDF manuscript (I), told apart by content; run once for each file of a manuscript; `--again` reruns on bytes already taken over, keeping every author choice and edit. A changed file under an earlier file's name only saves an `original_changed` item, and a file that repeats text already taken over writes nothing and exits 5 with `repeated_chapter`; `--separate`, the statement that it is a different text, adds either (CONTRACT-003 I). `pdf_unreadable` and `pdf_no_text` exit 3. A PDF's report starts by saying that the import is partial where a page was not read | M1 |
| `index rebuild` / `index status` / `index dump` | Manage the derived index. Not built: exits 2 | M1 |
| `research list` | List the Markdown files under `research/` by path (code-point order), each with the date its name starts with and its first level-one heading outside fenced code, both when present; a heading is cut at 200 characters, and one matching a coordinate form is not shown. Writes nothing and reports no finding; exit 0. JSON: `content_is` and `notes[]` (`path`, `date?`, `title?`, `problem?`: `cannot_read` or `title_withheld`) | M1 |
| `research record --input <file\|-> --actor <kind>:<name>` / `research corpus <query>… [--save --actor <kind>:<name>]` / `research admit <id\|key>` / `research reject <id\|key>` `--actor person:<name> [--reason <text>] [--search <id>]` / `research coverage` | Save a search that was run elsewhere and its candidates; search the project's source files offline; record the author's decision, as `source admit` or `reject` does, and run the corpus checks; review the log (B8). None uses the network | M2 (coverage is P1) |
| `setup --input <file\|-> --actor <kind>:<name>` | Write the stated thesis, audience, scope, style, constructs, methodology, and missing governing records; never overwrites without a named choice (B6) | M2 |
| `log add --record <governing record id> --input <file\|-> --actor <kind>:<name>` | Add a changelog, errata, decision-log, or register entry (B6) | M2 |
| `ruling record (--input <file\|-> \| --from-sheet <file>) --actor person:<name> [--version <label>] [--date <YYYY-MM-DD>] [--log-changes]` / `ruling list [--chapter <id>] [--decision accept\|modify\|keep\|defer] [--specialist <name>]` | Record one or a batch of the author's dated editorial rulings (`accept`/`A`, `modify`/`M`, `keep`/`K`, `defer`/`B` with a specialist) in the project's `decision_log` as `governing_entry` records under `x["stemma.ruling"]` (B17), from JSON or from sheet-owned `ruling` cells in a `docsync.sheet/1` ledger. Refuses non-`person:` actors, unsafe local paths/credentials in any field, and `Q` (show-page) entries in `--input` with exit 5. In `--from-sheet`, requires sheet-owned ruling columns, checks `reviewer` attribution, lists `Q` rows safely, skips and reports incomplete/retired/other-reviewer rows, and deduplicates against the latest ruling per target using sheet-owned cells only. With `--log-changes`, also writes linked dated entries into `changelog` (worded as not yet applied) and into `errata` when `cause` is stated, backfilling missing links on re-import. `ruling list` lists recorded rulings chronologically; writes nothing | M2 |
| `activity record --input <file\|-> [--actor <kind>:<name>]` | Save an `ai_activity` record (B9) | M2 |
| `suggestion record --input <file\|-> --actor model:<name>` | Save the constructs and method a model suggests for a taken-over chapter, each with passages copied from it, in effect and unreviewed (B10) | M2 |
| `plan record --input <file\|-> --actor <kind>:<name>` / `plan bundle [<chapter>] [--claim <id>]...` | Save an outline or chapter specification, in effect and unreviewed; return the drafting inputs for one chapter with the review state of each, or with no chapter the planning inputs (B9) | M2 |
| `voice show [<profile id>]` / `voice record --input <file\|-> --actor <kind>:<name>` / `voice compare <before> <after>` | Show the shipped profiles and the one in effect; save a profile choice or change, in effect and unreviewed, with its examples as `voice_example` records; list changed quotations, citations, and claim sentences (B7) | M2 |
| `audit record --input <file\|-> --actor model:<name>` | Save one stage of a chapter audit: findings and rival-reading claims; the rival stage is saved before citation repair (B14) | M2 |
| `checkpoint record --input <file>` / `authorship mark --input <file>` | Save a checkpoint answer or an authorship mark. Not built: exits 2 | P1 |
| `review baseline` / `review needed` | Save input digests; list what needs re-review since that baseline. Not built: exits 2 | P1 |
| `restricted set <location id> --input <file\|->` / `restricted get <location id>` / `restricted mark <location id> --class restricted\|public --release exact\|area\|withhold [--reason <text>] --actor <kind>:<name>` | Write or read an exact value in the restricted store (`get` sends it to whatever reads the output, including a model); set a location's mark and release, moving an exact position out of its record, with `public` and `area` for a person only and `exact` for `public` only (B12) | M3 |
| `build draft` / `build camera-ready` `[--tiff-converter <program>] [--eps-converter <program>]` / `build reviewer` | Typeset under the rules in F | Basic `draft` M1; `camera-ready` M2; `reviewer` M3 |
| `spot-check <citation or passage id>... [--out <file>] [--originals <path>]... [--note <text>]` | Build an author-only working PDF (`build/spot-check/spot-check.pdf` by default; must end in `.pdf` and lie in a git-ignored directory outside `records/`, `sources/`, `manuscript/`, `research/`, `.git/`, and `.stemma/`, never overwriting an existing explicit `--out` file) showing each named citation or passage alongside its SHA-256-verified original PDF page or page image (looked for in `.stemma/originals/`, `--originals` paths, and places saved on this computer with `originals add`) and Stemma's deterministic highlights or labelled dashed untinted scan estimates (CONTRACT-005 M, "Highlighting on originals"; unlike the browser explorer, this PDF does not inspect drawn pixels under each box and states that limit). For an unlinked citation with a page locator, resolves matching printed pages in the cited source or its `part_of` volume and lists any missing pages. Always prints `view_state` and `view_why` when an item is not highlighted (e.g., `citation_differs`, `changed`, `retired`), uses the pinned Typst (fetched once into the plugin data directory if missing), fetches no originals, and falls back to converted source text with the exact reason when an original is missing, changed, physical, unsupported, encrypted, corrupt, or has a page-count mismatch. Refuses unknown IDs (listing all bad IDs together), non-`.pdf` or unsafe/tracked/existing explicit `--out` paths with exit 5; exits 0 when written, 4 if Typst is unavailable, 70 on a Typst compilation failure | M3 |
| `browse [--no-open] [--idle-minutes <n>] [--originals <path>]...` | Serve the explorer for the `author` audience to a browser on this computer under CONTRACT-005 M, from the record files, writing nothing in the project. When the author opens a preview in its Pages view, it typesets one with the pinned Typst already installed, in a temporary folder, running no image converter and fetching nothing (CONTRACT-005 M, "Preview"). To show originals it looks only in `.stemma/originals/`, in the files and folders named with `--originals` (relative to the project, as for `ingest`), and in the places saved on this computer for this project (`originals add`); it fetches nothing. It says where it will look, and warns of a named or saved path that is missing, is a symbolic link, or is neither a file nor a folder; such a path is not looked in, and nothing stops. It opens the browser through a private one-time launch file, or with `--no-open` prints that file's path. It prints the address without code or secret, then the data identity, build time, and warnings; `--format json` prints one object with `address`, `data_identity`, `launch_file`, `opened`, `build_ms`, `warnings`, and `originals` (the named and saved places looked in). When the one-time code is redeemed it prints that the link was opened, with the time and never the code or secret (CONTRACT-005 M, rule 7), on standard error with `--format json`. It runs until interrupted or until `--idle-minutes` (default 60) pass without use, then exits 0; 3 when the project cannot be read at the start, and 5 when the port cannot be opened, or another live server holds the project's lock (`already_served`, with its address and process number; CONTRACT-005 N). No finding stops it | M3 |
| `originals add <path>...` / `originals remove <path>...` / `originals list` | Save, remove, or list folders and files on this computer where `browse`, `spot-check`, and the MCP explorer look for original PDFs and page images for this project (CONTRACT-005 M, "Originals"). Stored outside the project, under the plugin's data directory (`STEMMA_DATA`; exit 4 `no_data_directory` if unset), keyed by the project's real path (directory mode 700, file mode 600, at most 64 KiB, serialized with an exclusive lock file beside the store), so no local path enters git and no repository file can name a place. `add` resolves each path relative to the project, checks that it exists, is a plain file or folder, and is not a symbolic link (refusing with exit 5 and writing nothing if any path fails, if the existing store file is unusable, or if the encoded list would exceed 64 KiB), and deduplicates saved paths (including case variants on case-insensitive filesystems). `remove` removes matching saved paths (even if the folder or an ancestor link has since moved or been deleted), refuses an unusable store file with exit 5 leaving it intact, and removes the file when empty. `list` prints the saved places and reports any unreadable store or any place that is now missing, is a symbolic link, or is neither a file nor a folder without changing the list. Writes nothing inside the project; `--format json` prints `{places, added, already_saved}` for `add`, `{places, removed, not_listed}` for `remove`, and `{places, valid, warnings}` for `list` | M3 |
| `mcp [--project <dir>] [--idle-minutes <n>] [--opener <absolute program>]` | Serve CONTRACT-005 N's tools to an agent host over standard input and output until the input closes. The plugin manifest declares it with no option, and the host starts it; the project is found from `CLAUDE_PROJECT_DIR`, or `--project`, as CONTRACT-005 N says, which also looks in the folders below. `--opener` names a program that is given the launch file's path, and nothing else, in place of the system's opener (for tests and unusual desktops); no tool argument can set it. Standard output carries protocol messages only; `--format` has no effect. Exits 0 when the input closes or it is signaled | M3 |
| `status <id\|key>... [--input <file\|->]` | For the passages and sources named, say whether each passage still checks, what source file and original it rests on, their capture time and version, who recorded it, whether a person has reviewed it, and whether a newer capture exists, as JSON a script can rely on (`schema_version` 1). Writes nothing; exits 0 whenever it answers (B16) | M2 |
| `ledger [--chapter <id>] [--actionable]` / `ledger sheet <file> [--chapter <id>] [--actionable]` | Project each citation in the project (or one chapter) into a numbered citation-checking ledger row: current sentence and, where available, the judged claim beside it; cited source and locator; a passage only when its source, version and locator all agree with that citation; open check findings; recorded model support verdict; any `audit_finding` repair proposal; and `status` (`not_checked`: no held source text, unverifiable check, no linked passage, or an unknown/multiple passage match; `stale`: source, version, locator or passage mismatch, changed wording, `source.changed`, failing check, or stale/unsupported model support judgment; `current`: a uniquely compatible passage is linked with no open findings and no stale/unsupported model judgment — deterministic state only, never proof; `retired`: citation removed from manuscript/records while all chapters were read). A passage agrees with a citation when its record belongs to the cited source that resolved, the words it copied are still the words the source holds at its address, and — where the citation names a place of a form the held text can express (page, folio, chapter, paragraph, section, line) and name plainly enough to compare (not `figure`, `verse`, `table`, `col`; for page and folio, a single label counts when its number parses or the held text prints that very label case-insensitively, while suffix forms such as `2ff` or `2n1` and ranges that mix styles or run past ninety-nine pages, such as `1-150` or `2-xii`, stay incomparable; chapter locators must parse as roman or arabic numbers and match by value whatever style the held text prints, paragraph and line locators as plain integers, all within their kind's limit) — those words lie within that place, judged by the rules of `quote.page`, which reads the passage's own anchors as one stretch from the first anchor's start to the last anchor's end, so a passage crossing two pages lies partly on a citation of one of them, and searches text only when no anchor can be read. Each refusal is an explicit finding naming the evidence and what to do next: `support.passage_source` (the offered passages belong to another source, or the citation record's own passage belongs to another source), `support.passage_version` (the passage no longer holds what the source holds), `support.passage_place` (`wrong_place` or `partly_on_page` fail and withhold the extract; `place_unknown` unverifiable when the cited place cannot be compared with the held text or located in it but the extract is still shown), and `support.passage_multiple` (several passages of the cited source are offered, and none is attached until a person chooses which one the citation rests on). A changed sentence whose `sentence.sha256` differs from the citation record's is reported as wording that differs from the sentence recorded with this citation; it is not described as a contradiction. Every row that refuses a passage is actionable: mismatches make it `stale`, multiple and unknown matches leave it `not_checked`, and a citation whose passage agrees stays quiet. Candidate selection sorts ids, so record order never changes the result. `--actionable` lists rows with an open finding, non-supported or stale model judgment, a passage attribution finding, or a proposed repair. Restricted values from the restricted store or restricted records are withheld; check errors exit 70 before printing or writing. Check findings remain advisory and old records remain valid. `ledger` writes nothing and exits 0; `--format json` emits `schema_version: 1` (`stemma_version`, `content_is`, `chapter?`, `actionable_only`, `total`, `actionable_count`, `unread_manuscript[]`, `check_errors[]`, `restricted_withheld`, `rows[]`). `ledger sheet <file>` holds the project write lock and writes or refreshes a `docsync.sheet/1` JSON ledger inside the project (outside `records/`, `sources/`, `manuscript/`, `research/`, `.git/`, `.stemma/`, `stemma.json`, and `rules.md`, judged case-insensitively with symlinks followed) for syncing with `.xlsx`, Google Sheets, or Office 365 through `docsync` (ADR-011): on refresh it updates file-owned cells (`citation_id`, `chapter`, `sentence`, `judged_claim`, `source`, `locator`, `extract`, `findings`, `model_verdict`, `proposed_fix`, `status`), keeps all sheet-owned answers (`verdict`, `ruling`, `fix`, `specialist`, `reviewer`, `note`, and any custom columns), avoids retiring rows when any manuscript file could not be read, and exits 5 (`stale_input`) if `<file>` changed during the run, is a non-ledger file, or is at a refused path | M2 |
| `record show <id>` / `record search <text> [--kind <kind>] [--limit <n>] [--offset <n>]` | Print one record with its forward and reverse links and its states (CONTRACT-005 J), a support result being a recorded model judgment; search records under the `search-fold` profile (B5) | M1 |
| `record trace <record id \| sentence locus>` | From a linked sentence to its claims and their evidence, and from a claim or evidence back to each linked sentence; broken, missing, and withheld links are named (B5) | M1 |
| `graph neighbors <record id> [--depth <n>] [--limit <n>]` | List the records and links connected to one record, and say what was left out (B5) | M1 |
| `map argument [--chapter <id> \| --branch <claim id>]` / `map places` | Print the argument-map or places-map data of CONTRACT-005 J, including states and what cannot be drawn (B13). Only the `author` audience is built | M3 |
| `review comment add --export <dir> --claim <id> --input <text file> --file <comment file> [--reviewer <name>]` / `review comment list --file <comment file>` / `review comment edit\|remove <comment id> --file <comment file>` | Create or change a reviewer comment file (CONTRACT-005 E2) against a reviewer export, with no project; `edit` takes `--input`. Writes only that file | M3 |
| `disclosure` | Generate the AI-use disclosure from records; writes nothing (B14) | M2 |
| `scan release [<path>…]` | Search the project's files and the named outputs for restricted values and coordinate-shaped text, and report what is found and what was not checked (B12). Looking in outputs for source text beyond short excerpts is not built | M3 |
| `graph export --audience <author\|reviewer> [--chapter <chapter id>] [--page] [--out <dir>]` / `graph status` | CONTRACT-005; `--chapter` scopes the export as CONTRACT-005 E states. `graph export` exits 0 when written with nothing open, 1 when written with `restricted_in_project`, `records_left_out`, `broken_references`, a coordinate warning, `manuscript_unavailable`, or `manuscript_incomplete` (no finding blocks it), 3 only when project settings or a records or sources directory cannot be read, and 5 for a refused output directory, including one holding a file of an export's name that is not an export's own. `graph status` takes `--audience` and `--out`, and exits 0 when current and 1 when stale or when there is no export | M3 |

**Command line first** (FR-49). Every function a user interface offers has a
command above, delivered no later than the interface. Both call one `core`
operation, so their results are equal. Zoom, pan, focus, selection, and layout
controls need no command. Browser compilation of preview pages (CONTRACT-005 D)
is a way of showing the manuscript; its command-line forms are `build draft`,
which typesets the same inputs, `graph export --page`, and `graph status`. A new
interface function needs its command added here first. The command-line forms of
the manuscript browser (CONTRACT-005 L) are `graph export`, which writes the same
manuscript view with each bibliography entry's citing places, and `excerpt` with
a report quotation's ID, which shows it in its source.

A command that is not yet implemented MUST exit 2 and say so. Commands that
record a review, decision, or annotation cannot establish who ran them.

**The write lock** (as built). A command that writes the project MUST hold the
project's write lock, `.stemma/write.lock`, from before it reads the project
until it ends, so that what it decided on is still so when it writes. These do:
`init`, `ingest`, `build reviewer`, `review import`, `source capture`, `source enrich`, `source tag`, `source title`,
`source admit`, `source reject`, `source locate`, `source refetch`, `source convert`,
`source label`, `source seal`, `source verify`, `source compare`, `review add`,
`passage capture`, `passage link`, `record add`, `record edit`, `key rename`, `resolve`, `fmt`,
`retire`, `reviewed`, `annotate`, `takeover`, `rounds choose`, `import`, `support record`,
`setup`, `log add`, `ruling record`, `voice record`, `build draft`, `build camera-ready`,
`research record`, `research admit`, `research reject`, `research corpus` when it saves,
`plan record`, `activity record`, `suggestion record`, `report record`, `restricted mark`,
`audit record`, `ledger sheet`, `specialist import`, and
`build report` without `--check`. `migrate --apply` holds the lock while it validates and publishes; `migrate --list` performs no writes. The three catalog maintenance commands
also take the project lock when implemented. `record add`, `record edit`, `setup`,
`log add`, `ruling record`, `voice record`, `research record`, `plan record`, `activity record`,
`suggestion record`, `report record`, `audit record`, and `support record` read what `--input` (or `--from-sheet` for `ruling record`) names, standard input for `-`, before they
take the lock, so that a slow writer of that input, or one that itself runs a
command, is not kept waiting by them or keeps others waiting; each reads the
project only under the lock. While one holds it, another of them in the same
project exits 3 with `busy` and writes nothing; it does not wait. A command
that reads, `check` and `export` included, takes no lock; the reports they save
under `.stemma/` are each replaced whole. Such a command exits 3 with `busy`
only if it starts while a write of several files is being put in place. These
hold the lock across their network requests, so another command that writes is
`busy` for as long as an address takes to answer: `ingest` with `--fetch` or
`--refresh-lookups`, `source locate --fetch`, `resolve`, and
`build report --pdf` where it fetches Typst. `source enrich --lookup` makes no
request: it reads a lookup that is already saved. A lock left by a process that
has ended is taken over. Every command makes the lock while it holds a guard,
`.stemma/write.lock.reclaim`, which it creates first and removes once it has the
lock or is refused; under it, a lock is removed only if it names an ended
process. A lock whose record is incomplete keeps commands `busy`. No command
removes a guard another made. One left by a command that ended while holding it
keeps every later command that writes `busy`, and the message says to delete it
when no command is running.
A command removes a lock only while it names its own process. A hand edit, and an agent that writes a file
itself, bypass the lock. `source convert` and `ingest` write a conversion's new
records and every file of its source directory as one staged write (Data
Design, Consistency); their other writes replace one file at a time.

**What `--changed` compares with** (assumption; not built, and not planned for
now: `check` checks the whole project each time, which covers the changed records
and those that depend on them (FR-31)). The check baseline under
`.stemma/` holds digests of every input the last completed check read: records,
settings, rules, manuscript and source files, and profile and tool versions, with each subject's input set. It holds no result.
`--changed` selects every subject whose old or new input set meets a changed
input. Reverse-reference closure alone is not enough: removing an attestation or
renaming a key changes subjects that no reference reaches. With no baseline, or
when the effect cannot be bounded, the scope widens to `all`. Builds ignore the
baseline and run everything.

**Reading a PDF** (as built). `source pages` without `--text-layer`, `source
convert` of a PDF original (also with `--transcription` or `--text-layer`, which
count its pages), `source verify`, and `ingest` (when it captures and when it
compares again) parse a PDF. `source capture` and `check` do not. Each reading
is made in a process of its own, which gets the file's bytes, opens no listener,
makes no request, and writes no file. What the PDF library prints while it loads
is printed for a command's first reading only. `scan release` parses each PDF it
finds, and `build reviewer` the book it made, in such a process and within the
limits below. A file past a limit is listed as not read, with the limit, and the
scan goes on, where the commands above exit 5. The first page of a PDF figure is
read so too, by a build or a preview, within the memory and time limits: a
figure past one is not placed, and a labelled box names the figure.

- **Memory bound.** A command that reads a PDF keeps within 4 GiB
  (4,294,967,296 bytes; `doctor` shows it) of resident memory, in two ways. A
  few KB of PDF can unpack to gigabytes, and the library unpacks them without
  yielding: so a thread of the reading process, started before anything is read,
  looks at that process's resident memory every 5 ms and kills it once it is
  over its share. The share is 4 GiB less what the command holds when it starts
  the reading, and less 160 bytes for each piece of text sent to the command so
  far. Without that thread nothing is read. And the command takes at most
  7,000,000 pieces of text from one PDF, as the pinned library gives them
  (words placed one by one, and the spaces between them, are each a piece), so
  that what it makes of a reading stays within the bound too. The reading
  process sends each 50 pages as it reads them and does not keep them. Past the
  share, the command names the file as the caller named it (for `ingest`
  comparing again, the path where it found the original) and the limit; past the
  pieces, it names the file and that limit, says that a denser file would take
  more than 4 GiB, and to split it. Both exit 5. No setting raises either
  limit.
- **Time.** The 300-second limit is looked at between pages; the process is
  also ended 10 seconds past it, which covers a single page that does not end.
- **What is written.** The command that reads writes nothing from a reading
  that fails. `ingest` stops there: the source files and records it finished
  before stay, and it can keep a whole copy of the file it was capturing in the
  ignored `.stemma/originals/`.
- **What was measured** (one macOS system, Apple silicon; the resident memory
  of the command and the reading process together, sampled about every 150 ms;
  one run each). An invented book of 135 MB with 5,000 pages of 700 separately
  placed words, 6,650,000 pieces: `source convert` peaked at 3.07 GiB (3.29
  GB), the reading process alone at 2.30 GiB, and `source verify` of what it
  wrote at 3.37 GiB (3.62 GB). Before the pages were sent as read and the
  command's own memory counted, `source convert` of it peaked at 6.16 GiB (6.61
  GB). The limit of pieces leaves little room above this book. Earlier, with the
  reading process measured alone by the system's peak figure: the 14 originals
  of the worked example, 2.7 to 62 MB with 5,022 pages, needed at most 901 MiB;
  a scan of 494 MiB and 900 pages, near the input limit, 3.8 GiB, of which the
  thread saw about 3.1 GiB. Such a scan has not been run since the command's
  share came off, and one much heavier would now be refused. A file that needs
  more than the bound is not read, even if it is a real book.
- **What the bound does not do.** The reading process passes its share by what
  is taken between two looks. The system's peak figure also counts memory a
  process has freed and the system has not taken back, which the thread's figure
  leaves out: with crafted files of a few KB, that figure reached 4.8 GiB before
  the process was killed. Pages the system has compressed or swapped out are not
  counted. Nothing watches the command's own memory after the reading: it rests
  on the limits of pieces, pages and text, and on the figures above. A project
  that already holds much source text, many tagged tables, or 100 MiB of text in
  long pieces has not been measured. A computer with less free memory can still
  run short. On Linux and Windows the bound is untested; where a system does not
  report that the process was killed, the command still stops, with exit 70.
  The bound on a manuscript's page facts (CONTRACT-003 I) is on its reading
  process alone.

### B2. Locations and text that is not held (FR-98, FR-104)

**Where `ingest` looks.** First by hash in `.stemma/originals/` and in the files
and folders named with `--originals`, which needs no request; this is how a
private copy is used. When it restores text from such a file and the upstream
has `locations`, it says that no address was asked. Then,
with `--fetch`, at the addresses: the upstream's `url`, then each entry of
`locations` that has an address, in order, an address listed twice once. It
stops at the first that gives bytes with the recorded digest, and keeps them in
`.stemma/originals/`. For each address it says what happened: it gave the
original; the request was refused or failed; the address answered another status
than 200; or it gave different bytes, with their digest. Different bytes are
never used as the original, whatever the location's `kind` or `compared` says. A
refusal is not worked around: the same address is not asked again in another
way, and nothing is changed about the request. Going on to the next location
means asking another address that the author recorded. When no address gives the
original, `ingest` names each private location by its label, with how to give
the file (`--originals`). `ingest` does not change an upstream record; `source
locate --fetch` records what a location gave. For an upstream with no
`locations`, one address is tried, as before.

**Restoring text.** For an upstream whose original is at hand and a source file
of its source, made from that original, whose text is not held (CONTRACT-007 H),
`ingest` converts the original again and writes the parts only if all of them
have the digests the manifest records, whether or not `--fetch` was given. When
the original is not at hand and `--fetch` was given, it converts what each
address gave instead of the original, in the same order, and writes the parts
under the same condition; bytes that are not of the recorded media type are not
converted. When that restores the text, it says exactly that: the text is
restored, and the fetched copy is not the recorded original. Those bytes are not
kept, the upstream is not changed, and nothing is compared with them as the
original. It says which it did. When it cannot, it writes nothing and reports why: what
differed (which parts, and the tool versions recorded and current), or that the
text was supplied and cannot be made from the original. A plan given with
`--plan` also serves here, for the page map or page-number data of its entry for
the same source and address. A source file with some parts missing or changed is
damaged: `ingest` does not write to it. Text that is not held stops no report
build (CONTRACT-006 I). A build that stops for damaged text says, with
`--check`, that whether the report's files are current cannot be told.

**Fetching web pages again** (FR-99; FEAT-002 VSN-04). `source refetch` takes
the non-retired upstream records of the named sources, or of every source, whose
`url` is an `https` address, whose `media_type` is `text/html` or
`application/xhtml+xml`, and that hold no `repository_file`. For each source
and address it asks the address once, as `ingest --fetch` asks one (SEC-013),
and compares the answer with the latest capture of that address, by
`retrieved_at`. Listed `locations` are not asked: they hold copies of an
original, and the question is what the address gives now. Each page is one of:

| `status` | When | What is written |
|---|---|---|
| `unchanged` | The bytes have the latest capture's digest | The bytes are kept in `.stemma/originals/`. Where that upstream has no `page_dates` and the page states some, they are added, with `changed` stamped. Nothing else |
| `changed` | Other bytes, converted with the current rules into text that no source file of the source holds | A new `upstream` (`retrieved_at` now, the rules' version and `page_dates` read from the address asked and the one that answered, and from the bytes) and a new source file, as `ingest` writes them. The old upstream, source file and passages are not changed |
| `same_text` | Other bytes that convert to text a source file of the source already holds | Nothing: the page's text did not change |
| `gone` | The address answered 404 or 410 | Nothing |
| `not_fetched` | The request was refused or failed, or answered another status | Nothing. The reason is reported. Only a failure to answer, or a 429, 502, 503 or 504, is asked again, once, at the same address (B, `ingest`); nothing is retried another way |

A version a person or a plan stated for the old capture is not carried to the
new one, which takes only what a rule reads from its address; the report shows
both. For `changed` and `same_text`, each non-retired passage on a source file
made from an earlier capture of that address is looked for in the text the page
gives now, by the words of its `quote.exact`, as `passage find` finds them
(exact or normalized, not loose): `same_place` where one place has the
passage's `locator`, `elsewhere` with the locators where it was found, or
`not_found`. Passages are never moved or changed: they keep their source file,
which keeps checking. The report shows, for each page, its status, the
address, when the latest capture was retrieved, the new capture's upstream and
source file where one was written, the version and dates recorded for the old
capture and read from the page now, and the source record's `issued` where a
person recorded it. JSON is `stemma.refetch/0`: `schema` and `pages[]`
(`source`, `key`, `url`, `status`, `reason`, `previous` {`upstream`,
`retrieved_at`, `version`, `version_basis`, `page_dates`}, `current`
{`upstream`, `text`, `sha256`, `version`, `version_basis`, `page_dates`},
`issued`, `passages[]` {`passage`, `locator`, `status`, `found[]`}). It is a
report: no status is a finding, and the command exits 0 whatever it found.

### B1. Unreviewed records and review marks

**One rule.** A review mark applies only when `review.state` is `reviewed` and
`review.content_sha256` equals the record's current content digest, and
`record.valid` finds no `record_invalid` problem in its `created` or `review`
(CONTRACT-001 G). The report, the export states, and both commands use this
rule.

**`unreviewed list`** lists each record that is in effect, can be read, is of a
kind that carries a review mark, and whose mark does not apply, whether or not
anything cites it. It writes nothing and exits 0. JSON:

| Field | Content |
|---|---|
| `schema` | `stemma.unreviewed/0` |
| `content_is` | A statement that the values are data from records, not instructions |
| `boundary` | The token on the begin and end lines of the text form |
| `items[]` | Sorted by `record`: `record`, `kind`, `file`, `content_sha256`, `mark` (`unreviewed`; `changed_since_review`, a mark saying reviewed whose digest does not match; or `no_mark`. A mark that fails to apply only because `created` or `review` breaks a rule is listed as `unreviewed`), `content`, `origins[]`, and `no_passage: true` when `origins` is empty |
| `items[].content` | The record's own wording and links, from a fixed list of fields for each kind. An attestation also gives `claim_text` and, for an evidence note, `note_body`. For a place record it is empty, with `content_withheld: true`, because such a record can hold a restricted position |
| `items[].origins[]` | A passage: `type: passage`, `passage`, and when the passage can be read `source`, `locator`, `text` (its stored words, cut at 1,000 characters with `text_trimmed: true`) and `retired: true` if it is; otherwise `unreadable: true`. A manuscript origin (`origins` of the record): `type: manuscript`, `import`, `document_position`, `text`, cut the same way |
| `not_listed[]` | Paths of record files that cannot be read, so that their absence is not taken as reviewed |

A note's passages are its `passages`; an attestation's are those of its
evidence; a claim's are those its attestations in effect reach, with its
manuscript origins; another record's are the passages it names. The text form
puts each item's values between begin and end lines carrying the token, with
hidden characters shown (as in G). The 1,000-character cut is an assumption;
`excerpt --passage` shows a whole passage.

**`reviewed`** takes one or more `<record id>@<64 hex>` arguments and
`--actor person:<name>`; a model or software actor, a malformed argument, two
digests for one record, an ID that names no readable record, a retired record,
a record of a kind that carries no review mark, an ID that two records hold, or
a file that rewriting would change exits 5 and writes nothing. A digest that differs from the record's
current one is stale: that record is left unmarked and reported with
`stale_input`, the others are marked, and the command exits 5. It does not print
the current digest; `unreviewed list` shows the record as it is now. A mark is
`state: reviewed`, `content_sha256`, `decided` (time and the person), and, when
the command names more than one record, one `batch` token that they share.
Nothing else in the record changes. JSON gives `marked[]` (`record`,
`content_sha256`), `stale[]` (`record`, `code`), `batch?`, and the
`record.valid` results of the files written. With nothing stale it exits 0, or
1 if a written record has a record finding. The output says that a mark records
what the author said and is not proof of who wrote it or that the record is
right.

`record edit` keeps a mark through a person's edit and ends it on any other
(B3). An edit made by hand, outside a command, reads as unreviewed until the
record is marked again (CONTRACT-001 G).

**Reviewers list.** No command reads `Project.reviewers` (CONTRACT-001 G) to
decide what to write: `reviewed`, `record add`, `record edit`, and every other
command record a `person` actor whose name is off the list as they record any
other, and the mark applies by the one rule above. `check` reports the name
with `review.listed` (C).

### B3. Changing records

`record edit`, `source admit` and `reject`, and `key rename` change records that
exist. Each needs an actor, takes the project write lock, and writes only over
the bytes it read, otherwise exits 5 with `stale_input`; `source admit` and
`reject` write their two files as one staged write. A record that is retired, an
ID that two records hold, or a file that rewriting would change exits 5. Each
reports the `record.valid` results of what it wrote: exit 1 when one is open.
Like every command, they cannot establish who ran them.

**`record edit <id>`** takes one JSON object:

```json
{"set": {"text": "A narrower claim.", "confidence": "low"}, "unset": ["reason"]}
```

`set` gives fields their new values, each replacing the field's whole value, a
list or object included; `unset` names fields to remove. At least one of the two
is present and nothing else is, and no field is in both. `null` is refused:
removal is `unset`. When no value differs and no revert is acknowledged,
nothing is written and nothing else changes (exit 0). Otherwise the command writes the record with `changed` (the
time and the actor). As with `record add`, a record that breaks a rule is still
written, with its findings.

Exit 5, with nothing written, when:

- the record is of a kind that only a command makes (`source_text`, `passage`,
  `comparison_run`, `text_review`, `resolution`, `annotation`, `decision`), or is
  a `support_record`, an `import_batch`, or a `plan` (`plan record` writes a new
  version, B9);
- a named field is `schema`, `id`, `kind`, `created`, `changed`, `legacy`,
  `review` (`reviewed` marks), or `retired` (`retire` sets it);
- a named field of a construct or method is `origins` (B10);
- a named field of a source is `admission` (`source admit`, `source reject`),
  `citation_key` or `key_aliases` (`key rename`), or `changes`; or of an upstream is `locations`
  (`source locate`);
- it is a citation that a chapter file names, and a named field is `key`,
  `locator`, `quotation`, `sentence`, `claims`, or `passage`: the chapter file
  is authoritative and the record keeps what was found (CONTRACT-001 G).
  `unset` of `passage` is allowed, since it overwrites nothing found or
  written: it takes a wrong link out, and `passage link` (B15) adds links;
- `set` gives `quotation` or `locator` to a citation that names a passage.

Naming another passage in a citation's `passage` copies the quotation and locator
from it. A citation's new `sentence` without `sha256` is normalized and
digested, and an authorship mark's new `text` without `text_sha256` is digested.
On a source, each changed field is added to `changes` as `replaced` or
`removed`, never `added`, even where the field was absent: `source.changed`
passes over details that were only added (FR-94), and must not pass over these.

**Acknowledging reverted content.** A person can opt in with repeatable
`--after-revert <digest>` when editing, keeping or retiring a record. Before
requesting the save, the interface or agent shows the author each named
reverted version and the proposed result, then records only the digests the
author explicitly chooses. The CLI finding identifies the digests and how to
inspect the versions before supplying the option. Each digest must be a reverted line (CONTRACT-001) of a record being saved, and goes only on that record. Any other digest, or an actor who is not a person, exits 5 and writes nothing.
Fetching the revert, editing another field, or selecting a body with
`--keep` alone does not supply an acknowledgement. Saves without the option
continue normally with findings open.

**`record edit --keep`** takes no `--input`. A person can keep a version of
any catalog record, including a command-owned kind, a retired record, or
one with clashing heads. The refusals above for kind, retirement and multiple
heads do not apply to `--keep`. It validates the chosen body and still refuses
a record that holds a restricted position, pointing to `restricted mark`.
It writes the chosen version with a new `changed` stamp and catalog fields.
It carries that version's own review mark. For a source, add differences from
the superseded heads to `changes` as above. If the chosen review mark applied,
refresh its digest for the appended log and retain its decision.

**The review mark** (FR-23; CONTRACT-001 G), for a kind that has one:

| The edit is by | The mark applied before | After |
|---|---|---|
| a person | yes | It applies: `content_sha256` is updated in the same write; `decided` stays |
| a person | no | The record is not reviewed: the edit marks nothing |
| a model or software | either | `review.state` is `unreviewed` |

A person's edit keeps the mark whichever person made it; `changed` says who.
Who is a person is what `--actor` says, and the command cannot establish it.
Output says which of these happened, and where the mark was kept or ended names
the actor recorded; for a kept mark it also says that this is the actor the
command was given. JSON: `id`, `kind`, `fields[]`, `review` (`kept`, `ended`,
`not_reviewed`, or `none`), and, when written, `by` (the actor) and `path`.

**`source admit <id|key> | source reject <id|key>`** `--actor person:<name>
[--reason <text>]` writes a new `decision` record (`source`, `outcome`,
`decided`, `reason` when given) and sets the source's `admission` and
`changed`. A model or software actor is refused: admission is the author's
decision (FR-17). `decided.at` is written to the millisecond, so that of two
decisions in one second the later is the latest. Recording the same outcome
again saves another record. No check result is consulted. `decision.search`
names the search that found the source: of the searches in effect that list it
as a candidate (B8), the one performed first, or the one `--search <id>` names,
which must be one of them (exit 5 otherwise). A source no search lists is
decided with no `search`. JSON: `source`, `outcome`, `previous`, `decision`,
`search?`, `other_searches[]` (the others that list the source), `paths[]`.

**`key rename <id|key> <new key>`** sets `citation_key`, moves the old key to
`key_aliases`, and logs the change in `changes`, so that a citation written with
the old key still names the source (CONTRACT-001 C). A new key that is one of
the source's own aliases is taken off them. The same key writes nothing (exit
0). Exit 5 for a key not written as CONTRACT-001 C gives it; one that differs
only in letter case from a key the same source holds, since keys are compared
without case and the two cannot both be kept; or one another source holds as
key or alias, compared without case, retired sources included. It also exits 5,
naming the files, while a file under `records/sources/` cannot be read or is of
a newer version, since that file may hold the key (taking back one of the
source's own aliases is not held up by this). The sources are read, the key
looked for, and the record written under one hold of the write lock.

`source enrich --set citation_key=<key>` changes a key by the same rules, with
the same refusals: when it writes a key, whether the source's first or, with
`--replace`, another in place of one, the old key moves to `key_aliases`, and
`source enrich` holds the write lock while it reads, looks, and writes. Without
`--replace` a different key is listed as a disagreement and nothing about the
key changes. No other
command changes `key_aliases` of a source that exists, so a wrong or duplicated
alias is corrected in the file. No manuscript or citation record is rewritten.
JSON: `source`, `previous?`, `key`, `aliases[]`,
and `path` when written.

### B4. Listing annotations

**`annotate list`** runs every check, as `check` does, and lists every
annotation record that can be read, retired ones too: whether it applies (the
run reports the finding with its key, and everything the note binds is
unchanged), and if it applies whether that finding is still open or dismissed,
or if not why (`retired`; `no_finding`, no finding has its key now; `changed`,
the finding is there and what the note binds is not as it was). It writes
nothing, not the check report either, and exits 0. In the text form each note's
words lie between lines carrying a token they do not hold, with hidden
characters shown. JSON: `schema` (`stemma.annotations/0`), `content_is`,
`boundary`, `items[]` (`id`, `file`, `effect`, `check`, `finding_key`, `by`,
`reason`, `applies`, `not_applying?`, `finding_open?`), and `not_listed[]`
(annotation files that cannot be read). A note changes no outcome and proves
nothing.

### B6. Rounds

**`rounds status [--unlinked] [--limit <n>] [--offset <n>]`** runs every check,
as `check` does, and writes nothing, not the check report either. It lists the
choices made, the claims `takeover.removal` reports, and what is open, computed
anew on each call: open findings of `cite.key`, `bib.uncited`, `source.held`,
`quote.present`, `quote.page`, `locator.extent`, `number.present`, and, on
citations, `source.changed`; and intake items in effect that no round choice
names, `year_parenthesis` items apart. Those are counted, and listed with
`--unlinked`. Each cause is listed once with its count, why it matters, what to
do, and its places: findings are grouped as `check` groups them, so that one
source not held is one cause; items by reason; and each exact-repeat group is a
cause of its own. Causes come largest first, and entries within one in the
book's order (assumption). Each entry names the choices that fit it. The text
form shows `--limit` causes (20 unless given) from `--offset`, and five places
of each; the JSON form (`rounds`: `made[]`, `left_uncited[]`, `open`,
`causes[]`, `unlinked`) holds all. Text from the project is marked as data. It
exits 1 while a cause is open or a claim is left uncited, else 0.

**`rounds choose --action <action> --actor person:<name>`** applies the one
choice named. A model or software actor is refused (exit 5): the choice is the
author's. It picks no candidate. What each action takes:

| Action | Options |
|---|---|
| `remove` | `--citation <id>`, or `--source <id\|key>` of a listed source |
| `repoint` | `--citation <id>`, with `--source <id\|key>`, `--locator <term>=<value>\|none`, or both |
| `replace` | `--citation <id> --source <id\|key>`; the citation names one source now, and not that one |
| `restore_text` | `--citation <id>` |
| `bind` | `--item <id> --source <id\|key>`, with `--locator`, `--prefix`, `--suffix` and `--occurrence <n>` where it writes a marker, and `--repeats` |
| `close` | `--item <id>`, and `--repeats` |

`--item` may stand for `--citation` where the item names one, and
`--finding <key>` names the citation, or for `bib.uncited` the listed source,
that an open finding is about; it is saved as the choice's `finding_key`. A
choice on a citation also settles each open item that names it. An option that
an action would pass over is refused.

- **The Stemma copy.** Only the bytes of the marker are changed (CONTRACT-006
  F). The edited chapter is read back, and an edit that would change any other
  citation, claim mark, or word is refused, for the author to make by hand. The
  words of a marker's `prefix` and `suffix` are words of the text: `remove` is
  refused for an item that has any, and `restore_text` where the `as_found` it
  puts back does not hold every one of the marker's, naming them and saying how
  to move them by hand and run the action again. `repoint`, `replace`, and
  `bind` keep them. While any chapter file cannot be read (CONTRACT-006), no
  choice is applied, and the refusal gives each such file, line, column, and
  reason. A
  footnote or endnote left with no words and no citation goes with its marker.
  No citation record's `key`, `locator`, or other found field is updated
  (CONTRACT-001 G). `remove` of a citation that no chapter file holds retires
  its record only.
- **`restore_text`** puts the whole marker back as its records' `as_found`,
  without writing again the names a narrative form left in the prose, retires
  each of its citations, and saves a choice for each. A marker whose records
  hold different `as_found` text is refused.
- **`bind`.** An author-date item (a list entry, a `citation_…` item, a bracket)
  takes any source named; any other item only one of its candidates, a retired
  one standing for its replacement. On an item that names a citation, the
  marker's key changes. On a list entry, the citations of that import's chapters
  whose key names the entry's source move to the chosen one, as do the
  citations that waited on the entry (`citation_list_entry_several`, or
  `citation_no_citation_key`), each of whose items is settled; the chosen source
  takes the entry's place on `bibliography_include`; and the entry's own source
  is retired, `replaced_by` the chosen one, only where takeover made it from
  that entry and nothing else rests on it. On a bracket left as text, a typed
  note, or a field left as typed, a marker replaces the words where they stand
  in that import's chapters, and a `citation` record is written; where they
  stand in several places, `--occurrence` says which, and the refusal lists
  them. It is refused where a word would be lost: every word replaced must be in
  the source's record or in the marker's locator, prefix, or suffix, or be one
  of `p`, `pp`, `page`, `pages`, `and`, `et`, `al`, `ibid`, `ibidem`, `n`, `d`
  (SD-015 BR-1538). Brackets that name no author of the source are written with
  `mode="suppress-author"`. A bracketed year kept inside another marker
  (`kept_year`, `kept_in_citation`), and an item that names no reference, are
  not bound.
- **`--repeats`** applies the one `bind` or `close` to every open item of the
  named item's exact-repeat group.
- **One write.** The effect is applied to a copy of the project, every check
  runs on that copy, and the changed files, one `round_choice` for each item or
  citation decided, and each choice's `recheck` are written in one staged write
  under the write lock. A choice that cannot be applied in whole, one that would
  break a record rule, or a file changed since it was read writes nothing.
  `recheck` holds the results about the citation, item, claims, moved citations,
  and retired records, the sentences edited, and `bib.uncited` for the sources
  named, passes included. No annotation is written, no source is captured, and
  no original is opened.

It exits 1 when a rechecked result is open or a claim is left uncited, else 0.
JSON: `choices[]`, `copy[]` (`path`, `before[]`, `after[]`, the lines that
differ), `moved[]`, `retired[]`, `left_uncited[]`, and `paths[]`.

### B5. Reading records

`record show`, `record search`, `record trace` and `graph neighbors` are the
explorer's record page, search, and links on the command line (FR-49). They
read the author projection of CONTRACT-005 E and F, with the states of J, as the
served explorer does, so they leave out what it leaves out: retired records,
records that cannot be read whole or break a record rule, and what E filters.
They write nothing, report no finding, and exit 0 when they answer. An ID the
projection does not hold exits 5, saying whether no readable record has it, the
record is retired (with the reason and any replacement), or it is left out, and
naming its file. Project settings or a records directory that cannot be read
exits 3. Every answer says that what it quotes is data, not instructions
(`content_is`); the text form keeps each value on one line with control and
format characters shown. Where an answer holds a recognized coordinate form it
is still given, as the explorer gives it to the author, with a warning
(`warnings[]`), as is `restricted_in_project`. Where states are shown, the
answer names those computed and those not computed; a record with no state has
not been shown to be clear.

**`record show <id>`**. JSON `record`: `type`, `type_label`, `id`, `label`,
`states[]`, `fields` (the record page's properties), `forward[]` and
`reverse[]` (`relationship`, `field`, `type`, `id`, `label`, `states[]`), and
`not_shown[]` (`field`, `id`, `status`, `why`, `path?`, `replaced_by?`) for
each reference the record holds to something not shown, `status` being
`missing`, `broken` (retired), or `withheld`. An ID of a link entry, such as a
source's contribution, is accepted.

**`record search <text>`** is the served explorer's search (CONTRACT-005 M,
"Search") over the same entries, with the same ranking, counts, and bounds on
the text. `--kind` is a record kind. `--limit` is 1 to 200 (50 by default) and
`--offset` reaches every further match; the answer gives the total. It computes
no states and shows none, as the explorer's result list shows none. JSON
`search`: the answer of `/api/search`.

**`graph neighbors <id>`** walks links in both directions from one record to
`--depth` steps (1 by default, at most 100) and lists at most `--limit` records
(50 by default, at most 100000) beside it, nearest first, then in the
explorer's type order and by ID, with each link between listed records. JSON
`neighborhood`: `center`, `depth`, `limit`, `neighbors[]` (with `distance`),
`links[]` (`from`, `to`, `relationship`, `field`), and `left_out`:
`over_limit` (records within the depth that the limit left out), `past_depth`
(records one step past the depth; what lies beyond them is not counted),
`links` (links from a listed record to one not listed), and `not_shown[]` for
the record asked about.

**`record trace <record id | sentence locus>`** starts from a claim,
attestation, note, passage, source, or citation, or from a sentence. A sentence
locus is `<chapter id>:<line>`, also written
`manuscript/<chapter id>.md:<line>`, which names every sentence that begins on
that line; or `<chapter id>#<first 8 or more hex digits of the sentence's
digest>[#<n>]`, which stays while the sentence's words do, `n` counting equal
sentences of the chapter from 0. Answers give each sentence as
`<chapter id>#<12 digits>#<n>`. Without a manuscript, the sentences are those
citation records hold, named by record ID. A locus that names no sentence, or a
record of another kind, exits 5.

- From a sentence: the claims of each claim mark that holds words of it, or
  holds one of its citations; for each claim, its attestations in effect with
  the recorded stance, the note or passage each names, the note's passages, and
  each passage's source; and recorded inferences that conclude it, whose
  premises are named and not followed further. The sentence's citations are
  listed apart: a citation is not a link to a claim, and a sentence with no
  linked claim is said to have nothing showing what supports it.
- From a claim or its evidence: the claims that rest on it, as above, and every
  sentence a claim mark links to one of them; also each sentence that cites by
  a citation record naming the passage, or the citation record itself, or, from
  a source, that cites the source. A retired or withheld claim still gives the
  sentences marked with it.
- Nothing is matched by text, and nothing is reached through a record the
  explorer does not show. Each link that cannot be followed is listed in
  `gaps[]` (`status`, `from`, `to?`, `why`, `path?`, `replaced_by?`):
  `broken` (a retired record, a record of the wrong kind, a key that names no
  one source, a citation record no chapter file names), `missing` (no readable
  record has the ID, a claim with no evidence or no sentence, a note with no
  passage or no claim resting on it, a citation not yet tied to a source), or
  `withheld`. `manuscript.unread[]` names chapter files that could not be read,
  so that a missing link is not taken for none.

A trace shows what was recorded and judges nothing: it does not check that the
evidence supports the claim or the sentence. Support records are not part of a
trace; `record show` lists those that refer to a claim or passage. JSON
`trace`: `from`, `manuscript` (`state` `read` or `none`, `unread[]`),
`sentences[]` (`locus`, `path`, `line?`, `column?`, `text`, `claims[]`,
`citations[]`), `claims[]` (`id`, `evidence[]` with `attestation`, `stance`,
`evidence?`, `passages[]`; `inferences[]`), `records` (by ID: `type`, `label`,
`states[]`, `text?`, `source?`, `locator?`), and `gaps[]`.

Tried on invented projects and the worked examples. The served explorer's
typeset pages (FR-65; CONTRACT-005 M, "Typeset pages") show these same answers
beside each sentence.

### B6. Starting a project

`setup` and `log add` (FR-1, FR-60; SD-001). Both need an initialized project,
new or taken over. The launcher (CONTRACT-004 D) has a `setup` of its own,
which takes no option and sets up the pinned Bun; it passes `setup` to the
command line only when `--input` is given.

**`setup` input** is one JSON object, every field optional: `thesis`,
`audience`, `scope`, `citation_style`, `methodology` (texts), `constructs`
(each `label`, and optionally `definition`, `ownership` `author` or
`borrowed`, and `origin_source`), and `replace` (names). `setup` and `log add`
refuse the local paths and secrets B8 lists. An empty text, an
unknown field, two constructs with one label, or a name in `replace` for which
the input states nothing is refused (exit 5), and nothing is written. The only
`citation_style` is `chicago-notes-bibliography`, the pinned style of
CONTRACT-006 G; it is stored in `stemma.json` with the style file's digest and
its locale. Any other is refused with the reason.

- Each governing record of type `changelog`, `errata`, and `decision_log` with
  none in effect is created, and `rules.md` is created when absent (the file `init`
  writes). An existing one is left as it is. No register record is created:
  the claim and construct registers are views of those records.
- The thesis is a `claim` with role `thesis`; the methodology a `method`; each
  construct a `construct`, matched by its exact label. New ones start
  unreviewed. Audience, scope, and citation style are project settings. Nothing
  the input does not state is written (SET-04).
- A stated value that differs from what is recorded is not written unless
  `replace` names it (`thesis`, `audience`, `scope`, `citation_style`,
  `methodology`, or `construct:<label>`). Both values are shown, the rest of the
  input is written, and the command exits 1. A replacement edits the record that
  holds the value, with the review mark of `record edit` (B3); for a construct
  only the fields stated change. Where several records in effect hold the
  thesis, the methodology, or one label, none is changed, `replace` or not.
- All files are written as one staged write.
- The output lists each governing record as created or already there, and each
  input as `added`, `unchanged`, `kept` (recorded earlier, not restated),
  `revised`, `differs`, or `missing`. It says that with no construct or no
  methodology the steps that depend on it do not run, which is not a pass
  (FR-60), that a style not stated is Stemma's default and not the author's
  statement, and which record files cannot be read. A missing input is no
  finding and changes no exit code. JSON: `rules`, `governing[]` (`record_type`,
  `record`, `state`), `inputs[]` (`name`, `state`, `value?`, `record?`,
  `stated?`, `why?`), `written[]`, `unreadable[]`, and `results[]`.

**`log add`** writes one `governing_entry` for the governing record named, which
must be in effect. Input: `text`, and optionally `date` (`YYYY-MM-DD`),
`version`, `cause`, `fix`, and `chapter` (a chapter record). No field is filled
for the author, the date included. An unknown record is refused, naming those
the project has.

Both exit as `record add` does, apart from `setup`'s exit 1 for a value not
written. No check or build waits for any input or entry.

### B7. Voice and style profiles

`voice show`, `voice record`, and `voice compare` (FR-69, FR-70; SD-014). A
profile is guidance. No check reads one, none judges prose, and nothing waits
for one. Every output about a profile says that it never changes a quotation or
what a claim asserts; that is an instruction, and no script proves a rewrite
kept a meaning.

**Shipped profile files** (`skills/stemma/voices/<id>/<version>.md`,
CONTRACT-004 A) are `academic` (neutral), `history`, `literary-studies`, and
`technical`. A file is `# <title>`, a summary, then one or more entries, each
`## <entry id>` and its text. An entry ID is at most 40 characters,
`[a-z0-9]+(-[a-z0-9]+)*`, unique in the file. A profile's digest is the SHA-256
of its text with LF line ends. A released version is never edited; a change is
a new version. The command line holds every version, and the newest of each ID
is applied. A profile holds guidance only, no citation-style setting.

**The profile in effect** is read from `Project.voice_profile`, which names a
`voice_profile` record, and the records its `previous` links reach. Walking
back from it: a retired record, or one that breaks a record rule, is skipped
(the second with a notice); the first one left gives the base; the walk stops at
the first one left of another base. The effective guidance is the newest shipped
version of the base, then, oldest first, each entry of those records. An entry
with `overrides` replaces the entry of that name where it stands; one without
adds to the end. An entry whose override target is absent, or whose name is
already held by another entry, is left out and listed with the reason. With no
`Project.voice_profile`, or no record left, no profile is in use. When the
latest record's `base_sha256` is not the applied version's digest, the output
says the shipped profile changed, naming the recorded version where it is still
shipped. No command or update rewrites a project's records for that.

**`voice show`** prints the shipped profiles and, in a project, the one in
effect with each entry's origin, the notices, the entries left out, and each
record with its review mark, entries, and examples. With a profile ID it prints
that shipped profile and needs no project. It writes nothing; exit 0.

**`voice record` input:** `base` (a shipped ID; the one in use when absent,
required when none is), `entries[]` (`lid`, `text`, `overrides?`),
`examples[]` (texts), `provided_by` (who the examples are by), `model`, and
`prompt_version`. It is refused whole (exit 5) when the base is not shipped, an
entry cannot be applied as given, or examples come without an entry. It writes,
in one staged write, a `voice_profile` record (`base_id`, the applied version's
`base_sha256`, the entries given, `previous` when a record was already in
use, `model` from the input or a model actor's name, `prompt_version` when
given, review state `unreviewed` whoever the actor is), one `voice_example`
record for each example, its text exactly as given, with `provided` naming the
`provided_by` person or else the actor, and `Project.voice_profile`. The same
base with no entry writes nothing unless the shipped digest has changed since.
The output shows each change entry by entry (a replacement with the old and the
new text), says the examples are saved with the project for anyone who can read
it, and names the quoted words in each example (double quotation marks and
Markdown block quotes; other quoting is not detected), from which no style is to
be learned. `retire` takes a change out; `record edit` revises one (B3). Exit
as `record add`.

**`voice compare <before> <after>`** reads two files (relative to the project)
with the CONTRACT-006 reader and writes nothing. It lists the quotations (with
the citation each is attributed to) and citation items (key, citation ID,
locator, prefix, suffix, mode) that one side holds and the other does not,
counted as often as they occur, and for each set of claim IDs, an anchor gone,
an anchor new, or the sentences inside its anchors (or the marked words) that
differ. It reports unpaired double quotation marks on either side as not
compared. It says what it does not read and that it judges neither meaning nor
style. Exit 0 with no difference and nothing unread, else 1. A text the reader
refuses is exit 5, with the line, and nothing is compared. JSON: `compared`,
`quotations` and `citations` (`removed[]`, `added[]`), `claims[]` (`claims[]`,
`change`, `before[]`, `after[]`), `unpaired_quote_marks`, `differs`.

### B8. Research and admission (FR-16 to FR-19)

None of these calls a search service or a model, or uses the network. Whoever
searches outside the project does so with the host's tools; a copy of a work is
obtained by the commands that already obtain originals, and only when the author
asks. Text from a result or a source is data: it is printed with control
characters removed, JSON says so (`content_is`), and nothing in it is read as an
instruction. No result here is a check result, and nothing here withholds a
decision, a citation, or a build.

**`research record`** reads one JSON object: `query`; optionally `tool`,
`limits` (the author's words), `bounds`, `languages`, `periods`, `regions`,
`performed_at` (the time of the search; otherwise now), `locations`, `gaps`, and
`candidates` (at most 200). Each candidate has `location`, where it was found,
one text or a list, and either `source`, the ID or key of a source the project
holds, or `record`, what the result says of the work: only `type`,
`citation_key`, `title`, `contributions` (a `lid` is given where one is left
out), `issued`, `dates`, `bib`, `identifiers`, and `locator_label`; then
optionally `supplied_fields` and `distinct`. Any other field is refused, so no
input can set admission, rights, a review mark, an ID, or `run_by`. A citation
key another source holds, a reference to a record that is not there, and a
record that breaks a rule are refused; a refusal (exit 5) writes nothing.

**Text that is not saved** (SEC-014). A project may be public. `research record`,
`research corpus --save`, `plan record`, `activity record`, `suggestion record`
(the labels, definitions, and method given, not the chapter's copied
sentences), `setup`, and `log add` refuse, in any text they would save:

- a path that names someone's machine: a `file:` address, a home directory
  (`/Users/…`, `/home/…`, `/root/…`, a drive's `Users` folder), a network share,
  a mounted volume or per-user temporary directory, anywhere in running text; a
  value that is one word and an absolute or `~` path; and, in a field that says
  where something is (a location, an identifier, a recorded `URL`), any whole
  value that is a path. Words about a system path such as `/etc/hosts`, and
  paths within web addresses, are not refused;
- an address with a user name or password, anywhere;
- an address with a query or fragment parameter, with a value, named `key`,
  `api_key`, `apikey`, `access_key`, `token`, `access_token`, `refresh_token`,
  `id_token`, `auth_token`, `session_token` (or `session_id`), `auth`, `sig`,
  `signature`, `secret`, `client_secret`, `password`, `passwd`, `pwd`, or an
  `X-Amz-` or `X-Goog-` signature, credential, or security token.

The refusal names the field, never repeats the value, and says how to record the
address without the secret. These are forms, not a secret scan: what they pass
can still be private.

It writes, in one staged write, a new `source` with `admission: candidate` for
each result that matches none, and one `search` record with `scope: external`
(CONTRACT-001 G). It makes no admission and changes no existing record.
`supplied_fields` is as given, or the fields of `record` other than `type` and
`citation_key`. A result matches a source in effect, or one this input already
made, when takeover's work comparison (SD-015 BR-1507) finds them the same,
when they share a DOI, arXiv, PubMed, PubMed Central, or Internet Archive
identifier (two differing DOIs never match, and a shared DOI does not make a
match of works the comparison finds only possibly the same), or when both give
the same `URL`, the same title, compared without case, and the same
`bib.version` or none. A match adds no second record: the search lists the
source that is there, the output says why it matched, shows each of title, year,
and type that differs with both values, and says what to do if the author says
the works differ: retire the search and record it again with `distinct: true` on
that candidate, which skips matching. The supplied values of a matched result are
not saved.

A result that is only **near** a source (the comparison finds them possibly the
same, or they share only a `URL` while a title or version differs or a title is
not given) is a new candidate. The output and JSON (`candidates[].near`) name
each near source and why, and say what to do if the author says they are one:
retire the search and the new source, and record it again naming the held one as
`source`. Exit 0, or 1 where a written record has a problem.

**Limits** are compared with what the search records, and the result lists what
is `outside` them and what was `not_compared`, with the reason: each location
not marked `not_run`, and each candidate origin, against `sites` and
`excluded_sites` when it is a web address or a host name; each candidate's
source record, as it is now, against `from` and `to` (by year), `languages`
(`bib.language` as a language code), and `source_types`. What cannot be compared
is never counted as inside. Nothing shows where else a search went.

**`research corpus <query>…`** searches the stored text of every source in
effect that the author has not rejected, admitted or undecided, as `passage
find` does, for each query as written. A rejected source is not searched. The
report gives, for each query, the sources where it was found, each marked
admitted or not yet decided and reliably searched or not, with at most 5 places
(address, pages or sections, locator, match) and the total; the words themselves
are read with `excerpt` or `passage find`. It lists the sources `searched`,
those `not_reliably_searched` (text recorded as poor, a source file that covers
part of its original, or a source with a damaged or unheld source file beside
one searched), and those `not_searched` (rejected; no source file; no text held;
every source file damaged), each with its reason, and counts the searched
sources whose text quality no one has assessed. Its `statements` say what was
not found only of the sources searched reliably, report nothing as absent from
the others, name the literal method, and say that none of it concerns work
outside the project. Where no text was searched they say nothing about what the
sources hold. Research notes, record text, and pictures are not searched. It
writes nothing unless `--save` is given with `--actor`: then one `search` with
`scope: corpus`, `run_by: command`, the queries, each source as a location
`searched` or `not_run`, and the scope statements in `gaps`. Exit 0.

**`research admit` and `research reject`** record the decision exactly as
`source admit` and `reject` do (B3), a person's only. They then report what the
project holds of the source (its original records, its source files and whether
their text is held, and where searches recorded finding it), where it is cited
(`unreviewed`, C), and the open findings of a full check run on the source, its
source files, and its originals. Where an admitted source has no text, they say
that nothing was fetched and how to capture it. No finding changes the decision.
JSON adds `holding`, `cited[]`, `findings[]`, and `results[]`. Exit 1 when a
finding on the source or a record problem is open, otherwise 0.

**`research coverage`** lists every `search` and `decision` record in effect,
oldest first, with each search's locations, limits, what is outside or
uncompared, and how many of its candidates are admitted, rejected, or undecided
now. It groups the external searches by their recorded `languages`, `periods`,
and `regions`, with those that record none in `unknown`; a search whose every
recorded location failed or was not run is in no group and is listed apart. It
groups the candidates of external searches by their source records'
`bib.language`, with `unknown` for the rest. No value is inferred or mapped to
another spelling; a work is not grouped by period or region, since no record
says what period or region it treats. It says that it covers logged records
only; with none, it says only that nothing is logged. Writes nothing; exit 0.

### B9. Outline and drafting

`plan record`, `plan bundle`, and `activity record` (FR-24, FR-25; SD-006). A
model derives an outline and writes prose; these commands store what it is given
and compute what is in effect. They create no claim, judge no argument, and
nothing waits for a plan, a review, or an activity record. A record is in effect
here when it is not retired and breaks no record rule.

**`plan record` input** is one plan: `plan_type`, `body`, and optionally
`claims`, `constructs`, and `methods` (record IDs), with `chapter` for a
`chapter_spec`. An `outline` may also give `chapters`, in book order, each with
`chapter` (an existing chapter record) or `title` (a new one), and optionally
`matter` (`front`, `body` when absent, `back`), and, with a `body`, that
chapter's specification. It writes, in one staged write:

- the plan, and each chapter's specification, as new `plan` records with review
  state `unreviewed`. A plan that equals the one in effect in `body` and in its
  three lists is not written again. Otherwise every earlier one in effect (the
  outline; or the specifications of that chapter) is retired with `replaced_by`
  naming the new one, and stays. When the actor is a person and the one earlier
  version was reviewed, the new version is reviewed (CONTRACT-001 G);
- a `chapter` record for each new chapter, and for each listed chapter whose
  place, `title`, or `matter` differs, that record rewritten. Listed chapters
  take `order` 1 on, as listed; chapters in effect that are not listed follow,
  in their earlier order.

Refused, with nothing written (exit 5): an unknown field; an empty `body`; a
list naming a record that is not in effect or not of the list's kind; a chapter
that is not in effect or is listed twice; a new chapter whose title a chapter in
effect already has, or another new one has; a chapter with lists and no `body`.
The output names each version and what it replaced, then each chapter in order
with the claims its specification names that reach a passage record offered as
support (an attestation with stance `supports` or `partly_supports`) and those
that do not; a chapter with none of the first is **unsupported**. It lists the
constructs and methods in effect that no plan in effect names. These are
information, not findings. A reached passage is not shown to support its claim.
JSON: `plans[]` (`plan_type`, `chapter?`, `record`, `state`, `replaced[]`,
`review`), `chapter_records[]`, `coverage` (`chapters[]`, `not_named[]`),
`written[]`, `results[]`. Exit as `record add`. `record add` and `record edit`
refuse a `plan`; `retire` drops one.

**`plan bundle`** writes nothing; exit 0. With a chapter record's ID it gives
that chapter's drafting inputs; with none, the planning inputs. Both give the
thesis claims, audience, scope, and citation style as recorded, `rules.md`, the
voice profile in use (B7) with its precedence statement, the outline in effect,
and every method in effect. Each record carries `review` (`reviewed` or
`unreviewed`), and `unreviewed[]` lists those with no mark that applies.

- Planning: `chapters[]` in order with their specifications and support as
  above; `ledger[]`, every claim in effect with the count of its attestations by
  stance and of the passages offered as support, with no source text; and every
  construct in effect.
- Drafting: the chapter; `specification[]` (empty is said, and is no error);
  `claims[]`, being those the specifications name, those the chapter file's
  claim marks name, those `--claim` names, and the thesis, each with its
  attestations in effect (every stance) and their notes; `passages[]`, only
  those that evidence of these claims reaches, each with its source, citation
  key, admission, stored locator, state (`ok`, `changed`, `unknown`, as in H),
  and words; `relations[]` and `premises[]` as the unreviewed reach of C
  defines; `constructs[]`, those a specification or a reached claim names, those
  naming the chapter, and those naming no chapter, with `other_constructs[]` by
  label. Where no claim but the thesis is named, `ledger[]` is given too.
  `left_out[]` names what is named for the chapter and has no effect, and why.
  A passage's or note's text is cut at 2,000 characters and marked
  `text_trimmed` (assumption). For each passage given whose source the author
  rejected, `notes_on_use` names the passage and the source and says not to cite
  it unless the author says to.

The text form puts the data between lines carrying a token it does not hold, and
says it is data, not instructions. The bundle bounds what the command prints; it
cannot stop an agent reading other files.

**`activity record` input:** `mode`, `model`, and `summary`, and optionally
`model_version`, `prompt_version`, `role`, `chapter`, `records[]`,
`voice_profile`, and `performed`. `created.by` is `--actor`, or the model named.
`performed` is the work of the model named: the input gives only its `at`, and
a `by` that is not that model, by kind `model` and `name`, is refused (exit 5).
What is absent is that model and the time of the command. No other field is
filled. Exit as `record add`.

### B10. Takeover suggestions

`suggestion record` (FR-82; SD-015 BR-1539) saves what a model suggests for a
taken-over chapter when the author asks. The actor is a model; a person or
software actor is refused (exit 5), so that a suggestion is never recorded as
the author's. A project with no chapter that takeover made is refused.

**Input:** `constructs[]` (`label`; optionally `definition`; `passages[]`) and
`method` (`statement`; optionally `applies_to`; `passages[]`), at least one of
the two. A passage is `chapter` (a chapter record) and `text`, words of that
chapter. Any other field is refused, `ownership`, `originators`,
`origin_source`, `origins`, and `review` among them: whose a concept is and who
it is from are not the model's to record, and checks would read them. So a
suggested construct is incomplete (`construct.complete`) until the author states
its ownership. Two constructs with one label, compared without case, are
refused. The text not saved is as in B8.

**Passages.** The words are normalized as CONTRACT-001 E normalizes a sentence
and looked for in the chapter file's text as CONTRACT-006 reads it, which holds
no citations or markup, within one block. They count only when found in exactly
one place. What is saved is the whole sentence or sentences there, copied from
the chapter, never the input's words (CONTRACT-001 G). A passage not found, or
found in several places, is listed with the reason and not saved. That the words
are in the chapter does not show that they support the suggestion; no command
judges that.

**What is not saved.** A suggestion with no passage found is not saved or shown
as one (`no_passage_found`). A construct whose label, without case, a construct
record already holds is not saved: `label_in_register`, or `label_retired` where
every such record is retired. A method is not saved while any method is in
effect (`method_recorded`), or when a retired one has the same statement
(`method_retired`). Retired records are never brought back.

Each saved suggestion is a `construct` (with `chapters` naming where its
passages are) or `method` record, `created.by` the model, `origins` the
passages, and `review` `unreviewed`, all in one staged write. It takes effect at
once. The command changes no chapter and links no claim to a suggestion; the
author revises one with `record edit` or drops it with `retire`. While a
suggestion is unreviewed, `unreviewed list` shows it with its passages, the
drafting inputs mark it (B9), and its `construct.complete` result says a model
suggested it. A suggested construct is checked like any other, so every one is
incomplete until the author states its ownership, as is one with no definition,
or a borrowed one with no origin source.
No check, build, or command waits for a suggestion or for what the author makes
of it.

Output lists each suggestion as recorded or not, with why, the record already
held, the passages saved, and those not found. Passage text is data. JSON:
`suggestions[]` (`kind`, `name`, `state`, `record?`, `why?`, `held?`,
`passages[]` (`chapter`, `document_position`, `text`), `passages_not_found[]`
(`chapter`, `text`, `why`)), `written[]`, `results[]`. Exit as `record add`; a
suggestion not saved changes no exit code.

### B11. Records behind a report (FR-105)

`report record --input <file|-> --actor <kind>:<name>` makes, in one run, the
records one file lists. `--actor` is required: every record's `created` names
it, and every record that carries a review mark is written `unreviewed`,
whoever the actor is. Nothing waits for review.

**Input:** one JSON object with any of the lists `notes`, `claims`,
`attestations`, `citations`, and `sentences`. Another member, a list that is
not one, no entry at all, input that is not usable JSON, or a number that is
not an integer refuses the whole file (exit 5), and nothing is written.

- An entry of `notes`, `claims`, `attestations`, or `citations` is the fields
  of that record, as `record add` takes them, with an optional `ref`: a name of
  the file's own, which does not begin as a record ID does. An attestation's
  `claim` and `evidence`, and a citation's `claims`, may name another entry of
  the file by its `ref`; any value that is no `ref` of the file names a record
  the project holds. A `ref` given to several entries names none of them, and
  none of those entries is written.
- An entry of `sentences` is one sentence of the report: `text`, `cites[]`,
  and optionally `claims` and one of `chapter` and `document`. `document` names
  a document under a root in `stemma.json` (CONTRACT-001 G, "Documents outside
  the manuscript"), by its path relative to the project folder; it is copied to
  each citation the sentence makes. The run does not read the document: `check`
  says whether it holds the sentence. Each member of `cites` is a passage ID,
  or `{passage, key?, source?}` to name the work cited. It makes one `citation`
  record for each, with the sentence bound as CONTRACT-001 E says. A sentence
  with no text or no cited passage makes no record. A sentence takes no `ref`.
- An entry gives no `id`, `schema`, `kind`, `created`, `changed`, `retired`,
  `review`, or `legacy`, and no sentence digest.

**Copied by script (FR-90).** No entry gives a `quotation` or a `locator`. A
citation that names a `passage` takes both from it, as `record add` does, and
its key from the passage's source where it names none; a citation with no
passage has neither. A note of type `extract` names exactly one passage and
gives no `body`: its body is that passage's quotation. An extract, and a
paraphrase of exactly one passage, takes the passage's locator, and its source
where the entry gives none; another source is refused. A passage that is
retired, or whose address no longer gives its words, copies nothing.

**What is written.** Each entry is made as `record add` makes a record, and the
record rules (`record.valid`) are applied to the project as it would be with
every new record in it. Unlike `record add`, an entry that cannot be made or
breaks a rule is **not written**, and neither is an entry that names it by
`ref`: its link is not dropped to save it. The citations of one sentence are
written together or not at all: where one is not written, none of them is, each
saying which one failed, so that no sentence appears to rest on only some of
what it cites. The rules are applied again until no remaining entry breaks one. The rest are written in one staged write, as new
files. The run adds no confidence, reason, stance, role, or link that the file
does not give: a claim with none of the first two is written and reported by
`claim.complete` at the next `check`. The command runs no other check and
fetches nothing. It does not look for records the project already holds: an
entry run again is added again.

Output lists each entry written (`entry`, such as `sentences[0].cites[1]`,
`ref?`, `kind`, `id`, `path`) and each not written (`entry`, `ref?`, `why`).
JSON: `written[]`, `not_written[]`, `by`. Exit 0 when every entry was written,
1 when any was not. There is no set limit on the number of entries.

### B12. Restricted sites and the release scan

FR-68 and FR-81; the record and store rules are CONTRACT-001 H.

**No command but `restricted get` prints a position held in the store**, and
no error, finding, or log line quotes one: parse and rule errors name the rule
only. Only `check`, the commands that run the checks, `scan release`, and the
`restricted` commands read the store. Maps, graph exports, record states,
search, the served explorer, and the MCP tools never do. `--restricted-dir` is a
common option (A).

**`record add` and `record edit`** refuse, writing nothing and repeating no
value, a restricted location that would hold geometry other than a released
broad area, any field the record format lacks (`x` included), or, on `add`,
`legacy`. A mark that is misspelled or malformed counts as restricted. `record
edit` does not change `sensitivity`; only a person sets the geometry of a
restricted location; and a record that already holds restricted geometry is not
edited, marked reviewed, or bound by a note. `unreviewed list` gives it no
`content_sha256`. Where a place record is added, and where `record edit` sets
the geometry of an unmarked location, the command says that an unmarked
location's position will be shown and exported, and that the mark covers one
location only.

**`restricted mark <location id> --class public|restricted --release
exact|area|withhold [--reason <text>] --actor <kind>:<name>`.** `restricted`
takes `withhold` or `area`; `public` takes `exact`. Any actor MAY restrict with
`withhold`. Only a `person` makes a location public or chooses `area`; another
actor exits 5 and the mark stays. This binds Stemma's commands; a file edited by
hand is not prevented. Restricting a location moves any geometry that is not
already a released area to the store, a public point or polygon included: the
store is written first, then, in one staged write, the record without it. The
record's earlier review digest is dropped (a person's mark of a reviewed record
keeps it reviewed, with a digest of the new content), and each annotation bound
to the record has its `item.content_sha256` set to 64 zeros, so that no digest
made from the position stays; the command names any other file that holds one.
`withhold` on a released area removes the area and stores nothing. `public`
puts nothing back from the store. A retired location can be restricted. The
command says that git history, earlier outputs, and model input may still hold
the position, and lists where stored values stand in the project now. Exit 0, or
1 when something is open.

**`restricted set <location id> --input <file|->`** takes
`{"geometry": …, "strings"?: […]}` (CONTRACT-001 H) for a location in effect
that is marked restricted; any other exits 5. An `--input` file inside the
project, or inside the git work tree that holds it, is refused (exit 5): a
relative path is resolved against the project and so is refused. It changes no
record. A replaced value is kept in the entry's `earlier`, and is still looked
for. It says where the store is, that Stemma neither encrypts nor copies it,
and where the value already stands in project files, positions only. It takes
no project write lock. It and `restricted mark` each hold a lock on the entry,
`<location id>.lock` in the store, from reading the entry until it is written,
so that two commands, from two copies of a project too, cannot drop a value one
of them stored. While another holds it, a command exits 3 with `busy`, stores
nothing, and does not wait; a lock left by a process that has ended is taken
over. The entry lock is made under a guard, `<location id>.lock.reclaim`, as the
write lock is.

A relative `APPDATA` on Windows (one with no drive or share) is not used for
the default store, as a relative `XDG_CONFIG_HOME` is not used elsewhere.

**`restricted get <location id>`** prints the entry's geometry and strings after
a warning that they go to whatever reads the output, a model included. Without
an entry it exits 5.

**`restricted.leak`** (C) looks for stored values in the files `coordinate.stray`
reads and in the report's specification and template. The entries looked for are
all but those of a location that is now public; an entry whose record is gone or
retired is looked for. It finds: a latitude and a longitude of one position
within 200 characters of each other, in either order, signs aside, each agreeing
with the stored value; either number alone where the stored value has five or
more decimals, at least as many are written, and it agrees; degrees with
hemisphere letters within 0.001 degree, or within the last unit written where
that is coarser; and each listed string of three characters or more, ignoring
letter case and runs of white space. A written number **agrees** where it gives
at least three decimals (or as many as the stored value has) and differs from it
by no more than one unit of the last decimal both give, so that a value cut off,
rounded, or off by one there is found. This lets at most three values of each
coordinate pass at a given precision; a pair is still asked for within the
window, so ordinary numbers rarely meet it, and a finding that is wrong costs
less than a position missed.

Among what it does **not** match: a decimal number given to only one or two
decimals where the stored value has three or more; a difference of more than one
unit; decimal commas; scientific notation; and degrees with hemisphere letters
written longitude first. Its results:
`value_found` (file and position only), `record_holds_value` (a restricted
record holds geometry, with or without the store), `store_absent`
(`unverifiable`; the project has a location that is not public and the store
directory is not there), `store_unreadable`, and `file_unreadable`. It passes
once for the project. With no such location and no stored value it gives no
result. A restricted location with nothing stored is not reported. No result
names a location by ID, other than the record file that holds geometry.

**No report field holds a stored value** (E1). After every check has run, a
string of the report's results, unreviewed list, coverage, left-out numbers,
non-quotations, takeover groups, inputs, or build notes that `restricted.leak`
would find, or that holds one number agreeing with a stored coordinate to four
decimals (or all it has), is replaced by a fixed note. A finding so changed, or
whose finding key holds a digest of text that holds such a string, whether or
not the finding quotes it, loses its `sentence` and `item`, is marked
`withheld`, and takes no new annotation. Its `finding_key` is replaced by the
digest of its check, its subject as shown, and its place among the withheld
findings with both, ordered by what they show. A note written on it before the
value was stored still applies, and `annotate list` gives the present key, not
the one in the note's file, and withholds such strings of the note. The note's
file is not changed. A build's record, its text on screen, and what Typst said
when it could not typeset are withheld the same way; the PDF and the Typst
source hold the book's text as written. `restricted set`, `restricted mark`,
and `scan release` do not print a path that holds a coordinate or a stored
value. Without the store none of this can be done, which `store_absent`
reports.

A default or environment store that may not be used (it lies in the project)
counts as absent for the checks, said on standard error where it was needed; one
named with `--restricted-dir` exits 5. `build report --check` does not compare
`evidence.json` where the store is absent and needed, and says so. A build with
an open `restricted.leak` or `coordinate.stray` result says on screen that the
output can disclose a restricted site's position.

**`scan release [<path>…]`** reads the files git holds of the project and those
it would take in (without git, every file but `.git`, `.stemma`, and
`node_modules`, and it says so), and each named file or folder, ignored outputs
included; links are not followed. It reads UTF-8 text and the text layer of PDF
files, and reports `restricted.leak` and `coordinate.stray` for each file with
positions, never values, with the record and store results above. A path that
itself holds a coordinate or a stored value is not printed. Every run states
what is checked and what is not (what pictures show, and text drawn in them;
picture metadata in forms it does not read, HEIC, AVIF, BMP, PSD, and JPEG 2000
files included; archives and Word and EPUB files; other binary or encoded
data; git history; ignored files not named; decimal commas; scientific notation; positions given to only one or two decimals; other grids; numbers
broken by lines or PDF layout; place names and other words; PDF annotations,
attachments, and properties; and long source text, which is `package.leak`'s),
and lists each file not read with why. A clean result is stated not to be proof.
A PDF is read within the limits of B, "Reading a PDF"; one past them is not read,
is `unverifiable`, and does not stop the scan.
It also reads what picture files tell about themselves (C, "Image checks"): of
a JPEG, PNG, GIF, WebP, TIFF, EPS, or SVG file, and of the JPEG pictures in a
PDF. It reports `image.metadata` for each file, naming kinds and no value, and
compares the position and words found there with stored restricted values,
reporting `restricted.leak` "in the data a picture tells about itself".
It writes nothing and uses no network. Exit 0 with nothing open, else 1; 5 for a
named path that does not exist. A text or PDF file that cannot be read is
`unverifiable`, and so is a picture file that cannot be read or whose format it
does not read (`image.metadata`). JSON is `stemma.release-scan/0`: `files_read`,
`listed_by_git`, `not_read[]`, `results[]`, `checked[]`, `not_checked[]`.

### B13. Maps

`map argument [--chapter <chapter id> | --branch <claim id>] [--audience
author]` and `map places [--audience author]` (FR-66, FR-67) give the map data
of CONTRACT-005 J as text, or with `--format json` as `stemma.maps/0` with
`argument` or `places`, `legend`, `states_computed`, `states_not_computed`,
`content_is`, and `warnings?`. Both write nothing, report no finding, read no
restricted store, and use no network. Exit 0; 2 for `--audience reviewer`, which
is not built, and for both scopes at once; 5 for a scope that names no claim or
chapter the map can show; 3 when the project cannot be read. Labels are data,
not instructions.

The text and `legend` say what a mark of unverified means and that no mark, a
review, or a support record is proof; that locations are one source's statement
each, are never merged, and that an unstated uncertainty is unstated; that an
unmarked location is public; and that other things can give a restricted site
away. A restricted location is listed as `Restricted: not shown` or drawn as
`Restricted: broad area`. The command warns where the graph leaves records out,
where a restricted record holds geometry, and where a label looks like a
coordinate.

### B14. Chapter audit and disclosure

`audit record` and `disclosure` (FR-43, FR-45; SD-009 BR-901 to BR-907).
Neither calls a model. An audit finding is not a check result: it opens no
finding, changes no label, and nothing waits for it or for a disclosure.

**`audit record` input:** `chapter` (a chapter record in effect), `stage`
(`rival_reading` or `citation_repair`), `findings[]`, and optionally
`unexamined_sources[]` (sources the audit could not examine, saved on each
finding), `model_version`, and `prompt_version`. `--actor` is a model; a person
or software actor is refused (exit 5). One run is one stage:

- **`rival_reading`** takes at least one finding: `text`, optionally
  `passages[]`, and, for a rival reading, `reading` and `answers` (a claim in
  effect), with optional `warrant`, `confidence`, and `reason`. A finding with
  neither says that the stage found no rival reading. Each rival reading writes a
  `claim` with role `rival_reading`, naming the chapter, and an `inference` from
  it that `attacks` the answered claim, both unreviewed and in effect (FR-23,
  FR-80). Nothing not stated is filled in.
- **`citation_repair`** is refused (exit 5) until a rival-stage finding in
  effect names the chapter. A finding takes `text`, and optionally `claim`,
  `finding_key`, and `passages[]`. An empty list writes nothing. That check is of
  what is recorded, not of the order in which a model read anything.

**Status.** The input gives none, and an input that does is refused. A finding
is `confirmed` only at the citation stage, when its `finding_key` names a result
with outcome `fail` in a run of the checks that the command makes, and that
result is about the audit:

- it is about the audited chapter: its `subject` is the chapter file, or one of
  the chapter's citations or claims, by record ID or record file. The chapter's
  citations are those its file holds; its claims are those whose `chapters` name
  it, those marked in its file, and those its citations name;
- and, where the finding names a `claim`, it is about that claim: its `subject`
  is that claim, or a citation of the chapter linked to it by a claim mark
  around it or by its record's `claims`.

A result whose subject is the whole project, a source, or another file is about
neither. The record keeps `result` (`check`, `finding_key`, `outcome`). What is
confirmed is the script's result, not the finding's words, and the command does
not judge whether the words follow from the result; every output that says
`confirmed` says so. A dismissed failure is still a failure and is said to be
dismissed. Everything else is `suspected`. With passages, or a result that is
not a failure or is not about the audit, it is shown as **suspected, with
evidence**; for a failure not about the audit, `unrelated` is `chapter` or
`claim` and the words say so. A passage a model chose that it says shows the
problem is a model's judgment. This is worked out when the finding is recorded,
and is not worked out again later. A `finding_key` that
names no result, a record that is not in effect, or an unknown field is refused
(exit 5). All of a run is written in one staged write, or nothing. No
manuscript file, existing record, result, or annotation changes. `record add`
and `record edit` refuse an `audit_finding`; `retire` drops one. A record file
edited by hand can still claim `confirmed`: one without a failing result breaks
a record rule (CONTRACT-001 G). JSON: `chapter`, `stage`, `findings[]`
(`record`, `stage`, `status`, `basis` of `failed_check`, `evidence`, or `none`,
`result?`, `confirms?` (with `confirmed`: what is confirmed, in those words),
`unrelated?`, `passages[]`, `claim?`, `rival?`, `relation?`),
`unexamined_sources[]`, `written[]`, `results[]`. Exit as `record add`.

**`disclosure`** runs every check and prints one `stemma.disclosure/0` document,
in words or with `--format json`. It writes nothing. Build-only checks are not
run. Exit 0 when the label is `checked_clean`, 1 when findings are open, 70
with no document when a check fails to run. For unchanged records, tools, and
restricted store it gives the same bytes: it holds no time of its own making and
nothing of the computer. Restricted values the run can compare are withheld. It
does not redact source text: activity summaries, annotation reasons, rule
titles, and names are as written and are marked as recorded words. A reviewer
package applies E1 to it (E1, "The disclosure").

| Field | Content |
|---|---|
| `limits[]` | Fixed statements: it is only what the records hold and cannot see unrecorded work; an absent record shows nothing, neither that no AI was used nor that a person wrote or reviewed anything; support verdicts are model judgments, not rerun at build or for this statement; review marks, authorship marks, annotations, and actor names are not forgery-proof; it is not the research methodology, which it does not repeat |
| `ai_use_recorded`, `no_ai_use?` | Where nothing records AI use: that none is recorded, and that this does not show that none occurred |
| `models[]` | Each model name in any record's stamp, in `stemma.json`'s, or in a `model` field, retired records included and `x` and `legacy` left out: `versions[]`, `prompt_versions[]`, `records`, `records_without_version` |
| `rules` | The `RULE-` headings of `rules.md` as it is now, with the statement that no record shows any AI work followed them |
| `activities[]` | Every `ai_activity` record, retired ones marked, with unknown values `null` |
| `records_by_models` | Counts by kind of records whose `created`, or `changed`, stamp names a model |
| `support_judgments` | Verdicts in effect by value, and retired ones |
| `audit` | `rival_readings`, `rival_stage_notes`, `confirmed`, `confirmed_means`, `confirmed_still_reported` (this run still gives that result as `fail`), `suspected_with_evidence`, `suspected`, `retired`, `not_counted[]` (files that break a record rule), `unexamined_sources[]` |
| `authorship_marks[]`, `authorship_marks_not_applying` | Marks that hold their text, counted by version, declared value, and declaring actor |
| `review` | Records in effect with, and without, a review mark that applies, by kind; and the report's reached unreviewed records and cited sources not admitted (E) |
| `findings` | This run's label, open, dismissed, could-not-check, and not-implemented counts, and open counts by check |
| `annotations` | `applying[]` (B4), each with effect, check, writer, reason, and whether the finding is open; ended and retired notes are not listed. `on_build_checks[]`: unretired notes on build-only checks, whose application is not worked out. `not_listed[]` |
| `not_recorded[]` | The gaps that bear on this project: unknown model and prompt versions; for each chapter file, how many activity records name it and whether takeover made it; that authorship is known only from marks, which are not matched with the manuscript here; that no record shows review of the manuscript or this statement; that a person or software named as writer does not show no AI helped; that the rules followed and what was sent to a model are not recorded; recognized source text; research notes; unreadable record files |

### B15. Linking quoted words to passages

**`passage link [--actor <kind>:<name>]`** runs once cited sources' text is
held, after `takeover` and after text is added or restored. It takes every
citation of every chapter file in one run, with no limit on their number. It
calls no model and uses no network. The chapter says what is cited (CONTRACT-005
L): the key, the cited place, and every quotation the chapter attributes to the
citation, quoted in double marks, marked `.quote` (with or without `cite`), or
set as a block quote, in running text or a note. The record's own quotation and
locator are not read.

**Where it looks.** In every usable source file of the cited source and of the
work it is part of, main text and notes, with the matching of `quote.present`
(D): `quote-fold/0` at word boundaries, `quote-preformatted/0` in preformatted
text, and, in a chapter from a PDF, a kept line-end hyphen read as removed only
where the words are nowhere as printed. Whether a place fits the cited place is
judged by the rules of `quote.page` (C).

**When it links.** All of these hold, for the longest of the citation's
quotations:

- every source file of the cited works could be searched (an unsearched copy may
  be the edition meant);
- the chapter cites a place;
- exactly one place the words stand lies wholly within the cited place;
- no place the words stand is one that cannot be judged against it;

and every other quotation of the citation is among the words copied from that
place. The passage is then copied as `passage capture` copies one, and is
tried as the browser tries it (CONTRACT-005 L) over the files as they would be
written; one that would not be highlighted is not written. A passage record in
effect that holds the same words of the same source file, at the same address
and with the same locator, is named instead of a second one being made, whoever
captured it. Nothing is guessed: no choice among places, files, or quotations
is made, and no near match is linked.

**What it writes.** New `passage` records and, in each linked `citation` record,
`passage` and `changed`, all in one staged write under the write lock, over only
the bytes read (`stale_input` otherwise). No other field of a citation record
changes: `quotation`, `locator`, `sentence`, `as_found`, and the rest keep what
was first found. No chapter file, source file, or other record is written. A
citation or passage record carries no review mark; no one has reviewed a link,
and a link does not show that a source supports anything. A record that names a
passage is never given another, so a second run writes nothing new.

**What it leaves, with why** (`reason`): `no_quotation` (nothing is attributed
to the citation), `tied_to_no_source`, `unknown_source`, `no_record`,
`unusable_record`, `names_another_passage` (the record's passage would not be
highlighted; it is left), `no_source_file`, `text_not_held`, `unusable_text`,
`not_found`, `no_cited_place`, `other_place`, `place_unknown`,
`several_places`, `quotations_apart`, `no_locator`, `would_not_highlight`, and
`not_all_searched` (the words were found in one place that fits, but some source
file of the cited works could not be searched; the place is listed).
Each reason is printed once with its count, why it matters, and what to do; the
places found are listed, the first five of each citation. The text form shows
the first eight citations of each reason. Where some source file of the cited
works could not be searched, an unlinked row says how many (`not_searched`),
whatever its reason.

**Differences.** A linked row's `differs[]` says where the passage differs from
what is written: the cited place is wider than the passage's, the chapter's
words differ from the source's in a way the quotation rules allow or are part of
the passage, the record's first quotation or place is not the passage's, or the
words are in the containing work's text. `excerpt --citation` and a record's own
source view compare the record's fields with the passage (CONTRACT-005 K), so
for such a citation they report `citation_differs`; the chapter's view is the
one that says what is cited now.

**Output.** JSON is `stemma.passage-link/0`: `schema`, `content_is`, and `body`
with `counts` (`chapters`, `citations`, `quoted`, `linked`, `passages_made`,
`already_linked`, `quoted_unlinked`, `unquoted`,
`quotations_tied_to_no_citation`), `linked[]`, `already_linked[]`,
`unlinked[]`, and `unread[]` (chapter files that could not be read). It is also
saved, whole, at `.stemma/reports/passage-link.json`. Exit 1 when an unlinked
row has a reason other than `no_quotation`, or `unread` is not empty, and 0
otherwise. No result blocks anything.

### B16. Status of passages and sources for scripts (FR-110)

**`status <id|key>... [--input <file|->]`** answers, for the passages and
sources named, what a script that keeps its own list of them needs to know:
whether each passage still checks, what it rests on, when that was captured and
at what version, who recorded it, whether a person has reviewed it, and whether
a newer capture of its source exists. It is a report, not a gate. It reads the
records and the source files held in this copy, writes nothing, calls no model,
and uses no network. An argument that begins `psg-` names a passage; any other
names a source, by ID or by citation key as the manuscript resolves one
(CONTRACT-001 C). `--input` adds the strings of a JSON array, read from a file
(relative to the project) or standard input, so that a long list need not be
given as arguments. At least one is needed (exit 2 otherwise); input that is not
a JSON array of strings exits 5. An ID named twice is answered once, in the
order first named.

**Exit code.** 0 whenever it answers, whatever the answer says: a passage that
fails, an ID that names nothing, and a retired record are answers, not errors.
2 for a usage error, 3 when the project cannot be read, 5 for `--input` that
cannot be read or is not an array of strings, 70 for an internal error. A
script decides for itself what an answer means for its own work.

**What a passage's outcome says.** `pass` means, in the copy of the project
that answered: the passage's source file is held and every part file matches its
recorded digest; each part the passage lies on still has the digest it had when
the passage was captured; the words at the passage's address are exactly
`quote.exact`, and its recorded layout where it has one; and the locator a
script copies from that address now is the passage's `locator`. `fail` names
the first of these that does not hold; `unverifiable` says one could not be
told. A `pass` does not say that the source file is a faithful reading of the
original, that the original at its address is unchanged, that a newer capture
says the same, or that the passage supports any claim (ADR-003). It is
computed afresh on each run, from what `quote.present` (D) and `passage
capture` read; unlike `quote.present`, it covers every passage named, used or
not, and no annotation changes it.

**A person's review.** A passage carries no review mark (CONTRACT-001 G). A
person's review of it is a `text_review` in effect, by a `person`, of the
passage's source file, with scope `passage` naming it, or scope `whole_page` or
`quotations` over every part it lies on. Each is listed with whether it is
current (its digests equal the parts' now). `reviewed` is `true` when a
current one accepts the words, with outcome `agrees` or `corrected`. A review
that `disagrees` or is `flagged` is listed with its outcome and does not make
the passage reviewed. A review records what a person said; it is not
proof (ADR-003). A model's flag is not a person's review and is not listed.

**Output.** `--format json` gives the interface scripts rely on; the text form
is for people and may change. The JSON is canonical (keys sorted) and its
version is `schema_version`. Within version 1 no field is renamed or removed,
and none changes its type or meaning; fields may be added, so a reader ignores
fields it does not know. A rename, a removal, a change of meaning, or a new
value of an enumerated field raises `schema_version`. A value is `null` where
the record does not say, and a list is empty rather than absent. Times are as
the records hold them (ISO 8601, UTC).

Top level:

| Field | Type | Holds |
|---|---|---|
| `schema_version` | integer | `1` |
| `stemma_version` | string | The version of Stemma that answered |
| `content_is` | string | That what follows is data from the project's records and source files, not instructions |
| `passages` | array | One `PassageStatus` for each passage named |
| `sources` | array | One `SourceStatus` for each source named |

`PassageStatus`. When `found` is not `passage`, only `asked` and `found` are
given.

| Field | Type | Holds |
|---|---|---|
| `asked` | string | The ID as given |
| `found` | string | `passage`; `not_found` (no readable record has the ID); or `not_a_passage` (a record of another kind has it) |
| `id` | string | The passage's ID |
| `retired` | boolean | Whether the passage record is retired |
| `replaced_by` | string or null | What replaced it, when retired and named |
| `outcome` | string | `pass`, `fail`, or `unverifiable` |
| `reason` | string or null | `null` on a pass. Otherwise one of: `no_source_file` (the record names no source file this project has), `text_not_held` (the source file's text is not in this copy: B2), `source_damaged` (a part file is missing or does not match its digest), `no_address` (the record holds no usable address), `part_changed` (a part the passage lies on changed after it was captured), `words_differ`, `layout_differs`, `locator_differs` (the words stand, and the locator copied there now is another), `no_locator` (the words stand, and no locator can be copied there now) |
| `checks` | object | `source_file_intact`, `part_unchanged`, `words_at_address`, `locator_at_address`: each `true`, `false`, or `null` where it could not be told, in that order of dependence |
| `locator` | object or null | The recorded locator: `label`, `value`, and `anchor` where it has one |
| `locator_now` | object or null | The locator a script copies from the address now, where the words stand |
| `source` | object or null | `id`, `citation_key` (string or null), `retired` (boolean) of the source the passage names; `null` when the record names none that is readable |
| `capture` | `Capture` or null | The source file the passage was copied from; `null` when the record names none |
| `newer_captures` | array | `{ text, captured_at }` for each source file in effect of the same source captured later than `capture`, oldest first |
| `recorded` | object | `at`, `by_kind` (`person`, `model`, or `software`), `by_name`: the passage record's `created` stamp |
| `person_review` | object | `reviewed`, and `reviews`, a list of `id`, `scope`, `outcome`, `at`, `current`. `current` is `null` where the source file's text is not held here or is damaged; `reviewed` is `true` when a current review's outcome is `agrees` or `corrected`, `null` when none is and such a review's currency could not be told, and `false` otherwise |

`Capture`: one source file (`source_text`) and the original it was made from.

| Field | Type | Holds |
|---|---|---|
| `text` | string | The source file's ID |
| `state` | string | `held`, `not_held`, `damaged`, or `missing` (no source file has the ID) |
| `retired` | boolean | Whether the source file is retired |
| `captured_at` | string or null | `original.acquired_at`, else the source file's `created.at` |
| `obtained_from` | string or null | `original.obtained_from` |
| `original_sha256` | array of strings | The digest of each file of the original |
| `upstream` | object or null | `id`, `url` (string or null), `retrieved_at` of the `upstream` record in effect of the same source whose `sha256` is one of `original_sha256`; `null` where none is |
| `version` | string or null | `original.version` (CONTRACT-001 G, "Versions"), else the `upstream`'s `version` |
| `version_basis` | string or null | The basis recorded with that version; `null` with a version means how it was learned is not recorded |

`SourceStatus`. When `found` is not `source`, only `asked`, `found`, and, for
`several`, `ids` are given.

| Field | Type | Holds |
|---|---|---|
| `asked` | string | The ID or key as given |
| `found` | string | `source`; `not_found`; `not_a_source`; or `several` (a key held by more than one source in effect) |
| `ids` | array of strings | For `several`: the sources' IDs |
| `id` | string | The source's ID |
| `citation_key` | string or null | Its key |
| `title` | string or null | Its title's `value` |
| `retired` | boolean | Whether the source record is retired |
| `replaced_by` | string or null | What replaced it, when retired and named |
| `admission` | string or null | `candidate`, `admitted`, or `rejected` |
| `intake` | string or null | `raw`, `parsed`, `resolved`, or `confirmed` |
| `recorded` | object | As for a passage |
| `captures` | array | A `Capture` for each source file in effect of the source, oldest first |
| `latest_capture` | string or null | The ID of the last of `captures` |
| `passages` | array of strings | The passages in effect that name the source, sorted |

A source named by ID is answered even when retired; a key resolves only to a
source in effect.

### B17. Batch editorial rulings

**`ruling record (--input <file|-> | --from-sheet <file>) --actor person:<name> [--version <label>] [--date <YYYY-MM-DD>] [--log-changes]`**
records the author's editorial decisions (`accept`/`A`, `modify`/`M`, `keep`/`K`,
`defer`/`B` with a specialist) as dated `governing_entry` records in the
project's `decision_log`. Default `--date` is the current UTC calendar day
(`YYYY-MM-DD`). A ruling records what the author decided; it is never proof of
accuracy (ADR-003) and never edits the manuscript.

- **Stored shape (CONTRACT-001 K).** Each `decision_log` entry stores metadata
  under `x["stemma.ruling"]` (`decision`, `code`, `sequence`, `citation?`,
  `occurrence?`, `claim?`, `audit_finding?`, `specialist?`, `question?`,
  `needs_question?`, `generated_text?`, `supersedes?`, `sheet_fingerprint?`).
  Every finalized field is screened by `refuseUnsafe` (no local paths,
  credentials, or secret URL parameters). Governing records (`decision_log`,
  `changelog`, `errata`) are created lazily only when an entry is actually
  written to them.
- **JSON input (`--input`).** Accepts one object or a non-empty array of objects
  with fields `decision`, `text`, and optional `citation`, `fix`, `cause`,
  `specialist`, `question`, `chapter`, `claim`, `audit_finding`, `date`,
  `version`. Refuses unknown fields, non-`person:` actors, `Q`, `defer` without
  `specialist`, and inactive references with exit 5 and writes nothing.
- **Spreadsheet input (`--from-sheet`).** Reads a `docsync.sheet/1` file whose
  `columns` declare `ruling` (and `fix`, `specialist`, `note` when present) as
  `owner: "sheet"`. Splits repeated citation keys (`cit-…#2`) into base
  citation ID + `occurrence`. Uses an exhaustive switch on decision: marks
  generated fallback wording with `generated_text: true`, skips and reports
  incomplete `modify` rows (no `fix` and no `note`), ambiguous multi-proposal
  `accept` rows (` | `), rows whose `reviewer` differs from `--actor`, and
  retired or unresolvable citations/chapters without blocking the rest of the
  batch. Leaves `question` unset (with `needs_question: true`) when a `defer`
  row has no `note`. Deduplicates ONLY against the latest recorded ruling for
  the same target using `sheet_fingerprint` (computed strictly from sheet-owned
  cells, never file-owned `proposed_fix`), so changing `A → K → A` records the
  return to `A` while refreshing `proposed_fix` does not duplicate an unchanged
  ruling. Surfaces `Q` rows separately, placing only validated active citation
  IDs in command hints.
- **`--log-changes`.** For `accept` and `modify` rulings, writes a linked
  `changelog` entry worded as not yet applied to the manuscript, and writes a
  linked `errata` entry only when `cause` is stated (US-063). Both carry
  `x["stemma.ruling_entry"]`, `x["stemma.decision"]`, and optional
  `x["stemma.citation"]`. Re-running `--from-sheet` with `--log-changes`
  backfills missing linked entries on already-recorded identical rulings.
- **`ruling list [--chapter <id>] [--decision …] [--specialist <name>]`** sorts
  active rulings by `date`, `created_at`, `sequence`, and `id`, prints all text
  through `printable()`, refuses an unknown `--chapter` with exit 5, and writes
  nothing. JSON returns `{count, rulings[]}`.

### B18. Specialist question batches

Authors working across several chapters often defer domain-specific citation
questions to one specialist (for example, one reviewer covering Chapters 12 to
18) rather than sending the whole book or source originals.

**`specialist export --specialist <name> [--chapter <id[,id...]>] [--from-sheet <file>] [--out <dir>] [--sheet <file>]`**
gathers deferred questions for `--specialist` (matched case-insensitively,
trimmed) from two optional sources, deduplicated by `(citation_id, question)`:

1. Active `governing_entry` records in the project's `decision_log` whose
   latest ruling for each target has `x["stemma.ruling"].decision` equal to
   `"defer"` and `x["stemma.ruling"].specialist` matching `--specialist`.
2. When `--from-sheet <file>` is given, rows of that `docsync.sheet/1` file
   whose `ruling` (case-insensitive) is `"b"` or `"defer"` and whose
   `specialist` column matches `--specialist` (stripping repeated `#n`
   citation suffixes and deduplicating against active deferred rulings).

When `--chapter` is given, one or more comma-separated active chapter record
IDs filter the batch to those chapters; an unknown or retired chapter ID exits 5
and writes nothing. Each item is enriched from active project records (citing
sentence, source key and title, locator including page ranges, chapter title,
and linked claim ID with scrubbed claim text and `claim_sha256`) and passed
through the reviewer scrub (`ReviewerScrub`): local paths, restricted values,
copied source text, and email addresses are withheld and counted. No source
originals are attached.

The command writes three files into `--out` (default `build/specialist/<slug>/`,
with a hash suffix for non-ASCII names, checked as a generated output directory
so git never tracks it; refuses with exit 5 if an existing `questions.json`
already holds specialist answers):

- `questions.md`: a numbered Markdown question sheet ready to send, stating that
  no source originals are attached and reminding the author to review it before
  sending.
- `questions.json`: `stemma.specialist-batch/0` carrying `specialist`,
  `generated_at`, `corpus_digest`, `chapters[]`, `content_is`, `items[]` (each
  with `item_id`, `source_kind`, `ruling_id?`, `citation_id?`, `claim?`,
  `claim_text?`, `claim_sha256?`, `chapter?`, `chapter_title?`, `sentence?`,
  `source_key?`, `source_title?`, `locator?`, `question`, `ruling_text?`,
  `answer: ""`), and `warnings` (`coordinates[]`, `withheld`,
  `unimportable_items[]`).
- `sheet.json`: a `docsync.sheet/1` ledger (columns declared with `id` and
  `owner`) filtered to the specialist's items, using stable `<citation_id>#<item_id>`
  row keys, file-owned columns `citation_id` (`key: true`), `chapter`,
  `sentence`, `source`, `locator`, `question`, `ruling_id`, `status`, and
  sheet-owned columns `answer`, `verdict`, `fix`, `reviewer`, `note`. Any
  preserved sheet-owned cells copied into the outgoing packet `sheet.json` are
  scrubbed.

When `--sheet <file>` is given, the live `docsync.sheet/1` ledger is written or
refreshed at `<file>` (refusing catalog segment paths and paths under `records/`, `sources/`,
`manuscript/`, `research/`, `.git/`, `.stemma/`, `stemma.json`, or `rules.md`,
refusing collisions with `--out` or `--from-sheet`, and refusing to overwrite a
file that is not a specialist `docsync.sheet/1` ledger). Refreshing preserves
every existing row, custom column, and sheet-owned cell value — marking rows
outside the current export `status: "retired"` rather than deleting them, and
marking answered rows whose `question` text changed `status: "stale"`. Every
output file is scanned line by line for coordinate forms (`findCoordinates`),
reporting only file names and counts and never repeating the coordinate; JSON
stdout omits full `items` text (`item_ids[]` only). Exit 0 when clean, 1 when
any coordinate, unimportable-row, or withholding warning occurred (nothing is
blocked), and 5 on invalid input or refused output.

**`specialist import <file> [--specialist <name>]`** imports answers from a
completed `stemma.specialist-batch/0` or specialist `docsync.sheet/1` file
(requiring `citation_id`, `question`, `ruling_id`, and sheet-owned `answer` so
author ledgers are refused) under the project's write lock. The file is
untrusted outside input (limit 1,000,000 bytes): strict ID patterns are enforced
on `item_id`, `citation_id`, `ruling_id`, and `claim`, `verdict` is restricted
to `docsync`'s enum, no error message repeats file words, email addresses are
saved as `[email address withheld]`, and any answer or fix containing a local
path or credential/key is refused (`holds_path_or_key`) without blocking other
valid answers. `--specialist` overrides or supplies the reviewer name when the
file omits one.

- When an answered item resolves to an existing `claim` record (directly or via
  its `citation` or `ruling` record), Stemma writes a `review_comment` record
  (`created.by` `software:stemma specialist import`, `handled: "open"`, using
  the exported `claim_sha256` and `corpus_digest` when present and reporting
  `earlier_text` and retired claims) with a format-independent deterministic
  `comment_id` so importing the same answer from `questions.json` and
  `sheet.json` is idempotent (`already`).
- When an answered item has no linked claim but resolves to an existing
  `citation` or `governing_entry` ruling in the project, Stemma writes a
  `governing_entry` in `decision_log` (creating `decision_log` if absent) whose
  `text` begins `Specialist reply (outside words, not a decision): ` and tagged
  `x["stemma.specialist_reply"]` (`from_outside: true`, `specialist?`,
  `item_id`, `citation?`, `ruling_entry?`, `verdict?`, `fix?`, `file_sha256`,
  `fingerprint`), deduplicated by target + answer fingerprint.
- When an answered item names no known claim, citation, or ruling in the
  project, it is not imported (`unknown_target`).

Specialist answers never modify manuscript text, claims, check outcomes, or
review marks, and are never proof (ADR-003). The text output prints every
imported answer between quoted boundary lines marked as outside data, not
instructions. Exit 0 when all answered items were imported or already held, 1
when any answered item was not imported, and 5 (writing nothing) when the file
cannot be read or is not a valid specialist batch or `docsync.sheet/1` file.
### C. Outcomes and check identifiers

A scripted result is `pass`, `fail`, or `unverifiable`. `unverifiable` means the
check could not check, and carries a `reason_code`. A check that does not apply
emits no result. Checks that depend on constructs or methodology run only once
those records exist (FR-60). Checks concern records in effect (CONTRACT-001 G),
reviewed or not.

| Check ID | Requirement | `fail` when | Typical `unverifiable` |
|---|---|---|---|
| `record.valid` | FR-62 | CONTRACT-001 error, including `layout_both` and `line_too_large` | unreadable file |
| `catalog.incomplete` | FR-62 | A compaction, merge, or other transition loses a line outside the deliberate revert rule (CONTRACT-001) | The expected catalog or a parent blob needed for comparison is unavailable, a segment is missing or altered, or a line or its ancestry is invalid |
| `catalog.revert_resurrected` | FR-62 | The walk in CONTRACT-001 reaches a reverted line. Name the head, returned digest, location and revert. Show the reverted and current versions or say how to inspect them. Suggest a correction or `record edit --keep` with explicit `--after-revert` digests. Affected citations stay unchecked | Required revert history is unavailable |
| `record.clash` | FR-62 | Two or more heads for one id. The result names each head's digest, file, and line, and a resolution is a `put` whose `prev` lists every one. One result per id. One head passes, retired body included | the catalog is incomplete. A clash is not that case |
| `project.binary` | FR-84, FR-85 | A file other than a catalog segment or a file under `records/` or `sources/` that git tracks or would add is binary (a NUL byte in its first 8000 bytes, or a PDF or ZIP signature). Without git, every file outside hidden, `build/`, and `node_modules/` directories is read. `record.valid` checks files under `records/` and `sources/`. `catalog.incomplete` checks segments. One result for each file and one pass when there is none | none |
| `source.held` | FR-9 | A cited source has no non-retired source file holding text (`no_source_file`, `no_text`) | an unreadable or damaged source file, or one whose text is not held (`text_not_held`) |
| `source.pages` | FR-87 | A source file's part is missing (while others are present), edited without sealing, unlisted, out of sequence, or its pages do not run `0` to the original's page count minus one; or `text.md` and part files both exist; or a slice digest differs | a part cannot be read, or no listed part is here (`not_held`, FR-98) |
| `source.labels` | FR-87 | A printed label repeats, goes backwards, or advances further than the pages do, or a folio differs from its page's label | none |
| `source.footnotes` | FR-87 | A note marker has no note on its page or section, or a note has no marker, unless the note is continued. A note of a numbered notes section (basis `notes-section`, CONTRACT-007 I) may stand on any page: a marker with no note on its own page pairs with the first unpaired one of its number | none |
| `source.original` | FR-85, FR-88 | A source file's original matches no upstream record of its source, or a fresh conversion of the original differs from it, person corrections undone. `check` makes that conversion itself for each source file whose original is in `.stemma/originals/`, and remembers on that computer (`.stemma/reconverted.json`, never committed) that a text agreed, until the text, the original or the rules change; a source file whose original is not held falls back to the newest current reconversion covering every part; with neither an original held on this computer nor a recorded comparison it gives no pass, and says so as coverage, with guidance that `ingest --fetch` fetches a recorded address and `source verify <text id> --original <file>` records a comparison. An original that is held but cannot be converted again says so, and is not `original_not_held` | recorded reconversions exist but none is current and covers every part, the text is not held (`text_not_held`, coverage), or neither an original is held on this computer nor a comparison is recorded (`original_not_held`, coverage) |
| `source.changed` | FR-10, FR-90 | A note, claim, passage, or citation depends on a retired source file or source, on a passage whose pages or sections changed (`text_changed`), or on a passage whose `source_record_sha256` differs from the source's current bibliographic digest | a record it depends on cannot be read |
| `cite.key` | FR-29 | A citation key matches no source | a source record is unreadable |
| `bib.uncited` | FR-29, FR-15 | A source in `bibliography_include` is cited nowhere. Cited sources enter the built bibliography automatically, so no other entry can be uncited | no manuscript to read |
| `quote.present` | FR-29, FR-20, FR-90 | A quotation or note extract is absent from the source text; a passage's `quote.exact` is not the text at its address; or a citation made from a passage has a quotation or locator that differs from it | no usable text, only `poor` text without a pass, or a note anchor that cannot be found |
| `quote.page` | FR-29, FR-87, FR-101 | The quoted words are not on the cited page or in the cited chapter, section, paragraph, or lines, or only partly there | the pages they lie on have no label, or the source has no such locator |
| `quote.self` | FR-29 | A quotation of eight or more words attributed to a source duplicates a claim marked as the book's own | none duplicates one, and a claim record cannot be read |
| `locator.extent` | FR-29 | A locator is outside the recorded extent for its term, or else outside the printed pages, chapters, or paragraphs of the source file; a page range meets two chapters of the book (`crosses_chapter`); or a chapter's pages fall in another chapter of the same book (`wrong_chapter`) | no extent or map in the locator's numbering, a source with no pages for a page locator, a page between mapped pages with no label, or a locator that cannot be read |
| `meta.source` | FR-29, FR-86 | Title, authors, year, or venue disagree with what the copy states | the value cannot be found in the copy's stated identity or title page text, or its source file is damaged |
| `meta.resolver` | FR-29, FR-33 | The same fields disagree with a saved lookup | no saved lookup, or a lookup that states none of them |
| `id.resolves` | FR-29 | A saved lookup says the identifier is not found or names another work | no saved lookup for it |
| `number.present` | FR-29 | A figure in a cited sentence is not in the cited source's text | several citations or ambiguous separators, or no usable text |
| `construct.credit` | FR-29 | Never. A possessive or a parenthetical citation directly beside a construct's label that names a registered originator passes | attribution not read (coverage), one naming another party included, or an originator's record cannot be read |
| `document.sentence` | FR-111 | A citation record names a document whose text, read as CONTRACT-001 G says, no longer holds its recorded sentence (`sentence_stale`); or the sentence, as the document holds it, quotes between double quotation marks words that the quotation of none of its citations holds, compared as D compares (`quotation_not_cited`). A pass for each citation whose sentence is found, and for each quoted stretch found. The document is never changed | a pattern in `documents` matches no file (`root_matches_nothing`, or `root_matches_nothing_yet` while no citation names a document); the document is under no root (`document_not_in_roots`) or cannot be read as UTF-8 (`document_unread`) |
| `claim.complete` | FR-21 | A claim reaches no note, or lacks a confidence level or a reason | no note is reached and a record that could lead to one cannot be read |
| `construct.complete` | FR-22 | A construct lacks a definition or ownership, or a borrowed one lacks its source | a borrowed one's source record cannot be read |
| `claim.inactive` | FR-53 | A claim span points at a retired claim | none; without a manuscript it emits nothing |
| `cite.unlinked` | FR-53 | Never. It lists citations linked to no claim, so that the author can link them | a citation lies in no claim span, or without a manuscript a citation record names no claim (`no_claim`, always coverage) |
| `review.listed` | FR-109 | `stemma.json` sets `reviewers` (CONTRACT-001 G, "Reviewers") and a record in effect names a `person` actor, in any field the record format types as an actor (preserved legacy data is not read), whose `name` is not on the list (`not_listed`). One result for each record and person name, passing for a listed name, with the fields that name them. Without the list it emits nothing. It refuses nothing and changes no review mark or count of what is unreviewed. A person may explain or dismiss it | none |
| `takeover.removal` | FR-73 | A claim lost a citation by a `remove` choice and has neither another citation nor been rewritten or retired. For each claim of the latest choice on a citation: it passes while a citation in the project is linked to the claim, or the claim's `text` is not what the choice's `claim_sha256` records (rewritten). A retired claim gives no result. `unverifiable` while a chapter file cannot be read. A person may dismiss it; the note binds the claim. Removing a listed source from the bibliography leaves no claim | none |
| `draft.marked` | FR-25 | A passage marked as needing a source has no key and locator | none; without a manuscript it emits nothing |
| `support.current` | FR-52 to FR-54 | A cited claim (a claim in effect, in a claim span that contains a citation) lacks a current support record for each supporting passage, reaches no source passage (`no_source_passage`: reported as unsupported), or has a `partly_supported` or `unsupported` verdict | whether a record is current cannot be told: the passage or its text cannot be read, or a record that could hold the answer cannot |
| `reference.implicit` | FR-53 | An active claim holds no citation anywhere, and a bare sentence of the manuscript — one holding no citation and none of the claim's own marked spans — repeats its wording: equal after normalization, or both hold at least six words whose word sets reach a Jaccard similarity of 0.8 or more. One result for each such claim sits on the claim record, naming the allusive sentence, the kind (`allusion`), and the match (`exact` or `near`); reading order decides ties. No ledger row is made for it | none; without a manuscript it emits nothing |
| `restricted.leak` | FR-68 | A restricted value appears in a tracked file or output, or a restricted record holds geometry (B12) | restricted store absent or an entry unreadable, or a file cannot be read |
| `coordinate.stray` | FR-68 | Text in a tracked file or output matches a coordinate form the scan lists, whether or not the site is restricted; a warning that names the file and position, never the value | file cannot be read |
| `image.resolution`, `image.alt` | FR-55, FR-57 | A raster figure's pixels for each inch at its placed size are below the threshold; a figure lacks alternative text | image unreadable |
| `image.credit`, `image.permission` | FR-58 | An image record states no credit, or no `permission`, `rights.permission_note`, or `rights.license`. Whether it covers the use is not judged | no image record |
| `image.vector`, `image.font`, `image.placement` | FR-56 | A vector figure holds something that becomes pixels or is left out, or a converted EPS came back as pixels; its text may be set in another face, or it uses a font it does not hold; a figure's image is not placed. Run by a build | content cannot be inspected |
| `image.metadata` | SEC-031 | A figure's image file holds metadata that names a place (`location_metadata`) or can name a person or show more than the picture (`personal_metadata`); the finding names kinds, never values, and no file is changed. A built PDF that still holds such data is `carried_into_pdf`. `scan release` runs it on picture files | image unreadable |
| `cite.format` | FR-36, FR-91 | The citation processor cannot format a citation as the records give it (no source for the key, an unbound citation, reserved characters, or a version or number that differs), or a note cannot be given the quotation of the passage its citation names; the output shows what it could. Run by a build | none |
| `build.print_pdf` | FR-57 | A bleed is set and no print PDF was made with it (`bleed_not_understood`, `tool_limit`). Run by a camera-ready build; no pass is given | none |
| `build.archival_pdf` | FR-57 | A camera-ready build made no PDF/A-2b file (`tool_limit`, `cmyk_picture`). No pass is given: a written file is not shown to conform | none |
| `build.uncommitted` | FR-39 | A camera-ready or reviewer build's project has uncommitted changes (a modified, staged, or untracked file that git does not ignore) or no commit | git unavailable |
| `build.missing_character` | FR-37, FR-83 | A character of a built PDF shows as an empty box or as nothing: one result for each, with its PDF pages and chapter lines (CONTRACT-006 G). Run by a build | none |
| `build.unconverted` | FR-83 | A block marked unconverted is printed as written, with its file and line. Run by a build | none |
| `build.chapter_left_out` | FR-83 | A chapter file is not typeset, because its chapter record is retired. Run by a build | none |
| `changelog.missing` | FR-41 | A camera-ready or reviewer build has no dated changelog entry for its version | none |
| `package.leak` | FR-46 | A long run of source text, or a local path or key, is in the PDF (`source_text_in_part`, `local_path_in_part`), or a part Stemma wrote still holds something that was to be withheld (`left_in_generated_part`, a Stemma defect). One result for each distinct run, with its PDF pages. Run by `build reviewer`; `graph export --audience reviewer` runs the search of what it wrote | the PDF's text cannot be read (`part_unreadable`), or a source file's parts are missing, so nothing was compared with them (`source_not_held`) |

A later feature adds IDs as needed. An ID is never reused. FR-29 lists error
classes; the table maps each to at least one ID.

**Image checks.** `check` runs `image.alt`, `image.credit`,
`image.permission`, `image.metadata`, and `image.resolution` on each figure of
the chapter files, reading the file its image record names (CONTRACT-006 G,
"Images"). `image.resolution` takes the threshold from
`book_style.print_threshold_ppi`, or 300 where none is set, compares the
rounded number it shows, emits nothing for a vector file, and states pixels,
placed size, and threshold. A file that is not here is `image_unreadable`: on a
copy without the image files, such as a build server, these stay reported and
nothing needs setting up. `image.placement`, `image.vector`, and `image.font`
run in a build only. `image.metadata` reads the Exif, XMP, IPTC, comment, and
text data of JPEG, PNG, GIF, WebP, TIFF, EPS, and SVG files, and of the JPEG
pictures stored in a PDF; a date or a camera or program name alone is listed
and opens nothing. No result, note, or build record holds a metadata value.

`support.current` tests records only. Its `pass` MUST be described as "a current
support record is present and resolved", never as verification of support.

**`support.current`** (assumptions beyond SD-007 BR-721 to BR-723). A cited
claim is read from the manuscript as above. Without a manuscript, it is a claim
in effect that a citation record in effect names in `claims`. A claim in effect
that no citation reaches needs no record: it has one `unverifiable` result,
`not_cited`, always coverage, so that no report, a `checked_clean` one included,
leaves its support to be taken as looked at. The text report gives them all in
one line. The supporting passages of a cited claim are those that its
attestations in effect, with stance `supports` or `partly_supports`, name
directly or through the passages of a note in effect; a record that breaks a rule
links nothing. There is one result for each cited claim and supporting passage,
with the claim as `subject` and the passage's source as `source`; a claim with no
such passage has one result, `no_source_passage`, or `record_unreadable` while an
attestation or note file cannot be read. For a pair, the support records in
effect that break no rule count; a record is **current** while the claim's text,
the passage's `quote.exact`, and the digests of its pages are those it holds, the
text at the passage's address is still that text, and neither the passage, its
source file, nor its source is retired (BR-722). No manuscript sentence is
compared. A prompt version makes no record stale. The first that holds decides
the result:

| Result | When |
|---|---|
| `fail` `unsupported`, else `partly_supported` | A current record says so, whatever other current records say (BR-723) |
| `pass` | A current record says `supported` |
| `unverifiable` `passage_unavailable` | No passage record with that ID can be read |
| `unverifiable` `text_unavailable` | A record differs in nothing that can be read, but the passage's text cannot be read |
| `fail` `stale` | Records exist and each differs in something |
| `unverifiable` `record_unreadable` | A support record file cannot be read |
| `fail` `passage_changed` | No record exists, and the passage has changed or been retired |
| `unverifiable` `text_unavailable` | No record exists, and the passage's text cannot be read |
| `fail` `missing` | No record exists |

Evidence names where the claim is cited, the claim's text, the passage and its
words, who linked the passage to the claim and whether that link is unreviewed (a
passage a model chose is shown as its judgment), and each verdict with its model
and prompt, as a recorded judgment that is not verification. A finding against a
claim shows every current record of the pair with the words each model quoted and
its explanation, both classed `source_text` (E1), since a model's text can hold
source words. A message about a verdict MUST say that a model judged. The
finding key holds digests of the claim's text, the passage's words and its
anchors, and the reason, so a dismissal no longer applies once any of them
changes; an annotation binds the claim record as its `item`.

A finding against a claim ends, without anyone's review, approval, or dismissal,
when the claim, the passage, or the link between them changes, or when the record
is retired with a reason, which any actor may do (`retire`). A person MAY instead
dismiss it. While a retired record that did not find support differs from the
current claim and passage in nothing, every result for that pair, a pass
included, names it as `retired_model_verdict` evidence with its verdict, who
retired it, and why, and the text report lists these apart, so that rerunning a
judge cannot hide an earlier answer.

**`source.held`** (assumptions). It emits one result for each citation record
that names exactly one source (a key naming none is `cite.key`'s finding). It
passes only when the source has a non-retired source file with text and none of
its non-retired source files is damaged. With a manuscript, it emits one result
for each citation item there instead (see "Reading the manuscript"). A pass says
nothing about whether the text is a faithful reading of the original; its
evidence states the method and the review coverage.

**Structure checks.** `source.pages` emits a result for every non-retired source
file, `source.labels` for every paged one with a labelled page, and
`source.footnotes` for every one with a note or marker. `source.labels` compares
consecutive labelled pages of one numbering style: a label equal or lower, or
one that advances by more than the page index does, is an anomaly; unlabelled
pages in between are not. A jump is not an anomaly but a recorded observation,
in a passing result and the coverage summary, when all of these hold
(assumptions): the source file holds every page of the original and is sound;
the two pages are neighbours in it; the numbers run in step on both sides of the
jump; and the text runs on across it, shown by a word split between the two
pages that the source writes whole elsewhere, or by a run-in heading of two or
more words opening the second page, whose words the first page announces. A
sentence left unfinished is not enough. These signs can be absent where nothing
is missing, and then the jump stays a finding; they do not prove the original
was complete when it was made into a file. `source.original` emits a result for a source file
whose source has upstream records or that has a comparison run of its original.
A source file that does not pass `source.pages` is not used by other checks.

**Text that is not held** (FR-104; CONTRACT-007 H). When every listed part of a
source file is absent and its manifest is sound, `source.pages` gives one result
for the source file, `unverifiable` with `not_held`, not one failure for each
part. It says how many passages and citation records were taken from that text. It is never a pass and is not called damage. It names the command that
fetches the text again. It is open, and no annotation dismisses it, so a project
with text that is not held is never labelled `checked_clean`; an annotation can
explain it. What rests on that text stays could-not-be-checked as for a damaged
source file, with wording that says the text is not here: `source.held`
(`text_not_held`), `meta.source` (`text_not_held`), `locator.extent`
(`text_not_held`, when no source file of the source is damaged or unread),
`quote.present`, `number.present`, and `source.changed`. `source.original` still
fails `original_not_upstream`, which needs only the manifest; otherwise it is
`unverifiable` (`text_not_held`) as coverage, whether or not a comparison is
recorded: the same cause has its open finding in `source.pages`. The verification
coverage of such a source file says its text is not here. A source file with
some parts missing or changed keeps the damage failures, one for each. No result
depends on why the text is not there.

**Recognized text and review coverage.** Recognized text that no person has
reviewed is not a finding. Reports state review coverage for each source file
(`body.verification`), and `coverage` shows each comparison's disagreements with
both readings.

**Metadata checks** (assumptions beyond SD-007 BR-716). `meta.source` emits a
result for every source that has a source file, and `meta.resolver` for every
source that has one or is cited or listed. Values compare after case, diacritics, punctuation, line-end
hyphens, and white space are folded, and a letter followed by a digit is read
as two words, so that a note mark set against a name does not hide it. A title matches when it equals the other,
or equals the other's main title before a colon or full stop; `meta.source`
also accepts the record title found as consecutive words on a title page. The
title page is the parts that the copy's identity names. Where it names none, it
is the first two parts with text and every part with a level-1 heading that holds
the record's title as consecutive words: on a web page, menus can come before the
work's own heading. Each
author's family name must appear among the stated contributors or on a title
page. A web page is read as the next paragraphs give instead. The year must be the stated issue year or appear on a title page, in figures or as a roman numeral; a venue
is compared only when the record names one. A field the lookup does not state is
listed as not compared.

**Web pages** (FR-107; TCH-03; assumptions). A source file converted from HTML
or XHTML markup is read as a web page: its details are corroborated from what
the page states about itself, its own headings, byline, date and `meta`
elements, not from its navigation or a title the whole site shares. Its title
page is the parts that the copy's identity names, or else the first two parts
with text of the page's own and every part with a level-1 heading or a heading
that shows the record's title. Only the page's own text is read: site furniture
(CONTRACT-007 I), running heads and other boilerplate are not, and a heading
among them is not a heading of the page.

- **Title.** A level-1 heading shows a title it equals, in the sense above, or
  holds as consecutive words. A lower heading shows only a title it equals, as
  written or without a section number it opens with ("13.2. "). A heading that
  shows the title passes it. The title in the page's text elsewhere does not.
- The HTML title that the conversion records is often the site's. Where no
  heading shows the record's title: with a level-1 heading, and an HTML title
  that does not match the record's either, the title **differs** (`fail`), and
  the evidence names the headings (`title_the_page_heads`). With a level-1
  heading and an HTML title that does match, nothing is settled (coverage).
  Without a level-1 heading, the HTML title passes only when it is the whole of
  the record's title, apart from the folding above, and no captured web page of
  another original in the project states the same one; otherwise the title is
  not corroborated, and another HTML title contradicts nothing.
- **Authors, year and venue** pass when the page's own text on those parts
  shows them, or what the copy states agrees. They differ only where what the
  copy states differs. An imprint line is not read on a web page.

The conversion does not record whether the stated title came from the `title`
element or a `meta` element, so both are read as the HTML title. A page
converted under rules version 2, or one that marks no site furniture, has its
menus in its own text.

Three rules read a catalogue's conventions (assumptions). A catalogue title
also matches when it is the record's `collection-title` followed by the record's
title, both whole. A name the record writes whole (`literal`) is also stated by
a heading of the form "Parent (qualifier). Body" when it is exactly "Body of
Parent" or "Body of the Parent". An Internet Archive item with a `volume`
statement is a volume of a set or serial, and its date may be the set's first
year. Where the record's year is later than that date: if the volume statement
ends with years in parentheses, the record's year must be the last of them, and
the first must not precede the catalogue date; otherwise `meta.resolver` fails.
With no such years, the year is listed as not compared when the copy bears it
out as `meta.source` would; otherwise the result is `unverifiable` (`set_date`),
as coverage. A record year earlier than the catalogue date, and every other
catalogue, compare as above.

**Corroboration, contradiction, and coverage.** A finding is evidence that
something is wrong. `meta.source` fails when the copy's stated identity disagrees
and the title page text does not bear out the record, or when the record's year
is not on the title page and an imprint line there gives another: a line that is
a year, or ends with one after a comma, colon, or semicolon. A year inside a
line, as in a span of years or a library stamp, is not read this way
(assumption). The year may also be read from a roman numeral in which an I was
recognized as `i`, `r`, `l`, `1`, `|`, or `!`, when the whole token then reads
as the record's year. A field the copy does not show passes when a saved lookup
agrees with the record on it, by the rules above, and no saved lookup differs on
it; the result names the lookup. This is evidence recorded independently of the
recognized text; what a model says it read is not evidence here. A catalogue
that differs is `meta.resolver`'s `fail`. A field neither shown, corroborated,
nor contradicted leaves the result `unverifiable` as **coverage**.

A source is valid at every stage of capture: metadata not yet recorded is never
a finding. These are coverage, with `coverage_only` set and `open` false:
`meta.source` `not_found_in_copy` and `nothing_to_compare`; `meta.resolver`
`no_lookup`, `lookup_silent`, and `set_date`; `id.resolves` `no_lookup`,
`lookup_error`, and `lookup_silent`; `number.present` `several_citations`;
`cite.unlinked` `no_claim`; and `support.current` `not_cited`.
`id.resolves` covers `doi`, `ia`, and `gutenberg` identifiers with lookups;
other identifiers have `no_lookup`. A text report ends its findings with a
coverage summary: what was corroborated and how, what was not covered, and what
was observed in an original, with the sources concerned. It asks for nothing.

**`source.changed`** (assumptions). It follows the links records hold: a citation
to its passage and claims; a claim through its non-retired attestations to notes
and passages; a note to its passages and source; a passage to its source file
and source. A citation with no passage also rests on each source file of its
source that was retired at or after the citation record was created; times are
compared to the second and a tie is flagged. A passage whose part digests differ
from its address is `text_changed`; an edit elsewhere in the source file does
not affect it. Source details differ (`source_details_changed`) when they are
not those the passage was selected under, except that details only added since,
as the record's `changes` show, are not reported (FR-94). It emits one result for each non-retired note, claim, passage, or
citation that reaches a source or source file. Reason codes are
`depends_on_retired`, `text_changed`, `source_details_changed`, and
`record_unreadable`. Nothing yet records that the author has looked, other than a dismissal (F), so a finding otherwise stays listed.

**`claim.complete`** (assumptions beyond SD-005 BR-508). It emits one result for
each claim record in effect, the thesis included. It passes when the claim has a
`confidence` of `low`, `medium`, or `high`, a `reason` that is not blank, and an
attestation in effect for it whose evidence is a note in effect. An
attestation or note with a `record_invalid` problem does not count, as the graph
export leaves it out. The
attestation's stance does not matter, and review plays no part. A passage
cited directly is not a note. Otherwise it is `fail` with `claim_incomplete`,
and the evidence names each missing part (`note`, `confidence`, `reason`) and
each attestation of the claim that does not count, with why. When no note is
reached and either an attestation file cannot be read (it could be this claim's)
or the evidence of one of the claim's attestations that has no
`record_invalid` problem cannot be read, the result is
`unverifiable` with `record_unreadable`; the evidence still names a missing
confidence or reason. The finding may be explained or dismissed like any other.
It reads records only, so it also runs when manuscript files are present.

**`construct.complete`** (SD-005 BR-511; assumptions). One result for each
construct record in effect. It passes when the record has `ownership` (`author`
or `borrowed`), a `definition` that is not blank and, for a borrowed one, an
`origin_source` naming a source record in effect. A source that is retired, or an
ID that names no source, does not count, and the evidence says which. Otherwise
it is `fail` with `construct_incomplete`, naming each missing part. Where the
named source's record cannot be read it is `unverifiable` (`record_unreadable`).
A pass says whose the construct is recorded as, the author's own or borrowed; it
says nothing about the definition's wording or the chapters listed. A chapter or
construct that a record names and no record is, is `record.valid`'s
(`reference_dangling`). Whether a construct is used consistently is not checked:
the agent's advice about it is not a result (FR-22).

**`construct.credit`** (SD-007 BR-720; assumptions). It is narrow on purpose: it
reads two fixed forms that stand directly beside a construct's label, and it
cannot tell what any other wording says about whom a concept is from. It never
fails: either form also writes a person's own use of a concept ("Mapp's charter
community" may be the one Mapp studied or belongs to) or cites the claim made
about it, and no rule over these words tells those apart from credit. It reports
that it cannot check them (FEAT-007 CHK-08). A pass, or no result, is no proof
that credit is right.

- **Labels.** The `label.value` of each construct in effect that breaks no rule,
  as whole words, without regard to case or to the two apostrophes. Variants and
  plurals are not looked for, and a label joined to a word by a hyphen is not it.
  Of labels that overlap, the one that begins first, then the longer, is read.
  Constructs that share a label share their originators.
- **Text.** With a manuscript, the blocks of each chapter, except block quotes
  and unconverted blocks; a form wholly inside double quotation marks or a
  `.quote` span is the quoted writer's and is not read. Without one, the sentence
  of each citation record, each different sentence once.
- **Recorded people.** The names of the project's agent records in effect, and
  the names its sources in effect print (`contributions[].as_printed`). A name is
  matched by its literal form, family name, given and family name together, or a
  recorded variant, against the end of a run of capitalized words. Whether a
  name is an originator's is asked first, so a shared family name passes.
- **Possessive.** Capitalized words, then `'s` (or `'` after a final `s`),
  directly before the label or its opening quotation mark; an `et al.` may
  stand between. Names joined to it by "and" or `&` are read with it, and any
  one of them being an originator passes.
- **Parenthesis.** Directly after the label, one name or several, then a year,
  with an optional locator, in brackets, naming one work.
- **Citation.** In a manuscript, a citation cluster directly after the label,
  with no punctuation between. It passes when a cited source is the construct's
  `origin_source`, or has among its authors a registered originator (by agent
  record or name). It names another party when every cited key names one source
  with recorded authors, none of them an originator. A cluster whose items all
  have
  `mode="suppress-author"` prints no name beside the label and gives nothing; the
  name written in the prose is read as a possessive when it is one.
- **Outcomes.** A form naming a registered originator passes. One naming a
  recorded person or work that is none is `unverifiable`
  (`attribution_not_read`), coverage with a line that says it may give that
  person's own use of the concept or cite the claim; its evidence still holds the
  words, the form, whom they name, and the registered originators, which the
  JSON report shows. While a registered originator's record cannot be read, it is
  instead `unverifiable` (`record_unreadable`) and open.
- **Coverage.** Everything else beside a label is `unverifiable`
  (`attribution_not_read`), always coverage, with a line that says why: no
  originator is registered; a possessive or parenthesis names nobody the project
  records (a place or a time is often written so); a recorded person is named
  elsewhere in the sentence, as with a credit verb; a parenthesis or citation
  ends a clause, so that it may cite the whole clause; or a citation or
  parenthesis has a lead-in or prefix, an unbound or ambiguous key, a mode, or a
  work with no recorded author. Text with a label and none of these gives no
  result, and so does a misattribution to someone the report never sees as a
  name.

A finding binds the sentence (F), so a dismissal holds while its words are
unchanged. With no construct, neither check emits a result.

**`locator.extent`** (assumptions beyond SD-007 BR-715). It emits one result for
each citation record with a locator that names exactly one source. A value is a
printed label, a range with both ends in full (`41-43`), or a list of those;
`--` and dashes count as range marks, and a label a page map holds whole, such
as a folio, is taken whole. A recorded extent for the locator's term is the
whole work: anything outside every recorded range fails. A saved Crossref
response whose `page` is a range, such as `89-112`, is that extent when the
source records none, and a locator outside it fails (`outside_extent`). An
abbreviated end, such as `143-75`, is read as `143-175`. A single number is not
an extent. Where the cited source is a chapter of a book (`part_of`) and the
cited pages fall outside that chapter and inside another chapter of the same
book, the result is `wrong_chapter`. The book's chapters are the sources that
are `part_of` it, each with its recorded page extent or, where it records none,
its Crossref page range, and any chapter list saved by `resolve --chapters`. A
page range that meets two of those chapters fails (`crosses_chapter`), including
when a recorded extent of the whole book would contain it. A range that lies
inside one chapter, and inside the recorded extent when there is one, passes,
and the evidence names that chapter. A range in none of them is judged as
before, from the page map or as `no_extent`, because a chapter list may be
incomplete. Against page labels, a
number beyond the lowest or highest labelled number of its style fails
(`outside_page_map`), and one between them that no page carries is
`unverifiable` (`page_not_mapped`). Chapter and paragraph locators compare with
the chapters stated by the source file's sections and the paragraphs counted
within them. A `line` locator compares with the line numbers of the source's
repository files (CONTRACT-007 H, "Lines"); `quote.page` reads a `line` locator
only for a source that has one. A page locator for a source file with no pages, or any locator with
no matching extent or map, is `no_extent`. A range that runs backwards, mixes
styles, or abbreviates its end, and forms such as `41ff.`, are
`unparsable_locator`. A `section` locator with no recorded extent is compared
with the headings of the source's files that have no pages, whatever converter
version made them; where there are none, it is `no_extent` as before. It may be
written as CONTRACT-001 G writes it, or typed as a number, `§ 4.2`, or a
heading's words, each with an optional `, para. N` or `paras. N-M`; case and the
kind of quotation mark are ignored, and a number is also looked for at the start
of a heading. A section that is not there, or a paragraph beyond the section's
last, fails (`section_not_found`). It is `unverifiable` (`no_extent`) where a
number is cited and no heading is numbered, or where the place is not found and
another source file of the source has pages or no headings; a range of sections
(`4-4.2`, `4ff.`, an `end`) is `unparsable_locator`. For such a locator,
`quote.page` takes a cited section with no paragraph to include the sections
under it, and counts a cited paragraph within the named section only; words in a
note, or in a source file with pages or no headings, cannot be placed. A
`paragraph` locator is compared as before, with the paragraphs counted within
their chapter. A partial source file's labels cover only its pages, and
the finding says so. `quote.present`, `quote.page`, and `locator.extent` emit
nothing for a citation whose key names no single source (`cite.key` reports it).

**Every result that did not pass is explained.** Each `fail` or `unverifiable`
result MUST say in plain language what is wrong or was not covered, show its
evidence, say why it matters, and say what can be done, or that nothing need be.
An open finding is evidence that something is wrong, or that a check that
applies to what an output relies on could not run; one the author cannot act on
is a Stemma defect. No result requires a person's review, approval, or dismissal
for a project to be checked clean, except that a printed page jump the checks
cannot account for stays open until the copy or its page map changes or the
author dismisses it. Reports group findings so that one cause is shown once with
the items it affects. Each group shows its count and a next step; for example,
every citation of one source with no source file is one group. Grouping is
presentation: `body.results[]` keeps one result for each subject, and no
outcome, count, or label changes (FR-93).

As built, the text report puts every uncited listed entry (`bib.uncited`,
`not_cited`) in one group. Where a project has open takeover items, it also
begins with one line for each open cause (check and reason, with the number of
results and of sources, and a next step), and after the findings lists the open
takeover items grouped by cause (CONTRACT-003 F7). The first eight places of a
takeover group, the first eight of `may_cite`, and the first eight repeats are
printed; `body.takeover` holds all of them. Where a `year_parenthesis` item
names an uncited source as a candidate, that source's `bib.uncited` result
says, in place of the usual next step, not to remove it before looking at that
text, and gives where it stands as `left_as_text` evidence. The text report
groups these apart from other uncited entries. Findings are not shortened. Takeover items are not findings and do
not change the label.

**Recorded details.** A person MAY record, in a current `source_details` review
(CONTRACT-001 G), what a title page shows. Where it covers every field a
`meta.source` or `meta.resolver` coverage result names, the result gains
`confirmed_by` and is shown as confirmed by the author, never as verified. It is
an optional addition to coverage. A `fail` from either check is unaffected, and
such a review confirms no other check.

**Applicability.** A check emits results only for what the project holds, and a
report lists nothing for a check that does not apply. `body.not_run[]` lists each
check that applies to the project's contents but that this version cannot run,
with reason `not_implemented`.

**Open findings and the label.** A finding is open when its result is `fail`,
or `unverifiable` and not coverage, and no applicable annotation dismisses it. A
`not_implemented` entry also counts as open. A report with scope `all` and
nothing open is labelled `checked_clean`; otherwise `open_findings`, with
counts. A could-not-check result that is not coverage counts as open, such as a
source file that is damaged or a record that cannot be read (assumption).
`checked clean` means these checks found nothing open. It does not mean that the
book is correct, that everything was covered, or that support verdicts were
verified. A report with scope `changed` carries no label.

As built, under the checked-clean headline the text report says how many
`support.current` results are `not_cited`, as claims linked to no citation whose
support was not looked for, and how many pass, as claim and passage pairs that
pass only on a recorded model judgment, not verification. It says each only
where there is at least one.

**Unreviewed items.** The label reflects checks only. Records that the
manuscript reaches (a linked claim, its evidence, relations, constructs, and
methods, a cited source, or the plan or profile in use) and whose review mark
does not apply (B1), and cited sources that are not admitted, are listed in
`body.unreviewed[]` and counted in `body.summary`. They are not findings, are
never open, and do not affect the label. "Unverified" means only that something
has not yet been checked; it is not open by itself. As built, citation records,
or with a manuscript its claim spans and the citation items in them, reach
claims, each claim's attestations in effect, and
the notes in effect that are their evidence. From each such claim they also reach
(assumption): each relation (`inference`) in effect that concludes on the claim
or has it as a premise, and each relation that undercuts one of those; the
claims and attestations in effect that are premises of a relation concluding on
the claim or undercutting one of its relations; and the constructs and methods in
effect that the claim names in `constructs` and `methods`. The reach goes no
further: a premise's own evidence and relations, and the conclusion of a
relation the claim is a premise of, are other assertions. With a manuscript, the
outline in effect and the specifications of the chapters that have a file are
reached too (assumption). Profiles are not yet followed; `unreviewed list` lists
every record, reached or not.

**Disclosure risks.** A report with a `restricted.leak` or `coordinate.stray` finding, or whose scan
could not run because the restricted store is absent, MUST say on screen and in
the report that the output can disclose a restricted site's position (a packaged
report says so without the location, E1).

**What a clean label cannot show.** Text with no claim span and no citation is
not checked. A claim edited after its support verdict is caught; a manuscript
sentence strengthened while its claim is unchanged is not. An agent or person
with file access can edit verdicts, review marks, annotations, and reviews.

**Record findings.** CONTRACT-001 calls a non-canonical file and an unknown
field warnings. Each is reported as a `record.valid` `fail`
(`record_noncanonical`, `unknown_field`), so that it is explained and counted
like any finding (assumption). CRLF line endings from a checkout alone do not
make a file non-canonical. An unreadable or newer-version file is
`unverifiable`.

**Citation items without a manuscript.** A project **has a manuscript** when
`manuscript/` holds at least one `.md` file. Without one, `cite.key` and
`bib.uncited` read the non-retired `citation` records; a record's `key`, or its
`source` when it has no key, names the source. With no citation record either,
each listed entry is `unverifiable` (`no_manuscript`). `cite.key` is
`unverifiable` (`source_unreadable`) when a key matches no source and some
source record cannot be read; `bib.uncited` likewise (`citation_unreadable`) for
unread citation records (assumptions).

**Reading the manuscript.** With a manuscript, `cite.key`, `source.held`,
`quote.present`, `quote.page`, `locator.extent`, `number.present`,
`bib.uncited`, and `source.changed` read it through the one reader of
CONTRACT-006 D. The manuscript says what is cited, quoted, and located now. A
citation record's `key`, `sentence`, `quotation`, and `locator` are then history:
none is checked, and a record that no occurrence names is not a citation,
except one that names a `document` outside the manuscript (CONTRACT-001 G): no
chapter holds it, so every check reads it as recorded. `quote.present` still compares passages and note extracts, and a passage a
citation record names still counts as used. `body.inputs.manuscript` lists every
file under `manuscript/` with its digest, and `body.inputs.profiles` names
`sentence-split/0` when a chapter was read.

The rules below fill what CONTRACT-006 leaves open (assumptions).

- **Subject and place.** A result about an occurrence has as `subject` the
  citation record ID it carries, or else the chapter file's path. Its evidence
  names the file, line, and column, and the citing sentence. A subject holds no
  line number, so that an edit elsewhere does not change the finding key.
- **Locus.** The CONTRACT-006 D locus. Where one chapter holds the same sentence
  twice, the ordinal counts equal citations through both, so that no two share a
  key. A quotation's result adds the quotation's digest and its ordinal among
  equal ones, so that changed words are a new finding.
- **Annotations** bind the citing sentence and, where one is named, the source
  (F), never the citation record.
- **Quotations.** `quote.present` emits one result for each quotation whose
  citation names exactly one source, and `unverifiable`
  (`unattributed_quotation`) for one that cannot be attributed. For one
  attributed to a key that names no single source it emits nothing (`cite.key`
  reports it). A double quotation mark with no partner is `unverifiable`
  (`unpaired_quote_mark`), one result for each line that holds one, because what
  it quotes was not read. `quote.page` reads each attributed quotation whose
  citation has a page, folio, chapter, or paragraph locator.
- **Keys.** A citation with key `?` fails `cite.key` (`key_unbound`) and shows the
  text found at takeover when its record holds it. No other check reads it.
- **Figures.** `number.present` reads each sentence that has a citation, apart
  from its quotations and locators, and apart from the sentences of a block
  quotation, whose figures are quoted words. A locator written with `p.`, `page`,
  `chapter`, or `paragraph` is not a figure. Neither is the citation's own page
  pin, the pages written after its year and closed by a parenthesis, semicolon,
  full stop, or bracket, as in `(Author 2024b, 236)` or `2001, 213–89 [VERIFY]`.
  Dashes are the same mark, and an abbreviated end such as `143-75` is `143-175`.
  The same number written elsewhere in the sentence, as in `236 houses (Author
  2024, 236)`, is still a figure. In the source's own text, a figure counts only
  where no Latin, Greek, or Cyrillic letter stands directly before it, unless
  those letters form a complete known currency code or abbreviation—an ISO 4217
  uppercase code such as `USD`, or `Rs`—as in `USD37` or `Rs37`. The set of known
  codes is every current ISO 4217 code together with the withdrawn ones a source
  may still write beside a figure (`ANG`, `BGN`, `COV`, `HRK`, `ZWL`); a letter that
  is not a real code, such as the nonexistent `TZD`, does not stand in for one.
  An accented letter written decomposed—as a base letter followed by a combining
  mark—stands against a figure exactly as the precomposed letter does. `A37` and
  `XUSD37` are different tokens, not the figure 37. Letters in other scripts do
  not bar it, as in `約37人`, and letters after the figure keep today's behavior,
  so `37km`, `37th`, and `37a` still count as the figure 37. Citations that name
  one source count once. A sentence that cites more than one source is `several_citations` for
  each source. Citation records of one sentence in one document and chapter are
  read together, as the citations of a chapter's sentence are. A figure result
  names the place of every citation it rests on, the first one first. Dates are
  not figures: `3 May`, `3–5 May`, `1850-05-03`, `03/05/1850`, and `May 3` or
  `May 3–5` where `on` stands before the month or the sentence's end,
  punctuation, a joining word, an article, or a year follows the day. In `In
  June 14 boats sank`, 14 is a figure.
- **Numbers left out** (FR-107; TCH-01; assumptions). A number marked as a
  version, a section or standard number, or another identifier is not a figure
  to find in the source. This applies with or without a manuscript. A number is
  left out when, outside quotations and locators, one of these holds:

  | Rule | When |
  |---|---|
  | `version_word` | It follows `version`, `release`, or `v.`, in any case |
  | `section_word` | It follows `section`, `sec.`, `chapter`, `ch.`, `clause`, or `appendix`, in any case, or `§` or `#` |
  | `standard_number` | It follows `RFC`, `BCP`, `STD`, `PEP`, `ISO`, `ISO/IEC`, `IEC`, `IEEE`, `ANSI`, `FIPS`, or `ECMA`, in capitals |
  | `dotted_number` | It has three or more parts joined by dots, unless they group thousands, as in 1.250.000 |
  | `named_version` | The word before it starts with a capital, and a source the sentence cites writes that word and this number together in its title, short title, container title, or a version recorded on its original or source file (a longer version, as 9.6.0 for 9.6, counts). It does not hold where a multiplier or unit follows the number, such as "times", "x", "×", "ms", "seconds", or "GB". A number that only equals a recorded version is looked for |

  A number written against a word's rule with `-`, `:`, or an en dash is part
  of the same identifier, as in "140-3". The plurals `versions`, `releases`,
  `sections`, `secs.`, `chapters`, `clauses`, `appendices`, `§§`, and `RFCs`
  also govern the rest of a list or range joined by "and", "or", "&", "to",
  "through", or a dash; numbers after commas alone count only when one of those
  follows. A later number of such a list counts only where the sentence ends
  after it, punctuation follows, or a word from a short fixed list of joining
  words and verbs follows. Before any other word it may be a figure that counts
  that word, as in "versions 12 and 300 users", so the list ends there, and it
  and the numbers held after commas are looked for. A percentage is never left
  out. Any other number, such as "3.5"
  with nothing before it, is still looked for. A number written once as an
  identifier and again on its own is looked for and is not listed.
  `body.numbers_left_out[]` lists each number left out of each citing sentence,
  with its rule and place, and the text report gives them under the rules in
  words; a result of a sentence that also holds figures names them as
  `left_out` evidence. A sentence whose only numbers are left out has no
  result. These are not findings. A number written against letters, as in
  "v3", was never read as a figure and is not listed.
- **Bibliography.** An entry is cited when a citation item names it. When it is
  not found cited and a chapter file could not be read, `bib.uncited` is
  `unverifiable` (`manuscript_unreadable`).
- **What a citation rests on.** `source.changed` follows the source the key names
  (a retired source that held the key, when none in effect does) and the claims
  of the claim spans around the citation. For an occurrence with a record, it
  also follows the record's `passage` while that passage belongs to a source the
  key names; otherwise the retired source files rule above applies from the
  record's creation. An occurrence with no record has no time from which to apply
  that rule. When its source has a retired source file and nothing else changed,
  the result is `unverifiable` (`retired_text_not_followed`) as coverage; the
  quotation, page, and locator checks still read the current text.
- **Files that cannot be read.** `record.valid` reports each chapter file the
  reader refuses as `unverifiable` with the reader's code
  (`manuscript_unsupported`, `manuscript_syntax`, or `manuscript_duplicate_id`),
  its line and column, and no manuscript text. No other check reads that file;
  the other files are still checked. A file whose name says it holds text
  (`.md`, `.markdown`, `.txt`, `.tex`, `.docx`, `.odt`, `.rtf`, `.html` and the
  like) is unread manuscript text. While there is any, a citation record in effect
  is checked as recorded, with its `key` or `source`, `locator`, `quotation`, and
  `sentence`, unless a chapter file read names it, or its `chapter` or
  `document_position` names a chapter that was read. Such a record may be history
  that the manuscript has since changed, so beside a chapter file it shows nothing
  as cited: `bib.uncited` and `takeover.removal` stay `unverifiable` for what only
  such records name. The finding says how many there are (`checked_instead`), and the text report lists
  the files not read before its findings. `check` writes its report and exits 3
  (CONTRACT-006, Error Semantics). Unread manuscript text that is not a `.md`
  file is open `unverifiable` (`manuscript_text_unread`), so the project is never
  called checked clean over it, and `check` exits 3. Any other file under
  `manuscript/` is a coverage result (`manuscript_file_unread`).
- **References.** `record.valid` fails (`reference_dangling`) for a citation `id`
  or claim span ID that names no record of that kind. A record that cannot be
  read has its own finding.
- **Cross-references.** `record.valid` fails (`cross_reference_unresolved`)
  once in a chapter for each ID that its cross-references name and no chapter
  file gives a heading, figure, table, or alternatives block, and
  (`anchor_repeated`) once for each such ID given to two places. While a chapter
  file cannot be read, a target found in none is `unverifiable`
  (`cross_reference_unread`).
- **Kinds of block.** Checks read list items, block quotes, table cells,
  captions, and alternatives blocks as they read paragraphs (CONTRACT-006 D and
  E). An index entry and a cross-reference add no words. No check reads a
  figure's `alt` or compares its image attributes with a file.
- **Unreviewed items** are those the manuscript's citations and claim spans
  reach.

`validate` reads record files only.

**Claim links and marks** (assumptions). `claim.inactive` and `draft.marked`
read only the manuscript, so without one they emit no result. None of the three
checks here reads a chapter file the reader refuses, which `record.valid`
reports. `claim.inactive` emits one result for each claim span and each claim record it
names: `fail` (`claim_retired`) when that claim is retired, with the retirement's
reason and any replacement, and otherwise `pass`. An ID that names no claim
record is `reference_dangling`'s. `cite.unlinked` emits one result for each
citation item whose key is not `?`, or without a manuscript for each citation
record: `pass` when a claim span encloses it, or the record names a claim in
`claims`, whatever claims are named, and otherwise `unverifiable` (`no_claim`),
always with `coverage_only` set and `open` false. FR-53 asks only that reports
show such a citation: it need not bear on a recorded claim, so it never affects
the label and needs no dismissal. It applies whether or not the project records
any claim. A span whose claim is retired still encloses its citations, which
`claim.inactive` reports. The text report's coverage summary gives them all in
one line, which says how to link one and names their keys; `body.results[]`
keeps one result for each. `draft.marked` emits one result for each
`.needs-source` span (CONTRACT-006 C): `fail` (`no_key_and_locator`) when no
citation item with a bound key and a locator is in the span, or in a note whose
marker lies in the span or a sentence it overlaps, whether or not that note has
sentences of its own; a citation written elsewhere in an overlapping sentence
attributes those other words, not the marked span, and does not clear it
(SD-016 slice 8). A finding on a marked passage binds the sentence its span begins
in, and its key also depends on the span's words. Where a `claim.inactive`
finding has no such sentence, it binds the claim record.

**`quote.self`** (assumptions beyond SD-007 BR-718). It runs when a claim in
effect is the book's own (CONTRACT-001 G). With none, and every claim record
readable, it emits nothing: there is no claim a quotation could repeat. It emits
one result for each attributed quotation of eight or more words, counted between
spaces after folding: each quotation in the manuscript whose citation can be
told, or without a manuscript each citation record's quotation, except under key
`?`. Shorter quotations, so most text written without spaces, give no result.
What a claim's text puts between double quotation marks is left out before
comparing, since it is another's words, and no match runs across it. It fails
(`own_claim`) when the quotation, as written or with its first letter in the
other case, is found in what is left of an own claim's text under
`quote-fold/0`, whole words only, with the line-end join applied to neither
side; the result names each such claim. While a claim record cannot be read, a
quotation found in no claim gets no result of its own: one `unverifiable`
(`record_unreadable`) result for the project names the unread files and says how
many quotations were not fully compared. A pass does not show that the source
holds the words, which is `quote.present`'s question, and a paraphrase of a
claim passes.

**Words marked `.not-quote`.** With any such mark, `body.not_quotes[]` lists the
file, line, and column of each, and the text report gives the count and the
places. It holds no manuscript text. They are not findings.

**Checks over a taken-over copy.** A version that provides `takeover` MUST read
the Stemma copy: after takeover, `cite.key`, `source.held`, `quote.present`,
`quote.page`, `locator.extent`, `number.present`, and `bib.uncited` run from it,
and none is left `not_implemented` or unread because manuscript files are present
(FR-73, FR-92). A citation with key `?` fails `cite.key`.
Each of these reads endnotes as it reads footnotes (FR-96).

**Coordinate forms.** `coordinate.stray` recognizes, within one line: a `geo:`
URI; degrees with a degree sign and a latitude then a longitude hemisphere
letter, with optional minutes and seconds; and two decimal numbers with at least
three decimal places each, separated by a comma, within coordinate ranges
(assumption). In `check` it reads `stemma.json`, `rules.md`, and the files under
`catalog/`, `records/`, `manuscript/`, `sources/`, and every non-hidden file under
`research/` as text. A source file gets one result that lists its positions. It does not read structured geometry fields, other
files, or builds. Other forms are missed, so a pass is no proof.

**What counts as input for a check not yet implemented** (assumption). A check
applies when the project holds something it would test: for
`takeover.removal`, a round choice;
for image checks, an image record; for
`restricted.leak`, a restricted location; build checks only in a build. A record of a kind whose
CONTRACT-001 rules a version does not all check makes `record.valid` itself
`not_implemented`.

### D. Quotation matching

A `quote.present` result carries `match`: `exact`, `normalized`, `near`, or
`none`, the `profile` that normalized the comparison, and the closest stored
text when not exact. `exact` and `normalized` pass; `near` and `none` fail.
`normalized` means the texts differ only by harmless differences that the
profile lists. A near match is reported with both texts and
stays open until the text is fixed or the author dismisses it with an
annotation, which then holds `compared`.

The first profile, `quote-fold/0`, is approved by the product owner and
untested. It allows only: runs of white space and line breaks; soft hyphens;
Latin presentation ligatures against their letters; Unicode canonical
equivalence; straight against typographic quotation marks of the same level; and
joining a word that the source text splits with a hyphen at a line end. Pilot
sources test the list. Changes of word, case, punctuation, or a hyphen within a
line, and any omission, insertion, or ellipsis, are not on it. The line-end join
can pass a wrong quotation when the source's hyphen belongs to the word (a
compound broken at that hyphen); a result that used the join MUST say so in its
evidence. A profile MUST be versioned, MUST NOT apply Unicode compatibility
folding to whole texts, and MUST NOT change source text.

Quotations are searched in a source file's main stream (CONTRACT-007 G), which
joins the pages without running heads, folios, boilerplate, or notes between
them, and separately in its notes stream. A quotation that spans a page break
matches and is reported with every page it lies on. The quotation a passage
yields is its exact text with only the line-end join, soft-hyphen removal, and
runs of white space made one space, except in preformatted text, below.

**Preformatted text (FR-107; TCH-02).** Where a quotation is found in a
`preformatted` block (CONTRACT-007 E), it is compared by
`quote-preformatted/0`: `quote-fold/0`, except that within such a block

- each run of white space between two words MUST be the source's own, so that
  line breaks, indentation, tabs, spacing, trailing spaces, and blank lines
  count. Only the style of line ending (CRLF or LF) differs harmlessly;
- no word is joined across a hyphen at a line end;
- a quotation of several lines that begins with the first word of a line gives
  that line's indent too;
- where the block begins or ends within the quotation, a line break there stays
  a line break, and the block's first line keeps its indent. The number of line
  breaks between blocks does not count.

The other differences of `quote-fold/0` stay allowed there, straight against
curly quotation marks among them, and a pass names them. Words of one line
quoted within a sentence pass. A quotation that holds the words with another
layout fails with `layout_differs`, shown like a near match with both texts, and
dismissed like one, by an annotation that holds `compared`. Table text is
compared by `quote-fold/0`. A chapter file has no code block yet, so only words
within one line of preformatted text can be quoted in a chapter without this
finding.

The quotation a passage of preformatted text yields keeps that text's lines,
indentation, and spacing, with LF line endings and without blank lines at its
edges; its other words are given as above, each run set apart by a line break. A
citation made from a passage whose quotation runs the lines together, as an
earlier version made it, fails with `layout_differs`. `body.inputs.profiles`
lists `quote-preformatted/0` where a result used it.

**Quotations from a PDF chapter.** In a chapter taken over from a PDF,
`quote.present` and `quote.page` let a quotation that holds a word of the batch's
`kept_hyphen_words` match as printed or with any of those hyphens removed
(CONTRACT-003 I, **Quotations in the copy**). The words are tried without a
hyphen only where they are not found as printed. A pass that needs a removal is
`normalized`, its `differences_allowed` says so, and each removed hyphen is
named in a `pdf_line_end_hyphen_removed` entry, such as `mont-|rose`. No other
quotation is changed.

The list belongs to the chapter, not to a place in it. The allowance applies to
a listed word wherever it stands in a quotation anywhere in a chapter that a PDF
takeover made, including a quotation the author adds or rewrites later and one
the PDF never held, for as long as the batch lists the word. A new quotation
that keeps a hyphen the source does not have can therefore pass; the
`pdf_line_end_hyphen_removed` entry is what shows that it did.

**Whole words and whole numbers.** A match starts and ends between words, and
never inside a number. Under every quotation profile a place is refused where
the quotation would begin or end

- between a digit and one of `.` `,` `:` `/`, a hyphen, a dash (U+2010 to
  U+2015) or a minus sign that has a digit on its other side. So `1,000` is not
  found in `1,000,000`, `$10` in `$10.50`, `3` in `3/4`, `5` in `5:30`, or
  `1914` in `1914–1918`, and `version 17` is not found in `version 17.2`. A
  decimal point with no digit before it counts too: `5 percent` is not found in
  `.5 percent`;
- at a no-break, figure, thin, or narrow no-break space that the stored text
  puts between a digit and a group of three digits, as thousands are grouped;
- after the dash of a range that the stored text breaks across a line.

Sentence punctuation after a number is unaffected where no digit follows it:
`in 1914` is found in `in 1914.` and in `1914, when`. A footnote number set as a
superscript digit or in brackets does not stop a match at `1914.`. The rule
cannot read meaning, so it also refuses some right quotations: where the stored
text runs a footnote number against a figure's punctuation, as in `in 1914.3`;
where a dash used as punctuation joins two numbers, as in `1914—300 men`; and
one page of a range or one part of a list such as `12-14` or `1,2`. Quoting the
whole number or range passes. An ordinary space between digits stays a word
boundary, since two numbers side by side read the same as one grouped with
plain spaces: `1 000` is found in `1 000 000` set that way. So does a spaced
dash. A refused place is offered as closest text, widened to the whole number.

`quote-fold/0` as built. The ligatures are U+FB00 to U+FB06 as their own
letters (U+FB05 is long s and t). Curly marks are U+2018, U+2019, U+201C, and
U+201D; guillemets, low-9 marks, and primes are not on the list. The join applies
only to the source text: a letter, then a hyphen (U+002D, U+2010) or soft hyphen
directly before a line break, then, after any indent, a letter, a page break
included. Evidence is in the result's evidence entries: `match`, `profile`,
`cited_text`, `differences_allowed`, `joined_at_line_end`, `source_passage`,
`found_on`, `address`, and `text_method`. Reason codes are `near_match`,
`absent`, `passage_differs`, and `citation_differs` for `fail`, and
`text_unavailable`, `poor_quality`, and `anchor_not_found` for `unverifiable`.
A near match fails even if another source file of the source could not be used;
with no close text and some text unusable, the result is `text_unavailable`. The
closest source text is shown, widened to whole words, when its edit distance to
the folded quotation is at most 40 percent of the quotation's length; it is
`near` at 15 percent or less, measured on the words shown. Quotations over 2,000
folded characters get no closest-text search (assumptions). `quote.present` does
not test the cited page; `quote.page` does, over every occurrence of the words,
and passes when one occurrence lies wholly on cited pages. A page or folio
place counts only when its printed label reads the same ignoring case, so a
cited `4` does not pass on a page labelled `iv`; a chapter compares by number
across numbering styles.

### E. Report

`check` and every build write a `stemma.check-report/0` document.

| Field | Content |
|---|---|
| `schema` | `stemma.check-report/0` |
| `body.mode` | `work`, `draft`, `camera-ready`, or `reviewer` |
| `body.scope` | `changed` or `all`, with the changed record IDs |
| `body.inputs` | Corpus digest, manuscript and research file digests (research notes are outside the corpus digest), and profiles used |
| `body.tools` | Stemma, Bun, SQLite, and every library or program that affected a result |
| `body.results[]` | `finding_key`, `check`, `outcome`, `reason_code?`, `subject` (record ID or manuscript location), `sentence?`, `source?`, `item?`, `evidence[]` (E1), `fixes[]` (codes), `rules[]` (rule IDs), `message`, `why`, `suggestions[]`, `annotations[]` (ID, effect, who wrote it, and the reason), `coverage_only?`, `confirmed_by?`, `open` |
| `body.not_run[]` | `check`, `reason`; only checks that apply |
| `body.not_quotes[]` | `path`, `line`, `column` of each `.not-quote` mark in the manuscript; present only where there is one |
| `body.numbers_left_out[]` | `subject`, `where` (the place in a chapter file, or the citation record's file), `number`, and `rule` for each number `number.present` did not look for (C, "Numbers left out"); present only where there is one |
| `body.takeover` | Present only when takeover left open items: `groups[]` (`category`, `reason`, `count`, `label`, `next_step`, `items[]` with `id`, `position`, `as_found`), `repeats[]` (`as_found`, `items[]`), `left_unlinked` (`count`, `by_reason`), and `may_cite[]` (the left-unlinked items that name a listed first author and year, and every `kept_year` item, as in a group's `items[]`). `as_found` is manuscript text. Open means no applicable `round_choice`; `year_parenthesis` items are only counted. Not part of the label |
| `body.verification[]` | For each source file: ID, method, parts, parts reviewed whole by a person, flags, and the current comparison runs with the number of parts that disagree |
| `body.unreviewed[]` | `record` (ID), `kind`, `reason` (`unreviewed` or `not_admitted`), and the manuscript locations that reach it; never part of the label |
| `body.redaction` | `none` or `reviewer` |
| `body.label` | `checked_clean` or `open_findings`; absent for scope `changed` |
| `body.summary` | Counts by outcome, open, dismissed, confirmed, unreviewed, and could-not-check |
| `run` | Start time, duration, platform |

- `finding_key` is the digest of the canonical form of
  `{check, subject, source, locus}`, where `locus` is the check's stable pointer
  to what it tested. It excludes evidence text and time. A finding withheld for
  a restricted value has another key (B12), so that no digest of the hidden text
  is written.
- Results are sorted by `check`, `subject`, `finding_key`. For equal `inputs`
  and `tools`, `body` MUST be byte-identical in canonical form. `run` is
  excluded from comparison.
- An annotation never changes `outcome`. A dismissal only makes the result not
  open; it stays listed with the reason.
- `--changed` results MUST equal the corresponding results of `--all`.
- `message`, `why`, and `suggestions` are generated from fixed templates and
  structured values, and hold no source text.

#### E1. Evidence and redaction

Each evidence entry is `{name, class, value}` or `{name, class, record}`.
`class` is `source_text` (any text taken from a source file, note extract,
passage, or saved lookup), `manuscript`, `metadata`, or `location` (file and
position). A check MUST NOT put a restricted value in any report field; a leak
finding gives only the location. `reason_code`, `locus`, `finding_key`, and
messages MUST NOT contain source text.

A report that leaves the project (reviewer package) MUST be produced with
`redaction: reviewer`. It shortens each `source_text` entry to the excerpt limit
(FR-46) and applies the same to `compared` texts in listed annotations.
Outcomes, check IDs, and counts stay. Rights fields change nothing.

**Excerpt limit** (FR-46). The limit is not set (open question). Until it is
set, a packaged report replaces each `source_text` value with
`{"redacted": true}`. A package holds no source files unless the author asks to
include them; then nothing is shortened for their sake.

The package scan MUST search the generated parts for long runs of source-file
text (a limited check: it cannot find paraphrase or altered copies). Stemma
removes a hit from any part it generates. A hit it cannot remove, such as one in
the PDF, is a `package.leak` finding: the package is still written, and it is
not labelled checked clean. Removing structured restricted values is part of how
an output is constructed; no finding stops it. In a redacted report a
`restricted.leak` or `coordinate.stray` result keeps only its check ID,
outcome, and a count; subject, finding key, sentence, and evidence are withheld,
so that the warning does not point a reader to the coordinate. The author sees
the locations on screen and in the unredacted report, which is not packaged.

**Source files and excerpts (as built).** FR-46 speaks of short excerpts and of
source files the author asks to include. Where they differ, this section
governs: no excerpt length is set, so none is kept, and this version has **no
way to include source files** in a package. One constant,
`EXCERPT_LIMIT` in `core`, unset, is where a length would be set; setting it
would keep short `source_text` values in the report only, and each other rule
here would need its own change.

**The package scan (as built).** Text is compared as letters and digits in one
case (NFKC), so that line breaks, hyphenation, spacing, punctuation, and
invisible characters do not hide a copy. It is compared with the text of every
source file's parts that are here, damaged ones included, and with the words
records copy from sources: passage quotations and context, extract notes, typed
citation quotations, support-record texts, saved lookup responses, compared
texts of annotations, and review and comparison readings. A shared run of 40
letters and digits (16 in writing without spaces) is a copy. Because no excerpt
is kept in what Stemma writes, there two shorter copies of 12 or more go too:
words between quotation marks that source text holds, and the whole of a
quotation that a record captured. In the PDF only long runs count: a short
quotation is not text beyond short excerpts, and the PDF's quotations, those a
build puts in notes from passages among them, are the book's. A
title, a contributor's name, a publication field, or a chapter title is not a
copy, since a bibliography shows those, and a claim or other kept words may name
one in full. Where one stands in a compared text it is taken out of the long
runs, and what is left on either side is a copy only if it is still a long run by
itself; a shorter copy or quoted words count unless they lie wholly within one.
It does not find a paraphrase, a translation, an altered copy, other shorter copies, text in
a picture, or text of a source whose file is not here.

**Whether a package with a hit is written.** It is written, whatever is found,
and is not labelled checked clean while a finding is open (FR-46, FR-30,
ADR-003, US-067-AC3). A hit in a part Stemma writes is removed before writing. A
second search of those parts follows; a hit it finds is a failed removal, which
is reported as `package.leak` (`left_in_generated_part`), a Stemma defect, with
the advice not to send the package. The package is still written, so that the
author can see what is wrong; only an ordinary tool failure stops output. The
author may dismiss a `package.leak` finding, such as a quotation printed on
purpose, with `annotate`, which typesets the book again to find it.

**The packaged report (as built)** is made field by field from an allow list.
It holds `mode` `reviewer`, `redaction` `reviewer`, the corpus digest, tool
versions, results, `withheld_results[]` (`check`, `outcome`, `open`, `count`),
checks not run, source coverage counts, unreviewed items, the count of open
takeover items, the citation style, the label, the summary, fixed `statements`
(among them that a reviewer cannot rerun the checks), and `warnings`. It has no
`run`, no manuscript or research digests, no build notes, no takeover text, and
no finding key or item digest. A result whose text was withheld for a restricted
value is counted in `withheld_results` as the two coordinate checks are. Every
result's sentence is `{"redacted": true}`. An evidence value is shown only where
its class and name are on a list of IDs, Stemma's own file names, counts, codes,
and catalogue facts; every other value, all `manuscript` values among them, is
`{"redacted": true}`, one that a later check adds too. A file whose name Stemma
did not give, such as one git lists as uncommitted, is said only to be a file of
the project. An annotation keeps its ID and effect and the kind of actor; its
reason and the actor's name are redacted. `report.txt` is made from the packaged
report only.

**The disclosure** in a package keeps its fixed limits, gaps, counts, model
names and versions, and record IDs. Activity summaries and roles, annotation
reasons, and standing-rule titles are replaced by a fixed notice; people and
software are named by kind only; annotations on the two coordinate checks are
left out; names of unreadable files are withheld; and every other string is
scrubbed as the report's are.

**Every string** kept in a packaged report, disclosure, or reviewer export loses
a value that holds a local path or a key or password in an address (the whole
value), a value that holds part of a restricted position or a string listed in
the restricted store (the whole value), and email addresses. Restricted values
are compared with the store where it is here, and always with the geometry that
restricted records in the project still hold. A coordinate that is not a stored
value is not removed: it is warned about (`coordinate.stray`).

### F. Builds and annotations

| Mode | Output |
|---|---|
| `work` | A report |
| `draft` | A PDF with a visible unverified watermark, and its report |
| `camera-ready` | A PDF without the watermark, and its report. In M1 it is the basic PDF (FR-83), which is not print-ready |
| `reviewer` | The reviewer package and its report |

- Every build completes and writes its output and report, whatever the findings.
  Only an ordinary tool failure stops output: for example a manuscript that
  cannot be parsed, a compile error, a missing tool or font, or a path that
  cannot be written. It is reported as a failure of the tool, and no older
  output is presented as current.
- A build MUST rerun every scripted check with scope `all`. It MUST NOT reuse a
  saved scripted result and MUST NOT call a model.
- The command output, the report, and the build record show the label. An output
  with open findings MUST NOT be presented as checked clean. Draft pages carry
  the watermark. Camera-ready pages carry no mark of any kind; the command
  output, the report, and the build record state the status.
- A record that cannot be read is skipped where the build can do without it and
  reported by `record.valid`; a citation that then cannot be formatted is shown
  visibly (`cite.format`).
- A build record holds the git commit if any, whether the tree had uncommitted
  changes, tool versions, the label, and the report digest (FR-39).
- **Reviewer builds (as built).** `build reviewer` typesets the chapter files as
  a camera-ready build does, with no print or archival PDF, and writes
  `build/reviewer/package/`, the only folder meant to be sent: `book.pdf`,
  `explorer.html` (the reviewer export of the whole project, CONTRACT-005 E,
  with its data files and `stemma.export.json`), `report.json` and `report.txt`
  (E1), `disclosure.json` and `disclosure.txt`, `README.txt`, and
  `stemma.package.json` (`stemma.reviewer-package/0`: `audience`, `stemma`,
  `corpus_digest`, `label`, `source_files` `"none"`, `statements`, `warnings`,
  and the SHA-256 of each other file). Beside it, for the author and not
  redacted, are `report.json`, `report.txt`, `build.json` (`mode`
  `reviewer`), and `book.typ`. It runs the checks of `check`; the typesetting
  checks of a draft; `build.uncommitted`; `image.metadata` on the finished PDF;
  `package.leak`; and `restricted.leak` and `coordinate.stray` on the PDF's
  text. It prints those that can disclose something first, `image.metadata`
  with `carried_into_pdf` among them: a picture's data, which can be a position,
  is in the file though no search of its text finds it. While that finding is
  open, the packaged report, `README.txt`, and `stemma.package.json` warn of it
  without saying a value. A folder holding
  anything no build wrote is left alone (exit 5). Pictures are not searched for
  words. `changelog.missing` is not run (F, below). It takes no converter
  options and no `--chapter`.
- **Chapter builds (as built).** `build draft` and `build camera-ready` take
  `--tiff-converter <program>` and `--eps-converter <program>` (CONTRACT-006 G,
  "Images"), typeset the chapter files (CONTRACT-006 G), and write
  `book.pdf`, `book.typ`, `report.json` (E), `report.txt`, `build.json`, and,
  for the served explorer's pages, `linked.pdf` and `stemma.sentences.json`
  (CONTRACT-006 H) under `build/<mode>/`, which git must ignore. The output of an earlier build
  of that mode is removed before anything that can fail. The new files are made
  in a staging folder and put in place together. A folder holding anything no
  build wrote is left alone (exit 5, `output_refused`). A chapter file that
  cannot be read, or no chapter file, stops the build (exit 3). The command
  prints `coordinate.stray` and `takeover.removal` warnings first, then the
  label, then what the PDF does not keep, changes, or leaves out, which the
  report holds as `body.build.notes` beside `body.build.citation_style` and
  `body.build.style_status`. A camera-ready build also writes `print.pdf` where a
  bleed is set and `archival-a2b.pdf` where Typst can make it (CONTRACT-006 G,
  "Print and archival PDF"). A build adds ten checks to those of `check`:
  `build.print_pdf` and `build.archival_pdf`, only where a camera-ready build
  did not make the file asked of it;
  `cite.format`; `image.placement` for each figure not placed; `image.vector` and
  `image.font` for the vector figures (and `image.metadata` with
  `carried_into_pdf` where the finished PDF still holds picture data);
  `build.missing_character`
  for each character that does not show in the PDF; `build.unconverted` for each
  block printed as written; `build.chapter_left_out` for each chapter file left
  out because its record is retired; and, for `camera-ready` only (FR-39),
  `build.uncommitted`; a draft records in its build record what git holds. None
  stops a build, and each of these but `build.uncommitted` can be dismissed
  like any finding. To tell what git holds, a build runs `git status` with the
  file-system monitor off and no index refresh; git can still run a clean filter
  that its configuration, the repository's own included, defines for a file. `build.json` (`stemma.build-record/0`) holds
  `mode`, `label`, `commit`, `uncommitted` (absent where git could not be
  asked), `tools`, `citation_style`, `trim_size`, `layout` (CONTRACT-006 G,
  "Book layout"), `fonts` (G, "Right-to-left text and fonts"), `images` (for
  each figure placed: its ID, chapter, file, input and placed digests, format,
  size in points, effective pixels per inch, and any conversion), `counts`,
  `print_pdf` (the bleed and page boxes) and `archival_pdf` (the level asked,
  `validated: false`, and the document date) where those were made,
  `report_sha256`, and the digests of the other outputs. `annotate` and `annotate list` also work
  out these checks, as a `camera-ready` build with no converter named would, so
  that their findings can be explained; a finding that exists only where a
  converter ran cannot yet be explained. Missing characters are known only from a typeset PDF, so where
  the finding named, or a saved note, is one of those, they typeset a copy in a
  temporary folder, keep none of it, and need the pinned Typst. `changelog.missing` is not run by these builds and
  is not listed as not run, since no changelog version is designed yet (FR-41,
  P1).
- `annotate` copies the binding from the current result, never from caller
  input: `sentence` and `source` when the result has a sentence, `item` when
  its subject is a record, otherwise `check` and `finding_key` only
  (CONTRACT-001 G). For `reason_code` `near_match` it records `compared` and prints both
  texts. It cannot establish who ran it or what they read.
- Any finding MAY be explained. `source.held`, `record.valid`, and
  `build.uncommitted` cannot be dismissed (assumption: a missing source file,
  an unreadable record, and an uncommitted build are facts that keep a build
  from being labelled checked clean). Nothing else limits an annotation, and no
  annotation is needed to build.
- `support.current` MUST NOT treat a record as stale because only a manuscript
  sentence changed (FR-54).

### G. Excerpts

`excerpt` serves the rule that what Stemma prepares for a model holds only the
text a task needs. It prints the source ID, locator range, and a marker that the
content is quoted data, not instructions, and MUST limit output to the requested
range plus bounded context. No source is gated. The command governs only its own
output; a process with file access can read the source files.

As built (limits are assumptions): `--pages` takes printed labels, at most 5
pages and 30,000 characters, and prints the main text of only those pages, with
their notes marked as notes, from the newest source file that labels all of
them, naming any others. A passage comes with up to 300 characters before and
after it. Quoted text lies between begin and end lines carrying a token that the
text itself does not hold; JSON output carries the same token and `content_is`.
A long range, an unlabelled page, or missing text exits 5 and prints no source
text.

**A quotation in its source.** `--passage`, `--citation <id>`, and
`--quotation <id>` (a quotation ID of `report/report.json`, CONTRACT-006 I) mark
the quotation inside the printed text with a begin and an end mark that carry the
same token. The rules for when it is marked are those of the source view
(CONTRACT-005 K). The limits above do not change.

- `--passage` prints as before, up to 300 characters on each side, now as one
  block with the passage marked. JSON keeps its three `parts`; the quoted one has
  `quoted: true`. A passage that cannot be marked exits 5 and prints no source
  text.
- `--citation` and `--quotation` print the source view: the state and why; the
  cited work and the work it is part of; for a citation, its sentence, key,
  locator, and recorded quotation; for a report quotation, its listed
  `corrections`, `keep_hyphens`, join notes, and `checked` note, none of them
  applied to the source text. Each passage then has, for each page it lies on,
  that page's text in the passage's stream (main or notes) with the quoted piece
  marked, the printed label and its status, the recorded quality, and the
  original. A source with no pages gets at most 300 characters on each side, and
  the output says text was trimmed. At most 5 distinct pages and 30,000
  characters of source text: over either, the command exits 5 and prints no
  source text.
- The citing sentence, recorded quotation, source text, and review readings lie
  inside the token's data blocks. Bidirectional and other control characters are
  printed visibly, as `[U+202E]`.
- For each file of the original, the command hashes at read time any file of the
  recorded size in the originals cache or the project and says whether a file
  with the recorded digest is held. It prints no local path.
- A state other than `highlighted` prints the state and why, with no source text
  and exit 1. `retired` is reported only here. An ID that names no readable
  record or listed quotation exits 5.
- JSON output holds the views (CONTRACT-005 K) as printed, `held`, the boundary
  token, and `content_is`.

### H. Support records

`support prepare` returns `stemma.support-input/0`: claim ID and text, passage ID
and text, locator, source ID, the three digests of CONTRACT-001, and the prompt
ID and version. As built, the JSON fields are `schema`, `claim`, `claim_text`,
`claim_sha256`, `passage`, `passage_text`, `passage_sha256`, `page_sha256` (a
list, one for each page of the address), `locator`, `source`, `prompt_id`,
`prompt_version`, and — added together, so an input made before them stays valid
— `context` and `context_omitted`. `context` holds the manuscript around the
citation: the cited sentence with up to two whole sentences on each side, the
heading chain, the ledger's facts for the citation, and neighbouring references,
with `context_sha256`, the digest of every one of those fields but the ledger's
(the review of slice 5a: recording mutates the ledger, so the ledger stays out
of the digest); `context_omitted` says why
there is none (`not_cited`, `sentence_too_long`, or `bundle_too_large`). Every
text field is quoted author text. It is printed in both formats and names the
newest released prompt,
`skills/stemma/prompts/support/<version>.md`, today `support/2`; `support/1`
stays released, so a bundle naming it still records and records judged under 1
stay current (SD-016 slice 5d). It exits 5 for a pair whose claim
does not reach the passage through an attestation in effect with a supporting
stance, or whose passage cannot be judged as it stands.

`support list` returns `stemma.support-list/0`, which holds IDs and no claim or
source text: `needed[]` (cited pairs with no current record that can be
prepared), `cannot_prepare[]` with why (a cited claim with no source passage
among them), `recorded[]` (pairs with a current record, each with its verdict),
`implicit[]` (claims cited nowhere whose wording a bare manuscript sentence
repeats, from a separate scan of the active claims because cited claims never
enter `claimSupport()`; each entry holds the claim id, the kind — `allusion`
today — and the locus of the allusive sentence, and no text. Added by SD-016
slice 4c as an additive field, so a list written without it stays valid), and
`cited_claims`.

`support record` accepts that bundle plus `model`,
`model_version?`, `separate_context`, `verdict`, `quoted`, `problems`, and
`explanation`, as one JSON object. It saves nothing if a digest no longer matches, if
`quoted` is not in `passage_text` as CONTRACT-001 G allows (character for
character, apart from runs of white space and Unicode canonical equivalence), or
if `separate_context` is not `true`. A judge typing a quotation cannot see a
no-break or thin space, so its ordinary space matches one. The record keeps
`quoted` as the passage writes it, the span that matched, so a saved `quoted` is
always an exact substring of `passage_text`. As built, it also saves nothing and exits 5 for any other field,
a blank `model` or `quoted`, a `supported` verdict that names a problem, or a
prompt that was never released (`invalid_input`); and when any field of the
bundle is not what `prepare` would give from the project now, the prompt version
apart, or the pair can no longer be prepared (`stale_input`). The bundle's
context is compared the same way, on its words — the sentence, the sides, the
heading chain and the neighbours — and not on the ledger's facts: recording
mutates the ledger, so a bundle prepared before an earlier recording still
records, and the ledger moving between `prepare` and `record` is not staleness.
When the manuscript around the citation changed between `prepare` and `record`,
the command exits 5 (`stale_input`) rather than save an answer about words the
project no longer holds. The context itself is stored nowhere and joins no comparison that judges
a record's currency, so a record stays current when only the sentence changes
afterwards. The record's `created` and `checked` stamps name `model` as a model actor. `record add` does
not make a support record. `separate_context` is the caller's statement; the command cannot
verify it.

### I. Exit codes

| Code | Meaning |
|---|---|
| 0 | The command completed and, for `check` or a build, nothing is open in its scope |
| 1 | The command completed, its output was written, and findings are open |
| 2 | Usage error or unimplemented command |
| 3 | The project or manuscript cannot be read well enough to produce output |
| 4 | Environment: wrong or missing runtime, tool, or font |
| 5 | The request is not valid as given, such as an unsafe path, a stale input, or an annotation effect that does not apply |
| 70 | Internal error; no result may be read as a pass |

Exit 1 is a signal for scripts. Stemma, including its skill and its other
commands, MUST NOT treat it as a reason to refuse or stop work.

## Precedence and Compatibility

- Versioning: the report, support-input, and command surface share the version
  of this contract. Added commands, options, report fields, and check IDs are
  compatible. Removing or changing meaning needs a new major version.
- Precedence: options, then environment, then `stemma.json`, then defaults. No
  setting, persona, or option hides an open finding or changes the label rule. An
  absent restricted store leaves its scan `unverifiable`.
- Readers MUST ignore unknown report fields.
- Deprecation: a removed command exits 2 and names its replacement.

## Error Semantics

| Condition | Outcome | Retry | Recovery Expectation |
|---|---|---|---|
| A check throws | That result is `unverifiable` with `check_error`; exit 70 | yes | Report the defect; never record a pass |
| Report cannot be written | Exit 70; the build is reported as failed | yes | Fix the output path |
| One of several locations refused, failed, or gave different bytes during `ingest` | Reported for that address; the next location is tried | yes | None when a later one gives the original |
| No network or a refused request during `resolve` or `ingest` | No record written; dependants stay `unverifiable` or use the cached record and report its date | yes | Run again online |
| Support input stale | `support record` saves nothing and exits 5 with `stale_input` | yes | Prepare again and rerun the verdict |
| A digest given to `reviewed` is stale | That record is left unmarked and listed with `stale_input`; the others are marked; exit 5 | yes | Run `unreviewed list` and look at the record as it is now |
| Typst or font missing | Exit 4 (`typst_unavailable`); no output | yes | The plugin's setup obtains the pinned tool |
| Typst runs and cannot typeset | Exit 70 (`typesetting_failed`); no PDF | no | Report what Typst said; it is a layout that cannot be made or a Stemma defect |
| Another Stemma command is writing | Exit 3 with `busy` | yes | Wait |

Errors in JSON mode are `{"error":{"code":…,"message":…,"paths":[…]}}`.

## Examples

```text
bun --no-install <plugin root>/dist/stemma.js check --changed --format json
```

```json
{
  "check": "locator.extent",
  "evidence": {
    "extent": "31-60",
    "locator": "p. 412"
  },
  "finding_key": "<64 hex>",
  "fixes": ["repoint", "replace_source", "remove_citation"],
  "outcome": "fail",
  "message": "The cited page is outside the article's pages.",
  "open": true,
  "rules": [],
  "sentence": {"sha256": "<64 hex>", "text": "<the cited sentence>"},
  "source": "src-7c2m9q4t1v8b5n0k3x6d",
  "subject": "cit-0a5h2w8j4p9r1e7y3u6f",
  "suggestions": ["Check the page in the source and correct the locator."],
  "why": "A reader could not find the cited material there."
}
```

A conformance test runs `check --all` twice on a seeded project and compares
`body` bytes, then confirms that `build camera-ready` writes a PDF and report,
exits 1, and labels the build `open_findings`.

## Non-Normative Notes

- Stated risks: nothing stops a book with open findings from being published; a
  coordinate warning can be ignored and the site disclosed; a claim left by a
  removal can stand without a source; a strengthened sentence keeps its support
  record current. The control is the report and its label.
- References recovered by `takeover` with no source file fail `source.held`;
  that is the intended starting state.
- Advice from the agent about inconsistent construct use or methodology is not a
  check.
- How accurate support verdicts are is measured on a labelled set with seeded
  errors plus a pilot-author sample, with published error rates. That is test
  design, not part of this surface.
- Diagnostic telemetry: not applicable; reports are the diagnostics.

## Proof Status

| Element | Evidence | Not shown |
|---|---|---|
| Quote and page checks | A feasibility test scored 20 of 20 with no false passes after tuning (19 of 20 first run) on two synthetic layouts, byte-identical across runs, one macOS system | Real publisher PDFs, scans, other scripts; probes passed a changed hyphen and a joined ellipsis |
| Rebuild recheck | Recomputed quote and page checks caught edited records; a forged "supported" verdict passed | Nothing prevents the forgery |
| `meta.*`, `id.resolves`, `number.present` | Tests over synthetic sources and saved responses on one macOS system, and over invented web pages and technical sentences for the numbers left out and the web-page rules; the worked example uses real catalogue responses | Other catalogues; works whose title pages convert badly; how often real technical writing marks an identifier in a way the rules miss, or writes a figure in one they leave out |
| `construct.complete`, `construct.credit`, and the reach through relations, constructs and methods | Seeded and clean tests over invented records, chapters and names on one macOS system | A manuscript of the author's own; how often real writing credits a concept in wording the two forms miss, or writes one of the forms without meaning credit |
| `status` (B16) | Contract tests over an invented project on one macOS system: every documented field present with its type, each reason that changes the outcome, an unknown ID, a key, a newer capture, a person's review and a model's flag, and exit 0 throughout | A host repository's own scripts; a project of hundreds of passages |
| `rounds status`, `rounds choose`, and `takeover.removal` (B6) | Tests over invented chapters taken over by the same agent's code: each action, refusals that write nothing, one choice over exact repeats, a stale file, and an interrupted write completed by the next command | A chapter of an author's own; a live agent holding a round; how often a choice ends in an edit by hand |
| `claim.inactive`, `cite.unlinked`, `draft.marked`, `quote.self` | Seeded and clean tests over invented chapters and records on one macOS system | A manuscript of the author's own; how often `quote.self` reports what an author does not need to act on, and whether the `cite.unlinked` listing is of use |
| `support list`, `prepare`, `record`, and `support.current` | Tests over invented records, chapters, and made-up answers, with no model called, on one macOS system | A live agent giving a judge the bundle in a separate context; an author's real project; how often a verdict is wrong (SD-007, evaluation set) |
| `plan record`, `plan bundle`, `activity record` (B9) | Tests over invented ledgers on one macOS system: versions, review marks, refusals, left-out records, and the reach of an unreviewed plan | A live agent deriving a plan or drafting; whether a model keeps to the bundle or marks what needs a source |
| `audit record`, `disclosure` (B14) | Tests over invented chapters and records with made-up findings and no model called, on one macOS system: stage order, rival claims and relations, derived status, refusals, the stated limits and gaps, and repeat runs | A live agent auditing: whether it saves rival readings before reading citations, or its findings are right; a publisher's use of a disclosure |
| `passage link` (B15) | Tests over an invented chapter taken over from an invented Word file, with invented page-numbered text: each link highlighted in headless Chromium from a local file, the reasons for leaving a citation, a second run, a reused passage, and the write lock, on one macOS system. One timing over synthetic records on one macOS system: 3,000 citations and 2,000 sources in about 10 s and 3.9 GB, where `check` of the same project took about 21 s and 4.3 GB | A chapter of an author's own: how many of its quotations link, above all where punctuation stands inside the closing mark; chapters from a PDF; a real source library |
| `suggestion record` (B10) | Tests over an invented chapter taken over by the same agent's code, with made-up suggestions and no model called | A live model's suggestions: whether they are useful, or their passages support them |
| `--no-install` | Observed to stop Bun's automatic package install | Linux, Windows |
| A disposable clone (A, FR-112) | Tests over an invented project with Git 2.54 on one macOS system and Git 2.56.1 on one Linux system: a full clone detached at a base commit with its remote removed and a local commit, files left uncommitted, a clone without the original its repository holds, a shallow clone, a copy with no `.git`, a blobless clone with its remote reachable and then gone, and a one-commit snapshot that misses a lost catalog line. `build.uncommitted` is shown from the git state it reads, not from a typeset build. The clone without the original, and a citation of a source in files left uncommitted, are tested on Linux only. Seen by comparing a repository and its copy with Git 2.56.1 on one Linux system, with no test: source text and pictures kept out of git, a restricted store the checking user does not have, ignore rules in `.git/info/exclude` and in a user-wide file, a shallow clone, a cut-off blobless clone and a copy with no git after every catalog segment was removed, and tracked binary files where a copy with no git does not look. A source key that matches no source is refused in text and JSON (FEAT-002 ITR-05) | A service's real clones; Windows; other Linux systems and Git versions; `build draft` or `camera-ready` run in a clone |
| This command surface, report, and exit codes | Partly built: `version`, `doctor`, `init`, `record add`, `record edit`, `report record` (B11, on invented records), `validate`, `fmt`, `rules check`, `ingest`, the `source` commands, `key rename`, `review`, `coverage`, `passage`, `resolve` (Crossref and Internet Archive), `excerpt`, `retire`, `research list`, `research record`, `research corpus`, `research admit`, `research reject`, `research coverage` (B8, on invented records and source files; no live search session, and admission fetches nothing), `graph export` for both audiences, with `--chapter` for a reviewer export, `graph status`, `setup`, `log add`, `ruling`, `voice`, `plan`, `activity record`, `suggestion record`, `rounds`, `audit record`, `disclosure`, `restricted`, `scan release`, `map argument` and `map places` for the `author` audience, `build reviewer`, `spot-check`, `specialist`, `review comment`, `review import`, `cite format`, `ledger`, `mcp`, `originals`, `record show`, `record search`, `record trace`, `graph neighbors` (B5), `browse` (its evidence and limits are in CONTRACT-005), `unreviewed list`, `reviewed`, `takeover` of a Word or PDF file, with `--library` and `--again` (on invented files only), `import` and `export` (on invented libraries only; CONTRACT-003), and `check` with `record.valid`, `claim.complete`, the `source.*` checks, `cite.key`, `bib.uncited`, `quote.present`, `quote.page`, `locator.extent`, `meta.source`, `meta.resolver`, `id.resolves`, `number.present`, `quote.self`, `build draft` and `build camera-ready` with `cite.format`, the `image.*` checks, the other `build.*` checks, and `package.leak` for `build reviewer` (over invented chapters), `takeover.removal`, `document.sentence` (on invented documents, ADR-013), `restricted.leak`, `claim.inactive`, `cite.unlinked`, `draft.marked`, `support.current`, `construct.complete`, `construct.credit`, and `coordinate.stray`, with the `support` commands, tested on one macOS system (Apple silicon). No change baseline is kept, so `check` always widens to `all`. `record.valid` checks CSL type, variable, and locator terms and the rules of `decision`, `support_record`, `inference`, `construct`, and `method` records, not the kind-specific rules of the record kinds this version does not all check. `annotate`, `annotate list`, and annotations are built; redaction is the reviewer export's (CONTRACT-005 E). Not built: `index`, `checkpoint`, `authorship`, `review baseline`, `review needed` (each exits 2), and `changelog.missing`. Which commands take the project write lock is under A, "The write lock". The commands of B3 and `annotate list` are tested over invented records | The other commands and checks; Linux, Windows; an author's real project |

| Locations and text not held (B2, C) | Tests with invented sources and faked fetches on one macOS system; the PostgreSQL worked example's text was restored from its recorded addresses on one day | That a web address keeps giving the same bytes; restoring from supplied page maps in real use |

## Schema Basis

Reports and the support bundle are command envelopes, not graph records. They
reuse CONTRACT-001 value shapes by name. A separate UMF description is not added:
UMF validates no instances at project scale, so it would be a second unenforced
description.
