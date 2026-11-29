---
ddx:
  id: SD-015
  type: solution-design
  activity: design
  authoring:
    home: repo
  depends_on:
    - FEAT-015
    - stemma.architecture
    - stemma.data-design
    - stemma.concerns
    - stemma.adr-002
    - stemma.adr-009
    - CONTRACT-001
    - CONTRACT-002
    - CONTRACT-003
    - CONTRACT-004
    - CONTRACT-006
    - CONTRACT-007
    - SD-001
    - SD-002
    - SD-003
    - SD-005
    - SD-007
  schemas:
    - id: stemma.record
      version: "0"
      title: Stemma records
      path: docs/stemma/02-design/contracts/schemas/stemma-record.umf.json
      schemaFormat: umf
---

# Solution Design: Takeover of existing projects

**Feature**: [[FEAT-015]] | **Artifact**: `docs/stemma/02-design/solution-designs/SD-015-takeover-of-existing-projects.md`

## Scope

- Covers Word and PDF manuscript intake (FR-71, FR-95), the Stemma copy, the unverified graph, and resolution rounds (FR-71 to FR-73), reference lists and author-date linking (FR-92), the usable first report (FR-93), then construct and methodology suggestions (FR-82).
- **Pilot (M1)**: everything except suggestions (**M2**). The pilot's basic PDF is SD-008.
- Depends on SD-003 (library codecs, source records), SD-005 (review service), SD-007 (checks, annotations), and the CONTRACT-006 reader and edits. SD-002 captures sources. A project must be initialized first, which the takeover mode does when needed (SD-001).
- CONTRACT-003 owns intake behavior and reports; CONTRACT-006 F owns takeover output and edits; CONTRACT-002 owns commands.

## Build Order

Each of steps 1 to 6 depends on the ones before it. All are in the pilot. The PDF
reader steps P1 to P5 are below.

| Order | Step | Requirements | Design status |
|---|---|---|---|
| 1 | Word reader | FR-71 | Reading built (CONTRACT-003 F) and used by `takeover`; embedded reference data detected, not decoded; no real saved file tested |
| 2 | Reference-list reader | FR-92 (ADC-01, ADC-02) | Built over a neutral document; some real entries go unread (CONTRACT-003, Proof Status) |
| 3 | Author-date recognition and linking | FR-92 (ADC-03 to ADC-08) | Built over a neutral document; some real citations are missed (CONTRACT-003, Proof Status) |
| 4 | Stemma copy and its reader | FR-35, FR-73 (CPY-01) | Reader built; takeover writes one chapter for each Word file and reads it back before saving. `rounds choose` makes the span edits |
| 5 | Checks that read the copy | FR-73, FR-92 (CPY-02) | `check` reads the copy that takeover writes (CONTRACT-002 C, "Reading the manuscript"); tested on invented text |
| 6 | Usable first report | FR-93 | Takeover report and `check` list open causes and group takeover items; `rounds status` lists each cause once, the largest first, and one choice settles exact repeats. Usability on a real chapter unmeasured |

### Takeover of a Word chapter as built

Steps 1 to 6 are joined by `takeover <file.docx>`, with `--library` and
`--again`. These choices fill what this design had left open
(assumptions; CONTRACT-003 F and CONTRACT-006 F state the output).

- **Coordinator.** A pure planner in `intake` takes the project's files and the
  original's bytes and returns every file to write. It lays those files over the
  project, validates them as one graph, and reads the chapter back with the
  manuscript reader; any difference from the text and citations meant stops the
  import with nothing written.
- **Write.** Files are staged under `.stemma/staging/`, a journal names the
  renames, and the next command finishes an interrupted write. A lock file
  admits one takeover at a time. Other writing commands do not take it yet.
- **Order.** Libraries are read first, then the data of embedded fields, then
  the reference list, then fields and typed notes in reading order, so that each
  step can bind to what the ones before it made. All of it is one staged write.
- **Libraries.** Each goes through the `import` codec. One difference: an entry
  shown to be a work already held makes no second source (BR-1537). It is kept
  whole in a `duplicate_candidate` item, and its values still help to find the
  record. No earlier record is changed. Bytes already imported are not imported
  again.
- **Which work is which.** One comparison serves library entries and field data
  (BR-1507). Two descriptions are the same work on an equal DOI, unless their
  types and titles both differ; on an equal ISBN and equal title, since the
  chapters of a book share its ISBN; or on equal title, first family name, and
  year, with no stated conflict of type, container, volume, issue, or edition.
  A conflict, or a shared ISBN under another title, is only possible: a new
  record is made and the likeness is listed. A source made from a typed list
  entry has no title; it is the same work as an entry whose title stands whole
  in its text with the same first family name and year.
- **Reference list.** An entry binds on an equal printed DOI, or when its first
  family name and year equal a source's and the whole title stands in it, set
  off by a full stop, brackets, or quotation marks (BR-1508). A bound entry
  makes no source and no item; its typed text is kept in the batch's `losses` as
  a `representation_change`. Where several sources fit, no further source is
  made: the author gets the candidates, and its citations stay `?`. Otherwise
  the entry makes one provisional source and one item, whose further candidates
  are the sources of the same first author and year. A key is the first author's
  family name folded to letters and digits, then the year and suffix
  (`entry<n>` for an unread entry), made unique in the project.
- **Fields.** A field is written as citations only when every work in its data
  binds to one source with a key; its result lies in one paragraph that is not a
  table or list; the matcher's linked brackets inside it do not name other
  works; and its visible text agrees with its data. In body text the text must
  also be wholly in brackets. Agreement means each work's author and year or
  title, every page and affix of the data, and no other word or number; in a
  note, a full reference for each work also agrees. Otherwise the text stays,
  an item holds both, and a linked bracket that disagrees becomes `?`. A source
  made from data alone is shared by every field that names the work. It keeps
  the data's values as preserved fields, except any that look like a local path;
  of an EndNote record only the bibliographic elements are read, because others
  hold paths on the author's computer.
- **Notes** (`note-binding/1`). A note of one paragraph with no field and no
  linked author-date citation is split at semicolons. It is written as one
  cluster only when every part binds and loses no word (BR-1538): a lead-in
  (`See`, `See also`, `Cf.`) becomes the prefix; a full reference holds only the
  record's authors before the title, and after it only the record's own
  publication details, year, DOI or address, number labels, and a page; a short
  form is family names, one for each author unless `et al.` stands for the rest,
  words that begin the title of one source cited earlier (or its short title),
  and a page; where more than one of the project's sources fits it and an
  earlier note of the file was left with nothing linked, none is bound
  (`note_reference_several`), since that note may have cited another of them;
  `ibid.` follows BR-1510. Otherwise the note
  stays as typed, with an item and candidates where a rule found any. A typed
  reference that matches no source makes none: reading its fields would be
  guessing.
- **Reading again** (BR-1519). `--again` plans the same bytes as before, then
  keeps only library records, as `import` would make them, and new intake items
  for bindings the project neither holds nor has listed, retired citations and
  settled items included. It writes no chapter, citation, claim, or setting, and
  changes no file. Applying a binding is the author's edit.
- **Not built.** Chapter division inside a file. A reference-list entry that
  binds to no source becomes a provisional source of its own, and rounds
  (`rounds status`, `rounds choose`) settle unresolved citations one choice at a
  time. A PDF takes this same path ("PDF reader build plan").

### PDF reader build plan (FR-95)

P1 to P5 are built and tested on invented files and hand-made documents. Each
step ends with its tests passing on invented files and `./scripts/dev.sh all`
passing. As built, `extract` reads the page facts and the command line starts
that reading in the process that reads originals, under its memory bound
(`pdfFactsPort`); the reader is `readPdfLayout` in `intake`.

| Step | Build | Done when |
|---|---|---|
| P1 | **Matcher marks.** Add `seams` and `hyphens` to a neutral paragraph and `unreadPages` and `unseparatedLists` to a neutral document; apply CONTRACT-003 I, "What the matcher does with the marks", in the list reader and matcher; add the reasons `uncertain_boundary`, `uncertain_hyphen`, `uncertain_layout`, `list_incomplete` | Hand-made neutral documents show each guard, with the split entry of US-117-AC3 not linked; every existing Word and matcher test passes unchanged; a property test shows that adding any mark to a document never adds a link |
| P2 | **PDF page facts.** Add the `core` port and implement it in `extract` over `readPdf`: for a manuscript, each page's lines and places, its state (invisible drawing, painted images or shapes), annotations, form values, link addresses, attachment names, layers, and image counts, read in a child process with a time stop. Move the CONTRACT-007 I layout rules the reader reuses into `core`. Extend `tests/pdf.ts` with annotations, invisible text, an image, and an attachment | Tests cover each page state and reported item; `pdf_unreadable` and `input_limit` cases; every source-conversion test gives byte-identical output |
| P3 | **Layout reader** in `intake`, a pure function of the port's page facts: removed lines, reading order, notes sections and endnotes, footnotes, paragraphs, headings, seams, hyphen marks, line places, account | US-117-AC1, AC2, AC4, AC5, AC7, AC8, AC9, AC12, AC14, AC17 to AC19 at the reader and matcher level; the library's own piece count equals the account on every invented file |
| P4 | **List entries**: the separability rule, incomplete lists, unread pages | US-117-AC3, AC6, AC10; a seeded set with hanging, spaced, split, and run-on lists and a hand-made answer list links nothing wrong |
| P5 | **Takeover wiring**, after step 4 or with it: `takeover` accepts PDF; `ImportBatch.format` gains `pdf` in the record schema; intake items carry page places; the command line passes the `extract` port to `intake`; the file comparison of CONTRACT-003 I for both formats; the batch field for kept-hyphen words and, here or in step 5 if that comes later, the quotation rule of BR-1535 | US-117-AC1, AC10, AC11, AC13 to AC16 through the command |

Steps 4 and 5 include endnotes (FR-96). The manuscript reader reads `[^en-…]`
as it reads footnotes, keeping each note's kind, and the checks that read the
copy read both. The writer writes them, and the chapter build prints them
(SD-008).

**P5 as built.** These choices fill what this design had left open
(assumptions; CONTRACT-003 I states the output).

- **Port and planner.** `intake` reads through the `core` page-facts port
  (`readPdfManuscript`); the command line passes it `pdfFactsPort` and gives the
  reading to the same pure planner as a Word file. A file is read as a PDF when
  it starts as one, or is named `.pdf` and is no archive.
- **Places.** A position is the page and line first, then the note and the
  paragraph's number and the character offsets: `page 2, lines 3-4, paragraph 8`,
  or `page 1, line 7, footnote 1, paragraph 3, characters 4-20`. A line's number
  is its place among its page's lines in the order the file gives them, counted
  from 1, download stamps left out and running heads counted. A claim's origin
  names the lines of its own sentence, found as the run of words in its
  paragraph that is the sentence once the stretches that became markers are left
  out; where no run is found, the origin names the paragraph's lines. Rectangles
  are not saved: they are read again from the original.
- **Reported content.** Everything the reader reports is also an
  `unread_content` item under the reader's own name for it, and so are each list
  that cannot be separated, comment, filled form value, and attachment. Removed
  lines are in the report and in the batch's `losses`. Links, layers, and images
  are counted and listed in the report.
- **Notes under doubt** (BR-1529 and BR-1530 applied to `note-binding/1`). A note
  with a seam is left as typed. A note with a kept hyphen is written only where
  the text with and without it binds alike. "Ibid." takes the PDF footnote before
  it only where that note is numbered one lower, no unread page and no unpaired
  foot text lies between the two, and nothing divides it; for endnotes, the
  number before it in its section. Where anything may have been read as other
  than a note, or not read, a short form that more than one source fits is left.
  A reference-list entry that is unread for a doubtful boundary or hyphen is
  bound to nothing, by its DOI too, and so is one whose two hyphen readings
  would bind differently; the sources withheld are its item's candidates.
- **Copy.** An endnote that nothing refers to cannot be a definition, which needs
  a marker, so it is kept as an unconverted block with its item. A list that
  cannot be separated carries no entry, so its title stays in the copy.
- **Same file.** The comparison of CONTRACT-003 I reads batches of both formats.
  Its runs of words leave out hyphens inside words, so that a word broken in a
  PDF compares with the word in Word.

After P4, run the developer report script on PDF manuscripts the author supplies,
privately; commit only counts and invented reproductions. Every producer stays
`untested` until openly licensed or invented-text files that it saved pass
(CONTRACT-003 A).

## Requirements Mapping

### Functional Requirements

| Requirement | Technical Capability | Component | Priority / step |
|---|---|---|---|
| PDF-01 to PDF-09 (FR-95) | Rule-based layout reading over the pinned PDF library, marks the matcher honors, stated limits | PDF reader, Author-date matcher | P0 / M1 pilot |
| INT-11 (FR-71, FR-95) | One file for each chapter | Import coordinator | P0 / M1 pilot |
| INT-12 (FR-71, FR-95) | A changed original is reported, not applied or added | Import coordinator | P0 / M1 pilot |
| PDF-10 (FR-95) | The batch keeps the words with a kept hyphen; quotation checks accept either reading | Import coordinator, SD-007 engine | P0 / M1 pilot |
| PDF-11, NTE-01 (FR-95, FR-96) | Rule-found notes sections in PDF; one note model with a kind from reader to copy | PDF reader, Reference resolver, Manuscript writer | P0 / M1 pilot |
| INT-01, INT-03, INT-04, INT-07, INT-08 (FR-71) | Bounded read-only Word reader; staged import | Word reader, Import coordinator | P0 / M1 pilot |
| INT-02 (FR-71) | BibLaTeX, CSL-JSON, RIS intake | SD-003 codecs, Import coordinator | P0 / M1 pilot |
| INT-05, INT-06 (FR-71) | Support levels and nothing dropped silently | Intake report | P0 / M1 pilot |
| INT-09, INT-10 (FR-71) | Several files in one project; every comment reported | Word reader, Import coordinator | P0 / M1 pilot |
| ADC-01, ADC-02 (FR-92) | Reference lists read in two entry layouts, kept as found | Reference-list reader | P0 / M1 pilot |
| ADC-03 to ADC-08 (FR-92) | Rule-based recognition, one-match linking, full account | Author-date matcher | P0 / M1 pilot |
| CPY-01, CPY-02 (FR-73, FR-92) | Markers that keep the typed text; checks over the copy | Manuscript writer, SD-007 engine | P0 / M1 pilot |
| RPT-01 to RPT-03 (FR-93) | Grouped report; one choice for exact repeats | Intake report, SD-007 report, Rounds | P0 / M1 pilot |
| GRF-01 to GRF-07 (FR-72) | Records with origins; deterministic binding only | Graph builder, Reference resolver | P0 / M1 pilot |
| GRF-08 to GRF-10 (FR-72) | Unreviewed claims in effect, optional batch review, reference-list carry-forward | Graph builder, SD-005 review service | P0 / M1 pilot |
| RND-01 to RND-04, RND-06, RND-07, RND-09 (FR-73) | Computed worklist and atomic choices | Rounds | P0 / M1 pilot |
| RND-08 (FR-73) | Stemma copy and span edits | Manuscript writer | P0 / M1 pilot |
| SUG-01, SUG-02 (FR-82) | Suggestions as unreviewed records with passages | Takeover mode | P0 / M2 |

### NFR Impact on Architecture

| NFR | Requirement | Architectural Impact | Design Decision |
|---|---|---|---|
| Integrity | Originals unchanged | No write path to originals | Originals are opened read-only and not copied; their digests are recorded and compared after intake |
| Reliability | Same results across takeovers and resume | No saved session state | Deterministic reading and binding; worklist computed from records. Record IDs differ between runs, so comparison matches on origins and findings |
| Recovery accuracy | No uncertain footnote bound wrongly on seeded real files | Conservative binding | Bind only on one candidate under a named rule |
| Security | No execution, outside writes, or obeyed text | Untrusted parser boundary | Limits below; no external entities or fetches; writes limited to the project |
| Offline | No network | Local parsing | `takeover` uses no resolver |
| Performance (assumption) | 200 footnotes and 1,000 entries within 60 s | Single pass, indexed candidates | Measure on a stated machine |

## Solution Approaches

### Approach 1: Convert Word with an external converter, then parse the output
**Description**: Turn the file into Markdown or HTML with an existing converter.
**Pros**: Less format code; mature handling of common layout.
**Cons**: Embedded reference fields, revision marks, and unread content may be lost before Stemma can report them (unverified for any converter). A large external program adds install and license cost.
**Evaluation**: Rejected.

### Approach 2: Let a model read the document and build records
**Description**: The agent extracts references and claims directly.
**Pros**: Handles odd footnotes and languages.
**Cons**: Not repeatable, can invent data, and breaks the rule that only deterministic rules resolve without the author.
**Evaluation**: Rejected as the intake path. Model parses may come later only as saved unreviewed records (CONTRACT-003 F).

### Approach 3: Bounded reader of the Word package in Stemma
**Description**: Read body, notes, fields, and content controls directly, account for every text-bearing element, then bind by fixed rules.
**Pros**: Full control of omissions, fields, and limits.
**Cons**: Stemma owns a partial Word reader; real files will surprise it.
**Evaluation**: Selected. A package-free prototype read hand-built files only.

**Selected Approach**: Approach 3. The reader adds no library. It has its own
strict archive and XML readers, with the runtime's inflate and checksum. The
converters' readers (`packages/extract`) were not reused: their tag reader
accepts broken XML, so a truncated part would read as a whole one, and flattens
deep nesting without saying so; their archive reader keeps the last of two
entries with one name and has no entry-path or expansion-ratio check.

**Architecture/ADR impact**: `intake` owns Word and legacy formats, and now the
layout reading of PDF manuscripts. `extract` still owns the PDF format.
`intake` may not import another adapter or start a process, so `core` owns a
port for page facts (lines with their places, page states, annotations, and
other reported content). `extract` reads them with the library, and the command
line runs that reading in a child process and joins the two. No ADR changes.

### PDF manuscripts

| Approach | Finding | Decision |
|---|---|---|
| Use the source converter's output (`convertPdf`) as the manuscript | It is built for citing a source: it leaves paragraphs, tables, and reading order undetermined and keeps lines page by page. The reference-list reader needs one paragraph for each entry | Rejected as it stands; its rules are reused |
| Turn the PDF into Word with an external converter | It guesses structure and hides what it lost; another large program | Rejected |
| Read the structure tags some programs write into PDF | They could give paragraphs, headings, and tables. They are the producer's claim, many files have none, and no real file has been examined. On one invented untagged file the pinned library returned none | Deferred; look at real files first |
| A layout reader in `intake` over the pinned library, with marks the matcher honors | Repeatable; every doubt is visible; no new outside dependency | Selected |
| Recognition or a model reading page images | Not repeatable, can invent text | Rejected (FR-95) |

**Reuse.** `readPdf` (text, positions, sizes, limits, refusal of encrypted and
damaged files, download stamps) behind the port, and, from the converter's
structure rules, recurring heads, body text size, the raised-marker footnote
pairing, the heading size rule, and the two-column test. Those rules are pure
and move to `core`, which both adapters may use, so that neither copies them. The neutral document, reference-list
reader, matcher, report script, and `tests/pdf.ts` are extended, not copied.
New in Stemma: line joining, order doubt, page-number runs, the list
separability rule, page states, and annotation reading, all through the same
pinned library. On one invented file the library gave no sign in its text that
text was invisible, white, struck through, or on a switched-off layer, did not
return text placed off the page, and gave drawing modes, annotations, and
attachment names only through other calls.

## Domain Model

```mermaid
erDiagram
    IMPORT_BATCH ||--o{ CITATION : captured
    IMPORT_BATCH ||--o{ INTAKE_ITEM : reports
    IMPORT_BATCH ||--o{ SOURCE : "provisional"
    IMPORT_BATCH ||--o{ CLAIM : creates
    CHAPTER ||--o{ CITATION : contains
    CITATION }o--o| SOURCE : "bound to"
    INTAKE_ITEM }o--o{ SOURCE : candidates
    ROUND_CHOICE }o--o| CITATION : decides
    ROUND_CHOICE }o--o| INTAKE_ITEM : settles
```

Shapes are CONTRACT-001. There is no round or session entity.

### Business Rules

**Intake**

- **BR-1501** — Atomic import: all records and chapter files are staged, validated as one graph, and committed by the journaled write of the Data Design, or none is. Nothing left by a failed run is an import.
- **BR-1502** — Accounting: every text-bearing part and element is converted, reported with position, or placed in an unconverted block. An element the reader does not know is reported, never skipped.
- **BR-1503** — Revision view: the reader takes the view with insertions applied and deletions removed (assumption), states it, and creates no citation from deleted text.
- **BR-1504** — Disagreement: embedded data, visible text, and library values are all kept. The citation shows each; no value is chosen silently.
- **BR-1505** — Duplicates: possible duplicate sources become intake items. Nothing merges.
- **BR-1506** — Partial data stays absent. Imported sources are candidates, carry no verification, and are reported as unchecked while they have no source file.

**Binding profile** (the profile name and version are written in the intake report)

- **BR-1507** — Embedded field: an item binds to a library entry on a unique equal identifier (DOI or ISBN) or, lacking one, unique equal folded title, first author family name, and year. Zero matches creates a provisional source from the field data; several go to the author.
- **BR-1508** — Full typed reference: it binds only when its folded title, first author family name, and year match exactly one entry.
- **BR-1509** — Short form: author family names, every one unless `et al.` follows, and a short title that begins one earlier cited source's title, in document order, binds when exactly one qualifies. Where more than one of the project's sources fits and an earlier note was left as typed, none binds.
- **BR-1510** — Ibid.: `ibid.` or `Ibid.` binds only when the immediately preceding note in document order holds exactly one citation, that citation is bound, and the note has no unread reference-like text. A stated locator is taken from this note; otherwise the locator stays absent (assumption).
- **BR-1536** — One note model (FR-96): a note is a footnote or an endnote. BR-1507 to BR-1511 apply to both; "preceding note" in BR-1510 means the one before it of the same kind, and for PDF endnotes the number before it in the same section. No step changes a note's kind.
- **BR-1537** — One record for a work: takeover makes no source for a library entry, a list entry, or embedded data that a rule shows to be a work the project already holds. Where it cannot tell, it makes the record, merges nothing, and lists the likeness.
- **BR-1538** — No words lost in a note or field: a typed reference or a field's result is replaced by a marker only when every word of it is accounted for. A binding that fails this is offered to the author and not written.
- **BR-1511** — Everything else, including `a.a.O.`, `ebd.`, `op. cit.`, cross-note references, and any note the reader cannot classify, becomes an ambiguous or unclassified intake item with candidates where found. Model judgment never binds.
- **BR-1539** — Suggestions (FR-82): a suggested construct or method is saved only through `suggestion record`, under a model actor, with passages the command copies from a taken-over chapter. One with no passage found is not saved. It names no originator or origin source, links no claim, and changes no chapter. A label or method the author holds or has retired is not suggested over.

**Reference lists and author-date citations** (the profile is CONTRACT-003 H)

- **BR-1521** — List reading: a list ends before text after its last read entry that does not look like an entry, so ordinary text is never taken out of the chapter for want of a heading. Every body paragraph of a detected list, other than a subheading, is an entry, read or unread, kept as found and carried forward by BR-1520. An entry whose authors cannot be read with certainty, a later family name of unknown length included, is unread, and one with a bracketed note is flagged. A list serves only the chapters of its own file.
- **BR-1522** — One match: an author-date citation links only when exactly one read entry in its chapter's list has the same authors, year, and suffix, and no unread entry could be the one meant. `et al.` forms and single-author forms never match each other's entries. A given name written in running text counts only where the entry types the same given name and no other entry could be meant by the family name alone. Other lists and libraries supply candidates only. This is an exception to BR-1511 for author-date forms: the matched thing is a list entry, and the source follows from that entry's own binding.
- **BR-1523** — Account: every bracketed year outside a list ends as linked, unresolved, or left unlinked with a reason. An unknown shape is left unlinked, never skipped. The intake check that the counts add up fails the import if they do not.
- **BR-1524** — No words lost: a parenthesis becomes markup when every part is a citation form, or when a citation of a listed author stands beside other words. The other words are kept as typed in the cluster's prefix or suffix, and any with a year is listed. Words in double quotation marks are never moved into a cluster. A year alone takes the author of the citation just before it only where that author's list entry matches it; one that does not stays after that citation and is never written ahead of another. Otherwise the parenthesis stays as typed and is listed.
- **BR-1525** — Following a binding: when the author binds a list entry to another source, its linked citations move with it in the same write.
- **BR-1526** — Exact repeats: open reference-entry items with identical `as_found` strings form a group, computed on each call. Intake merges none. One author choice may apply to the group, atomically, with a choice record for each item. A repeat added later is open until the author includes it.

**Claims and quotations**

- **BR-1512** — Claims: each body or note sentence that carries a citation yields one claim, unreviewed and in effect, whose text is the sentence, with its origin, and a claim span in the copy (assumption). No confidence, reason, or evidence is invented, so each is reported incomplete and without support until those exist. A model may add rewordings or further claims, also unreviewed.
- **BR-1513** — A quotation is attributed only where CONTRACT-006 D attributes it. Others stay unattributed and are reported.

**Rounds**

- **BR-1514** — Worklist: open findings on citations, quotations, and listed entries from a current check, plus intake items without an applicable choice, except `year_parenthesis` items, which are counted and listed on request. It is recomputed on each call and is never required before other work.
- **BR-1515** — One choice, one write: the effect on records and manuscript is staged, rechecked on the staged graph, and committed together with its `round_choice` and recheck. An interrupted choice is completed or rolled back at the next command.
- **BR-1516** — Actions: `remove` takes the occurrence out of the text and retires its record. `repoint` binds it to a source already in the project, or corrects its locator. `replace` binds it to a source the author newly supplies in its place, recording both (assumption on the line between the last two). `bind` settles an intake item by binding it to one of its candidates; `close` settles one that needs no citation and changes no finding. `restore_text` returns to plain text an occurrence that was wrongly read as a citation (CONTRACT-002 B).
- **BR-1517** — The command takes the author's action and target. It records no annotation, edits no result, and captures no source.
- **BR-1518** — Removal visibility: a claim left without a citation is reported by `takeover.removal` on every later check and build until it is cited again, rewritten, retired, or dismissed.
- **BR-1519** — Reruns: identical bytes write nothing unless the author passes `--again` (CONTRACT-002 B). A changed original, told apart as BR-1534 says, becomes an `original_changed` item and is not applied. No rerun overwrites a choice or an edit in the Stemma copy; a rerun with `--again` follows the same rule (assumption).
- **BR-1520** — Reference list: every entry of a reference list or bibliography section found in the manuscript is bound by the BR-1507 and BR-1508 rules, goes to the author where several sources fit (BR-1537), or becomes a provisional source with an intake item. What it is bound to is added to `bibliography_include` (CONTRACT-003 F). The list is not copied into the chapter files. The report states the count or that no list was found; lists are detected by CONTRACT-003 H, a rule to test on real files.

**PDF manuscripts** (the rules and numbers are CONTRACT-003 I)

- **BR-1527** — One path: a PDF reading yields the same neutral document and the same records, copy, report, and rounds as a Word reading. Only the reader and the marks differ.
- **BR-1528** — Structure by rule: the reader sets a role or a break only by a stated rule. It records what it could not determine and never assigns `table` or `caption`.
- **BR-1529** — Doubt only withholds: marks can make an entry unread, a bracket unlinked, or a citation unresolved. No mark creates or changes a link. A document without marks is matched exactly as before.
- **BR-1530** — Never choose a reading: where two readings of the text exist, as at a line-end hyphen, the text keeps what is printed, and a link or entry stands only if both readings agree.
- **BR-1531** — Whole lists or nothing: entries are taken from a PDF list only when its layout separates every one of them. Otherwise the lines are examined as text and the list links nothing.
- **BR-1532** — Unread pages: they are named, never recognized, and block links from any list they could affect.
- **BR-1533** — Said every time: the limits that no rule can detect are in every PDF report, not only when something looks wrong.
- **BR-1534** — Which file this is: the order of CONTRACT-003 I (same bytes, changed original, repeated text) applies to Word and PDF files in either order, before anything is staged. Only a changed original saves anything, its one item.
- **BR-1535** — Quotation readings: a PDF chapter's quotation matches with a hyphen kept at a line end either kept or removed, and says which. This is the one exception to BR-1530, by the product owner's choice. It ships with whichever of step 5 or P5 comes later; no version takes over a PDF and reads its copy without it.

BR numbers for this feature start at 1501 so that designs written in parallel cannot collide.

### Input limits

These starting caps meet CONTRACT-003 G. They are design assumptions to test against real files, are reported by `doctor`, and fail with `input_limit`.

| Limit | Cap |
|---|---|
| Word file size; total uncompressed size | 200 MiB; 1 GiB |
| One archive part; compression ratio per part over 10 MiB | 200 MiB; 200 to 1 |
| Archive entries | 10,000 |
| XML nesting depth; library JSON or brace depth | 256; 64 |
| One text value or library field | 1 MiB |
| One embedded reference field after decoding | 8 MiB |
| XML elements in one Word file; open fields inside one another | 3,000,000; 64 |
| Library file size; entries | 100 MiB; 100,000 |

For Word files: total uncompressed size is the sum of every entry's stated
size, and the ratio is an entry's size over its packed size, both checked for
every entry before any is expanded. The part cap and the ratio therefore apply
to parts the reader does not expand too. A text value is one run of XML text,
one attribute, or one paragraph's text. The 8 MiB cap, in place of the 1 MiB
one, applies to embedded data: a field's whole instruction, its stored data, a
content control's tag, and the drawing data Word keeps in `gfxdata`
attributes. The caps on elements and open fields bound memory (assumption).

For PDF files the caps are those of CONTRACT-003 I, "Limits and damage". They
are no more than the source converter's (SD-002) because a manuscript is
smaller than a library original (assumption). `readPdf` checks time only between
pages and caps text only after a page is read, so the reading runs in a child
process that is stopped at the time limit and ends itself past 4 GiB of resident
memory, as any reading of a PDF does (CONTRACT-002 B). No cap on expanded page
data is checked before the library expands it.

## System Decomposition

### Component: Word reader (`packages/intake`) — M1
- **Purpose**: Turn a Word package into a neutral document with positions, notes, fields, and omissions.
- **Responsibilities**: BR-1502, BR-1503; Zotero, Mendeley, and EndNote field decoders, each with its own support level; limits.
- **Requirements Addressed**: INT-01, INT-04, INT-06, INT-07, INT-08.
- **Interfaces**: Internal to `intake`; no Word shapes reach `core`.

### Component: PDF reader (`packages/intake`, with page facts from `packages/extract`) — M1
- **Purpose**: Turn a born-digital PDF into the neutral document with line places, marks, page states, reported items, and an account.
- **Responsibilities**: BR-1528, BR-1532, BR-1533, and the marks of BR-1529 to BR-1531.
- **Requirements Addressed**: PDF-01 to PDF-09, INT-06, INT-07, INT-08.
- **Interfaces**: Reads the `core` page-facts port, which `extract` implements; the port's shapes are Stemma's, not the library's. Source conversion's output does not change.
- **Owned by TDs**: US-117.

### Component: Reference resolver (`packages/intake`) — M1
- **Purpose**: Classify notes and bind references by the binding profile.
- **Responsibilities**: BR-1504 to BR-1511; library candidates from SD-003 codecs.
- **Requirements Addressed**: GRF-04, GRF-05, GRF-06.
- **Owned by TDs**: US-101.

### Component: Reference-list reader (`packages/intake`) — M1
- **Purpose**: Find each file's lists and read entries.
- **Responsibilities**: BR-1520, BR-1521.
- **Requirements Addressed**: ADC-01, ADC-02, GRF-10.
- **Owned by TDs**: US-113.

### Component: Author-date matcher (`packages/intake`) — M1
- **Purpose**: Find bracketed years, read citation forms, link or explain each.
- **Responsibilities**: BR-1522 to BR-1524. Pure functions over the reader's neutral document and the list entries, so that the profile can be tested without Word files.
- **Requirements Addressed**: ADC-03 to ADC-08.
- **Owned by TDs**: US-113.

### Component: Graph builder and import coordinator (`packages/intake` using `core` ports) — M1
- **Purpose**: Create records, intake items, the report, and record the originals' digests.
- **Responsibilities**: BR-1501, BR-1512, BR-1513, BR-1519, BR-1527, BR-1534; the words BR-1535 reads; the intake report's groups.
- **Requirements Addressed**: INT-02, INT-03, INT-05, INT-09, INT-10, INT-11, INT-12, GRF-01 to GRF-03, GRF-07, GRF-08, RPT-01, RPT-03.
- **Interfaces**: `takeover` and `import` (CONTRACT-002 B); outputs per CONTRACT-003 F.

### Component: Manuscript writer (`packages/manuscript`) — M1
- **Purpose**: Write chapter files and apply span edits.
- **Responsibilities**: Chapter division with its stated basis, escaping, markers, unconverted blocks. Output must parse under the same reader that checks use, or the import fails.
- **Requirements Addressed**: RND-08, INT-06, CPY-01.
- **Interfaces**: CONTRACT-006 C, E, F; `ManuscriptRepository` port.

### Component: Rounds (`packages/core`) — M1
- **Purpose**: List remaining work and apply choices.
- **Responsibilities**: BR-1514 to BR-1518, BR-1525, BR-1526; uses SD-007 engine for rechecks.
- **Requirements Addressed**: RND-01 to RND-04, RND-06, RND-07, RND-09, RPT-02.
- **Interfaces**: `rounds status`, `rounds choose` (CONTRACT-002 B6).
- **As built** (assumptions): a claim is "rewritten" (BR-1518) when its record's text is not what the removing choice digested in `claim_sha256`; a claim whose sentence alone was changed in the chapter is still reported. Causes are ordered by count and, within one, by place in the book. `bind` writes a marker over typed text only where no word is lost (BR-1538), and otherwise leaves it to the author.
- **Owned by TDs**: US-102, US-103.

### Component: Takeover mode (`skills/stemma`) — M1; suggestions M2
- **Purpose**: Walk the author through intake findings, batches, and rounds.
- **Responsibilities**: Explain and suggest without choosing; ask about rights without waiting for an answer; send only needed excerpts. In M2, suggest constructs and methodology with manuscript passages.
- **Requirements Addressed**: RND-03, GRF-09, SUG-01, SUG-02.
- **Interfaces**: CONTRACT-004 B, C; `suggestion record` (CONTRACT-002 B10).
- **As built**: suggestions are made when the author asks for them (BR-1539). A live model's suggestions have not been judged for quality.

### Component Interactions

```mermaid
graph TD
    Mode["takeover mode"] --> CLI["command line"]
    CLI --> Coord["import coordinator"]
    Coord --> Word["Word reader"]
    Coord --> Pdf["PDF reader"]
    Pdf --> Port["PDF page-facts port, core"]
    Extract["extract: pinned PDF library, SD-002"] -.implements.-> Port
    Coord --> Lists["reference-list reader"]
    Coord --> Dates["author-date matcher"]
    Dates --> Lists
    Coord --> Codecs["library codecs, SD-003"]
    Coord --> Resolve["reference resolver"]
    Coord --> Writer["manuscript writer"]
    Coord --> Stores["records and manuscript copy"]
    CLI --> Review["review service, SD-005"]
    CLI --> Rounds["rounds"]
    Rounds --> Writer
    Rounds --> Engine["check engine, SD-007"]
    Rounds --> Stores
```

## Technology Rationale

| Layer | Choice | Why | Alternatives Rejected |
|---|---|---|---|
| Word reading | Stemma reader with its own strict archive and XML readers over the pinned runtime | Accounting, limits, and refusing damaged files are requirements | External document converter; model reading; the converters' forgiving tag reader |
| PDF reading | Stemma layout rules over the pinned `pdfjs-dist`, behind a `core` port that `packages/extract` implements | Same library and refusals as source conversion; every doubt can be marked | External PDF-to-Word or layout tools; recognition; model reading |
| Reference binding | Fixed rules over library and prior citations | Repeatable; sends doubt to the author | Citation-parsing services and trained parsers: other runtimes, and research found weak footnote results |

## Traceability

| Requirement ID | Component | Design Element | Test Strategy |
|---|---|---|---|
| INT-01 | Word reader | BR-1502 | Files saved by named tools and versions; none tested yet |
| INT-02 | Coordinator | SD-003 codecs | Real exported libraries; malformed entry names its line |
| INT-03 | Coordinator | Read-only originals | Hash before and after takeover and rounds |
| INT-04 | Word reader | Field decoders | Real files per variant; undecodable field is listed |
| INT-05 | Intake report | `untested` label until real-file tests pass | Report test per variant |
| INT-06 | Word reader, writer | BR-1502 | Seeded text box, comment, unknown element, deleted text |
| INT-07 | Word reader | Limits; text as data | Hostile fixtures: path escape, expansion, XML entities, instruction text |
| INT-08 | Coordinator | BR-1501 | Corrupt, encrypted, and interrupted imports leave no records |
| INT-09 | Coordinator | BR-1519 | Second file after a choice; the choice stands |
| INT-10 | Word reader | BR-1502 | Seeded comments all listed with text and position |
| INT-11 | Coordinator | BR-1534 | Invented Word and PDF of one text, in both orders, and with `--separate` (US-117-AC13) |
| INT-12 | Coordinator | BR-1519, BR-1534 | US-117-AC15 on invented Word and PDF files |
| PDF-10 | Coordinator, check engine | BR-1535 | US-117-AC16; Word quotation tests unchanged |
| PDF-11 | PDF reader | BR-1528, BR-1536 | US-117-AC17, AC19 |
| NTE-01 | Readers, resolver, writer, check engine | BR-1536 | US-099 and US-117 endnote criteria |
| PDF-01, PDF-09 | PDF reader, Coordinator | BR-1527 | US-117-AC1 |
| PDF-02, PDF-03 | PDF reader | BR-1528 | US-117-AC2, AC7, AC12 on invented files |
| PDF-04, PDF-05 | PDF reader, matcher, list reader | BR-1529 to BR-1531 | US-117-AC3 to AC6; added marks never add a link; Word tests unchanged |
| PDF-06, PDF-07 | PDF reader, Intake report | BR-1533 | US-117-AC8, AC9 |
| PDF-08 | PDF reader | BR-1532 | US-117-AC10 |
| ADC-01, ADC-02 | Reference-list reader | BR-1521 | Invented lists in both layouts, with an unread entry and a file with no list |
| ADC-03, ADC-04, ADC-07 | Author-date matcher | CONTRACT-003 H forms | One invented case per form, lead-in, locator, and date range |
| ADC-05, ADC-06 | Author-date matcher | BR-1522 | Hand-made answer list with solo and co-authored look-alikes, a missing entry, and an unread one: zero wrong links; two runs identical |
| ADC-08 | Author-date matcher | BR-1523, BR-1524 | Seeded count equals linked plus unresolved plus left unlinked |
| CPY-01 | Manuscript writer | CONTRACT-006 F | Round trip through the reader keeps items; records keep text and position |
| CPY-02 | SD-007 engine | CONTRACT-002 C | After takeover no listed check is unrun for want of a reader; a cited entry is not uncited |
| RPT-01, RPT-03 | Intake report, SD-007 report | CONTRACT-002 C | Grouped and flat views hold the same findings |
| RPT-02 | Rounds | BR-1525, BR-1526 | One choice over three repeats; an injected failure writes nothing |
| GRF-01 to GRF-03 | Graph builder | Origins on every record | Fixture inventory against created records |
| GRF-04, GRF-05 | Reference resolver | BR-1507 to BR-1511 | Seeded footnote set with zero wrong bindings; two runs bind identically |
| GRF-06 | Graph builder | BR-1506 | Partial reference keeps absent fields |
| GRF-07 | SD-007 `source.held` | Candidate sources | Recovered reference is reported unchecked until it has a source file |
| GRF-08, GRF-09 | SD-005 review service | BR-1512 | Claims in effect at once; batch review with one edit and one retirement |
| GRF-10 | Graph builder | BR-1520 | Synthetic reference list with an uncited and an unbindable entry |
| RND-01 | Rounds | BR-1514 | Worklist equals seeded failures and items |
| RND-02 | Rounds | Computed state | Stop, reopen, compare results and worklist |
| RND-03 | Rounds, mode | BR-1516 | One test per action; hand-run transcript shows no unchosen change |
| RND-04, RND-06 | Rounds | BR-1515 | Interrupt at each write step; recheck includes dependants |
| RND-07 | Rounds | BR-1517 | No annotation or result written by a choice |
| RND-08 | Manuscript writer | Span edit | Bytes outside the span unchanged; stale file refused |
| RND-09 | Rounds, SD-007 | BR-1518 | Removal of a sole citation is reported and the build completes |
| SUG-01, SUG-02 | Takeover mode, SD-005 | Unreviewed records with origins | Saved model output: in effect, unreviewed, retirable |

### Experience Traceability

Agent turns are in [UF-015](../flows/UF-015-takeover-rounds/UF-015.md) and follow [DESIGN.md](../DESIGN.md); FEAT-015 user stories name the tasks.

### Gaps

- [ ] **PDF reading is untested and partly blind.** The layout reader and takeover of a PDF are built and tested on invented files only, and no real producer's manuscript has been examined. Its body size is the size of most characters, so a file whose notes hold more text than its body would be read with body lines as headings. Footnotes numbered from 1 that all stand on a file's last page are read as endnotes, and are reported as in doubt only where every marker is on that page too. A reference list whose entries all fit on one line each has no hanging line, so it links nothing. Tracked changes, hidden or struck text, tables, block quotations, and text off the page cannot be detected or recovered, so a report with nothing listed does not show that the reading is right. A running head that fewer than three pages repeat can stay in the text.
- [ ] **PDF may link little.** Page breaks, hyphens, other list layouts, and any unread page withhold links. How much a real chapter loses is unknown; measure it before loosening a rule.
- [ ] **Sentence places.** A claim's origin names its sentence's pages and lines, not rectangles. The manuscript browser shows the place in the original for citing sentences only (a chapter citation's `original`, CONTRACT-005 L). A sentence whose words are not found as one run in its paragraph gets the paragraph's lines. A line's number follows the file's order, which in a file that does not write its lines top to bottom is not the order on the page.
- [ ] **PDF doubt withholds much from notes.** An endnote divided by a page has a seam and is never rewritten. Footnotes numbered anew on each page give "ibid." no earlier note across pages.
- [ ] **Some references are never checked.** Author-date citations in brackets that hold a year are now accounted for (BR-1523): unresolved ones are open findings, but left-unlinked ones are only listed. Citations with no bracketed year, unrecognized short forms the reader misreads as prose, and unclassified notes stay as text with no listing or check beyond the notes. An unclassified note left unsettled is listed by `rounds status` and the intake report only. Intake items with no citation are not findings, so a book can be labelled checked clean while they remain; text the reader never recognized stays invisible. The intake report must state each count and limit.
- [ ] **Layout is carried by rule, and only partly.** Block quotations come from style names, lists from numbering definitions, and italic and bold from runs and character styles (CONTRACT-003 F), tested on invented files only. A quotation set off only by indentation is body text. Captions are ordinary paragraphs until takeover writes figure or table blocks. Every place of formatting not kept is listed, which in a chapter heavy with superscripts or links makes long lines in the import record.
- [ ] **Takeover starts with a long report.** Every extracted claim is unreviewed, incomplete, and unsupported at first. Grouping and clear next steps must keep the report usable; the pilot must measure it.
- [ ] List detection and the author-date profile have had only limited trials on private files (CONTRACT-003, Proof Status). `takeover` has run on a few files that Word saved and more that name no producer; none had endnotes or citations in footnotes, and the rules of `author-date/4` have not been run on any of them.
- [ ] **Some citation shapes are still not read.** A bracket that holds only an unlisted lead-in, a note such as `personal communication`, a table or figure locator, or years whose authors stand earlier in the sentence stays as text. So do narrative citations with given names or leading words that the list does not support, and some inverted name particles. Those that name a listed first author and year are pointed out. An unread list entry can still block good links, and the item does not say which entry did.
- [ ] **Classical references and Markdown manuscripts are not taken over.** No rule reads a reference with no year, such as an author or abbreviation with book and line numbers: in running text nothing lists it, a number from 1000 to 2099 can be read as a year, and typed note locators are pages only. A Markdown manuscript is refused. The author saves it as `.docx`, writes markers in a chapter file, or has citation records added, which `check` stops reading once readable chapter files exist (`modes/takeover.md`). A reference grammar and a Markdown intake are not designed.
- [ ] **One project for many chapters repeats sources.** Each chapter makes its own sources from its own list, and nothing merges them. The report's order of causes is by count, not by what an author should do first.
- [ ] **A typed full reference can look like a citation.** In a footnote such as `Author, Title (Place, 1850)`, the brackets read as a citation form, so takeover replaces them with an unresolved marker and the sentence gets a claim. It links nothing wrongly, and `rounds choose --action restore_text` puts the words back on the author's say.
- [ ] **Candidates from other chapters.** Takeover reads only the new file's reference lists, so entries of earlier chapters and of libraries are not offered as candidates (CONTRACT-003 H).
- [ ] **The first `check` report is long.** On a synthetic chapter with 200 footnotes, 1,400 citations, and a 1,000-entry list, the text report ran to about 32,000 lines. Its summary of causes at the top is short; the lines below list every result. Takeover took 4 s and `check` 2 s on one macOS machine.
- [ ] **Unattributed quotations.** Each is an open finding. How many a real chapter holds is unmeasured; takeover prints the count.
- [ ] **Field decoding is untested.** The Zotero, Mendeley, and EndNote forms decoded come from research reading and invented files. No file any of those tools saved has been read, so INT-04 is not shown to be met. Citavi, Word's own citation fields, and bookmark citations are not decoded.
- [ ] **Typed binding may bind little.** A note binds only to a source with a title and only with every word accounted for, so month dates, series, translators, subtitles the record lacks, and any comment keep a note as typed. How much a real chapter loses is unmeasured. A typed reference to a work no source describes makes no provisional source (GRF-01 is met for typed references only where a source exists).
- [ ] **Reading again applies nothing.** `--again` lists new bindings for the author to apply, with `rounds choose --action bind` or in the chapter; the earlier citation record is not updated.
- [ ] **Rounds are untested on a real chapter.** Some choices end in an edit by hand: a bracketed year kept inside another marker, a marker whose citations were read from different stretches of text, words that stand in a table or that a marker would lose, and a citation with no record. `rounds` names no cause outside reference findings and intake items; the rest are in `check`.
- [ ] Citations in tables are listed, not read, until the markup can carry them (PRD open question).
- [ ] Whether check reports should count left-unlinked parentheses is open (PRD).
- [ ] The pilot PDF formats Chicago notes; a manuscript that cites in author-date form may need another style (PRD open question; SD-008).
- [ ] The producing tools and versions the pilot must cover are open (FEAT-015).

## Concern Alignment

- **Concerns used**: `security-owasp`, `citation-integrity`, `deterministic-checks`, `honest-assurance`, `hexagonal-architecture`, `plain-file-graph`, `rights-and-permissions`, `cross-platform`, `testing`.
- **Constraints honored**: Legacy values preserved; originals never written; tests use synthetic or openly licensed files, and real-tool files must meet that rule. Author-date tests copy real patterns with invented text; an author's chapters and their answer lists are never committed.
- **ADRs referenced**: ADR-002, ADR-009; ADR-007 for local and release-tag tests.
- **Departures**: None.

## Constraints & Assumptions

- **Constraints**: One writer at a time; atomic multi-file writes are unproven on three file systems. Takeover extracts claims without a model.
- **Assumptions**: The binding rules, claim-per-sentence rule, revision view, and caps may be wrong on real manuscripts. Wrong caps reject honest files or admit hostile ones.
- **Dependencies**: SD-002, SD-003, SD-005, SD-007; the CONTRACT-006 reader.

## Risks

| Risk | Prob | Impact | Mitigation |
|---|---|---|---|
| Real Word, Zotero, Mendeley, or EndNote files differ from fixtures | H | H | Get real saved files first; label each variant untested until passed |
| A rule binds a footnote to the wrong source | M | H | One-candidate rules; seeded set; show the rule used |
| A rule links an author-date citation to the wrong entry | M | H | One full match; unread entries block a link; hand-checked answer list |
| A PDF layout rule joins or divides text wrongly with no mark, and a citation links wrongly | M | H | Withhold links at every doubtful join; seeded answer list with zero wrong links; private runs before any support claim |
| PDF marks withhold so many links that the report is unusable | M | M | Count by reason; measure on real chapters; advise the Word file |
| A hostile PDF exhausts memory | M | M | Size, page, text, and time caps; child process ended past its memory bound |
| Real reference lists use layouts the reader cannot parse | H | H | Keep and list unread entries; citations that could name them stay unresolved; measure on pilot chapters |
| German, author-date, or non-Latin notes go unrecognized | H | H | Report counts and limits; author review |
| Markup cannot carry the pilot chapter's structure | M | H | Unconverted blocks and lost-style report; revise CONTRACT-006 |
| Hundreds of incomplete and unsupported findings on extracted claims overwhelm the author | H | H | Group by cause; optional batch review; measure in the pilot |
| A finished book holds a claim left unsourced by a removal | M | H | Report on every check and build |
| Every recovered reference starts reported by `source.held` | H | M | Expected starting state; worklist groups by source |

The only evidence is a prototype on hand-built files on one macOS system, with fixtures and code from the same agent. It resolved 9 of 10 resolvable short forms with none wrong and missed German and author-date forms. Linux and Windows are untested.

## Schema Basis

Inspected through CONTRACT-001: UMF core 0.10.0 with `umf.ddd` 0.1.0; Stemma schema version 0, reused without local additions. No record has been validated against it.

The design consumes the `stemma.record` UMF document in `ddx.schemas` and adds no shape. Word and library formats stay native; intake and loss reports are CONTRACT-003 envelopes. Binding rules are outside UMF and need code and tests.
