---
ddx:
  id: CONTRACT-006
  type: contract
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-005
    - stemma.adr-009
    - CONTRACT-001
    - CONTRACT-002
---

# Contract: Manuscript markup and typesetting conversion

**Contract ID**: CONTRACT-006
**Type**: schema (text format) and library
**Version**: 0 (provisional in every part; see Proof Status)
**Related**: ADR-005, ADR-009, FR-14, FR-25, FR-29, FR-35 to FR-39, FR-65, FR-72, FR-73, FR-83, FR-92, FR-97

## Purpose

Defines the Stemma copy of a manuscript: its files, markers, supported layout
features, what checks read from it, and how it becomes Typst for print and
browser preview.

## Scope and Boundaries

- In scope: syntax, reading rules, edits, takeover output, and conversion.
- Out of scope: book design values (fonts, margins), image records, and Word,
  LaTeX, or HTML export (deferred past v1). Authorship marks (FR-27) are
  records bound to exact text (CONTRACT-001 G), not markup.
- Owning module: `packages/manuscript` for the reader, model, and edits;
  `packages/cite` for citation text; `packages/publish` for the build.

## Normative Surface

### A. Files

- One file per chapter record: `manuscript/<chapter id>.md`, named by
  `chapter.manuscript_path`. `chapter.order` and `chapter.matter` (`front`,
  `body`, `back`) give book order. Titles never form file names.
- UTF-8 without a byte-order mark, LF line endings, no Unicode normalization.
- The base is CommonMark 0.31.2 (a Markdown specification), restricted to the
  features in E plus the markers below. Anything else is an error, never
  silently dropped or passed through. Raw HTML, HTML comments, raw Typst,
  includes, and remote resources are errors.

### B. Attributes

Markers attach attributes written `{ … }` immediately after a bracketed span,
heading, or fence opener. Items are `.class`, `#id`, or `name="value"`,
separated by spaces. A value escapes `"` and `\` with `\`. A span is
`[inline content]{attributes}`. An unknown class or attribute is an error. A
literal `[`, `]`, `{`, `}`, or `@` that would be read as markup is escaped with
`\`.

### C. Markers

**Citation.** A cluster is one or more items separated by `;`:

```text
cluster  = "[" item *( ";" SP item ) "]"
item     = "@" key *( SP name "=" quoted-value )
key      = CONTRACT-001 citation key, or "?" for an unbound occurrence
```

| Item attribute | Rule |
|---|---|
| One locator, named by a CSL (Citation Style Language) locator term, such as `page`, `folio`, `chapter`, `line`, `verse`, `section` | At most one per item; the value is the printed string; ranges use an en dash or hyphen as printed |
| `prefix`, `suffix` | Plain text around the item |
| `mode` | `suppress-author` or `author-only` |
| `id` | A `citation` record ID. Required on every occurrence from takeover and kept through edits, and when the key is `?`. An authored occurrence needs none; it carries one to name a citation record made from a passage, whose quotation a build then puts in the note (G) |

A locator is never inferred from untyped text. An item with key `?` renders as
the record's `as_found` text and fails `cite.key`.

**Quotation.** `[quoted words]{.quote cite="1"}` marks a quotation. `cite` is
the one-based position, among citation items in the same sentence, of the item
it quotes. Surrounding quotation marks are not part of the quoted text. `cite`
MAY be omitted when the sentence has exactly one item. A block quote is a
quotation of the item named by a `.quote` attribute line, or of the only item in
the quote or in the sentence that introduces it.

**Claim anchor.** `[sentence or passage text]{.claim ids="clm-… clm-…"}` says
this text asserts those claims. It MUST enclose the citation clusters that
support them, MUST stay within one block, and MUST NOT overlap another claim
span; nesting a quotation span inside is allowed. This span is the only saved
link from manuscript text to claims.

**Needs a source.** `[text]{.needs-source}` records the FR-25 mark. It passes
`draft.marked` only when it contains a citation item with a bound key and a
locator, or a note whose marker lies in it or in a sentence it overlaps holds
one (SD-016 slice 8). A citation written elsewhere in an overlapping sentence
attributes those other words, not the marked span, and does not clear the mark.

**Not a quotation.** `[words]{.not-quote}` excludes quoted words, such as a term
under discussion, from quotation reading. The report lists the count and
locations.

### D0. The output reads as scholarship

The manuscript is the work itself: ordinary scholarly prose that states a thesis
and argues it. Its text and notes MUST NOT carry process or tool commentary:
nothing about Stemma, records, checks, what cites what, or verification status,
and no narration of "the source". Evidence appears through normal scholarly
citation, quotation, and footnotes: full citation, locator, and verbatim
quotation. Passage addresses, digests, review state, and reports live in the
records and in separate reports, never in the body or footnotes. Footnote
quotations and locators are generated from passage records by script (FR-91),
never typed. The argument is assembled from a thesis, the passages that bear on
it, contrary evidence included, and a test of whether they support it.

### D. What checks read

Checks, build, and preview use one parsed model from one reader: chapters,
blocks, sentences, citation occurrences, quotations, claim spans, marks, notes,
cross-references, and index entries. No check reads generated Typst or PDF to
find them.

**Sentences.** A versioned profile, `sentence-split/0`, splits each block's
plain text. **A footnote or an endnote is a note**, and every rule of this
contract about notes or footnotes applies to both; only their syntax and where a
build prints them differ. A citation cluster that directly follows sentence-ending
punctuation belongs to the preceding sentence. A footnote's sentences are
separate; a note holding only citations belongs to the sentence carrying its
marker. A sentence's `text` is its plain text with citation clusters and marker
syntax removed, then normalized as CONTRACT-001 E defines. The abbreviation
rules of the profile are set by the verification solution design. Each list item's paragraph, table cell, and
caption is a block of its own, so a sentence, a claim span, and the attribution
of a quotation never reach from one into another. The paragraph that introduces
a block quote is the one directly before it, with no figure, table, or edge of
an alternatives block between them. Where a cross-reference follows
sentence-ending punctuation, the next sentence begins there even if its first
word is in lower case, since a build writes a number in that place.

**Quotations.** Besides marked spans and block quotes, text between double
quotation marks in running text or notes is a quotation. It is attributed only
when its sentence has exactly one citation item. An unattributed quotation gives
`quote.present` `unverifiable` with `unattributed_quotation`, unless marked
`.not-quote`. Single quotation marks count only inside a marked span. Other
quotation conventions are not detected; the report states this. These inference
rules are design assumptions.

**Locus.** A finding's locus is the citation `id` when present; otherwise
chapter ID, sentence digest, key, locator, and the occurrence's ordinal among
equal ones in that sentence. Edits elsewhere do not change it. CONTRACT-002 C,
"Reading the manuscript", settles repeated sentences and quotation results.

| Check | Reads |
|---|---|
| `cite.key`, `locator.extent`, `source.held` | Citation items |
| `bib.uncited` | All items, against `bibliography_include` |
| `quote.page` | Quotations with an attributed item and its locator |
| `quote.present`, `quote.self` | Quotations and their attributed item |
| `draft.marked` | `.needs-source` spans |
| `number.present` | Sentences with citation items |
| `construct.credit` | The text of every block but block quotes and unconverted blocks, with the citation clusters that directly follow a construct's label (CONTRACT-002 C) |
| `support.current` | Claim spans containing citations: each claim in effect there is a cited claim |
| `claim.inactive` | Claim spans whose claim is retired |
| `cite.unlinked` | Citations in no claim span |

**One writable copy.** The manuscript is authoritative for the current key,
locator, quotation, sentence, and claim links. A `citation` record keeps what
intake found: `as_found`, position, and the sentence, key, source, locator,
quotation, and claims as first written. Those fields are history and are never
updated. The record's current source is the one the manuscript key resolves to.

### E. Supported layout features

| Feature | Syntax | Available |
|---|---|---|
| Paragraphs, emphasis, strong emphasis, hard line break | CommonMark | M1 |
| Headings, levels 1 to 4; level 1 is the chapter title | `#`, optional `{#sec-id}` | M1 |
| Block quotes | `>`; optional attribute line directly under the last quoted line, or directly above the first | M1 |
| Ordered and bulleted lists | CommonMark | M1 |
| Footnotes | `[^label]` with `[^label]: text`; continuation lines indented. A footnote label does not begin `en-` | M1 |
| Endnotes | `[^en-label]` with `[^en-label]: text`; continuation lines indented | M1 |
| Citations, quotations, claim anchors, marks | C | M1 |
| Language and direction | `[text]{lang="ar" dir="rtl"}`; the same attribute line on a block quote | M1 spans and quotations |
| Unconverted content | `::: unconverted {id="itm-…"}` … `:::` | M1 |
| Bibliography | Generated at the end of the book from cited sources plus `bibliography_include` in `stemma.json`; no manuscript syntax | M1 |
| Front and back matter | `chapter.matter` | M2 |
| Alternative interpretations section (FR-26) | `::: alternatives {#alt-id}` … `:::`, holding ordinary blocks and markers | P1 |
| Figure | `::: figure {#fig-id sha256="<sha256>" media="image/svg+xml" alt="…" width="80%"}`, caption, `:::` | M2 |
| Table with caption | `::: table {#tbl-id}`, a pipe table, caption, `:::` | M2 |
| Cross-reference | `[](#id){.ref form="number"}` or `form="page"` | M2 |
| Index entry | `[]{.index term="…" sub="…" sort="…" index="subjects"}` | M2 |

Running heads, folios, and table of contents are generated from structure
(M2). Right-to-left main text is experimental; v1 covers left-to-right books
with right-to-left quotations. A feature not listed needs a revision of this
contract. An unresolved ID or cross-reference is reported.

The reader reads every syntax in this table; the Available column is the step by
which a build must typeset it in full; what the basic build does with each now
is under G, "Building chapter files". The rules
below fill what the table leaves open (assumptions).

- **Attribute lines.** One quote takes one attribute line. A line with a quote
  directly above it and one directly below it, with no blank line on either
  side, could belong to either, and is refused.
- **Lists.** Items belong to one list while the bullet, or the `.` or `)` after
  the number, stays the same. An ordered list keeps its first number. A list is
  loose when a blank line separates two items or two blocks of one item, and
  tight otherwise.
- **Figure.** One ID beginning `fig-`, `sha256` (64 lowercase hexadecimal
  characters), and `media` (a media type) are required; `alt` and `width` (a
  percentage above 0, at most 100) are optional. The content is the caption: one
  paragraph, or none.
- **Table.** One ID beginning `tbl-`. The content is the pipe table, then the
  caption: one paragraph, or none. The table is a header row, a delimiter row
  whose cells are `---` with an optional `:` at either end, and any further
  rows. Every row begins with `|`, may omit the closing `|`, and has as many
  cells as the delimiter row. `\|` is a bar inside a cell. A line directly under
  the rows that holds a bar and does not begin with one is refused, not read as
  a caption.
- **Alternatives.** One ID beginning `alt-`. It holds any block, unconverted,
  figure, and table blocks and note definitions among them, but no other
  alternatives block.
- **Where fenced blocks stand.** Figure, table, and alternatives blocks do not
  stand inside a list, a block quote, or a note.
- **Cross-reference.** Written exactly `[](#id){.ref form="…"}`; `form` is
  required. IDs are headings' `{#sec-…}` and the IDs of figure, table, and
  alternatives blocks, in any chapter.
- **Index entry.** `term` is required; `sub`, `sort`, and `index` are optional.
  No attribute value is empty.
- **What carries no text.** A cross-reference and an index entry add nothing to
  a block's text, as a citation does not. `alt`, `width`, `lang`, and an index
  entry's values are attributes: no citation, quotation, or figure is read from
  them. The image checks and a build read the file a figure's `sha256` names
  (G, "Images").

**Parsed model.** Besides what D lists, each chapter gives a renderer its tree of
quotes, lists, figures, tables, and alternatives over the text blocks, a table
cell and a caption each being a block; each note's tree; for each block, in the
order written, its emphasis, spans with their language and direction, citation
clusters, note markers, cross-references, index entries, and hard line breaks;
and the anchors. `chapter.order` and `chapter.matter` come from the chapter
records, not from the files.

### F. Takeover output and edits

- Takeover does not copy the original reference list into a chapter; it adds
  its entries to `bibliography_include` (CONTRACT-003 F).
- Takeover writes each footnote as a footnote and each endnote as an endnote
  (FR-96), with its definition in the chapter file that holds its marker. A note
  that no marker can point at, because only a table or a reference list refers
  to it, is not written as a definition, which would be unreadable without a
  marker: its text goes into an `unconverted` block with an `intake_item`, and
  no citation in it is marked (CONTRACT-003 H reason `in_table`). A note that no
  paragraph refers to is a reader item (CONTRACT-003 F) with its own
  `intake_item`.
- Takeover writes one chapter file per detected chapter and says how it chose
  the divisions. As built it detects none: one Word file is one chapter, titled
  by its first level-1 heading or else the file's name. Every citation item it
  writes carries an `id`. It reads the written file back and writes nothing if a
  block's text, level, order, emphasis, language, or line breaks, the nesting of
  block quotes and lists, a citation, or a claim span differs from what was
  meant.
- As built, a run of table paragraphs is one `unconverted` block with a line for
  each row. Headings below level 4 are written as level 4. What the reader of
  CONTRACT-003 F finds of these is carried:
  - **Emphasis and strong emphasis.** Italic and bold become `*` and `**`, or
    `_` and `__` where only those read back. A stretch is divided at each edge of
    a claim span. White space carries no formatting. Where Markdown has no
    delimiter for a stretch, as beside some punctuation, the writer marks its
    words without the punctuation, or else nothing of it, and lists what it left
    off. The words are always written.
  - **Right-to-left text** is a language span with `dir="rtl"`, and the `lang`
    the run states, divided at claim edges as above.
  - **Block quotations.** Consecutive quotation paragraphs are one block quote,
    with no attribute line. Checks read it as a quotation (D), so an
    unattributed one is an open finding.
  - **Lists.** Items nest by their levels. Items stay in one list while they are
    of one kind and an ordered item's number is the next; otherwise a new list
    starts at the item's own number, so the numbers shown are the file's. Of two
    lists of one kind side by side, one takes the other delimiter. A number
    written in another form than `1.` or `1)`, each number that so takes the
    other mark (`5.` written `5)`), and a level that can only be written
    shallower, are listed as not kept. A list is loose only where its
    markup needs a blank line.
  - **Captions are not carried as captions.** E has a caption only inside a
    figure or table block, which takeover does not write: images are not read
    and tables are kept unconverted. Each caption is an ordinary paragraph, and
    is listed.
- Each other thing not kept is listed in the intake report and in the import
  record's losses with every place it was: underlining, strikethrough,
  superscript, subscript, small and all capitals, highlighting, roman text in an
  italic style, text without bold in a bold one, a link's target, formatting in
  text kept unconverted, and
  formatting inside text that became a citation marker. Formatting inside a
  reference list is not listed, and fonts, sizes, colours, spacing,
  indentation, alignment, and language tags on left-to-right text are not
  carried at all; the report's coverage says so.
- A PDF is written the same way (CONTRACT-003 I): one PDF file is one chapter,
  and the reader assigns no table or caption, so layout it cannot tell is
  ordinary paragraphs. An endnote that no number in the text refers to is not
  written as a definition: its text goes into an `unconverted` block with an
  `intake_item`. A reference list whose entries cannot be separated carries no
  entry, so its title and lines stay in the chapter.
- It converts only features in E available at its step. Other content that
  carries text goes into an `unconverted` block holding the extracted text, with
  an `intake_item`; content without text is reported with its position. Nothing
  is dropped silently. Word styling with no feature in E is not carried, and the
  intake report lists the kinds lost.
- Claim spans are written around passages for extracted claims. Those claims
  are in effect at once, unreviewed. A span whose claim is retired is reported
  by `claim.inactive` and links nothing.
- An unbound or ambiguous reference is written with key `?`.
- An author-date parenthesis that CONTRACT-003 H links or leaves unresolved is
  replaced by one cluster, one item per work and year. Lead-ins become
  `prefix` and pages a `page` locator. A working marker that CONTRACT-003 H
  keeps with an item is written as its `suffix`, exactly as typed, so it stays
  with the citation. Each other part that H keeps is written in its place, as
  typed but for runs of white space: those before a citation begin its
  `prefix`, each followed by `;`, ahead of any lead-in; those after the last
  citation end its `suffix`, each preceded by `; `, after any marker. Between
  two citations, a kept part of years alone, and every kept part there before
  it, ends the earlier citation's `suffix` instead. Here the locator comes from the form the
  intake profile names, not from a guess by the markup reader. Each item has its
  own `citation` record, whose `as_found` keeps the bracketed text as typed,
  with any narrative names, and whose `document_position` keeps where it was.
- In a narrative form the author's names stay in the prose and each item has
  `mode="suppress-author"`. How a note style typesets it is not settled (PRD
  open question on the pilot's citation style).
- A reference-manager field that takeover writes (CONTRACT-003 F, "Embedded
  fields") replaces its visible result with one cluster, one item per work, with
  the data's locator, `prefix`, `suffix`, and `mode`.
- A footnote or endnote written from typed references (CONTRACT-003 F, "Typed
  notes") has its whole text replaced by one cluster, one item per part, with a
  lead-in as `prefix` and a page as a `page` locator, so that the note holds
  only citations. Any other note keeps its text as typed.
- Each item of either has its own `citation` record, whose `as_found` keeps the
  typed text it replaced.
- A parenthesis left unlinked stays as text, escaped as B requires. So do the
  author's own bracketed working markers, other than those written as an item's
  `suffix`.
- A tool edit (round choice, retired claim, repoint) MUST change only the
  affected byte span and leave the rest of the file identical. It MUST refuse if
  the file changed since it was read. As built, `packages/manuscript` has this
  edit: it takes byte ranges and their replacements with the digest of the bytes
  they were worked out from, and also refuses a range outside the file, one that
  overlaps another or divides a character or a CRLF, and a result the reader
  cannot read. `rounds choose` uses it (CONTRACT-002 B6): it replaces one
  citation item, a cluster, a cluster with the space beside it, an emptied
  note's marker and definition, or the typed words a bound item stands for, and
  refuses an edit after which anything else would read differently.
- Originals are never written.

### G. Conversion to Typst

1. Parse and validate all chapters. A syntax error stops that build and names
   file, line, and column; no older PDF is presented as current.
2. Project cited records to CSL-JSON deterministically.
3. Number notes in book order. A citation in running text becomes a note under a
   note style; a citation inside an author's note is formatted within it.
4. citeproc-js formats every cluster in book order, given each note number, so
   that repeated and short forms and back-references can resolve. Typst's
   bibliography engine is not used.
5. A Stemma output format turns citeproc-js results into Typst markup. All
   manuscript, record, and processor text is escaped; no input becomes Typst
   code.
6. Generate `.typ` files under `build/`. They are never edited or read back.
7. Compile with the pinned Typst version, file access limited to the build
   directory, no network, and a fixed creation timestamp. No font or package is
   bundled or fetched beside what Typst holds; fonts installed on the author's
   computer are used only as "Right-to-left text and fonts" below says, and
   recorded. A missing glyph or another face is reported, never silent.

Trim size is `trim_size` in `stemma.json`: `6x9in`, `5.5x8.5in`, or `a5`. A
draft carries the unverified watermark; a `camera-ready` build carries none
(CONTRACT-002 F). Both are written whatever the findings. The first special PDF
standard is PDF/A, for black-and-white or RGB books, at the level PDF/A-2b
("Print and archival PDF" below). If the pinned Typst cannot produce it, for
example from a placed PDF figure, the build reports a tool limit and still
writes the other outputs. No output is claimed to conform to PDF/A or to be
accessible unless verified.
The build checks that Typst's note numbers equal those given to citeproc-js; a
mismatch is a tool failure, because the citations would be wrong.

**Building chapter files (as built: `build draft` and the basic
`build camera-ready`, FR-83).** The rules below are Stemma's choices where steps
1 to 7 leave them open; the forms are not checked against a style manual.

- **Order.** Chapters go by their record's `matter` (`front`, `body`, `back`),
  then `order`. A chapter file with no chapter record follows them, by file name.
  The file of a retired chapter record is left out, and so is a record with no
  file. The build names each such case. Each chapter starts a page.
- **Input as text.** Every string from a chapter, a record, or the citation
  processor reaches Typst only as a string literal, through one function, with
  control characters escaped. No input is read as Typst or Markdown. Italics come
  from the processor as marks of their own, so an asterisk in a record is printed.
  A `lang` value Typst does not take is left off and named.
- **Citation style.** `citation_style` absent, or naming
  `chicago-notes-bibliography`, gives the pinned style. Any other value is not
  applied: the pinned style is used and the build says so. Every build says the
  style is unverified. This version has no style that sets citations in the text.
- **Citations in running text** each become a footnote. The build counts them and
  says that this is the in-text, author-date position and that the PDF sets them
  as notes. Clusters with only spaces between them share a footnote. The space
  before the footnote's number is dropped, unless a letter or a digit follows
  the cluster with no space, and punctuation `. , ; : ! ?` right after the
  cluster is set before the number. Two note numbers side by side are parted by a
  raised comma. In a footnote made this way `suppress-author` is not applied, so
  the note names the author, and the build says so. With `author-only` the
  authors' names are printed in the sentence, followed by a footnote with the
  full citation.
- **Citations in the writer's note** are formatted within it, with the style's
  closing full stop left off where the writer's words or punctuation follow in
  the same paragraph of the note. `suppress-author` applies there.
- **A key with no source** is printed `[no source for the key …]` with the
  citation's prefix, locator, and suffix. **An unbound item** (`@?`) is printed
  `[unbound citation: …]` with the record's `as_found` text. Both are marked in
  every mode and reported by `cite.format`. In a cluster that also holds items
  with sources, these marks follow the formatted items.
- **Generated quotations (FR-91, in part).** Where an item's `id` names a
  citation record in effect that names a passage, the item's key is that
  passage's source (or a part of it), and the place it cites fits the passage,
  as the manuscript browser judges it (CONTRACT-005 L: the passage's own
  locator, or a wider place that the passage lies wholly within, such as a range
  of pages), the note gives the passage's quotation before the citation, copied and rendered as in I (quotation,
  then source; blocks for preformatted text and tables), with the version that
  was read. It is not repeated where the same note already quotes the same words
  as this citation's quotation. Otherwise no quotation is made, and
  `cite.format` says why. Nothing is typed in its place, and no passage address
  is printed. The build names each change to the words, such as a joined line-end
  hyphen, and each quotation not compared with source text. A citation taken
  over from the author's own file (its record names an import batch) keeps their
  notes: where the cited place fits the passage and the chapter
  already quotes the whole of the passage's words and attributes them to the
  item, in running text, a block quote, or a note, no quotation is made and
  nothing is reported. So linking such a citation to a passage
  (`passage link`, CONTRACT-002 B15) does not print the author's quotation a
  second time. Otherwise the rules above apply to it as to any other.
- **Notes.** Footnotes and endnotes are two series, each numbered through the
  book in the order their markers stand. Where a book has both, an endnote's
  number is in square brackets. A chapter's endnotes follow it under the heading
  "Notes". The citation processor reads all notes in marker order, an endnote at
  its marker. The generated Typst asserts that each footnote has the number the
  build gave it; a mismatch is `note_numbering_mismatch` (exit 70). Footnotes
  and endnotes are formatted as one sequence, so a footnote after an endnote's
  marker can have a short form, or refer back, to a citation that is printed
  only at the end of the chapter. Where a footnote cites a work first cited, or
  cited just before it, in an endnote of the same chapter, the build notes say
  so and name the chapter and key.
- **Typesetting failure.** Where Typst runs and cannot typeset the document,
  the error is `typesetting_failed` (exit 70), apart from `typst_unavailable`
  (exit 4), which says the pinned Typst cannot be had or run.
- **Bibliography.** The cited sources plus `bibliography_include`, on a new page.
- **Marked quotations** (`.quote`) are printed as written: no quotation marks are
  added, and the build counts those with none. Claim and other marks print
  nothing.
- **Blocks.** Paragraphs, headings to level 4, emphasis, strong emphasis, hard
  breaks, language and right-to-left spans and block quotes (see "Right-to-left
  text and fonts"), lists, tables with their captions, and alternatives blocks are typeset. Tables and figures are numbered
  through the book, their captions begin "Table 1." and "Figure 1.", and a
  caption stands below. An unconverted block is printed line for line in a
  fixed-width face, under the words "Unconverted content, as written".
- **Images (as built, FR-55, FR-56; the files and records are CONTRACT-001 G,
  "Image records").**
  - **The file.** A figure names its image file by `sha256`. The file is the
    `file_path` of an image record in effect with that `file_sha256` (a record
    whose `figure_id` is the figure's comes first). The path is inside the
    project and not under its `sources/` or `records/` folder; a step that is a symbolic link, or that leads out of the project, is
    not followed, and no other file is looked for. The format is read from the
    file's bytes, not its name; a `media` that differs is named in the build
    notes. Files over 500 MiB, and raster pictures with a side over 20,000
    pixels, are not placed (assumptions).
  - **What is placed.** PNG, JPEG, GIF, WebP, SVG and PDF files, which the
    pinned Typst reads, are placed with no conversion; of a PDF, its first page.
    No picture is resampled. The figure is set at the `width` asked for, as a
    percentage of the text's width (all of it where none is asked), made narrower
    where it would take more than four fifths of the text's height, with its
    manuscript `alt` as the PDF's alternative text.
  - **The copy and its metadata.** Each is set from a copy made in the build's
    staging folder; the author's file is only read, and no copy is left in
    `build/`. The typesetter carries a JPEG file whole into the PDF, wherever it
    stands, so the copy of a JPEG keeps the coded picture byte for byte and
    drops its application and comment segments (Exif, XMP, IPTC and others) and
    anything after the picture's end, keeping the JFIF header, a colour profile,
    Adobe's colour transform and, where the picture is turned, an Exif block
    that holds the orientation alone. A JFIF segment is cut to its header of
    length 16 with a preview size of 0 by 0, and a JFXX segment is dropped; a
    preview in either is told as `thumbnail`. The copy of a PNG keeps the chunks
    that say how it is drawn and the orientation. A colour profile, in a JPEG or
    a PNG (`iCCP`), and a PNG's suggested palettes (`sPLT`) are kept as they
    are, are not read, and can hold names, such as a profile's description or
    copyright or a palette's name. The JPEG and PNG pictures an SVG holds as
    base64 `data:` addresses are treated the same. In a PDF figure, the metadata
    segments of JPEG pictures stored as they are, and a JFIF preview, get zeros
    in place, so that no offset moves. The typesetter takes no metadata from a
    GIF, a WebP, or an SVG's own elements. After typesetting, each PDF the build
    wrote, `linked.pdf` (H) included, is searched, unpacked streams included, for
    JPEG pictures that still hold metadata naming a place or a person, and each
    is an `image.metadata` finding. Other data a PDF figure
    holds is not read or removed, and the build says so.
  - **SVG.** A drawing whose `image`, `feImage` or `use` element loads anything
    but a fragment of itself or a base64 picture, or that declares XML entities,
    is not placed. The typesetter's root is the staging folder, so that no
    drawing can make it read a file outside it whatever this reading misses.
  - **TIFF and EPS.** The typesetter reads neither. Stemma bundles and fetches
    no converter and adds no image library. A converter runs only where the
    build's command names an installed one, `--tiff-converter <program>` or
    `--eps-converter <program>`; no setting or file of the project names one, and
    a program inside the project is refused. `sips` and `magick` (TIFF) and
    Ghostscript (EPS) are called in their own forms; any other program as
    `<program> <input> <output>`, where the output is a PNG for a TIFF and a PDF
    for an EPS. Ghostscript, known by its name or by the name of the file a link
    leads to, is always given `-dSAFER`; a script of the author's that calls it
    chooses its own options. A converter runs only when a figure needs it. Only
    those three, by name, are first asked their version with `--version`; any
    other program is run to convert a figure and for nothing else. It is given a
    copy of the file in a new folder, a short environment and 120 seconds.
    **Stemma does not contain it**: it runs with the author's rights, and
    nothing limits its network or file access, so SEC-012 is not met.
    `build.json` says so where a converter ran (`converter_runs`: `programs`,
    `contained: false`, and `note`). A TIFF's result must be a PNG or JPEG of the same pixel
    size, or it is not placed. The build records the program's name, the version
    it states, and the input and output digests in `build.json`
    (`images[].conversion`; no `conversion` record is written), and names what a
    conversion from TIFF did not keep, as both files state it: CMYK, colour depth,
    channels, and pictures after the first. Colours are not compared. An EPS that
    comes back as pixels is an `image.vector` finding. Without a converter, or
    where it fails, the figure is a labelled box.
  - **A figure not placed** is a box that says so, with the figure's number and
    alternative text, above the caption, and an `image.placement` finding that
    says why. An image the typesetter refuses is asked for alone, replaced by the
    box, and the book is typeset again, so that no image stops a build.
  - **Vector figures.** `image.vector` reports, of an SVG: filter effects (which
    the typesetter draws as pixels), foreign content, scripts and animation
    (left out), and pictures it holds; of a PDF page: only that it paints nothing
    but pictures. `image.font` reports an SVG that holds text, unless every
    family it names is one the typesetter holds, since the typesetter sets such
    text in a stand-in or leaves it out without a warning, and a PDF figure that
    uses a font it does not hold. These are the cases looked for, not a proof
    that a drawing is kept.
- **Print and archival PDF (as built, FR-57; `build camera-ready` only).** Both
  are typeset from the same book, with the same images and fonts as `book.pdf`,
  and listed in `build.json` with their digests. A draft makes neither.
  - **Print PDF, `print.pdf`,** only where `book_style.bleed` sets a bleed: a
    length in `in`, `mm`, or `pt`, above none and at most one inch. Without
    one, the build says that `book.pdf` has pages at the trim size and no bleed
    area. The pages are those of `book.pdf` with that bleed on every side; the
    build reads the file back and keeps it only where it has as many pages and
    each page's MediaBox is its TrimBox grown by the bleed. **Tool limit:** the
    pinned Typst writes no BleedBox and no crop marks, and the build says so.
    Chapter markup cannot run a picture into the bleed. No PDF/X and no colour
    separation is made or claimed.
  - **Archival PDF, `archival-a2b.pdf`,** named for the level asked, PDF/A-2b,
    which the pinned Typst is told to enforce. The PDF/A has a creation date,
    which the standard asks for: when the commit checked out was made, or, with
    no commit, 1 January 1970, said as a placeholder; the same commit gives the
    same bytes. The file is kept only where its own metadata states part 2,
    conformance B. The build says the file states that level, that Stemma did
    not validate it, and that neither conformance nor accessibility is claimed.
    Figures with no alternative text are named. Where Typst refuses it, as with
    a placed PDF figure (or an EPS converted to PDF) or a character no face
    holds, `build.archival_pdf` reports a tool limit with what Typst said, and
    nothing is rasterized to get round it. Where a placed JPEG has four colour
    channels, which may be CMYK, none is attempted. The other outputs are
    written in every case.
- **Not in this version.** A cross-reference gives a figure's or table's
  number, or any target's page, written as that page prints it; a number asked
  of a heading or an alternatives section, or a target that does not exist, is
  printed as a bracketed mark and named. No title, half-title, or copyright
  page is generated.
- **Right-to-left text and fonts (as built, FR-37; chapter builds only).** The
  book's main text is left to right; right-to-left main text is experimental.
  - **Direction.** A span or block quote runs right to left where `dir="rtl"`
    says so, or, with no `dir`, where its `lang` is `ar`, `dv`, `fa`, `he`,
    `ks`, `ps`, `sd`, `ug`, `ur`, or `yi`. After a span that runs the other way
    from its surroundings, the build adds the surroundings' direction mark
    (U+200E or U+200F), so that punctuation and a note number after it stand on
    the right side. In left-to-right surroundings, a note number that follows
    right-to-left letters no span marks gets U+200E too, and the build counts
    those and asks for them to be marked. The marks show nothing and are in no
    chapter file.
  - **Notes.** A footnote whose number stands inside right-to-left text is set
    back to left to right and English, so that a note is not turned around; its
    own spans and quotations set their own direction. Words in such a note that
    are right to left need their own span.
  - **Faces.** Stemma bundles and fetches no font. A book whose characters
    Typst's text faces (Libertinus Serif, New Computer Modern, and its math
    face) hold is typeset with Typst's own faces only, and Typst does not see
    the computer's fonts. The computer's fonts are used where
    `book_style.fonts` names families, or where those text faces lack a
    character. Typst's fixed-width face is not counted among them, since it
    holds some Arabic that it would set in running text without a word.
  - **Order.** With the computer's fonts, the families asked for each character,
    in order, are those of `book_style.fonts`; Libertinus Serif and New
    Computer Modern; where a character is lacking, whichever of a fixed list of
    families for Arabic, Hebrew, Syriac, Devanagari, Thai, Armenian, Georgian,
    Ethiopic, Chinese, Japanese, and Korean, then Times New Roman and Arial
    Unicode MS, are installed (`FALLBACK_FAMILIES` in
    `packages/publish/src/fonts.ts`); then Typst's math and fixed-width faces.
    Typst's own search for a stand-in is turned off. With it on, Typst can take
    the macOS "LastResort" font, whose placeholder glyphs would hide that a
    character is missing, even where another installed font holds it (observed
    with Typst 0.15.1). Only the listed families are tried: a character that
    only another installed font holds is reported missing until that family is
    named. A Chinese character is shaped differently for Chinese, Japanese, and
    Korean; the list tries a Chinese family first, and a project names its own.
  - **Record.** `build.json` (`fonts`) holds the faces the PDF names, those
    among them that are not Typst's own, the families `book_style.fonts` names,
    and those of them not installed. The build prints the last two kinds. A face
    is told apart by its name in the PDF, so an installed copy of a family Typst
    also holds is not told from Typst's own. Font files are not identified by
    digest, so the same files can give different pages on another computer. The
    build asks the author to check that each font's licence allows embedding it;
    it checks no licence.
- **Book layout (as built, FR-36 in part; chapter builds only).** A part appears
  only when the manuscript or the settings ask for it. An assembled report (I)
  has none of this.
  - **Contents and running heads** are asked for by `book_style.style` `"book"`
    in `stemma.json`. Any other value is not applied, and the build says so;
    `book_style.bleed` and `book_style.print_threshold_ppi` are not applied and
    are named. The contents stand first, before any front matter. They list the
    chapters' headings of levels 1 and 2 that no block quote, list, or note
    holds, then the bibliography and the indexes, each with its page number and
    a link. A heading's words there and in a running head keep emphasis and
    language and leave out its notes, citations, and index entries, which stay
    with the heading; the names an `author-only` citation prints are kept. A
    running head gives the title (the first level-1 heading) of the chapter,
    bibliography, or index, centred on every page but the one that opens it. A
    chapter with no level-1 heading has none, and the build names it. Heads do
    not differ between left and right pages, since the settings hold no book
    title.
  - **Matter.** `chapter.matter` orders the book. Where there are contents or a
    front-matter chapter, and a chapter that is not front matter follows, the
    contents and front matter are numbered i, ii, … and the pages from that
    chapter on from 1. Back matter continues those numbers and stands before the
    bibliography. A chapter need not start on a right-hand page.
  - **Folios** stand at the foot of every page.
  - **Indexes** are asked for by index entries. Each value of `index` gives an
    index of its own, headed "Index: <value>"; entries without it give
    "Index", which comes first. They follow the bibliography. An entry's page is
    the page where it is printed, so for one in a footnote or an endnote it is
    the page that prints the note. A term lists each page once, in page order,
    as that page prints its number; pages are never joined into a range, since
    an entry marks a place and not an extent. Sub-entries stand under their
    term. Stemma orders terms and sub-entries itself: compatibility
    decomposition, combining marks removed, lower case, punctuation at the start
    left out, compared by code unit, then the term as written. So a letter that
    does not decompose, such as "ø", sorts after "z", and other scripts follow
    code order. `sort` replaces the term in that comparison; where entries of one
    term give different values, the first in the book is used and the build says
    so. There are no cross-references between entries ("see", "see also").
  - `build.json` records which parts were made (`layout`) and counts the
    contents lines and index entries.
- **Characters and faces (step 7).** After compiling, the build reads the PDF for
  empty glyphs. Where it finds any, it identifies each missing character by
  typesetting each character beyond ASCII alone with the book's faces, finds its PDF pages by having
  Typst lay the book out again with an invisible mark beside it, and finds the
  lines of the typeset chapter files that hold it. Each missing character is a
  `build.missing_character` finding in both modes, with those pages and lines;
  a character that no chapter line holds is said to come from a record or the
  formatter, and an empty glyph on a page that no identified character accounts
  for is a finding too (`not_identified`). So a PDF with a missing character is
  not labelled checked clean unless a person dismisses the finding, and a
  dismissal applies only while the lines that hold the character are as they
  were. A build note also says that characters are missing. A face the PDF uses
  beside the book's own, which holds the characters it sets, is only a build
  note.
- **Unconverted blocks and chapters left out.** Each unconverted block that is
  printed as written is a `build.unconverted` finding with its file and line. A
  chapter file left out because its chapter record is retired is a
  `build.chapter_left_out` finding. Both are also build notes, and neither stops
  output. A note on an unconverted block applies while its words are unchanged.
- **Pages.** `trim_size` as above, `6x9in` when absent, with a page number at the
  foot. A draft carries "UNVERIFIED DRAFT" across every page.

**Technical citation forms (FR-99, FR-106; unverified).** The forms are what
the pinned style prints for the CSL type and variables below. Stemma defines no
form of its own except the two noted. **None has been compared with a style
manual or approved by anyone.** Every build that cites one says so: `cite
format` and `build report` in what they print, and a report's `verification.md`
in a table that lists each such work, its form, and the version its citations
show. They may change after examples are approved (FR-38).

| Form | CSL `type` | What the record holds |
|---|---|---|
| Software | `software` | author or `publisher`, `version`, `issued`, `URL` or `DOI` |
| Source code at a commit | `software` | author or `publisher`, title (the file's path or name, or the project's), `URL`; the commit comes from the text quoted |
| Dataset | `dataset` | author, `publisher`, `version`, `issued`, `DOI` or `URL` |
| Specification or standard | `standard` | `authority`, `number`, `issued`, `status` where the document states one, `URL` |
| Request for comments | `standard` or `report` | author, `publisher`, `number` ("RFC 3339"), `issued`, `URL` |
| Preprint at a version | `article`, `genre` "Preprint" | author, `publisher` (the repository), `number` (its identifier), `version`, `issued`, `URL` |
| Documentation for a release | `webpage` | author, `container-title`, `version`, `URL` |
| Web page, of an organization or not | `webpage` | author (an organization as a `literal` name), `issued` or the date variable `accessed`, `URL` |

**The version read.** A citation made from a passage (I) shows the version that
the record of the text it was copied from gives (CONTRACT-001 G, "Versions"):
the text's own `original`, or the upstream record of the same original. A
version is put into a citation only where the record says how it was learned. A
version recorded with no `version_basis` is in no citation, and the table of
`verification.md` quotes it and says why; a version not recorded is not guessed
from an address. A recorded version of a text that looks like a path on
someone's machine (CONTRACT-005 E) is in no citation and no output file, with or
without a basis, and the build says which quotation it is of. The value goes into a variable the style prints, in a copy of
the CSL item, never into the record:

- a repository file's commit, or a commit read from an address, is `number`,
  `commit <40 digits>`. A different stated version of the same file is also
  `version`;
- a version read from a request for comments' address is `number`;
- any other version is `version`;
- where the record already says the same (`version` equal apart from case and a
  leading `v` or `version`; a `number` that holds the commit or the number of the
  request for comments; for arXiv, a `number` ending in the version), the
  record's own writing is kept;
- where the record states another `version`, the citation shows the version read,
  and `cite.format` reports the difference. Where the record's `number` is
  another number, it is kept and the version read is added as below, and
  `cite.format` reports a differing request-for-comments number;
- a title equal to a repository file's path or name keeps its letters: the style
  does not capitalize it.

**Stemma's own addition.** Where the style prints no such variable for the item's
type (it prints no `version` for a journal article, a blog post, or a conference
paper, for example), or the record's `number` is already taken by something
else, each note that cites the passage ends the citation with the detail in
parentheses, such as `(version 2.1)`, and the bibliography does not show it. The
table of `verification.md` says so. A shortened note otherwise carries what the
style gives it.

**Several versions of one work.** Texts that give different citation details are
formatted as separate items, so the bibliography lists each and the style
shortens them apart (**Stemma's choice**: two versions of one source in one
report). A source listed in `bibliography_include` and cited is not listed a
second time without a version. Quotations whose citations differ in version share
no citation. A quotation that joins passages of texts that give different
versions shows none, and the build says so. A version read from a Project
Gutenberg header is the header's own release and update line, which the style
prints after its word "version".

### H. Browser preview and sentence links (M3)

- The preview uses the same reader, projection, citeproc-js version, output
  format, style, locale, fonts, and packages as the print build.
- **As built, the preview is not compiled in the browser.** The served
  explorer's command typesets it with the installed pinned Typst, by the build's
  own converter, as a draft with no image converter, and the page draws the
  PDF (CONTRACT-005 M, "Preview"). A Typst compiler for the browser, which
  FR-65 and PRV-01 ask for, is not built, and the offline file has no preview.
- A preview whose compiler version differs from the pinned one, or whose layout
  is not shown to match print, MUST say so on screen.
- A linked build wraps each sentence in a link to its locus and writes a map
  from locus to claim IDs and citation items. Nested links are flattened in that
  build only. Hanging punctuation is off in both builds so that linking does not
  move text.
- The print PDF carries no Stemma sentence links.

**The linked build, as built.** `build draft` and `build camera-ready` also
typeset the same book, with the same images, fonts, and mode, as `linked.pdf`,
and write where its sentence links lie as `stemma.sentences.json`
(`stemma.sentences/0`). An export's file of the same name has another shape and
schema (CONTRACT-005 J).

- A link goes only around a sentence's own words in the chapter's text, in the
  body, headings, captions, table cells, and notes. Each stretch between a note,
  a span, emphasis, a citation, or a line break is linked by itself, so no link
  holds another link or a note, and every stretch of one sentence leads to one
  locus. The words a build adds (citations, names a citation prints in a
  sentence, numbers, the contents, running heads, bibliography, and indexes),
  the white space between sentences, and unconverted blocks are not linked. A
  link's address in the PDF is `stemma-sentence:<n>`; it names nothing outside
  the file's map.
- The map holds `mode`, the project's `data_identity` (CONTRACT-005 J) as the
  build read it, the Stemma and Typst versions, the digest of `linked.pdf`, each
  page's size, `comparison`, and `loci[]` for every sentence of each typeset
  chapter: `locus` (the form `record trace` takes and gives, CONTRACT-002 B),
  `chapter`, `sentence` (digest), `claims[]` (CONTRACT-002 B, "From a
  sentence"), `citations[]` (key and locator), and `regions[]`, one for each
  stretch of its link: a page number and the rectangle as shares of the page,
  read from the PDF's link annotations by the pinned pdf.js. A sentence with no
  region was not found on a page. It holds no sentence's words.
- `comparison` is `same_lines` when every page of `linked.pdf` holds the same
  lines of text, white space aside, at the same heights to half a point as that
  page of `book.pdf`, as pdf.js reads both; otherwise `differs`, with
  `pages_differing[]`. It compares nothing else: not positions along a line, not
  pictures, and not appearance. The report and the command output say which,
  with that limit.
- Where the linked build or its map cannot be made, the build writes everything
  else, neither of the two files, and says why. No finding or failure of it
  stops a build. `build.json` lists both files' digests among its outputs.
- For the offline file, an edit would reach a preview when the agent rebuilds it
  and the author reloads the page (CONTRACT-005 D). In the served explorer, an
  edit takes the page's data down, the page loads the new data by itself, and
  the preview is typeset again when it is opened (CONTRACT-005 M).

### I. Assembled reports (M1)

`graph export` also reads the report in `report/` and shows it in the explorer
with links to its sources (CONTRACT-005 L), from the same assembly that writes
`report.md`.

Before the manuscript reader exists, a report is built from a template and the
project's records by `build report` (CONTRACT-002 B). Its directory holds:

- `report.json`: `manuscript` (the template's file name, which may not be, in
  any letter case, the name of a file the build writes: `report.md`, `report.typ`, `verification.md`,
  `evidence.json`, `build/notes.json` or `report.pdf`; the build refuses it and
  writes nothing), `quotations` (each with
  an `id`, `cites` (a citation key), `passages` (passage IDs in order, with an
  optional `join` string and `join_note`), and optional `note` (the passage is a
  note on its page: the locator gains `n`), `corrections` (`was`, `now`, `by`,
  `basis`; each must match exactly once), `italic`, `keep_hyphens`, and
  `checked`), `verification.preamble`, and an optional `version`: the name the
  author gives this version of the report, a string that is not blank. The
  ledger of J applies only the authorship marks made for it. A `version` of any
  other kind stops the build and writes nothing.
- The template: paragraphs separated by blank lines. `{{q:<id>}}` is replaced by
  the quotation in curly double quotation marks; `[^<id>,<id>…]` is a note citing
  those quotations; `[^<ids>|<comment>]` adds the author's comment, which may hold
  `{{q:<id>}}`; `{{bibliography}}` is replaced by the bibliography. In a code
  span or a fenced block, or after a backslash, `{{q:<id>}}` and `[^<id>]` stay
  as typed.

Where `report.json` resolves to one of the files the build writes, the build
stops with `report_input` (exit 5) and writes nothing.

A quotation is copied from each passage's address, which must still give the
passage's `quote.exact`, and the passage must belong to the cited source or the
work it is `part_of`. Line-end hyphens are joined unless listed in
`keep_hyphens`; line breaks become spaces; `corrections` and `italic` apply.
Preformatted text and tables are the exception, below. Template text is never
changed, but for the one case under "Quotations as blocks".
Where the report sets a quotation inside its own
double quotation marks, in the body, a note, or a note's comment, each curly
double mark inside the quotation (`“` or `”`) is printed as the single mark
(`‘` or `’`), and `verification.md` lists the change. No word changes, and the
passage record and source text keep their marks. Straight double marks (`"`)
are printed as they are, since in quoted commands and names they are part of
what is quoted. Marks already single are not turned into double ones. A quotation
printed as a block keeps the source's marks.

Where a passage's text is not held (CONTRACT-007 H), the quotation is copied from
the record's `quote.exact` instead, and its locator from the record. The command
says how many quotations it did not compare with source text and lists their IDs
(`uncompared` in JSON), and that a change to those records would not be caught.
The report's own text gains no mark. With `--check`, `evidence.json` is then not
compared, since it records the checks as run on that copy, and the command says
so. A note on a page label that only the text holds is not made. Text that is
damaged, or that differs from the record, still stops the build (FR-87).

**Notes: quotation, then source.** Each note gives its quotations verbatim, each
in quotation marks with a full stop inside them unless it ends with a full stop,
question mark or exclamation mark, then the citation formatted by citeproc-js
(G), so the locator appears once. Consecutive quotations from the same work and
page share one citation; a quotation from another page or work is followed by
its own citation, shortened as the style shortens a repeated one. The author's
comment follows as a separate paragraph. A letter printed in a collection is
cited as the collection at its page, preceded by the style's own description of
the letter (author to recipient, date), so that a shortened note still names the
volume and page. The order follows the practice that secondary guides attribute
to the Chicago Manual of Style, 17th edition, 14.38; neither that text nor the
18th edition's wording has been checked against the manual.

**Quotations as blocks (FR-108; Stemma's choice of form, not checked against
the manual).** A quotation with a passage that has a layout piece (CONTRACT-001
G) is printed as blocks, with no quotation marks: preformatted words as they
stand, each line, indent, and space, with LF line endings and without blank
lines at their edges; rows of a table as a table, with the header rows among
them marked. Where only body rows are quoted and the passage records the
table's `columns` (CONTRACT-001 G), those header rows are printed above them as
context: in italic in `report.pdf`, and in both outputs with a line under the
table saying they are not quoted. They are not words of the quotation, take no
correction or italic, and the verification table says they were shown. No
other header row is added. Other words of the
passage as running text, given as above. The layout is read from the source
text, or where it is not held from the passage record, and a file of a
repository is preformatted throughout. `corrections` apply to the blocks'
words, and one that runs across table cells or blocks stops the build, which says
so; `italic` applies to running text only. In `report.md`, running text among the
blocks stays running text: where a line of it would open a heading, a list, or a
quotation, or be a rule or a heading's underline, that mark is escaped. Line-end hyphens are never joined
within a block, and no line is rejoined, wrapped, or retyped on purpose.

- In a note, each block stands above a citation of its own, which no other
  quotation shares, followed by the author's comment; a block quoted within the
  comment stands where the comment quotes it.
- In the body, the paragraph is split around the block. Where only punctuation
  and note markers follow it in the paragraph, the markers move to the end of the
  words before the block, or to a line of their own where there are none, and the
  punctuation is left out. This is the one change a build makes to template text.
- `report.md` gives preformatted text as a fenced block, with a fence longer
  than any run of backticks in it, and a table as a pipe table with its cells'
  Markdown characters escaped.
- `report.typ` gives preformatted text to Typst as a string, in DejaVu Sans
  Mono, which Typst holds; nothing in it is read as markup. A tab is set as
  spaces to the next stop of eight, since a PDF holds no tab. The type is made
  smaller, to no less than 5.5 points, so that the longest line stays one line.
  A table is a Typst table.

**What an output cannot keep** is named by quotation ID, in what `build report`
prints (`quotation layout: …`; a build then exits 1, and `--check` still exits 0
where the files are current) and in the changes column of
`verification.md`, and the files are still written: a line too long to stay one
line in `report.pdf`; part of a row, printed as lines with its cells not marked;
rows with different numbers of cells; East Asian characters in a block, which
the pinned faces may lack; italics asked for within a block; a passage of several
lines that starts after its first line's indent; and, where the text is not held
and the record has no `layout`, a quotation of several lines from a rules
version 3 conversion, which is then printed as running text and said to be so.
What `report.md` alone cannot keep is said only in `verification.md`: an empty
heading row that Markdown requires above a table with none, and further heading
rows read as ordinary rows. A source file converted by an earlier rules version
whose text is not held and whose record has no `layout` is printed as running
text, as before. A build of chapter files prints a generated quotation as blocks
by the same rules, sized for its page (G).

`verification.md` lists, for each note, each passage's address, record, printed
page, how it was checked, and every change from the source text; and, for each
cited work, where its details were read, from the source record's change log. It
is not part of the publication.

**Markdown the template may hold.** `report.typ` typesets these in the author's
own text, in the body and in a note's comment: `#`, `##`, and `###` headings
(in a comment, a line in bold), pipe tables with a heading row, bullet lists
(nested by indent), `**bold**`, `*italic*`, code spans, bare links, and a
backslash before a punctuation mark that is to be printed. As in CommonMark, a
code span cannot run into a line that starts a list item, a heading, or a table
row. A fenced block is given as preformatted text, its fence lines included; one
that holds a blank line is ordinary text, since the template's paragraphs end
there. All other text is escaped (G5), so any other Markdown is
printed as typed. A table's columns take the alignment its delimiter row gives. A
quotation's words are never read as a table, a list, bold, italic, or code: only
the words its `italic` lists are set in italic.

**Places by section.** A `section` locator in the form of CONTRACT-001 G that
names headings, or a number with paragraphs, is printed as the place itself, with
no term of the style's before it: `§ 4.2, para. 3`; `“Isolation levels,” para. 2`;
for a repeated heading `“Example” under “Waiting,” para. 1`; for one named by
its anchor `“Databases” (#pro-devs), para. 1`; several places
separated by semicolons, with an en dash in a range of paragraphs. Any other
value of a `section` locator, a bare number included, is given to the style,
which prints its own term. Several passages of one quotation that are located by
section are listed, the paragraphs of one section together, and never run into a
range as page numbers are. Where a passage's locator has an `anchor` and its
original's retrieval address is recorded, `verification.md` lists the address
that opens the section; the report's notes are unchanged by it. These forms are
Stemma's choice: neither was checked against the manual.

### J. Evidence ledger

`build report` also writes `evidence.json` in the report's directory (FR-97). It
is deterministic and checked by `--check` like the other outputs. It holds no
sentence or source text.

| Field | Meaning |
|---|---|
| `schema` | `stemma.evidence/0` |
| `ledger` | `evidence-ledger/1`: the tool-neutral shape of `subjects`, `units`, and `totals`, which another tool can check without knowing the labels |
| `subjects[]` | `path` (relative to the ledger) and `sha256` of `report.md` and `report.typ` |
| `inputs` | `sha256` of `report.json` and of the template |
| `profiles.sentences` | `sentence-split/0` (D) |
| `authorship` | `version` (the report's, or `null`), `marks_applied` (the number of mark records that apply to this version), and `marks_of_other_versions` (the number that would apply but name another version, or all of them when the report names none) |
| `covers`, `not_covered[]` | What units are, and what has none |
| `checks` | From one run over the whole project (CONTRACT-002 C): `label`; the counts `open`, `unreviewed` (records), `dismissed`, `confirmed`, and `could_not_check`; `open_by_check`; `dismissals[]`, one for each result that is not open because annotations dismiss it, with `check` and `annotations` (their IDs; the reasons stay in the project and in `check`'s report); and `not_implemented[]`. Not tied to single sentences. The label is never given without these counts |
| `quotations[]` | `id`, `source`, `passages[]`, `compared`, `corrections` (`person`, `other` counts), and `stated_check` (the entry has `checked` free text, which is not read) |
| `units[]` | `id`, `place` (`body`, or `comment` with `note`), `block` (paragraph number from 1), `sentence` (from 1 in its paragraph or comment), `sha256`, `labels`, `chars`, `quotations[]` |
| `totals` | `units` (their number), `chars` (the sum of each `chars` key), `labels` (for each label name, the number of units with each value) |

A unit is one sentence of a body paragraph or note comment as `report.md` words
it, with each script-copied quotation in its marks and without note markers. A
note belongs to the sentence its marker follows. `sha256` is the digest of that
text normalized as CONTRACT-001 E defines. `id` is `u-`, the first 16 digits of
the digest, `-`, and the count of equal digests so far. An edit to a sentence
therefore changes its `id`. `chars` counts code points: `quoted` inside
script-copied quotations, `wording` the rest except white space and those
quotations' marks.

| Label | Values |
|---|---|
| `wording` | `human_written`, `edited`, `ai_drafted`, or `unrecorded`: from `authorship_mark` records in effect whose `version` is exactly the report's, whose `text`, split by the sentence profile, holds a sentence with this digest, and whose `text_sha256` is the digest of its normalized `text`. No such mark, or such marks that disagree, give `unrecorded`; so does every sentence when the report names no version. It describes the words outside script-copied quotations |
| `declared_by` | Who made those marks (`marked.by.kind`): `person`, `model`, `software`, `mixed` for several kinds, or `none` |
| `basis` | `quotation` (holds a script-copied quotation), else `cited` (a note of the sentence cites a passage), else `uncited` |
| `typed_quotation` | `yes` when matched double quotation marks outside script-copied quotations enclose words, else `no`. Single quotation marks are not read |
| `compared` | Over the unit's quotations, those its notes cite included, the weakest of `flagged`, `none_recorded`, `person`, in that order; `not_applicable` for an `uncited` unit |
| `support` | `not_applicable` for an `uncited` unit; else `not_judged`, `model_supported`, `model_partly_supported`, or `model_unsupported`. A support record judges a recorded claim, not a sentence, so it counts only where it is current (CONTRACT-002 C), its claim is in effect and still reaches its passage with a supporting stance, the claim's `text` normalized as CONTRACT-001 E defines has this unit's digest, and its passage is one of the unit's quotations' passages. Any such finding of `unsupported`, else `partly_supported`, gives that value. `model_supported` needs a current `supported` record for every passage of the unit; with fewer, the unit is `not_judged`. Each value says that a model judged: none is verification, and none says that a person did |

A quotation's `compared` comes from current `text_review` records of its
passages' source files: a `passage` review naming the passage, or a `whole_page`
or `quotations` review of the page. Per page, a current review by anyone with
outcome `disagrees` or `flagged` gives `flagged`; else one by a person with
`agrees` or `corrected` gives `person`; else `none_recorded`. The quotation
takes the weakest of its pages. A model's review can only be a flag
(CONTRACT-001 G), so a comparison a model made and described only in
`report.json` shows as `none_recorded`, with `stated_check` true. A review says
what its writer said; it is not proof.

For an assembled report the unit of an authorship mark is the sentence, and a
version is what `report.json` names (I). A mark of a longer text applies to each
of its sentences. A mark never carries to another version, even for a sentence
that has not changed: the author marks each version. Marks of earlier versions
stay in the project, unchanged. Rebuilding an earlier version's ledger also
needs that version's template and records, which the repository history holds.
CONTRACT-001 G owns the mark record.

`ledger`, `subjects`, `units`, and `totals` follow `evidence-ledger/1`, which
Innsigle's CONTRACT-001 (version 1.3, `docs/helix/02-design/contracts/` in
[Innsigle](https://github.com/DocumentDrivenDX/innsigle)) owns. As used here,
`schema`, each label name and value, and each `chars` key match
`^[a-z0-9][a-z0-9_./-]{0,63}$`; each unit `id` is unique; each character count
is a whole number that is not negative; and `totals` equals a recount of the
units. A new label or value MUST keep these rules. The other fields are
Stemma's.

The ledger is a record of what is recorded, not a measure of truth: it gives no
score, and `uncited` wording may be sound argument while a quoted sentence's
other words may be wrong.

## Precedence and Compatibility

- Versioning: `Project.format` covers the markup version; `sentence-split` has
  its own. A profile change can end annotations, so it ships as a migration
  that lists them first (Data Design).
- Precedence: this contract, then CommonMark for the features it admits. The
  manuscript is authoritative over citation records for current text (D).
- A new feature or attribute is compatible for newer readers; an older reader
  reports it as unsupported.
- Deprecation: a removed syntax is converted by migration.

## Error Semantics

| Condition | Outcome | Retry | Recovery Expectation |
|---|---|---|---|
| Unsupported construct, unknown attribute, raw content | `manuscript_unsupported` with position; checks over that file cannot run, and citation records that no file read names are checked as recorded (CONTRACT-002 C); the command exits 3 | no | Use a defined feature |
| Malformed marker or overlapping claim spans | `manuscript_syntax` with position; exit 3 | no | Correct the marker |
| `id` or claim ID missing or of the wrong kind | `reference_dangling` | no | Repoint or remove |
| Same citation `id` used twice | `manuscript_duplicate_id` | no | Remove one |
| Cross-reference to an ID that no chapter file gives a heading, figure, table, or alternatives block | `cross_reference_unresolved`; `cross_reference_unread` while a chapter file cannot be read. The chapter is read and checked | yes | Correct the ID or add the target |
| One such ID given to two places | `anchor_repeated`; the chapters are read and checked | yes | Rename one |
| `unconverted` block present | Build reports it (`build.unconverted`) and typesets its text marked as unconverted | yes | Convert by hand |
| citeproc-js cannot format a cluster | The output shows it visibly and the report lists it (`cite.format`); text is not hand-made | yes | Correct the record or style |
| Note numbers disagree | `note_numbering_mismatch`; build fails | no | Report the defect |
| File changed during a tool edit | `stale_input`; nothing written | yes | Re-read and apply again |

## Examples

All content is invented.

```markdown
# Harbours {#sec-harbours}

[The mole was rebuilt at least once.[@example-1987 page="41"]]{.claim ids="clm-4q7m2c9x0b5ke8dn1v3a"}
One survey calls it ["a patched wall"]{.quote cite="1"}.[@example-1990 page="12"; @? id="cit-3k9d2m7q0x5v8b1n4c6t"][^dates]

[Trade fell afterwards.]{.needs-source}

[^dates]: The dates are disputed; see [@example-2001 chapter="3" prefix="especially"].
```

A cluster placed after the claim span's closing brace would not make that claim
cited.

A conformance test reads this file and expects, for its first sentence, one
claim, one citation item, and the sentence text `The mole was rebuilt at least once.`; changes the
page and expects a new locus and the same sentence digest; and converts a file
containing raw HTML, expecting `manuscript_unsupported`.

## Non-Normative Notes

- The citation form resembles Pandoc's but is not compatible with it: locators
  are named, never guessed.
- A reader MAY be built on a pinned CommonMark library or written for this
  subset; the choice is open to the solution design.

## Proof Status

| Element | Evidence | Not shown |
|---|---|---|
| Reader, sentence and quotation rules, and the checks that read them, over footnotes and endnotes | Tests over invented text on one macOS system | Real manuscripts, Linux, Windows, whether authors tolerate the syntax |
| Images, the print PDF, and the archival PDF (G) | Tests over pictures the tests make, with the pinned Typst, on one macOS system: placement, pixel sizes, metadata left out of PDFs, converter scripts, page boxes, and the PDF/A level a file states; `sips` tried once by hand on a made TIFF | Real photographs and drawings, ImageMagick, Ghostscript and a hostile EPS, a PDF/A validator, a printer, and how any PDF looks; Linux, Windows |
| Lists, block quotes, emphasis, language, figures, tables, alternatives, cross-references, index entries, and the tree a renderer reads (E) | Tests over invented text on one macOS system | Any renderer reading the tree; real manuscripts, Linux, Windows; agreement with a CommonMark library beyond the tested cases |
| Edits | The span edit, tested over invented bytes on one macOS system; `rounds choose` uses it on the Stemma copy, tested over invented chapters | A chapter of an author's own; working out the ranges of a claim; Linux, Windows |
| Takeover output | Written for Word files and read back by the reader; tests over invented files and over seeded markup-like text, nested quotes and lists, and formatting, on one macOS system | Real manuscripts; how files saved by real tools mark quotations, lists, and formatting; agreement with another CommonMark library; Linux, Windows |
| Building chapter files (G) | Tests over invented chapters, one Word file made by the test, and invented records, one macOS system: the Typst source for each block and inline form of E, text from a chapter or a record kept inside string literals, notes in headings, lists, quotations, tables and captions passing the numbering assertion, the PDF's text read back, and a missing character named | Real manuscripts; how the pages look to an author; right-to-left text and other scripts beyond one word; agreement with the style manual; a long book; Linux, Windows |
| Book layout (G): contents, running heads, front-matter numbering, indexes | Tests over invented chapters, one macOS system: the Typst source, the index order, input kept inside string literals, and page numbers read back from the PDF in the contents, cross-references, and indexes | Real books, a long index, how the pages look to an author, agreement with a style manual, Linux, Windows |
| Right-to-left text and fonts (G) | Tests over invented words, one macOS system: the direction marks and note settings in the Typst source; fonts named, absent, and recorded through the command line; invented pages with Arabic and Hebrew quotations and notes looked at once by a model | Review by a reader of those scripts; long right-to-left quotations that break over lines or pages; the family list on Linux and Windows; real manuscripts |
| citeproc-js to Typst | A feasibility test with 10 records and a 14-note sequence passed 12 of 14 Chicago rows, byte-identical across runs, one macOS system; expected strings were not checked against the manual | This markup, the output format, note-number agreement |
| Typst features | Feasibility tests: footnote markers after Arabic or Hebrew quotations needed a direction-mark helper; indexes and per-chapter endnotes worked with the packages in-dexter 0.7.2 and deixis 0.2.0; TIFF and EPS were rejected; bleed wrote no BleedBox; fixed timestamps gave identical bytes | Conversion from this markup; right-to-left quotations at book length |
| Sentence links | 43 test sentences linked both ways, with hanging punctuation off and nested links flattened; the converter's linked build and its map, tested over invented chapters with the pinned Typst and in headless Chromium on one macOS system | A chapter of an author's own; Linux, Windows |
| Evidence ledger (J) | Tests over the worked example and invented text on one macOS system; one ledger signed and checked by an Innsigle build that is not released | A released Innsigle, a real author's marks, Linux, Windows |
| Browser Typst | Not tried: no browser compiler is built (H) | All of compiling in the browser |

## Schema Basis

This is a text format. UMF (the DocumentDrivenDX schema format) describes
record structure and is not used for the grammar. Record IDs, claim links, and
keys reuse CONTRACT-001.
