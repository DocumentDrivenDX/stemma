# Changelog

User-visible changes to Stemma, newest first. Each version tag also carries the
notes GitHub writes from its pull requests.

## Unreleased

- `source convert` and `ingest` now warn when a web page's own content (its
  site's menus and footers left out) converts to fewer than 50 words: the page
  may be empty, removed, such as a closed job posting, or behind a sign-in. The
  page is still written and the command still exits 0; the warning is in the
  output only (`few_words` in JSON), never in the source file, so its text and
  digests are unchanged. Until now such a page converted without a word.
- Before any citation names a document, a `documents` pattern in stemma.json
  that matches no file is reported as `root_matches_nothing_yet`, which says
  there was nothing under it to check yet and that nothing needs doing while the
  documents are still to be written. It is still shown (unverifiable), so a
  mistyped pattern is not hidden. A new project used to see the same "could not
  check" warning as one whose recorded citations had gone unchecked.
- The skill now gives the page-map format that `--page-map` and
  `source pages --out` use (segments of file pages counted from 0, each `style`
  and its labels, and the `evidence` values), with the example of a single page
  image that prints no number. Until now it was found only in the code.
- A `record.valid` finding for a missing or malformed `lid` now says what a link
  ID is (1 to 32 lowercase letters or digits, unique in the record and never
  reused) and gives an example, and the skill's record guidance shows `lid` in
  every `contributions` entry. A contribution written without one was recorded
  and then reported with no word on what `lid` meant.
- A relative path given to a command (`--input` of `report record`, `record add`,
  `passage capture` and the other recording commands, the originals of
  `source pages` and `source convert`, `ingest --plan`, the file of `import`,
  `takeover` and `specialist import`, `--page-map` and the other named files,
  and `--project`) is now
  read from the directory the command was run from. The launchers start the
  command line in the plugin root, so they pass that directory in
  `STEMMA_CALLER_DIR`. A path found in the project is still read from there, as
  before. Until now such a path was looked for only in the project or the plugin
  root, and "The input file cannot be read" did not say where it had looked; it
  now names both places.
- A fetch whose site does not answer, or answers 429, 502, 503 or 504, asks the
  same address once more (after its `Retry-After`, up to 60 seconds, else 2
  seconds) within the same 300-second limit. Nothing else is retried.
- `check` no longer passes `source.original` for a source file whose original is
  neither held on the computer running the check nor compared in a recorded
  comparison: the result is `unverifiable`, `original_not_held`, counted as
  coverage, and excluded from the passing results. The report and evidence say
  how to make `check` compare it: `ingest --fetch` fetches the recorded
  original from its address, and `source verify --original` records a
  comparison of a copy on this computer. A disposable clone holding no original
  reports this instead of passing; its exit code and the `checked_clean` label
  are unchanged (CONTRACT-002 A, PRD FR-112,
  [docs/disposable-clone.md](docs/disposable-clone.md)).
- Running Stemma in a disposable clone is now specified and tested
  (CONTRACT-002 A, PRD FR-112): a full clone at a base commit with the files
  under review committed locally checks as the repository does, as far as the
  checks rest on files git holds and on the ignore rules the project commits.
  [docs/disposable-clone.md](docs/disposable-clone.md) says what a clone lacks,
  such as originals and source text kept out of git, and which checks were seen
  to differ then. It also says which checks differ with files left uncommitted,
  in a shallow or blobless clone, with no git, and in a one-commit snapshot, whose
  catalog checks cover that commit only. Such a service clones with full
  history, has each project in the older format converted once as its own
  reviewed change before its worker writes, and runs passage and conversion
  commands from the plugin tree. The CI example in
  `docs/release-file.md` now fetches the whole history, since a shallow checkout
  leaves the catalog checks of a project that holds catalog files unverifiable.
- `build report` also refuses a `report.json` that links to one of the files the
  build writes, and writes nothing. (#30)
- `build report --check` exits 0 when the report's files are current, even where
  the build has warnings, which it still prints. (#31)
- `report.typ`, and so `report.pdf`, typesets the tables, bullet lists, bold,
  code spans and fenced blocks of a report's manuscript instead of printing their
  marks. A marker in code or after a backslash stays as typed. (#33)
- `report.typ` sets a pipe table's columns left, centred or right, as the
  colons in its delimiter row say, as `report.md` shows them. (#33)

- A comparison of a source file with its original or a second text now stores
  the range of parts it compared, one digest of those parts, word totals, and a
  row only for each part that differs (ADR-014). `source verify` or `source
  compare` of an unchanged source writes nothing when the same comparison is
  already recorded. A comparison that lists every part is still read as before,
  and is not rewritten.
- `number.present` reads the citation records of one sentence together, as it
  reads a chapter's citations: two records that name one source give one result,
  so a figure the source lacks is reported. The result names the place of every
  citation it rests on, and the ledger shows it in each of their rows. Dates such
  as `May 3`, `3–5 May`, `03/05/1850` and `1850-05-03` are no longer figures.
- `scan release` reads each PDF in a process of its own, within the limits on
  memory, time, pages and text that other commands that read a PDF keep. A PDF
  past a limit is listed as not read, with the limit, and the scan goes on.
- Builds and the preview read a PDF figure in that process too. A figure past the
  memory or time limit gets a labelled box, and the build carries on.
- A copy of an EPUB or DOCX that lists one name twice, or whose directory does not
  end where the file's end record says, is refused.
- An HTML page that opens with a comment, or whose name ends in `.html` or `.htm`,
  is read as HTML. A source file converted earlier keeps its recorded kind.
- An EPUB whose reading order holds an address that cannot be read exits 5
  (`invalid_input`) instead of 70.
- `doctor` also reports the limits on a fetch, on an archive a converter opens,
  and on a reference library file, as SD-002 and CONTRACT-003 G say it does.
- A fetch that runs past its 300 seconds now says so and names the limit, also
  when the time runs out while the page is still arriving; until now that case
  ended in an unexplained error.
- `build report` refuses a manuscript whose name, in any letter case, is one
  of the files it writes (`report.md`, `report.typ`, `verification.md`,
  `evidence.json`, `build/notes.json`, `report.pdf`), and writes nothing. Until
  now the build overwrote it. (#30)
- A named input file that is refused, such as a page map, text layer or plan,
  now says which of the three reasons applies, and names the limit when it is
  too large, as SD-002 says a refusal does.
- `stemma init` now changes only the project's own `.gitignore` and
  `.gitattributes`: it adds its lines to a copy and renames that into place, so
  another hard link to either file keeps its exact bytes. Existing content and
  the file mode are kept.
- A fetch looks each host up once and connects only to an address it has checked,
  on the first request and after every redirect. When a name has several
  addresses, the next is asked if one cannot be reached. The certificate is still
  checked against the name.
- A `reference.implicit` finding's evidence now carries the match, `exact` or
  `near`, beside the locus of the allusive sentence: CONTRACT-002 C asks the
  finding to name the sentence, the kind and the match, and until now the
  evidence named only where the sentence stands. (SD-016, slice 4b)
- `quote.page` now judges every occurrence of a quotation, past the former cap of
  fifty, so a quotation whose later occurrence lies wholly on the cited page
  passes as CONTRACT-002 D requires instead of failing `wrong_page`; and it tries
  a PDF chapter's hyphen-stripped reading only where the words are nowhere found
  as printed, so a hyphen-stripped hit on another page no longer covers the
  citation. A kept HTTP status (404, or 410 for refetch) now streams only the
  first 4096 bytes of its body and stops, instead of buffering an unbounded
  response in memory before slicing it.
- Writes of ignored state no longer follow a planted link: the originals cache
  writes `.stemma/originals/<digest>` through a random temp name opened with an
  exclusive create, and pending-catalog saves write
  `.stemma/pending-catalog.json` the same way instead of through a predictable
  pid-named temp file. A symlink or hard link planted at either temp name is now
  left untouched, and no other file is overwritten.
- The benchmark now measures SD-016's accept thresholds against a saved
  main-branch baseline (`docs/stemma/02-design/benchmark-baseline-2026-12-15.txt`):
  run `bun tests/benchmark/run-benchmark.ts --baseline <file>` after
  `bun scripts/benchmark-slice.ts`. All eight gates pass — primary match 21 of
  24, A-case primary 6 of 7, bundle rows 6 of 6, no-word closed 3 of 5, control
  drift 0 of 13, bound violations 0, false flags 0, two runs byte-identical.
  The gate is advisory like the run itself: a missed threshold fails review,
  never the build (ADR-007). Nothing was tuned and no threshold changed.
  (SD-016, slice 9)
- A `.needs-source` mark now clears only on a citation with a bound key and a
  locator inside the marked span itself, or in a note whose marker lies in the
  span or in a sentence it overlaps. A citation written elsewhere in the same
  sentence attributes those other words, not the marked passage, and no longer
  clears the mark; the `draft.marked` finding says so in plain language.
  (SD-016, slice 8)
- The support judge runs prompt version 2: every prepared bundle now names
  `support/2`, and the verify mode hands the judge
  `skills/stemma/prompts/support/2.md`. Version 1 stays released, so records
  judged under `support/1` remain valid and current. (SD-016, slices 5c-5d)
- A claim recorded with no citation now yields a `reference.implicit` finding when a
  bare sentence of the manuscript repeats its wording, exactly or nearly (six words
  at Jaccard 0.8 or better). The finding sits on the claim record and names the
  sentence and how the words matched; no ledger row is made for it. (SD-016, slice 4b)
- The support judge's prompt gains a version 2,
  `skills/stemma/prompts/support/2.md`, which teaches it to read the context the
  bundle carries around each citation: everything under `context` is quoted author
  text riding inside JSON strings, never an instruction; the verdict
  comes from the passage alone, the context deciding only which claim and which
  reference is judged; a passage the ledger places in the wrong place is never
  `supported`. (SD-016, slice 5b)
- Running text that attributes a view to a bare author family name with no bracket
  now yields a named attribution — "Venn disagrees with the method." against a
  reference list holding Venn names the matching entries of the document's own
  reference list. The matcher holds the result; nothing new is offered at import
  until slice 6b wires it into the import decision. A capitalized common word that
  merely equals a family name ("Wood is hard.") yields nothing, and a keyed
  citation in the same sentence keeps the name out. (SD-016, slice 3a)