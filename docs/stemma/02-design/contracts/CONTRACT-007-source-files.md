---
ddx:
  id: CONTRACT-007
  type: contract
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
    - stemma.adr-010
    - CONTRACT-001
  schemas:
    - id: stemma.record
      version: "0"
      title: Stemma records
      path: docs/stemma/02-design/contracts/schemas/stemma-record.umf.json
      schemaFormat: umf
---

# Contract: Source files

**Contract ID**: CONTRACT-007
**Type**: schema (text format)
**Version**: 0 (provisional; see Proof Status)
**Related**: ADR-010, FR-6, FR-8, FR-9, FR-10, FR-29, FR-84 to FR-89, FR-98, FR-104

## Purpose

Defines how the text of a source is held in the author's repository: one
directory for each conversion of an original, with a manifest and one
Markdown file of marked pages or sections.
Converters write it, a person may correct it, and checks, excerpts, builds, and
the explorer read it. A clone of the repository holds everything those readers
need.

## Scope and Boundaries

- In scope: layout, manifest, part files, block and inline annotations, the
  text streams, digests and passage addresses, ties to the original,
  conversion rules by format, and transcription input.
- Out of scope: record rules shared with other kinds, including the
  `text_review` and `comparison_run` records (CONTRACT-001), check outcomes and
  commands (CONTRACT-002), and the manuscript (CONTRACT-006).
- Binaries and paper or physical originals are not part of the project. A source
  file ties its text to them.
- No language model produces or changes source text.
- Owning modules: `packages/records` (format and reading) and `packages/extract`
  (converters).

## Normative Surface

### A. Layout

| Path | Content |
|---|---|
| `sources/<name>/source.md` | The manifest: one `source_text` record |
| `sources/<name>/text.md` | Every part of that source, in order, each after its marker |
| `sources/<name>/pages/p<index>.md` | One page, read only until this source is migrated; `<index>` has at least four digits |
| `sources/<name>/sections/s<index>.md` | One section, read only until this source is migrated |

`<name>` matches `[a-z0-9][a-z0-9-]{0,79}`. It is there for people and carries
no meaning: the record ID in the manifest identifies the source file. A
converter takes the name from the citation key when that gives a free, safe name,
and from the record ID otherwise. `sources/` holds nothing else: any other file
there, a binary included, is reported.

All files are UTF-8 without a byte-order mark, with LF line endings and one
final newline, and no Unicode normalization. A manifest and a part file each
start with a line `---`, one JSON object in the canonical form of CONTRACT-001
D, and a line `---`. That JSON is also valid YAML. `text.md` starts with a
part marker. Front matter inside it belongs to a slice, not to the file.

A page or section file is a **part**. So is each marked span of `text.md`.

### Marked text

A new conversion writes `text.md` and `source.md`, and no file under `pages/`
or `sections/`. A directory holds `text.md` or those part files, not both. Both
is `source.pages`.

`text.md` holds the parts in index order. Normalize CRLF to LF before reading
markers or counting bytes. Each part is a marker line whose
entire text is `<!-- stemma:part N -->`, then a newline, then exactly `bytes`
of the part. N is the decimal index with no padding. Those bytes are the front
matter and body a part file holds, and they start with `---`. The next marker
begins at that offset. After the last part, the reader must be at end of file.

A part entry's `file` is `text.md`. It records `bytes`, the slice length, and
`sha256` of those same LF-normalized bytes, excluding the marker.

A marker-shaped line inside the slice, including one whose next line is `---`,
is body and stays inside the digest. A new conversion writes a source-text `<`
as `&lt;` (Escaping). A legacy part is copied by its recorded length, so a raw
marker inside it does not split the slice. An index that skips or repeats is
`source.pages`.

Until `migrate storage` rewrites a source, a reader MUST accept `pages/` and
`sections/` when the manifest names them and `text.md` is absent. A new write
MUST NOT add those files. A leftover part file after conversion to `text.md`
is unlisted, which `source.pages` fails.

A wholly absent `text.md`, when every listed part file is also absent, is text
not held (H), not damage. A `text.md` that is present but short, or whose slice
digest differs, is damaged. Restore assembles one `text.md` and writes it only
when every slice length and digest matches. A mismatch writes nothing.

### B. Manifest

The manifest's front matter is a `source_text` record (ID prefix `txt-`) with
the common record fields of CONTRACT-001 C. The UMF schema is the authority for
its fields:

| Field | Holds |
|---|---|
| `source` | The bibliography record this text belongs to |
| `identity` | What the copy says it is, read from the file's own metadata, a library header, or its title page: `title`, `subtitle`, `contributors` as stated, `issued`, `edition`, `publisher`, `place`, `venue`, `identifiers` (such as `isbn`, `doi`, `gutenberg`, `ia`, `lccn`, `oclc`), `title_pages` (part indexes that show them), and `basis`, which says where the values were read. Each is present only when known |
| `original` | The tie to the original (C) |
| `conversion` | `method`, `tools` with versions, `recognition` (who or what recognized the characters, as far as known), `level`, `scripts`, and `note` |
| `paged` | Whether the parts are pages |
| `coverage` | `all`: every page, or the whole text, is in the parts, blank pages included. `partial`: some is not, and `coverage_note` says which and why |
| `pages` | The part list, in order: `index`, `file` (relative to the directory), `sha256`, and for `text.md` the slice `bytes` |

The manifest's body, after the front matter, is free Markdown for people. It is
not source text.

`method` is `born_text` (the original is text), `text_layer` (text carried inside
a PDF), `markup` (EPUB, HTML, DOCX, or Markdown), `ocr` (character recognition,
including a text layer that recognition made), or `manual` (a person typed it).
`level` is `unassessed`, `good`, `fair`, or `poor`, and is `unassessed` unless
the author or a stated rule sets it.

### C. Ties to the original

`original.form` is `file`, `page_images`, or `physical` (paper or any other
object with no digital file).

| Field | Rule |
|---|---|
| `files` | For each digital original: `sha256` and `size` of its bytes and its `media_type`. A page image may name the page `index` it shows. No file name or local path is recorded. Required for `file` and `page_images`; empty for `physical` |
| `page_count` | The number of pages in the original, when it has pages and the number is known |
| `description` | What the original is. Required for `physical` |
| `held_at` | Where it is held, as stated: a library and shelf mark, an archive, "the author's copy". Required for `physical` |
| `obtained_from` | Where the author got it; `unknown` when not stated |
| `acquired_at` | When it was acquired or consulted, as stated; never guessed |
| `version` | Edition, release, or item version of what was acquired |
| `repository_file` | For a file from a code repository: `repository`, `commit`, `path`, and `blob` (CONTRACT-001 G, "Repository files"). Its text is kept line for line (I) |
| `version_basis` | How that version was learned (CONTRACT-001 G, "Versions"). A converter that reads a version from the content, as from a Project Gutenberg header, records `gutenberg_header`; a version the caller gives takes its place |

For a paged source with `coverage` `all` and a `page_count`, the part list MUST
hold exactly the indexes `0` to `page_count - 1`. A part list always runs from
its first index upwards without repeating; a section list runs `0, 1, 2, …`.

**Which page of the original a part is.** The explorer shows a part beside the
original only where the record establishes which page that is. Nothing is worked
out from the text, a printed label, a file name, or the order of parts. A part's
`index` is established as a place in a digital original in two cases only:

- **A page of a PDF**: `form` is `file`; `files` holds exactly one file, of type
  `application/pdf`; the source file is `paged` and records `page_count`; and
  every listed part's index is below it. The part with index `n` is the PDF's
  page `n + 1`, counting the file's own pages. A converter records `page_count`
  only when it made one page of text for each page of the file, in file order: it
  read them itself, or a supplied text with form feeds had exactly as many pages
  as the file. A transcription that states its own indexes records no
  `page_count`, so nothing says its indexes count the file's pages. A reader that
  draws the PDF MUST also find that it has `page_count` pages, and shows no page
  otherwise.
- **A page image**: `form` is `page_images`; each listed part's index is named by
  exactly one file of `files`; and the file named for the part is a PNG or JPEG
  image. When some part has no image, or two files name one index, the numbers of
  the images and of the text need not be the same numbers, so no image is shown
  for any part.

In every other case, a source with no pages, a physical original, another kind of
file, and a TIFF image included, no page is established, and a reader says why.

### D. Part files

A part's front matter is a `SourcePage` value of the UMF schema:

| Field | Rule |
|---|---|
| `index` | For a page, its zero-based position in the original (for an original with no file pages, in the transcribed sequence). For a section, its position in reading order. Equal to the manifest entry and the file name |
| `label_status` | `labelled`, `none` (the page carries no printed number), `unreadable`, `undetermined` (not established), or `unpaged` (the source has no pages; every section) |
| `label` | The printed label, exactly as printed (`xii`, `12r`); present exactly when `labelled` |
| `label_basis` | How a `labelled`, `none`, or `unreadable` status was determined: `printed_sequence`, `embedded_label` (stated inside the file and confirmed or agreeing with the printed numbers), `source_marker` (a page marker the source's own markup carries), `page_image`, or `author_statement` |
| `section` | A section's heading text, when it has one |
| `chapter` | The chapter number or name a section belongs to, when the source states it, as in a heading "CHAPTER IV" |
| `method`, `level` | How this part's text was extracted, and its quality |
| `columns` | `1`, `2`, or `undetermined` |
| `undetermined` | Structural elements not determined in this part: any of `paragraphs`, `headings`, `footnotes`, `block-quotes`, `tables`, `captions`, `figures`, `running-heads`, `folio`, `reading-order`, `site-furniture` (which of a web page's text belongs to its site and not to the page, I) |
| `note` | Free text about this part's extraction |
| `first_line` | Only for a repository file: the file's number, from 1, for the first line of this part's text |
| `removed` | What a rule of this contract removed from this part: for each, its `kind` (`download_stamp`), the `rule`, and the `rules_version`. The removed words are recorded nowhere |

No label is ever worked out from a page's position, and no page number is ever
given to a source that has no pages.

### E. Body: blocks

A part's body is read as plain text lines. Stemma interprets no Markdown syntax
in it, only the annotations below. Annotations are HTML comments: hidden when the
Markdown is rendered and visible in the file and its diffs.

A body is a sequence of blocks in reading order. Each begins with a line such as:

```text
<!-- stemma:block role="paragraph" basis="markup" -->
```

The block's content is the following lines up to the next block line or the end
of the file; blank lines at its edges are not content. A page with no text has no
block. Text before the first block line is an error.

| `role` | Meaning | Stream |
|---|---|---|
| `undetermined` | Text whose structure was not determined; line breaks are as found | main |
| `paragraph` | One paragraph | main |
| `heading` | A heading; `level` 1 to 6 when known | main |
| `blockquote` | A quotation set off by the layout | main |
| `list-item` | One list item | main |
| `preformatted` | Text whose layout counts: code, command output, configuration, or any text the source marks as preformatted. Every line, indent, tab and space of the content is the source's own; only blank lines at the block's edges are not content | main |
| `table` | A table as pipe rows; a delimiter row of `-`, `:`, and pipes is layout, and the rows above the first one are the table's header rows; a literal pipe in a cell is written `\|`. Under version 3, where backslashes stand before a literal pipe, each is written twice, so that the pipe stays escaped, and the block carries `cells="paired"`; without it, one backslash before a pipe is the escape and any others are text | main |
| `caption` | A caption | main |
| `footnote` | A note body, of a footnote or an endnote; `label` is its marker; `continued="yes"` when it carries over from an earlier page | notes |
| `running-head` | A running head or foot | furniture |
| `folio` | The printed page number standing alone | furniture |
| `boilerplate` | A library's or distributor's own text around the work, such as a license or header, or, with basis `site-furniture`, the rest of a web page's site (I); kept, and never matched as source text | furniture |
| `figure` | A description of a picture, plate, map, or diagram, or its alternative text; `by` names who wrote it. The image stays with the original | none |
| `note` | A converter's or transcriber's remark; `by` names who | none |

A block may carry `level`, `label`, `continued`, `column` (`1` or `2`), `by`,
and `basis`, which names the rule a role rests on (`markup`, `blank-line`,
`chapter-line`, `repeated-line`, `printed-label`, `font-size`, `boundary-mark`,
`site-furniture`, `fixed-pitch`, `structure-tree`, `notes-section`,
`page-image`, or `author_statement`). A heading may also carry
`anchor`, the name by which a link opens the original at it (I), and a table
`cells="paired"` (above). A converter MUST assign a role only when a
stated rule determines it. Otherwise the text stays `undetermined` and the part
lists what was not determined. Line-end hyphens are kept as found.

### F. Inline annotations and escaping

| Form | Meaning |
|---|---|
| `<!--stemma:fnref label="1"-->1<!--/stemma:fnref-->` | A footnote or endnote marker as it appears. It is kept out of matching text |
| `<!--stemma:uncertain by="…" alt="…"-->word<!--/stemma:uncertain-->` | A reading marked as possibly wrong, by a converter or a person; `alt` gives another reading. The enclosed words are source text |
| `<!--stemma:corrected was="atol1" by="person:…" basis="page-image"-->atoll<!--/stemma:corrected-->` | A person's correction; `was` keeps what the conversion produced. `by` MUST name a person |

Inline annotations do not nest and close within the block that opens them.
Attribute values are in double quotes, with `&`, `"`, `<`, and `>` written
`&amp;`, `&quot;`, `&lt;`, and `&gt;`; they hold no line break. A writer puts
attributes in the order `role`, `level`, `label`, `continued`, `column`, `by`,
`basis`, `anchor`, `cells` on blocks, and `label`, `was`, `by`, `alt`, `basis` inline.

**Escaping.** Source text is untrusted data. A `<` in source text MUST be
written `&lt;`, and an `&` that begins `&lt;` or `&amp;` MUST be written
`&amp;`. So no text from a source can form an annotation. A raw `<` that does not
begin a defined annotation is an error. Nothing in a source file is an
instruction to a person, a script, or a model.

### G. Text streams

For one part, each stream is its blocks' content in order, joined by a line
feed, with entities decoded, inline annotations removed (`fnref` with its
enclosed marker), and table delimiter rows and cell pipes removed:

- **main**: what a quotation of the work is compared with;
- **notes**: footnote bodies, searched separately;
- **furniture**: running heads, folios, and boilerplate, a web page's site
  furniture included, never searched for quotations.

A source file's main stream is its parts' non-empty main streams in order,
joined by a line feed, so a quotation that runs across a page or section break
matches without the running heads, folios, and footnotes between its parts, and
a word hyphenated across the break joins as at any line end. The notes stream is
joined the same way. Each offset range maps back to the parts it lies in.

### H. Digests and passage addresses

- A part entry's `sha256` is the digest of the part bytes with CRLF turned
  into LF. For `text.md` those bytes are the marked span in "Marked text", not
  the marker line. For a part file they are the file.
- The **text digest** of a part is the digest of the canonical form of
  `{"furniture": …, "main": …, "notes": …}`, its three streams, with the
  `boilerplate` blocks of basis `site-furniture` left out. A review, a
  comparison and a passage address bind to it, so a layout change, or a change
  only to the rest of a web page's site, leaves them current, and a change of
  words or of what counts as source text does not. A comparison with a fresh
  conversion also covers the as-converted reading, the rest of the site
  included.
- A **passage address** names the source file and, for each part the passage
  lies in, in order: the part `index`, its text digest as `page_sha256`, the
  `stream` (`main` or `notes`), and `start` and `end` offsets in that part's
  stream, counted in Unicode code points. An address stays valid while those
  parts are unchanged, whatever changes elsewhere. Outputs cite passages by
  these addresses.
- A listed part whose file is missing or differs, and an unlisted file in the
  directory, are reported by `source.pages` (CONTRACT-002 C). Checks and
  excerpts do not use the text of such a source file.
- A person edits a part, using `corrected` where words change, then records the
  edit with `source seal`. For marked text, normalize line endings and find
  whole-file splits at valid markers and part front matter in the manifest's
  index order. Prefer the split with the most unchanged part digests. If no
  valid split exists or more than one ties, report the candidate boundaries
  and write nothing. The chosen split supplies new lengths and digests and the
  manifest gets `changed`. Git holds the history. A model may flag an error in
  a `text_review`; it never edits.
- A source file is retired, never deleted by a command (CONTRACT-001 C).

**Lines (FR-100).** The text of a repository file has one part whose main stream
is the file's lines, so a line's number is `first_line` plus the line feeds
before it. The address `<text id>/lines:<first>-<last>`, or
`<text id>/lines:<line>`, names whole lines by the file's numbers; a range that
goes outside the lines the text holds is refused, and blank lines at the range's
own edges are left out. A passage taken that way records the same anchor as any
other, in characters. The locator of any passage of such a text is `line`, with
the numbers of the first and last lines it has characters of. `locator.extent`
and `quote.page` judge a `line` locator against these numbers (CONTRACT-002 C).
For a source with no repository file a `line` locator is judged as before: it
has no extent here.

**Text that is not here (FR-104).** A copy of a project may hold a source file's
manifest and none of its parts, for example because the author does not commit
that text. This is the case **text not held** when the manifest is sound, it
lists at least one part, every listed part file is absent, and no other rule of
H is broken. The manifest, with each part's digest, is still the record of what
the text was. A source file with some parts missing or changed is **damaged**.
Either way the text is not used.

**Restoring text.** Given the original, a converter may restore missing or
damaged text. It converts with the settings the manifest records:
whether the text was recognized, the original's type, and the converter version,
which chooses the rules (I). Page labels are in the
parts, not the manifest, so it tries each way it knows to set them: the page map
and page-number data a supplied ingest plan names for that original, the labels
proposed from the pages' own text, with and then without the numbers found by
their place on the page (CONTRACT-002 B), which an earlier Stemma did not use,
and no labels. It writes parts only when one
conversion gives every listed part with the digest the manifest records.
For a legacy manifest, it stages those parts, updates the manifest's paths and
measured lengths, and publishes `text.md` and the manifest together, removing
any replaced part files. A damaged part whose original cannot reproduce the
recorded digest needs the recorded copy from Git or the author's files.
If the digests do not match, it writes nothing and reports what differed.
Supplied or typed text, text a person corrected or
relabelled by hand, and text made by other converter versions may not be
reproducible this way; it then has to come from wherever the author keeps it.
No step uses a part's expected digest to shape a conversion. When the manifest
names `text.md`, restore follows Marked text: one file, written only when every
slice length and digest matches.

The same conversion and the same condition apply to bytes a recorded address
gave that are not the original, as when a page differs on each request. Parts
that all match are the recorded text; the bytes are still not the original and
are treated as nothing else.

### I. Conversion rules by format

| Original | Parts | Structure taken from | Identity taken from |
|---|---|---|---|
| Plain text | Pages at form feeds; otherwise sections at chapter lines | Blank lines (paragraphs); lines such as "CHAPTER IV" (headings) | A library header when present |
| Project Gutenberg plain text | Sections at chapter lines | As plain text; the text outside the `*** START OF` and `*** END OF` lines is `boilerplate` | The header: title, author, release and update dates, ebook number, language, credits |
| Markdown | Sections at level 1 and 2 headings | Markdown headings, paragraphs, quotations, lists, tables, and notes | The file's front matter when present |
| HTML and XHTML | Pages at source page markers, else sections at level 1 and 2 headings | Elements | `title` and `meta` elements |
| EPUB | Pages at page-break markers, else sections for each spine document and its level 1 and 2 headings | Elements; `epub:type` notes | The package document's Dublin Core metadata |
| DOCX | Sections at level 1 and 2 headings | Paragraph styles, tables, footnotes | The core properties |
| PDF | One page per PDF page, blank ones included | Text order, with the roles the rules below determine | The document information |

For PDF, a converter assigns `running-head` to a line among the first two or last
two of a page whose letters recur at that edge on at least three pages
(`repeated-line`); `folio` to an edge line that is exactly the page's label
(`printed-label`); `columns` `2` and left-then-right order only when no line
crosses a clear gutter and each side holds at least five lines. In a PDF not
marked as recognized text, it assigns `footnote` and `fnref` only when a small
raised marker that occurs once in the body and a smaller line at the foot of the
same page begin with the same marker, and `heading` only to a short line set at least 1.2 times
the body size. Rules version 3 adds code, tagged tables, and numbered notes
sections (below). Everything else stays `undetermined`.

**Download stamps.** A library or publisher may add to the copy it serves a
line saying who downloaded it, from which network address, and when. That line is
no part of the work and is data about a person. Every converter, and every
reading of text to be compared or transcribed, MUST remove it and MUST record
the removal in the part's `removed`, never the words removed. A stamp is
recognized only by a rule that matches its whole form, so that the work's own
words are not taken for one. Rules version 1:

| Rule | Form it matches |
|---|---|
| `annual_reviews` | "Downloaded from" an annualreviews.org address, then a reader or institution, "IP:" with a network address, and "On:" with a date and time |
| `jstor` | "This content downloaded from" a network address "on" a date and time with its zone, with the line about terms that may follow it |
| `taylor_francis` | "Downloaded by [" a name "] at" a time and a date |
| `wiley` | "Downloaded from" an onlinelibrary.wiley.com address "by" a name, "Wiley Online Library on" a date in brackets, and the terms sentence's opening |

The rules are applied to a PDF's text as it is read, before lines, page labels,
and structure are worked out, so that converting the original again gives the
same text. The original is unchanged, and its digest still ties the source file
to it. A stamp in a form no rule matches is not removed: the author or an agent
who sees one reports it before the source file is published.

In HTML and XHTML, a link of the class `footnote` to a place in the same
document points at a note and is never a note body, although a note body may
carry the same class. When it holds a superscript of that class, the form
DocBook's HTML stylesheets give, it is a note marker (`fnref`). Otherwise the
class alone does not make it one, and its text stays as it is unless another
rule reads it as a marker.

A superscript with the role `doc-noteref` that holds a link, the form kramdown
gives, is a note marker, and an element with the role `doc-endnote` is a note
body. A note body that prints no number of its own takes the label of the first
marker that links to its `id` in the same document.

**Repository files (FR-100).** An original whose tie names a repository file is
converted line for line whatever kind of file it is: no Markdown, HTML, or other
markup is read, nothing in it is run, and no download stamp is looked for. It is
UTF-8 text with no null character. The one section holds one `preformatted`
block, basis `boundary-mark`, with every line from the first to the last that
holds more than spaces and tabs; `first_line` records the number of the first,
and the conversion's note says how many lines the file has and which the text
holds. Blank lines before and after are not block content (E), so they are not
kept; every line kept has the file's number. A line ends at a line feed. A
byte-order mark at the start is left out; CRLF is written as LF, and other
control characters than tabs and form feeds, a lone carriage return included,
are written as spaces, which the note says. Where there is a lone carriage
return, the conversion's note also says how many there are and that they end no
line, and, where the file has no line feed, as a classic Mac file does not, that
the whole file is one line. The method is `born_text`. These
rules are the same under every rules version below, and converting such an
original again, to restore or compare it, applies them.

**Rules versions.** The manifest's `conversion.tools` records the version of
Stemma's converter, `stemma-convert`. Whatever changes the part files an
original gives is a new version. Converting an original again, to restore text
(H) or to compare with it, uses the rules for the version the manifest records,
and a comparison records the version whose rules it used. A comparison stays
current under a newer build while that build still has those rules. A converter
never changes an existing source file: an author gets newer rules for a source
only by converting its original again, which writes another source file.

| Recorded | Rules applied |
|---|---|
| `1`, `2` | Version 2. No code for version 1 is kept: version 2 differs from it only in the DocBook and kramdown note rules above, so version 1 text restores wherever those do not change it, and the part digests decide |
| `3` | Version 3. It differs from version 2 for HTML, XHTML, Markdown and PDF, as below; EPUB, whose documents are XHTML, keeps the version 2 rules. For PDF made by an unreleased build, see below |

A version this build does not know is converted with its newest rules, and the
part digests decide.

No release contains version 3 before the PDF rules below. Unreleased builds of
the main branch already recorded `3` for a PDF while applying the version 2 PDF
rules. A build with these rules converts such a PDF again under version 3, so
its text does not restore where the version 3 rules give other parts, as where
the file has code in a fixed-width font, a tagged table, or a numbered notes
section. The part digests decide, and a part that differs is not written. To get
text for such a source, convert its original again, which writes another source
file.

Tests pin the part digests that version 3 gives for invented PDF books. A change
that alters them is a new rules version.

**Code and tables (version 3).** In HTML and XHTML:

- A `pre` element is one `preformatted` block with every line, indent, tab and
  space of its text. A `br`, and an element a browser starts on a new line, end
  a line. This holds inside a list item, a quotation, and a link.
- A `table` is one `table` block. Its header rows are its first rows that are in
  `thead` or hold only `th` cells; a delimiter row follows them. A table with no
  such row has no delimiter row. Rows of a table inside a cell are not rows of
  the outer table.
- A table of one row, with no header cell and a `pre` in a cell, only lays code
  out, as where line numbers stand beside it: its cells are read one after
  another, and its `pre` elements are `preformatted` blocks.

In Markdown:

- Fenced code (three or more backticks or tildes) is one `preformatted` block
  holding the lines between the fences, without up to as many leading spaces as
  the opening fence has. A fence may be indented up to three spaces, or any
  number inside a list item or a note; it may be in a quotation. A fence never
  closed runs to the end. The language a fence names is not kept.
- Indented code (four spaces or a tab) after a blank line, a heading or a code
  block, and not after a list item or a note, is a `preformatted` block without
  that indent. After a list item or a note, indented text is read as its text.
- Nothing inside code is read as a comment, emphasis, a link, an image or a
  note marker, and a code span's text is kept as written, without its marks.
- A pipe table's heading row is the line before its delimiter row, with or
  without pipes at the edges of the rows.

**Code and tables in PDF (version 3).** A PDF page holds characters at places,
not lines of code or cells. Neither rule applies to text marked as recognized.

- **Fixed width.** A font is fixed width where the pinned library, from the
  widths the file states or its descriptor, calls it monospace. A line can be
  code only where every piece of it that shows is set upright, left to right,
  in such a font, and has no other role and no note marker. Where more than half
  of the file's characters are in such fonts, the font tells nothing and no code
  is marked.
- **A block** is at least two such lines, one after another in reading order, in
  one column and one size, each lower than the one before. A character's width,
  the same for the block, is between 0.4 and 0.75 of the size, so that
  full-width East Asian faces do not count. Every piece's width is within 0.15
  of a character of its number of characters, and its place within 0.15 of a
  whole number of characters from the block's leftmost character, after the
  pieces before it. The line spacing is the smallest gap between baselines and
  is 0.9 to 1.5 of the size; a wider smallest gap cannot show whether blank
  lines stand between. A gap within 0.12 of a spacing of 1 to 4 spacings gives
  that many line ends, so that blank lines are kept; any other gap ends the
  block. The block holds at least one letter.
- It becomes one `preformatted` block of basis `fixed-pitch`, each piece at its
  place, with spaces before it. The common indent cannot be known: indents are
  counted from the block's leftmost character. A tab cannot be told from spaces,
  a block that crosses a page is two, and a line the page wraps is two lines.
  Lines that break a rule keep their text as before, and the notes say on which
  pages and why. A line in any other font stays ordinary text, also inside a
  listing. Code in a font that is not fixed width is not recognized.
- **Tables** are made only where the file's structure tree states a `Table` with
  rows (`TR`) and cells (`TD`, `TH`). Nothing is worked out from where text
  stands. Each cell's text is the page text its marked content names. The table
  replaces a run of whole lines only where the cells' characters are exactly
  those of the run, none left over, and the lines have no note marker or note;
  otherwise it stays text. It becomes one `table` block of basis
  `structure-tree`, header rows as in HTML, rows with no text on the page left
  out. A table inside a table stays text. A table that crosses a page is one on
  each page. The conversion trusts the tags: a file that tags a layout as a table
  gives a table.
- Where three lines in a row that stay text have gaps wider than 4% of the page
  between pieces, the notes name the page, since a table or text set side by side
  may be there. Not every table shows this.

**Endnotes in PDF (version 3).** In a PDF not marked as recognized, a note of a
**numbered notes section** is a `footnote` block of basis `notes-section`, in
the notes stream, with its printed number as label. A section and its paired
markers are those of CONTRACT-003 I, "Endnotes", as that rule stood when version
3 was made, found over the whole file with its removed lines and reading order
and this file's folio lines left out. The converter has its own copy of that
code, so a later change to the manuscript reader does not change source text.
A section is headed by a `Notes` or `Endnotes` line, or at
the end of the file with raised numbers, numbered from 1 without a gap, with at
least one raised number before it that pairs. A paired number is an `fnref`. A
note that carries over a page is `continued="yes"` there. The heading line is a
`heading` of basis `notes-section`. A section's marker may stand on another
page than its note. Where numbering restarts, each section pairs with the text
before it. A section is not read where that contract does not read it, as where
a chapter subheading or an unremoved running head leaves later groups without
their own heading: those notes stay in the main stream. The notes of the
conversion say how many notes were marked, which headed runs were not read and
why, and that any other endnotes stay in the main text, where they can be quoted
and are not marked as notes (PRD FR-96). A change to the notes-section rule that
changes a source's text is a new rules version.

What version 3 cannot keep of HTML and Markdown is said in the conversion's notes, which the command
prints and the manifest's `conversion.note` records: control characters, images
inside preformatted text, preformatted text inside a heading, caption, note or
table cell, line breaks within a cell, a table inside a cell, cells that span
rows or columns, header cells below the header rows, a row holding only dashes
or colons (which reads as layout), a one-row table read as its cells, a fence
never closed, indented text read as a list item's or note's text, and
preformatted text or tables written as HTML in Markdown.

**Headings' anchors (version 3).** In HTML and XHTML a heading block carries
`anchor` where the page's markup gives the heading one. The first of these
applies: the heading's own `id`; the `id`, or the `name` of an `a`, of an element
inside it; the target of a link inside it to a place in the same page, where the
link's text is empty or only `#`, `¶`, `§` or a link sign and the target is such
a wrapper around the heading as the last case allows, or the element directly
before the heading or before such a wrapper; then, going outwards
from the heading, an empty `a` with a name or `id` directly before it or before
an element around it, or the `id` of a `div`, `section`, `article`, `hgroup` or
`header` around it, as long as no text stands in that element before the heading.
A name counts only on the first element of the page that has it, since that is
the one a link opens; a name with white space or more than 200 characters does
not count. A tab panel (a `div` or `section`) whose first content is the heading gives the heading its
`id` by that last rule, so that tabs which repeat a heading give each copy its
own anchor; one with text before the heading, or with no heading, gives none, and
carrying such an `id` would change part files, which needs a new rules version.
No anchor is made from a heading's words. Markdown headings carry
none: the file states no address for them, and what a site that shows the file
makes is not the original's. An anchor is outside the text streams (G), so it
changes no passage's text digest. Passages are located by section from these
parts as CONTRACT-001 G says.

**A web page's own content (version 3).** HTML and XHTML pages, EPUB excluded,
tell their own content from the rest of the site by what the markup states.
Class names and IDs never count.

- **Site furniture** is every `nav` and `aside`; every `header` and `footer`
  that is not inside an `article`, `aside`, `main`, `nav` or `section`; and
  every element with the role `navigation`, `banner`, `complementary` or
  `contentinfo`; each with all it holds.
- **The content element** is the page's one `main` element; with no `main`, its
  one `article` that is not inside another, if that article stands for the page.
  A `main` or `article` that is furniture or inside it does not count, and
  neither does one that holds no text of its own. Where there is a content
  element, everything outside it is site furniture too.
- **A lone `article` stands for the page** only where both hold: it has more than
  half of the page's characters outside furniture, white space not counted; and
  no `h1` to `h6` or `p` element that holds such text comes before it outside it.
  An `article` is any self-contained piece, so a teaser or a reader's comment
  may be a page's only one. A lone `main` has no such condition: HTML defines it
  as the page's dominant content, so the markup itself says where that is. A
  condition on amounts of text would also let a longer list of related posts
  outside it change the places and passages of the content. For a page with a
  lone `article` and no `main` that can happen: a change to the rest of the site
  that makes either condition fail leaves the page undetermined.
- A note body that a note marker in the content links to is a footnote wherever
  it stands.
- Furniture is kept as `boilerplate` blocks of basis `site-furniture`, a line for
  each line a browser would start, in the order met; furniture inside another
  block follows that block. Its images are not described, and scripts, forms and
  the other elements no conversion reads stay unread.
- Furniture never starts a section, a chapter or a page, and its page markers
  are not read. Furniture before the first content stays in the first part. It
  counts as no paragraph, so a paragraph number counts the content only.
- Where there is no content element, only what the first rule marks is
  furniture. The rest stays source text, and every part lists `site-furniture`
  as undetermined.
- Where no text would remain that is not furniture, nothing is marked and the
  parts are undetermined in the same way.

The conversion's notes say which of these applied. The rules cannot see a list
of related posts, a banner or a menu that the markup does not mark and that
stands inside the content element, or anywhere in a page without one. A page
that marks its own title or text as furniture loses it from what quotations
match; the text is still in the source file. So does a page whose `main` is not
around its content. A lone `article` that holds most of the text can still be
other than the page's own, where the page's text is in no heading or paragraph
before it, such as text set straight in `div` elements.

For markup, elements with roles that carry no stated meaning stay as paragraphs.
Images become `figure` blocks holding their alternative text, or a statement
that none is given. Scripts, styles, and external references are never run or
fetched.

An image-only or paper original has no built-in converter: its text enters as a
text made by a recognition tool the user runs (`ocr`, naming the tool) or typed
by a person (`manual`), as a transcription input (K).

### J. Determinism and round trip

- Reading a source file and writing it again gives the same bytes when it is in
  canonical form. `fmt` rewrites only layout: front matter form, line endings,
  and blank lines at block and file edges. It never changes a stream.
- A converter given the same original bytes, options, and tool versions MUST
  produce the same part files byte for byte. Part files hold no time, record ID,
  or machine detail. A rules version (I) is one of those options: a later build
  that still has the rules MUST produce what the earlier build produced.

### K. Transcription input

Text that a recognition tool made or a person typed is supplied to a converter
either as plain text with a form feed after each page, whose blocks stay
`undetermined`, or as one file in which each page starts with a line
`<!-- stemma:page index="0" label="88" basis="page_image" -->` and continues
with blocks and inline annotations. `label_status="none"` or `"unreadable"` with
a `basis` records those states; with neither, the page is `undetermined`.

## Precedence and Compatibility

- The UMF schema governs declared fields; this contract governs the format and
  the rules the schema cannot express; CONTRACT-001 governs record behaviour.
- `schema` carries the record major version. A reader MUST NOT rewrite a newer
  one.
- An unknown annotation, role, or attribute is reported, and the source file is
  not used until it is corrected.

## Error Semantics

| Condition | Outcome | Retry | Recovery Expectation |
|---|---|---|---|
| Front matter unreadable | `record_unreadable`; the source file is not used | no | Repair the file or restore it from git |
| A field or rule of B to D broken | `record_invalid` with the field | no | Correct the field |
| Unknown or unclosed annotation, raw `<`, text outside a block, a correction not by a person | `record_invalid` naming the file and line | no | Correct the markup |
| Some parts missing, or a part unlisted, edited without sealing, or out of sequence | `source.pages` fails; dependants cannot be checked | yes | Restore the file from git, or review the edit and run `source seal` |
| Every listed part absent, the manifest sound (text not held, H) | `source.pages` cannot check (`not_held`), once for the source file; dependants cannot be checked | yes | Fetch and convert it again with `ingest --fetch`, or give the original with `ingest --originals` |
| A binary or other stray file in `sources/` | `record_misplaced` | no | Move it out of the repository |
| A binary file elsewhere in the repository | `project.binary` fails (CONTRACT-002 C) | no | Keep it outside the repository; convert it if it is to be read or cited |

## Examples

All text is invented.

```text
---
{
  "columns": "undetermined",
  "index": 3,
  "label": "2",
  "label_basis": "printed_sequence",
  "label_status": "labelled",
  "level": "unassessed",
  "method": "text_layer",
  "undetermined": [
    "paragraphs"
  ]
}
---

<!-- stemma:block role="running-head" basis="repeated-line" -->
THE HARBOUR 2

<!-- stemma:block role="undetermined" -->
Some fields were aban-
doned by their holders.<!--stemma:fnref label="1"-->1<!--/stemma:fnref-->

<!-- stemma:block role="footnote" label="1" basis="font-size" -->
1 An invented note.
```

The main stream is the two lines of the middle block without the marker. The
note is in the notes stream, and the running head in the furniture stream.

## Non-Normative Notes

- HTML comments keep annotations out of rendered views while keeping each one
  next to the words it describes.
- Markdown headings and lists in a part body are not interpreted, so a line from
  a source that starts with `#` stays ordinary text.
- A copy of a project without some source files' parts is an ordinary state, not
  damage; what rests on them cannot be checked in that copy.
- A repository that holds source files shows their full text to anyone who can
  read it, so publishing the repository publishes them.

## Proof Status

| Element | Evidence | Not shown |
|---|---|---|
| Format, round trip, escaping, streams | Tests over synthetic sources on one macOS system | Right-to-left and complex scripts; very large works; other systems |
| Converters | Tests over synthetic PDF, DOCX, HTML, EPUB, Markdown, and Gutenberg-style text; the worked example converts real PDFs on one system | Real Gutenberg, EPUB, and DOCX files from the range of tools |
| Headings' anchors and places by section | Tests over an invented specification page and Markdown file | Real documentation sites and specifications, whose markup may state anchors or section numbers in other ways; DOCX, EPUB and plain text are not located by section |
| Rules versions, code and tables, site furniture | Tests over invented pages: pinned version 2 output, restores under each recorded version, version 3 code and tables, and two renderings of a page whose site changed | Real pages and Markdown files from the range of tools; a passage taken as lines or rows by name |
| PDF code, tagged tables and endnotes | Tests over invented PDFs: pinned version 2 part digests, restores under each recorded version, code on a grid, each refusal, tagged tables, a headed notes section and a broken one | PDF files any real program saved, tagged or not, and their fonts; code in a font that is not fixed width; tables with no tags; books whose notes are grouped by chapter |
| Download stamps | Tests over invented stamps in each of the four forms; one real `annual_reviews` stamp | The other three forms in real files; any other form, which is left in place |
| Determinism | Repeat conversions compared byte for byte on one system | Across systems and runtime versions |

## Schema Basis

`SourceText`, `SourcePage`, and their value types are part of the UMF document in
`ddx.schemas` (UMF core 0.10.0 with `umf.ddd` 0.1.0). The block and annotation
grammar is local to this contract: UMF describes record structure, not marked-up
text. W3C Web Annotation and TEI (a text-encoding standard for the humanities)
were considered for vocabulary; their markup is too heavy for files a person
reads and corrects, and no claim of compatibility is made.
