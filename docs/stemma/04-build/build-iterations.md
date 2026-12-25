# Build iterations through the evidence graph browser

From a code audit of `origin/main` at e9f1d29 (plugin 0.0.9) on 2026-11-26.
States checked again against the code and tests at 670b67a (plugin 0.0.23) on
2026-11-29. Each iteration lands as its own commit with tests. "Held" iterations overlap
work in progress elsewhere and wait until it reaches `main`.

| # | Iteration | Specs | Needs | State |
|---|---|---|---|---|
| 1 | Checks read the manuscript | FR-14, 15, 29, 35 (reader) | — | On main, with draft.marked, claim.inactive, cite.unlinked, quote.self and the .not-quote listing; invented files only |
| 2 | Note and claim rules; `reviewed`/`unreviewed` | FR-20, 21, 23 | — | On main; `record edit` keeps a review mark through a person's edit; an edit by hand still reads as unreviewed |
| 3 | Legacy exchange: BibLaTeX, CSL-JSON, RIS | FR-13 | — | `import` and `export` built, with export of edited records, other formats, and the loss report; invented libraries only, so support is `untested`; `takeover --library` reads libraries |
| 4 | Citation formatter | ADR-005 | — | On main |
| 5 | Basic PDF build | FR-83, 39, 35 | 1, 4 | Report build, `build draft` and the basic `build camera-ready` of chapter files built (CONTRACT-006 G), on invented chapters only; contents, indexes and images are iteration 17; reviewer build is iteration 23 |
| 6 | Takeover intake | FR-71, 92 | 3 | `takeover` reads a Word chapter and writes records, with libraries, footnote and endnote binding, Zotero, Mendeley, and EndNote field decoding, and `--again`; invented files only: no file saved by real Word or a reference manager tested |
| 7 | Unverified graph and Stemma copy | FR-72, 73 | 1, 6 | Built for Word and PDF chapters, citing in author-date form, by reference-manager fields (Word only), or in footnotes and endnotes; emphasis, block quotes and lists carried into the Stemma copy, and the span edit that `rounds choose` uses; invented files only |
| 8 | Rounds and first report | FR-73, 93 | 7 | Grouped first report, `rounds status`, `rounds choose` with grouped repeats, `round_choice` records, `takeover.removal` and the mode's rounds section built; invented chapters only; report and rounds unmeasured on a real chapter |
| 9 | Claim support records | FR-52 to 54 | 1, 2 | `support list`, `prepare` and `record`, the versioned prompt, `support.current`, graph states and the verify mode built, with an invented accuracy set and its scorer; no accuracy rate published and no pilot-author sample (FR-52 not wholly met) |
| 10 | Runtime hardening and in-agent check trigger | FR-31, 75, 78 | — | Built in part: the project write lock in every writing command, a PowerShell launcher, and an advisory test run on Linux, macOS and Windows on release tags (`.github/workflows/tests.yml`), never yet run. **Not built:** `check --changed` checks the whole project (no baseline or closure), and `doctor` compares only Bun with its pin, not every tool against a tool record. No host hook, by decision: the skill runs `check` |
| 11 | Graph export and record browser | FR-62, 64 | — | On main; search limits remain (iteration 26) |
| 12 | Project start | FR-1, 60 | — | `setup --input` (thesis, audience, scope, citation style, optional constructs and method; changelog, errata and decision log) and `log add` built, with the start mode; registers are views of records; invented projects only |
| 13 | Constructs and claim relations | FR-22, 80 | 2 | Record rules for constructs, methods and relations, `construct.complete`, a narrow `construct.credit`, and the unreviewed reach through them built; records are added with `record add`; invented files only |
| 14 | Research and admission | FR-16, 17, 19 | 3 | `research record`, `corpus`, `admit`, `reject` and `coverage` (FR-18) and the research mode built. Stemma searches nothing outside the project: the agent does, and reports; limits are recorded, not enforced. `research admit` runs the checks and fetches no copy. Invented records only; no live search session |
| 15 | Outline and drafting | FR-24, 25 | 12, 13 | `plan record`, `plan bundle`, `activity record` and the outline and draft modes built; the drafting itself is the agent's; invented projects only |
| 16 | Voice profiles | FR-69, 70 | 12 | Four shipped profiles, `voice show`, `record` and `compare`, and the voice mode built; guidance only, no check judges style; never learned from a real author's writing |
| 17 | Full typesetting (contents, images, right-to-left, PDF/A, footnotes) | FR-36 to 38, 55 to 57, 91 | 5 | Partly built, for chapter manuscripts only and only where asked: contents and running heads, front-matter numbering, folios and indexes (CONTRACT-006 G, "Book layout"), and right-to-left quotations with the computer's installed fonts, recorded ("Right-to-left text and fonts"). Reports keep `build report`. Figures' images are placed with the image checks (CONTRACT-006 G, "Images"), TIFF and EPS only through a converter the author names; a camera-ready build writes a print PDF where a bleed is set and asks for PDF/A-2b, which is not validated ("Print and archival PDF"). Invented chapters and pictures only. No PDF/X, crop marks or BleedBox |
| 18 | Audit and AI-use disclosure | FR-43, 45 | 9, 13, 17 | `audit record`, `disclosure` and the audit mode built (CONTRACT-002 B14), on invented records; no live audit by a model. Chapter records only, so a report with no chapters cannot be audited |
| 19 | Takeover suggestions | FR-82 | 8, 13 | `suggestion record` built: constructs and a method a model suggests, with the chapter's passages copied by the command, in effect and unreviewed; invented chapters only |
| 20 | Typeset pages and preview in the explorer | FR-65, 76 | 5, 11 | Partly built, in the served explorer: pages of a chapter build's linked rendering and a preview typeset by the local command with the installed pinned Typst, from a sentence to its claims and evidence and back (CONTRACT-006 H, CONTRACT-005 M "Typeset pages" and "Preview"). **Not met:** FR-65 and PRV-01 ask for compiling in the browser, and no browser compiler is added; the offline file shows no pages or preview, so PRV-06's rebuilt offline preview is not built; no preview is ever shown to match print. Invented chapters only |
| 21 | Connected-graph view | FR-64 (ADR-008) | upstream arras | Not built. `graph neighbors` gives a record's connections on the command line; the view needs an arras contribution, and no local prototype was made |
| 22 | Places and maps | FR-81, 66 to 68 | 11, 13 | Place records, the restricted store and release scan, the maps' data, and both maps drawn in the served and offline explorer (CONTRACT-005 J), the places map with no background; invented records only |
| 23 | Reviewer package and comments | FR-46, 79 | 18, 20, 22 | `build reviewer`, the reviewer export with `--chapter`, the packaged report and disclosure, `package.leak`, the comment file, `review comment`, `review import`, and comments in the offline page built (CONTRACT-002 E1 and F, CONTRACT-005 E and E2), on invented records and chapters only. **Not met:** no excerpt of source text is kept while its length is unset, and there is no way to include source files, though FR-46 allows both; the copy search finds copied wording only; the reviewer export shows no typeset pages, manuscript view, source views or maps |
| 24 | A citation shown in its source: agent and graph browser | FEAT-012, FR-61, FR-64 (to be specified) | 11 | On main; originals open through iteration 25 |
| 25 | Manuscript browser: from a reference to the highlighted source | FEAT-012, FR-65 (to be specified) | 24, 1, 4 | Clickable report and chapter files, `stemma browse`, originals with highlighting where positions are certain and labelled estimates on scans, and MCP built. A chapter citation is highlighted only where its record names a captured passage; takeover captures none, and `passage link` captures one where the quoted words stand in one place that fits the cited page. Places in a taken-over original are shown for citing sentences only. Chapters tested on invented files only |
| 26 | Large projects: thousands of sources | FEAT-011 (FR-63), FEAT-012 | 11; before 25 | Faster export and complete paged search in `stemma browse` on main; export footprint under 4 GB at 5,000 synthetic sources, resident size and the 60 s target not met; offline page still limited |
| 27 | Import DOCX and PDF manuscripts, end to end | FEAT-015, FR-71 to 73 (PDF to be specified) | 1, 6, 7 | Requested; takeover strand. `takeover` reads Word and PDF chapters, tested on invented files only; PDF tables are not recognized, and no real manuscript has been accepted |
| 28 | Several locations for an original | FR-98 | — | Built, with limits: a private copy is found locally by hash before any address is asked, not in the listed order; a supplied original counts only by hash; fall-through after a real refusal exercised against local servers through a substituted fetch only; explorer and excerpt views show every listed location |
| 29 | Source text not held: report it, fetch and convert it again | FR-104 | 28 | Built, with limits: supplied, typed, hand-corrected text, or text from other converter versions, may not be reproducible; a changed web page may not restore |
| 30 | Technical sources: versions, repository files, findable places, exact code and tables, a page's own content, technical checks and citation forms, quoted code in builds | FR-99 to 103, 106 to 108 | 28 | Built, with limits, on invented files: citation forms are unverified; code blocks print in report builds, and in a chapter build only as a note's generated quotation, since a chapter file has no code block; code layout comes only from converter rules 3 and repository files; a passage takes whole lines only of a file kept line for line |
| 31 | Records behind a report in one run | FR-105 (P1) | 2 | `report record` built (CONTRACT-002 B11), on invented records only. It makes notes, claims, attestations, citations, and cited sentences; other record kinds are added one at a time |
| 32 | The rest of P1 | FR-3 to 5, 26 to 28, 41, 42, 44, 47, 51, 63, 77 | 12, 15 | **Not built:** decision-change and duplicate-identity checks, AI role records, alternative-interpretation sections, authorship marks, checkpoints, `changelog.missing` (listed as not run), re-review lists, fresh-eyes review, persona defaults, the SQLite index and `GraphStore`, and Codex or ChatGPT packaging. `migrate --list` and `--apply` are built (`packages/cli/src/commands/migrate.ts`, `tests/auto-convert.test.ts`); `index`, `checkpoint`, `authorship` (`commands/unbuilt.ts`), `review baseline` and `review needed` (`commands/review.ts`) exit 2. Errata entries (FR-42) can be written with `log add` |

## Iteration 24: see a citation inline with its source

Requested by the product owner for both the agent and the graph browser. From a
citation (not only a passage ID): show the citing sentence where one is
recorded, the quotation highlighted within its source page's text with the
printed page label, that the text is converted or recognized and its recorded
quality, and the way to the original where one is recorded.

- Specify it in FEAT-012 and the contracts before building.
- Check the anchor's `page_sha256` before highlighting; on a mismatch, say so
  and highlight nothing. Handle quotations across line-end hyphens.
- Agent side: a command that starts from a citation ID, and the skill that uses
  it. `excerpt --passage` today shows surrounding text as separate blocks.
- Browser side: decide how much source text an author export carries (size,
  arras limits, restricted sources). Source text stays inert text. A link to an
  original is a link the author follows; viewing still sends no request.
- Page images need originals the project may not hold; say when there is none.
## Iteration 25: manuscript browser

Requested by the product owner. The author reads the completed manuscript and
clicks citation text or a bibliography entry to open the source material itself
with the cited text highlighted. It opens the original PDF or page images where
possible and falls back to the text snapshots in the repository.

- An in-text citation opens the cited place. A bibliography entry opens the
  source and lists every place the manuscript cites it.
- Order of preference: the original PDF or page images, then the repository's
  text snapshot. Say which one is shown, and why an original is not.
- Use an original only when its digest matches the recorded one. Originals may
  be absent from the repository and from a fresh clone.
- Highlighting on an original needs text positions. A PDF text layer can give
  them; a scan with no word positions cannot. Then show the page unhighlighted
  beside the highlighted snapshot text, and never guess a region. (Since
  changed for scans: see "Measured: estimates on scans".)
- Never highlight text whose anchor no longer matches. A citation with no
  recorded quotation or page opens the source and highlights nothing.
- Decided by the product owner: the browser may run a server on localhost and
  expose itself as an MCP (Model Context Protocol) server. The server reaches
  the originals; the agent uses the MCP side, for example to open the browser at
  a citation (iteration 24 uses the same operations). Fetching a remote original
  stays a separate action the author asks for.
- Record the decision first: an ADR, and changes to ADR-008, BRW-02, BRW-03,
  FEAT-012's scope and CONTRACT-005, which say no backend and no network
  request. Assumption to confirm: the single offline file remains for reviewer
  packages (FR-46), with the text snapshot fallback.
- Server rules to design and test: listen on the loopback address only; refuse
  other Host and Origin values (DNS rebinding); require a per-run secret; read
  only; serve only the project's files and originals matched by digest, never a
  path taken from a request; make no outbound request.
- To test: how the supported hosts start the MCP server from the plugin, which
  ships one bundled command line, and how long the localhost server lives.
- Originals stay out of reviewer exports unless the rights rules allow them.
### Measured: marks on originals (the worked example, one macOS machine)

All 14 originals are PDFs held in a local cache; nothing was fetched.

- Page text read again equals the source text's page on 5,006 of 5,022 pages.
  The other 16 are two-column pages the converter reordered. Recognized text
  matches too, because those source texts were made from the PDFs' own text
  layers with the same pinned reader.
- 12 of the 14 originals are scans whose only text is an invisible recognition
  layer over a page image, so they can take no mark.
- Of the 125 passage segments, 6 are marked: 5 of 6 on `blanchon2014` and 1 of 2
  on `steibl2024`. Not marked: 94 recognition layer, 23 a word split by a hyphen
  at a line end, 1 ligature, 1 a grey initial letter just lighter than the limit.
  For the segments the report quotes: 6 marked, 91, 22, 1, and 1.
- The 6 marked segments were looked at in the served page: each box lay on the
  quoted words.
- Since this measurement, marks are also refused for symbol fonts and under
  annotations, and the reader's memory is bounded (CONTRACT-005 M). The worked
  example has not been measured again.
- Placing marks took 22 ms for the median page and 240 ms for the slowest, in
  one process without the cost of starting one.

Decided since by the product owner: scanned pages should show approximate
highlights where possible, by a method to be refined (ADR-012). Still open:
whether to highlight, on pages that are not scans, quotations across a line-end
hyphen and those holding a ligature wholly inside them, which the operators place
without ambiguity but which are refused for now.

### Measured: estimates on scans (the same example and machine)

- Before: 6 highlighted, 0 estimated, 119 unmarked (94 recognition layer, 23
  line-end hyphen, 1 ligature, 1 grey letter). After: 6 highlighted, the same
  ones; 117 estimated, all by `ocr_layer_offsets`; 2 unmarked, the ligature and
  the grey letter, both on pages that are not scans. All 117 passed the page's
  pixel check in headless Chromium. The first form of that check, the one for
  highlights, wants near-white paper and failed tinted pages.
- No segment is on a page with no text layer, so none is left unmarked for that.
  The example's source text came from the PDFs' own layers.
- `ocr_layer_match` never runs on this example unaided. With the offsets
  withheld it chose the same boxes for 115 of the 117 and refused 2 as too short;
  its checks of the surrounding words, numbers, and denials refused none.
- With letters of the quoted and surrounding words changed at random, lost, or
  added, at 3, 7, 10, 14, 20, and 35 in 100, it chose the same lines for 84, 50,
  37, 26, 5, and 0, marked no other line, and refused the rest. Before the checks
  of numbers and denials it chose 115, 112, 112, 88, 18, and 0, so those checks
  cost much on damaged text. This test often adds the digit 1: it changed the
  digits of 29 quotations at 3 in 100. Without added digits, damage changed a
  count of denials in 8 and of `nt` in 12 of the 117 at 3 in 100. This is made-up
  damage, not another recognition engine's.
- The reader decodes none of the example's scan images (data of none), so it
  learns of no mask on them. All 117 pages are still read as scans.
- Searched for 457 times on pages that do not hold them, quotations from other
  pages were placed 0 times.
- Looked at by eye: all 117, as drawn by the served page's pdf.js with its
  boxes. Each lay on the quoted lines, from the first quoted words to the last,
  footnotes, two-column pages, and line-end hyphens included. No mark on other
  lines was seen. Often an edge cut through or left out part of the last letter.
- Placing took at most about 0.35 s a page, in one process without the cost of
  starting one.
- Limits: the boxes are the recognition layer's, so their edges can cut through
  or miss part of a letter, and a layer shifted onto other printed words would
  not be detected. Not tried on scans from other tools, such as skewed layers or
  columns the layer orders differently from the source text.

## Iteration 26: large projects

Requirement from the product owner: significant projects have thousands of
sources, and the browser must not be limited to a few dozen. FEAT-012's scale
assumption of 10,000 records is too small: the 14-source worked example already
exports hundreds of entries.

- Every record that matches a search is reachable, with the total shown, ranked
  and paged. No type is left unsearched. Every link of a record is reachable.
  The record browser's current limits (20 searched types, 50 results, also per
  type) do not meet this.
- Design target to confirm: 5,000 sources with their passages, notes, claims,
  citations and source text.
- Expected direction, to test: the localhost server (iteration 25) answers
  searches and reads from a rebuildable SQLite index (the FEAT-011 engine), and
  the page loads what it shows instead of holding the whole project. The single
  offline file states its own measured limit.
- Where arras itself imposes a limit, take the change to arras. No private fork.
- A synthetic large project is part of the tests, with measured export time,
  size, load time and search time.
## Iteration 27: import DOCX and PDF manuscripts

Requirement from the product owner: real book manuscripts in DOCX and in PDF can
be imported. The Word reader is on main but no command uses it. FEAT-015 puts
PDF-only manuscript intake out of scope; this requirement reverses that.

- Specify first: change FEAT-015, FR-71, SD-015 and CONTRACT-003 for PDF
  manuscripts.
- One command takes a DOCX or PDF manuscript, in one file or several, to the
  Stemma copy with its references, quotations and claims, unverified (with
  iterations 6 and 7), and the skill drives it. Originals are never changed.
- Both formats give the same neutral document, so matching, records and the
  copy do not depend on the format.
- PDF: recover body text, headings, tables, footnotes, endnotes, reference
  lists, page labels and comments. Handle columns, running heads, line-end
  hyphens and paragraphs split across pages. Whatever cannot be recovered with
  certainty is reported, never guessed or silently dropped. Reuse the PDF
  reader in `packages/extract` where it fits.
- A PDF with no text layer is reported. Recognition (OCR) of a scanned
  manuscript is a separate decision.
- Keep each imported sentence's position in its original file, so the manuscript
  browser (iteration 25) can show it there.
- Tests use invented manuscripts. Acceptance also runs on the product owner's
  real manuscripts, read where they are; nothing from them enters the
  repository.
### Measured (synthetic data, one macOS machine, headless Chromium)

With source views, at 500 / 2,000 / 5,000 sources (about 5 passages, 2 notes and
1.5 citations each; 79,020 entries at 5,000):

| Measure | 500 | 2,000 | 5,000 |
|---|---|---|---|
| Export time | 7 s | 41 s | 213 s |
| Export peak memory | 3.3 GB | 11.8 GB | 21.3 GB |
| Page file | 22 MB | 67 MB | 155 MB |
| Page load | 0.4 s | 1.2 s | 3.6 s |
| Search (with a 0.25 s typing delay) | about 0.3 s at all sizes | | |

- The 8 MB source-view cap leaves 23,285 of 25,000 passage views without text
  at 5,000 sources. The offline page cannot serve a large project's sources.
- Export time and memory are dominated by computing record states; the likely
  cause, inferred, is `coverageOf` rescanning records. Quotations that match
  nothing make it much slower.
- Paging all search results needs an arras change: its interface asks for 50
  and has no next page. Returning more from a replacement client works without
  a fork (1,900 and 26,781 hits rendered). It also limits queries to 6 words and
  200 characters. A replacement client can lift the 20-type, 50-per-type and
  100-link limits; the list of searched types is Stemma's own.

### Measured after the export was made to scale

Same machine. `scripts/synthetic-project.ts <directory> <sources> --plain`, and
with `--unmatched 20` (a fifth of extracts and citations quote what their source
does not hold). Memory is maximum resident size, as above, then peak footprint.
Before and after were both run on these projects.

| Export | 500 | 2,000 | 5,000 |
|---|---|---|---|
| Time before | 6 s | 34 s | 169 s |
| Time after | 3 s | 12 s | 42 s |
| Time before, unmatched | 12 s | 59 s | 239 s |
| Time after, unmatched | 4 s | 14 s | 48 s |
| Memory before | 3.3 / 2.9 GB | 11.3 / 9.5 GB | 19.6 / 20.7 GB |
| Memory after | 1.5 / 1.2 GB | 5.3 / 4.1 GB | 11.2 / 7.9 GB |

- `check` at 5,000 sources takes 57 s after (315 s before), 63 s unmatched.
- The target of 60 s is met for export. The target of 4 GB is not.
- The cause was not only `coverageOf`: many places rescanned every record for
  each item. The closest-text search and the maps from folded to stored text
  were the other large costs.
- What remains is that a run holds the whole project at once: each record's
  bytes and parsed form, each source file's text in several readings, and the
  export's files as strings. About a third of the time is reading and parsing
  the files. Getting under 4 GB needs source text read and released as it is
  used, and export files written as they are made.
- `tests/scale.test.ts` fails if the records read by `check` or export grow
  faster than the project. Within one source file some work still grows with its
  length times the number of citations of it.

### Measured after source text was released as it is used

At 5,000 sources, on one macOS machine with 64 GB and 10 cores, one run each,
at load averages from 2 to 5 (up to 11 as the varied project's export before the
change started). Before is the build without this change, with the
checks added since the table above. Memory is peak footprint, then maximum
resident size. The projects are `scripts/synthetic-project.ts <directory> 5000`
with `--plain`; the same without it; and that one with record IDs scrambled, so
that records do not come in their sources' order, as in a real project.

| `graph export --page` | Footprint before | Footprint after | Resident before | Resident after | Time before | Time after |
|---|---|---|---|---|---|---|
| Plain | 8.1 GB | 3.2 GB | 10.5 GB | 6.2 GB | 80 s | 76 s |
| Varied | 9.6 GB | 3.8 GB | 12.5 GB | 7.5 GB | 89 s | 91 s |
| Varied, scrambled | 9.8 GB | 3.7 GB | 12.2 GB | 7.4 GB | 89 s | 78 s |

- The export's footprint, the memory macOS counts against a process, is under
  4 GB. Its resident size is not. At one look in a run of the varied project,
  `vmmap` gave a footprint of 3.3 GB while 6.4 GB was resident. That the rest is
  memory the allocator has offered back to the system is an inference. Linux and
  Windows are not measured.
- The 60 s target for export is not met, before or after. Other runs of the same
  code on the varied project took 76 to 78 s.
- Every export file and the command's output are the same bytes before and
  after on all three projects, as on both worked examples, where `check` also
  agrees apart from when it ran and how long it took. So does `check` on both
  varied projects.
- `check` took 73 s (88 s before) on the varied projects, with a footprint of
  7.6 to 7.8 GB (12.2 GB before): it also holds every result and its report.
- What a run holds: the project's files as bytes and its records. Parsed source
  text and the readings of a source file are kept up to a fixed size
  (`SOURCE_TEXT_KEPT`) and made again when asked for, so checks and source views
  take the items of one source together. A large run asks the runtime to free
  what it let go, which by itself it puts off on a computer with much memory.
  Export files are held as pieces of UTF-8, never as whole strings; they are
  still all made before the first is written.
- `quote.self` folded each quotation again for every claim of the book's own. It
  took about 55 s of a run on the varied project, and now under 1 s.
- Memory still grows with the project, through its files, records, graph and
  results. No source-count limit is set, and none above 5,000 was measured. The
  offline page is 159 MB on the varied project, and still holds the whole graph.

### Order of work

1. Make the export's time and memory grow in proportion to the project.
2. Serve reads and search from a SQLite index through a replacement client in
   the localhost server, which also serves source views on demand.
3. Take search paging, query limits and exact link totals to arras.
## Open follow-ups

- Closed: the `stemma browse` page tries an unreachable server five more times
  over about 30 seconds, keeping the secret, and stops at once only on an
  unproved answer (CONTRACT-005 M, rule 9). Tried with an invented network, not
  with another user filling the connections.
- Closed: the scale test also counts scans that only compare records by
  identity.
- Closed: the data identity covers the number of research notes an export
  shows, so adding one makes `graph status` call the export stale.
- Closed for the invented case: a command that reads an original PDF keeps
  within 4 GiB, its reading process included, and refuses a denser book
  (CONTRACT-002 B, "Reading a PDF", with the measurements). The command's own
  memory after the reading is not watched, and a manuscript's page facts keep
  their bound on the reading process alone.
- Closed: a finding on a place in a chapter file that no record stands for is a
  state of that chapter's record.
- Estimates on scans (iteration 25, "Measured: estimates on scans") use only the
  recognition layer's positions. Open refinements: a check of the boxes against
  the image beyond blank places; scans from other tools, measured; image-only
  pages, which would need a recognition engine.
- Closed: on pages that are not scans, a quotation that holds a split word whole,
  or a Latin ligature whole, is now marked (CONTRACT-005 M). The worked example
  has not been measured again.

## From the PostgreSQL worked example

Met while a model made
[the example](../../../examples/postgres-web-apps/README.md) on 2026-11-27.
Missing capabilities are requirements FR-99 to FR-108. These are the smaller
defects.

Fixed:

- `build report` cited a paragraph of an HTML page as a bare number that read as
  a page. It now uses the passage's locator label and refuses mixed labels in one
  quotation.
- A quotation whose text was missing was reported as changed. It now says the
  text cannot be read.
- HTML conversion did not read a DocBook footnote marker, as on postgresql.org,
  as a marker, and where no paragraph held it read it as a note body. The first
  case raised a `source.footnotes` finding. The converter's rules are now
  version 2, so a fresh-conversion comparison made with version 1 is stale until
  it is run again.
- Footnotes marked up as kramdown does, as on pgbouncer.org, were not read as
  footnotes. They are now, also under version 2 of the converter's rules.
- Where a captured web page opened with menus, `meta.source` looked for the
  record's details only in them, and reported a disagreement with the page's
  general HTML title. It now also reads the part whose level-1 heading holds the
  record's title.

- Quotation marks inside a quotation stayed double in the report. A rendering
  rule alone: curly double marks inside a quotation the report sets in double
  marks are printed single, in the body and in notes, and `verification.md`
  says so (CONTRACT-006 I). Straight double marks stay, since quoted code uses
  them.
- A rights field had no place to say where a licence statement was read. It has
  the optional `license_source` (CONTRACT-001 G). Rights fields stay optional
  and gate nothing (FR-7).

- Piping a command into `head` ended in an `EPIPE` error with a stack trace. A
  closed pipe now ends the output quietly, and the command keeps its exit code.

Not fixed:

- A paper's first page got no printed label. One cause is reproduced on an
  invented paper and fixed: a foot folio that the file draws between the two
  columns was missed, because only the first and last lines of the text were
  read; a number alone, highest or lowest on its page, now counts too. Not
  examined: whether the real paper's first page prints one, so whether this was
  its cause. Its text labelled before restores as it was.

## Not completable by an agent alone

- License reviews: citeproc-js, the Chicago CSL style, bundled browser code.
- Product-owner decisions listed as open questions in the PRD and in FEAT-008,
  FEAT-012, FEAT-013 and FEAT-015, including report versus book typesetting,
  the reviewer excerpt limit, and the graph size the larger view must handle.
- The arras contributions: the larger graph view, and search paging, query
  limits and exact link totals.
- Real author data: pilot chapters and manuscripts, Word files and libraries
  saved by real tools, PDFs from real producers, a pilot-author support sample,
  hand-checked answer lists.
- Approval of the Chicago and technical citation forms by a person holding the
  manual.
- Human checks: desktop installs on macOS and Windows, print review of PDFs,
  accessibility by hand, pages in right-to-left scripts read by a reader of them.
- Seeing the release-tag test run on three systems, which needs a pushed tag.
