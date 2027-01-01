---
ddx:
  id: CONTRACT-001
  type: contract
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
    - stemma.adr-003
    - stemma.adr-010
    - stemma.adr-013
    - stemma.architecture
  schemas:
    - id: stemma.record
      version: "0"
      title: Stemma records
      path: docs/stemma/02-design/contracts/schemas/stemma-record.umf.json
      schemaFormat: umf
---

# Contract: Stemma record format

**Contract ID**: CONTRACT-001
**Type**: schema
**Version**: 0 (provisional; see Proof Status)
**Related**: ADR-002, ADR-003, ADR-010, CONTRACT-007, FR-6 to FR-14, FR-20 to FR-23, FR-32, FR-54, FR-62, FR-67, FR-68, FR-72, FR-73, FR-88 to FR-90, FR-98

## Purpose

Defines the files that make up a project's evidence graph: record layout,
identifiers, canonical form, digests, links, preserved legacy values, and
restricted coordinates. Source files, whose manifests are records, are defined
in CONTRACT-007. Any tool that reads or writes a Stemma project
implements this contract.

## Scope and Boundaries

- In scope: catalog segments, project settings, the standing-rules file, the
  restricted store, and the rules the schema cannot express.
- Out of scope: check outcomes (CONTRACT-002), legacy formats (CONTRACT-003),
  graph export (CONTRACT-005), and manuscript markup (CONTRACT-006). The shapes
  for plans, composition, voice, governance, audit, and images (G) are minimal
  and provisional; the design of each feature may extend them.
- Owning module: `packages/records` (see the Architecture).

## Normative Surface

### A. Schema authority

`schemas/stemma-record.umf.json` is the authority for record kinds, fields,
field types, cardinality, enumerated values, nested value types, and the allowed
target kinds of each reference. It is a UMF (Unified Modeling Fabric, the
DocumentDrivenDX schema format) core `0.10.0` document using the `umf.ddd`
`0.1.0` domain-modelling extension.

- A record kind is an `entity` element; a nested object is a `value` element.
- Each reference field, nested ones included, has a core relationship named
  `<kind>.<field path>` that lists every allowed target kind.
- This contract adds the rules below. The schema cannot express them.
- A conforming writer MUST enforce the schema and these rules. UMF validation
  alone MUST NOT be treated as enough.

### B. Project layout

| Path | Content | In git |
|---|---|---|
| `stemma.json` | One `Project` object, schema `stemma.project/0` | yes |
| `rules.md` | Standing rules (J) | yes |
| `catalog/seg-<64 hex>.jsonl` | Immutable record lines, named by the SHA-256 of the file bytes (Catalog) | yes |
| `manuscript/` | Stemma's own copy of the manuscript, one marked-up Markdown file per chapter (CONTRACT-006) | yes |
| `sources/<name>/` | A manifest and one `text.md`, or part files until that source is migrated (CONTRACT-007) | yes |
| `research/` | Research notes: Markdown that is not a record (L) | yes |
| `.gitattributes` | `eol=lf` for the paths in this table, and for `research/**/*.md` | yes |
| `.stemma/` | Derived index, reports, and the originals cache `originals/<sha256>` | no |
| `build/` | Build outputs and graph exports (CONTRACT-005) | no, except as CONTRACT-005 allows |

Binaries and paper originals are not part of a project. Text captured from them
is in source files, tied to each original by hash and size or by description
(CONTRACT-007 C). This covers every binary file, the author's own drafts and
material brought in from elsewhere included: it stays where the author holds it,
and what is read or cited is converted to source files. `init` adds ignore
entries, in any letter case, for the document, ebook, slide, spreadsheet, and
archive formats `pdf`, `doc`, `docx`, `odt`, `rtf`, `pages`, `epub`, `mobi`,
`ppt`, `pptx`, `key`, `xls`, `xlsx`, `numbers`, and `zip`. `project.binary`
(CONTRACT-002 C) reports a binary file that git tracks or would add. A book's
image files are the author's, kept in the project folder and named by their
image records (G, "Image records"); `project.binary` reports one git holds, as
any binary.

Takeover and later fixes write only to `manuscript/` and records. Original
files are never changed.

Files under a document root (G, "Documents outside the manuscript") may lie
outside the project folder. They are not part of the project: Stemma reads
them and never writes one.

Path fields that Stemma defines MUST be project-relative with `/` separators. A
record MUST NOT contain an absolute local path. Titles and names MUST NOT form
file names; a source directory's name is taken from the citation key only when
that is a safe name (CONTRACT-007 A).

A preserved legacy value, such as a BibLaTeX `file` field, can hold a local
path. It is kept exactly as imported, and the import reports each such value so
that the author can decide whether to keep it.

### C. Record kinds and identifiers

A record ID is `<prefix><token>`, where the token matches `[0-9a-z]{8,40}`.
Tools SHOULD generate 20 random lowercase Crockford base32 characters. An ID is
assigned once, is never reused, and carries no meaning. The id is not a file name.

| Kind | Prefix | Directory | Holds |
|---|---|---|---|
| `source` | `src-` | `sources` | The one official bibliography record per source: fields, rights, intake, admission |
| `agent` | `agt-` | `agents` | Person or organization |
| `source_text` | `txt-` | `sources/<name>/source.md` | One conversion of an original: identity, ties to the original, converter, and part digests (CONTRACT-007) |
| `upstream` | `ups-` | `upstreams` | One fetched or supplied original: address, retrieval time, hash, other locations of it, identifiers, lookups to make |
| `text_review` | `rvw-` | `text-reviews` | One review of source text by a person, or a model's flag |
| `comparison_run` | `run-` | `comparison-runs` | One comparison; `pages` lists only parts that differ |
| `passage` | `psg-` | `passages` | Selected text at a passage address, with typed locator |
| `note` | `nte-` | `notes` | Extract, paraphrase, or comment |
| `claim` | `clm-` | `claims` | Claim, thesis, rival reading, or objection |
| `attestation` | `att-` | `attestations` | Claim-to-evidence link with stance |
| `inference` | `inf-` | `inferences` | Argument relation among claims |
| `construct` | `con-` | `constructs` | Construct register entry |
| `method` | `mth-` | `methods` | Research methodology statement |
| `chapter` | `chp-` | `chapters` | Chapter identity and order |
| `citation` | `cit-` | `citations` | A citation occurrence captured by takeover |
| `intake_item` | `itm-` | `intake-items` | Something intake could not settle or read |
| `round_choice` | `chc-` | `round-choices` | The author's choice on a failing or ambiguous reference, with its recheck |
| `review_comment` | `rvc-` | `review-comments` | A reviewer's comment on a claim, imported by the author |
| `place` | `plc-` | `places` | Place identity |
| `place_name` | `pnm-` | `place-names` | Sourced name of a place |
| `place_location` | `loc-` | `place-locations` | Sourced location assertion |
| `place_assertion` | `pas-` | `place-assertions` | Sourced relation between a place and a place, passage, or claim |
| `search` | `sch-` | `searches` | Research search and its coverage |
| `decision` | `dec-` | `decisions` | The author's admission decision on a source |
| `support_record` | `sup-` | `support-records` | Saved claim-support verdict |
| `annotation` | `ann-` | `annotations` | A note that explains or dismisses one finding |
| `resolution` | `res-` | `resolutions` | Saved catalogue or identifier response |
| `import_batch` | `imp-` | `imports` | One legacy import |
| `plan` | `pln-` | `plans` | Outline or chapter specification |
| `checkpoint_input` | `ckp-` | `checkpoint-inputs` | The author's answer at a checkpoint |
| `authorship_mark` | `aum-` | `authorship-marks` | Who drafted an exact passage |
| `ai_activity` | `act-` | `ai-activities` | One recorded piece of AI work |
| `voice_profile` | `vop-` | `voice-profiles` | The project's extension of a built-in profile |
| `voice_example` | `vex-` | `voice-examples` | An accepted example of the author's writing |
| `governing_record` | `gvr-` | `governing-records` | Changelog, errata, decision log, or register |
| `governing_entry` | `gve-` | `governing-entries` | One entry in a governing record |
| `ai_role` | `rol-` | `ai-roles` | An AI role, as guidance |
| `audit_finding` | `aud-` | `audit-findings` | One finding of a chapter audit |
| `review_baseline` | `rbl-` | `review-baselines` | Input digests that a re-review list compares with |
| `image` | `img-` | `images` | Credit, rights, and permission of an image |
| `conversion` | `cnv-` | `conversions` | A recorded TIFF or EPS conversion |

The Directory column is the kind name. It is not a path. A `source_text` record
is the front matter of its manifest (CONTRACT-007). Every other record is a
line in `catalog/`.

### Catalog

A segment is `catalog/seg-<64 lowercase hex>.jsonl`, named by the SHA-256 of
its bytes. It is immutable and holds one or more lines. Each line is UTF-8
without a BOM, with one LF. Its exact keys are `op` (`put`), `id`, `body`,
`digest`, and optional `prev` and `after_revert`. The body is a valid record of the kind its ID
names, and `body.id` equals `id`. Use D's JSON rules recursively, with no
formatting whitespace. `digest` is lowercase hex SHA-256 of the same object
without `digest` and without the LF. Bad names, bytes, or lines make the
catalog incomplete. Different bytes at an existing hash are a write error.

`prev` is omitted on a root. Otherwise it is a nonempty array of unique
64-digit lowercase hex digests, sorted by code point. Each names an existing line
of the same id. A missing digest, a digest of another id, or a cycle makes the
catalog incomplete. A writer refuses a `put` that omits `prev` when that id
already has a line. Continuing a head, including a retired one, names that head.
`after_revert` is a sorted, unique list of 64-digit lowercase hex digests
the author explicitly acknowledged for that ID (CONTRACT-002 B3). Omit an
empty list. The acknowledged lines need not be present.

Which line is current depends only on these links. File names, line order, and
clocks do not count. A digest is superseded when a same-id line lists it in
`prev`. The heads are the digests that are not superseded.

One head is current, even when `body.retired` is set. Two or more heads are a
clash. Neither wins. Byte-identical lines are one operation.

A resolution is a new `put` whose `prev` lists every open head of that id. A
`prev` that lists only some leaves the others open. Two roots of one id with
different bodies are a clash. `record.clash` names each head (CONTRACT-002).

Retirement is a `put` of the full body. The body keeps its citation key and
`replaced_by`, and `retired` is set. There is no bodyless delete. The retired
line stays loadable and linkable. `replaced_by` names a record of the same kind.
Every record has `schema` (`stemma.record/0`), `id`, `kind`, and `created`.

Check the selected Git commit's own catalog tree, even when it has no catalog
paths. Compare each reachable commit with every parent, including side
branches. Every exact line in a removed or replaced parent segment must be in
the **selected** tree unless an authorized revert still accounts for its
absence. A later repair therefore clears the finding. Derive the evidence
from Git. A shallow boundary or unavailable parent blob makes the history
check unverifiable.

Recognize Git's default revert text `This reverts commit <oid>.` or, for a
merge, `This reverts commit <oid>, reversing changes made to <parent-oid>.`
(which Git wraps across lines). Both IDs must be full Git object IDs. The
named mainline must be a parent of the reverted commit. Ignore revert messages
on commits that change no catalog segment. If the named commit is unreachable
from the revert commit itself, the message excuses no lines. Continue checking
the history and report any loss. Recover a lost segment from Git and commit the
repair. In a damaged historical segment, compare the complete lines it still
holds, including a complete final row that has lost its LF.
A **reverted line** is a line the reverted commit introduced relative to the chosen parent. It counts even if the revert did not remove it, as when compaction had copied it into another file, or if the revert left broken links. A revert excuses a line's absence only if the revert itself removed the line and left valid links, and no descendant of it in the selected history contains the line.

When a revert removes a whole conversion and restores the old files holding those
same record bodies, the lines that carried those records into the catalog do not
count as reverted. Their absence is excused under the same rule until a descendant
restores them. Saves made alongside the conversion still count as reverted.
A new conversion retains those earlier conversion lines for records that are still
present. An unchanged record reuses its earlier head, and a changed record
continues it, so branches based on the earlier conversion keep their links.

For each reverted line in the selected tree, walk back through `prev` from every current head of that ID, starting with the head itself. Do not go past a save that names the line in `after_revert`. If the walk reaches the line, report it.

Check the checkout separately against HEAD and that worktree's recorded pending
saves. Pending data cannot satisfy the history check. Report missing, altered,
or unexplained paths, and a pending replacement whose inputs left HEAD while
its output is still uncommitted. A shallow checkout can check the selected
tree against its files. Without Git, validate the available files and links and
report completeness as unverifiable. A tree with no catalog may have legacy
records; catalog and legacy record files together are `layout_both`.
The checks distinguish loss, missing evidence and clashes. Affected citations
stay unchecked in builds (CONTRACT-002).

A save writes only its own lines to new segments. It never compacts. Each
segment is at most 48 MiB (50,331,648 bytes) including LFs. Split before the cap
and refuse an oversized line (`line_too_large`). Validate all splits before
publishing.

Compaction is an explicit operation when the catalog matches HEAD, with no
staged catalog changes or unfinished merge. It commits only its catalog
changes. Take the lowest size range `[2^k, 2^(k+1))` bytes
with eight files, for `k = 0…21`. Take its first eight paths in order and
concatenate their lines in that order, keeping the first copy of each distinct
line. Verify that every input line survives. Retain the output path if it
already exists, including when it is an input, and remove the other inputs.
Repeat until no range qualifies. Files at or above 4 MiB stay as they are.
After compaction there are at most 154 small files plus
`floor(catalog bytes / 4 MiB)` large files. Saves add their own segments until
the next compaction. A raw merge can hold the union of the parents' paths.

A source's `citation_key` matches `[A-Za-z0-9_]([A-Za-z0-9_:.-]{0,126}[A-Za-z0-9_])?`.
Keys and `key_aliases` MUST be unique across all sources, retired ones
included, compared without ASCII case. The one exception: what replaces a
retired source, named by its `replaced_by` directly or through further retired
sources, MAY hold that source's keys, as its `citation_key` or as aliases, so
that a source's record can be corrected by replacing it under the same key.
Renaming a key moves the old one to `key_aliases`. A manuscript key resolves to the one
non-retired source that holds it as `citation_key` or alias; none or several is
an unknown key. Records link by ID; manuscript citations use keys.

### D. Canonical form

A record, and `stemma.json`, MUST be written as:

1. UTF-8 without a byte-order mark, LF line endings, one final newline.
2. JSON with two-space indentation; object keys sorted by Unicode code point;
   empty arrays and objects written `[]` and `{}`.
3. String escaping as ECMAScript `JSON.stringify` produces it. A lone surrogate
   is invalid.
4. Numbers only as integers within plus or minus 2^53 minus 1. Decimals and
   coordinates are strings; a measurement is an integer in the unit its field
   names (`uncertainty_m`, `print_threshold_ppi`) or a string.
5. No `null`. An unset field is absent.
6. No duplicate keys. A reader MUST reject them.

Writers MUST NOT apply Unicode normalization to any stored string. CR and CRLF
inside a string become LF, except in `LegacyField.value`,
`LegacyBlock.text`, and `LegacyEntry.entry_text`, which keep their exact code
points. Normalization for comparison or search happens in derived keys under a
versioned profile and never changes a record.

Array order is significant. A writer MUST preserve it.

### E. Digests

All digests are lowercase hexadecimal SHA-256.

| Digest | Input |
|---|---|
| Record digest | The canonical form (D) of the parsed record, so working-tree line endings do not affect it. A file that cannot be parsed has no canonical form; the corpus digest uses its raw bytes |
| Original digest | Raw bytes of an original file |
| Part digest and text digest | CONTRACT-007 H |
| `content_sha256` (review) | Canonical form of the record without `review`, `created`, `changed`, `legacy`, and `x` |
| `claim_sha256`, `claim_text` | UTF-8 bytes of the claim's `text` |
| `response_sha256` | UTF-8 bytes of a resolution's saved `response` |
| `passage_sha256`, `passage_text` | UTF-8 bytes of the passage's `quote.exact` |
| Sentence `sha256` | UTF-8 bytes of the sentence after each run of Unicode `White_Space` becomes one U+0020 and ends are trimmed; `text` stores that form |
| `SourceBinding.record_sha256` | Canonical form of an object holding the source's `type`, `subtype`, `title`, `contributions`, `issued`, `dates`, `bib`, `identifiers`, `relations`, `extents`, and `locator_label`, each if present |
| `SourceBinding.text_sha256` | For each non-retired source file of the source, the digest of the canonical form of its list of part text digests; sorted |
| `ItemBinding.content_sha256` | For a source: canonical form of its current `SourceBinding`. For another record: its `content_sha256` as defined above |
| Corpus digest | Lines of `<path><TAB><digest>` and LF, sorted by path. Each `catalog/` file by its bytes. `stemma.json`, plus legacy record files only when `catalog/` is absent, by record digest. Each `sources/` file and `rules.md` by LF text bytes |

The corpus digest is the physical input identity. A compaction that replaces
files changes it even when the heads do not. The logical graph identity is
those heads and does not include segment paths. A missing restricted store
stays the export exception in CONTRACT-005. It is not an incomplete catalog.

### F. Links

A link is stored in exactly one place; reverse links are derived.

| Form | When | Rules |
|---|---|---|
| Reference field | The link has no data of its own | Holds a record ID of an allowed kind |
| Owned link entry | The link has data, and no state, check, or annotation of its own (`contributions`, source `relations`, construct `relations`) | Lives in the owning record; carries `lid` matching `[0-9a-z]{1,32}`, unique in that record, stable and never reused |
| Link record | The link has its own review state, evidence, or annotation, or two links between one pair must both survive (`attestation`, `inference`, `place_assertion`, `place_location`) | A record with its own ID |

- A reference MUST resolve to an existing record of an allowed kind. A reference
  to a retired record stays valid and is reported (CONTRACT-002).
- A claim links to notes only through attestations. A claim with no
  non-retired attestation that reaches a note is incomplete (FR-21).
- Evidence for and against a claim is an attestation: stance `supports`,
  `partly_supports`, `contradicts`, `qualifies`, or `context`.
- A claim-to-claim relation is an `inference`: premises `supports`, `attacks`,
  or `undercuts` its conclusion. `undercuts` MUST conclude on an inference. The
  others MUST conclude on a claim. Several premises in one inference are linked
  support. A premise is a claim, or an attestation when the argument rests on
  that evidence link itself. The thesis is a claim with role `thesis`; rival
  readings and objections are claims with those roles.

### G. Rules by area

**Sources.** `admission` records the author's decision on a source:
`candidate` until the author records one, then `admitted` or `rejected`. It
holds the decision as given: no check result, missing text, or missing `rights`
withholds it. Each decision is also saved as a `decision` record, which keeps
the history; `admission` is the current value, and the latest `decision` by
`decided.at` sets it. A decision names a person in `decided.by`: a model's or
software's is `record_invalid` (`decision_not_by_person`). `record.valid`
reports a source whose `admission` differs from the outcome of its latest
decision (`admission_disagrees`; of decisions at one time, agreeing with any is
enough), and the source still takes part in everything made from records. A
source with no decision record keeps what it says. A source's citations can be checked once it has a
non-retired source file with text, whatever its admission (FR-9). A cited
source that is not `admitted` is counted with the unreviewed items in reports.
`intake` says how far intake got: `raw` (found text only), `parsed`, `resolved`
(matched by a saved lookup), or `confirmed` (details confirmed by a person).
`rights` is optional metadata the author states; no field gates model use,
checks, or outputs. `rights.license_source` says where the statement in
`rights.license` was read, such as an address or a page of the original, in the
words of whoever recorded it; Stemma does not read that place or compare the
statement with it. `bib[].name` and `dates[].variable` use CSL (Citation Style
Language) 1.0.2 variable names and MUST be unique in their list. Names are in
`contributions`, in order. `type` is a CSL item type. A `bib[].name` is a CSL
standard or number variable, an identifier variable (`DOI`, `ISBN`, `ISSN`,
`PMID`, `PMCID`), `page-first`, or `title`; a `dates[].variable` is a CSL date
variable. `source.locator_label`, `extents[].label`, and every `locator.label`
are CSL locator terms. `record.valid` reports each name that is not
(`csl_term`). Such a record is not `record_invalid`: it still takes part in the
graph, the checks, and review. A type is not reported when it is the native type
that a library import kept as given because CSL has no counterpart (the source's
`legacy` holds it; SD-003). The names are listed in
`packages/records/src/csl-terms.ts`; no citation style or processor is asked.

**Source files and upstream records.** A `source_text` is defined by
CONTRACT-007; its parts are never records of their own. An `upstream` record
states where one original came from: `url` when it was fetched (absent for a
file the author supplied), `retrieved_at` and `retrieved_by`, its `sha256`,
`size`, and `media_type`, its `identifiers`, the auxiliary files retrieved with
it (`page_numbers` data, which conversion may compare with, and a library's
`alternative_text`, which is recorded and not converted), and the `lookups` to
make for its source. Where a
source has upstream records, each of its source files' originals MUST match one
of them by hash (checked by `source.original`).

**Locations of an original (FR-98).** One upstream is one original, identified
by its `sha256` and `size`. `url` stays the address those bytes were retrieved
from. `locations` is optional: an ordered list of other places the author names
for the same original, such as the publisher's live address, a web archive's
snapshot, another archival copy, or a private copy the author keeps. A location
is a reference only: no copy is kept in the repository. A record without
`locations` means what it did before this field. A version of Stemma older than
the field reports it as an unknown field. Each entry (`UpstreamLocation`) holds:

| Field | Holds |
|---|---|
| `kind` | `publisher` (the publisher's or another live address), `web_archive` (a web archive's snapshot), `archive` (another archival copy at an address), or `private` (a copy the author keeps) |
| `url` | An `http` or `https` address, with no user name or password in it. Present for every kind but `private`, and absent for `private` |
| `label` | For `private` only: a name the author chooses, 1 to 80 letters, digits, spaces, and `. _ ' ( ) -`, starting with a letter or digit. It cannot hold a path separator or a colon, so it cannot be a path or an address |
| `added` | A stamp: when the location was recorded and by whom |
| `compared` | Optional. `at` and `sha256`: when bytes from this location were last compared, and their digest. They are the original exactly when `sha256` equals the upstream's. Absent means never compared: the location is only a reference |
| `note` | Free text |

No two entries have the same `url`, or the same `label`. A breach of these rules
is `record_invalid` (`bad_location`). A private copy's path is never recorded:
it is found by the original's digest in `.stemma/originals/` or in the files and
folders given when a command runs (CONTRACT-002 B). An address can hold an
access token in its query that no rule here recognizes, so a copy behind such an
address is recorded as `private`, by label. `compared` is a record of what one
request or one file gave at that time, not a promise about what the location
gives now: wherever bytes are used, their digest is matched again.

A web archive's ordinary page for a snapshot generally adds its own markup to an
HTML page, so its bytes are not the original's. The Internet Archive documents a
form that gives a capture as stored, with `id_` after the timestamp
(`https://web.archive.org/web/<timestamp>id_/<address>`). Observed on
2026-11-27: for two PDFs and two HTML pages that form gave bytes equal to the
recorded originals; for others it gave a different capture of the page. Stemma
rewrites no address; the author records the one to use, and the comparison says
what it gave.

**Versions (FR-99).** An `upstream` and a `source_text`'s `original` MAY hold
`version`, which version of a changing source was read, and `version_basis`,
how that was learned. A writer that records a version MUST record its basis. A
record made before the field has a version and no basis, which readers report
as "how it was learned is not recorded"; no basis is added to it later. A
version is stated, or read by one of these rules, and is never guessed:

| `version_basis` | Version recorded, and the rule |
|---|---|
| `author` | What the author gives with `--source-version` |
| `plan` | The `version` of a capture plan's entry |
| `postgresql_docs_address` | `<n>` of `postgresql.org/docs/<n>/…` (with or without `www.`), where `<n>` is a release number: 10 to 99, or one of the form 9.6. `current` and `devel` give nothing |
| `arxiv_address` | `v<n>` of an arXiv identifier that ends in it, in an `abs`, `pdf`, `html`, `src`, `e-print` or `format` address on `arxiv.org` or `export.arxiv.org`. An identifier with no `vN` gives nothing |
| `rfc_address` | `RFC <n>` of a request for comments at `rfc-editor.org/rfc/rfc<n>`, `ietf.org/rfc/rfc<n>`, `datatracker.ietf.org/doc/rfc<n>` (also under `html/` or `pdf/`), or `tools.ietf.org/html/rfc<n>` (also `pdf/`), with or without a file ending. Information and errata pages give nothing |
| `commit_address` | A full commit of 40 lowercase hexadecimal digits where a repository address names one: `github.com/<owner>/<name>/blob\|raw\|tree/<commit>`, `raw.githubusercontent.com/<owner>/<name>/<commit>`, `bitbucket.org/<owner>/<name>/src\|raw/<commit>`, and on any host `…/-/blob\|raw\|tree/<commit>` or `/<owner>/<name>/src\|raw/commit/<commit>`. A branch, a tag and a shortened commit give nothing |
| `plan_path_address` | A semantic version (MAJOR.MINOR.PATCH, with an optional `v`, pre-release and build) standing in the address where the plan entry's `version_path` has `{version}`: an `http` or `https` address in which `{version}` is one whole step of the path, such as `https://docs.example.org/engine/{version}/`. The address must begin with what is before it and go on with what is after it |
| `gutenberg_header` | The release and update dates a Project Gutenberg header in the original states (CONTRACT-007 I) |
| `release_tag_address` | The tag of a release page: `<tag>` of `github.com/<owner>/<name>/releases/tag/<tag>`, or of `…/-/releases/<tag>` on any host (the GitLab form), as one whole step of the path with percent-escapes decoded, such as `v1.66.0`. A tag can be moved to another commit, so it says which release the page describes, not which code |

An address no rule reads gives nothing: `current`, `latest`, `stable` and
branch addresses so pin no version. The address a rule reads is the one the
original was retrieved from, never a listed location. Where `ingest --fetch` was
redirected, the address asked and the address that answered MUST give the same
version, or none is recorded. A stated version is recorded as stated even where
the address reads differently, and the command says so. A source text takes the
version and basis of its original's `upstream` record; only where there is none
is the address named at conversion read. A newer version is another original,
with its own upstream record and source file: it replaces nothing, and no
passage moves. A version not recorded is coverage, shown by `coverage`, and
never a finding.

`record.valid` reports, as `record_invalid` (`untraceable_version`), a basis
with no version, and, on an upstream record, an address rule that does not give
the recorded version from `url`. For `plan_path_address`, whose plan is not in
the record, it asks only that the version is a semantic version and one step of
the `url` path. An older version of Stemma reports `version_basis` as an unknown
field. A rule shows what an address or a header says, not that the bytes are
that release.

**Page dates (FR-99).** An `upstream` whose original is a web page MAY hold
`page_dates`, a list of `PageDate`: the dates the page states about itself in
its metadata. A script reads them from the original's bytes when the capture is
recorded (`ingest`, `source capture`, `source refetch`); nothing else writes
them, and none is ever typed. Each entry holds:

| Field | Holds |
|---|---|
| `says` | `published` or `modified`: what the page says the date is |
| `date` | The day, `YYYY-MM-DD` |
| `written` | The value as the page writes it, white space squeezed, at most 100 characters |
| `from` | Where it was read: `meta_ms_date` (a `meta` element named `ms.date`, which says `modified`), `meta_article_published_time`, `meta_article_modified_time` (`meta` elements with that `property` or `name`), `json_ld_date_published` or `json_ld_date_modified` (the first `datePublished` or `dateModified` in the page's `application/ld+json` scripts, in their order, looking inside objects, lists and `@graph`) |

A value is read only where it begins with a date written `YYYY-MM-DD`, or, for
`ms.date`, `MM/DD/YYYY`, and names a day that exists; anything else is left
out. There is at most one entry for each `from`, in the order above. A date
only says what the page states: it is not checked against the page's text or
history. A person's dates for the work are the source record's `issued` and
`accessed`, which no script changes. `source refetch` adds `page_dates` to an
upstream record that has none when the page gives the same bytes again, and
changes no other upstream field; a record that holds `page_dates` keeps them.
An older version of Stemma reports `page_dates` as an unknown field.

**Repository files (FR-100).** An `upstream` and a `source_text`'s `original`
MAY hold `repository_file` (`RepositoryFile`), which says the original is a
file of a code repository:

| Field | Holds |
|---|---|
| `repository` | The repository's `http` or `https` address, with no user name, password, query, or fragment, as the author gives it. Any host. Never a path on a machine |
| `commit` | The full commit, 40 lowercase hexadecimal digits. A branch, a tag, and a shortened commit are refused. Repositories that use SHA-256 object names are not supported |
| `path` | The file's path in the repository: relative, with `/` between its steps, no step empty, `.`, or `..`, and no backslash or control character |
| `blob` | The git blob id of the original's bytes: the SHA-1 of `blob <size>`, a null byte, and the bytes. A script computes it |

A value that breaks one of these rules is `record_invalid`
(`bad_repository_file`). The author supplies the file and names the repository,
commit, and path. Stemma reads no repository, calls no git, and runs nothing
from one, so it MUST NOT say that the repository holds these bytes at that
commit and path: the blob id lets someone with the repository compare it
(`git rev-parse <commit>:<path>`), and each capture says so. The original's
`sha256` and `size` are recorded as for any original; its `media_type` is
`text/plain` whatever the file holds. The commit is the version unless another
is stated, with `version_basis` `author` or `plan` according to who named the
commit. Bytes that are the same at two commits are one original (FR-98): a
second capture of them for a source adds nothing and says what is recorded.
Other bytes at a newer commit are another original.

The `url` of such an upstream, when it has one, is the file's raw address at the
commit: `https`; on the host of `repository`, or on a raw host listed for that
host; with the full commit as a whole step of its path; its path ending with the
file's path; and not GitHub's `blob` page. The listed raw hosts are
`raw.githubusercontent.com` for `github.com` and `gist.githubusercontent.com`
for `gist.github.com`. A leading `www.` is ignored; no other host counts, a
subdomain included. One form names the commit in a query: cgit's, whose path
ends `/plain/` and the file's path and whose one `id` is the commit. It does not
count on `github.com`, `gist.github.com`, their raw hosts, `gitlab.com`,
`bitbucket.org`, or `codeberg.org`. Only the host ties the address to the
repository: which repository on that host the path names is not checked. A
capture with any other `http` or `https` address is refused. That address is
asked only on `--fetch`, under the rules for every fetch; the address that
answers, after any redirects, MUST satisfy the same rule, and a web page given
for a file whose name is not a web page's is not taken for the file. A
repository whose raw files come from a host that is not listed is captured from
a file the author supplies. An older version of Stemma reports
`repository_file` as an unknown field.

**Saved lookups.** A `resolution` holds the resolver, the identifier looked up,
the address queried and when, the outcome, the response as received or reduced
as it states, its digest, and `found`, the title, contributors, issue date,
publisher, and venue read from the response, each only when present.

**Passages.** A passage records text selected from a source file: `text` (the
source file), `anchor` (the passage address of CONTRACT-007 H), `quote.exact`
(the stream text at that address, joined across parts by a line feed, copied by
script), and `locator`, derived from the printed labels of the pages it lies on,
or, for a source with no pages, from its chapter and paragraph, or, for a
repository file, from its line numbers (`line`, such as `12` or `12-18`). A passage wholly
on an unnumbered page that the source file's identity names as a title page has
the locator `title page`. A writer copies
`quote.exact` and `locator` from the source file; they are never typed.
`created.by` records who selected the passage. A passage keeps
`source_record_sha256`, the source's `SourceBinding.record_sha256` when it was
selected. A `locator.label` is a CSL locator term; `value` is the printed
string (`xii`, `12r`, `88-89`). A passage is never re-anchored silently.

**Layout of a passage (FR-108).** `layout` says which of the passage's words are
preformatted text or rows of a table, so that a copy without the text can print
them as the text lays them out. It is copied by script from the blocks at the
address, in order. Each piece (`LayoutPiece`) holds `role` (`preformatted` or
`table`), `start` and `end` (offsets in `quote.exact`, in code points), and for
a table whose touched rows are all quoted whole, `table`: those rows as pipe
rows (CONTRACT-007 E), with a delimiter row after the header rows among them.
Where `table` holds only body rows of a table that has header rows, the piece
also holds `columns`: the table's header rows as pipe rows with the delimiter row
after them, so that the quoted cells can be read with what their columns mean.
`columns` is copied from the same block; its words are not part of the passage's
quotation, and a build prints them above the rows only as context (CONTRACT-006 I). A table piece without `table` is part of a row, whose cells are not kept. Words
within one cell, and notes, have no piece. A writer records the field where there
is a piece, and also, empty, for a main-text passage of a source file converted
by rules version 3 from HTML, Markdown, or PDF, where there is none. A record made
before the field has none, and is read from the text. `quote.present` fails a
record whose `layout` differs from what the text at its address gives
(`passage_differs`); a piece recorded without `columns`, as one made before the
field, is compared without it. An older version of Stemma reports `layout`, and
`columns` in it, as unknown fields.

**Places by section (FR-101).** A passage copied from the main text of a source
file of a web page or Markdown original (`text/html`, `application/xhtml+xml`,
`text/markdown`) with no pages, whose recorded converter version has rules
version 3 or later (CONTRACT-007 I), has a locator with the label `section`.
Every other source file keeps the chapter or paragraph rule above, and so do a
passage that starts before the first heading, one that lies in a section nothing
tells apart, and a note. A stored locator is never rewritten: only a passage
copied now takes this form, and a `paragraph` locator stays valid.

A **section** runs from a heading to the next heading of any level. Its
paragraphs are the blocks in it that count as paragraphs (paragraphs, quotations,
list items, preformatted blocks and tables), numbered from 1; headings and
captions are not counted. The `value` is:

```text
value = place *( "; " place )
place = name [ ", " ( "para. " | "paras. " ) numbers ]   numbers: 2-3, 5
name  = number | [ "#" anchor " > " ] quoted *( " > " quoted )   quoted: “heading words”
```

- `number` is the section number the heading states: after `§`, `Section` or
  `Sec.`; or digits, or a capital letter and digits, set off by a full stop
  (`4.`, `4.2.`, `E.1.`); or such a number with no full stop (`4.2`) only in a
  chain where one heading is set off or marked in one of those ways. A chain is
  the numbers the source file's headings state that stand directly above or
  below one another (`4`, `4.2`, `4.2.1`, and `4.3`). Numbers with no full stop
  never vouch for each other, so that headings such as "16 Released" and "16.1
  Changes" name no section. A year, a quantity or a version is therefore not
  read as a section number. A number that two headings state names neither. A
  locator already stored is not rewritten.
- Otherwise `name` is the heading's words, on one line, without a `#`, `§` or `¶`
  that a page puts beside it as a link, with any double quotation marks of its
  own made single. A heading that repeats takes as many of the headings directly
  above it, outermost first, as make it the only one. Where that never happens,
  as on a page whose tabs each repeat the same headings, the name starts with the
  anchor of the first heading it lists, `#anchor > “heading words”`, taking as
  few headings above as make it the only one; that heading's anchor is the one its
  source file holds (CONTRACT-007 I), with no white space, comma, semicolon or
  curly quotation mark in it. Where no anchor tells it apart either, the passage
  keeps the paragraph number.
- A passage that runs through more than one section lists each; one that holds no
  paragraph of a section (a heading or a caption) names the section alone.
- `anchor`, an optional field of the locator, is the original's own anchor of the
  first section named, as its source file's heading holds it (CONTRACT-007 I).
  It is absent where the original gives none. No anchor is made from a heading's
  words. A link to the place is the address the original was retrieved from with
  that anchor, and says nothing about what the page there holds now.

**Citations from passages.** A citation made from a passage names it in
`passage`; its `quotation` is the passage's quotation under the approved joining
rules (CONTRACT-002 D) and its `locator` is the passage's, both copied by script.
A citation that a chapter file names is different: it already keeps what was
found. `passage link` (CONTRACT-002 B15) adds only `passage` to it, so its
`quotation` and `locator` can differ from the passage's.

**Text reviews and comparison runs.** A `text_review` names the source file, a
`scope` (`whole_page`, `passage`, `quotations`, `page_number`, or
`source_details`), the pages with the digest of what was reviewed (the page's
text digest, or the digest of its label for `page_number`), what it was compared
`against` and that original's hash when known, who reviewed it and when, the
`outcome` (`agrees`, `corrected`, `disagrees`, or `flagged`), flags with the
reading questioned and any suggestion, and a note. `source_details` also names
the `fields` confirmed and the source's `record_sha256`. A review by a model or
software actor is a flag or note, never a person's verification; a model's
outcome MUST be `flagged`. A review is current only while its digests equal
current values.

A `comparison_run` records one automated comparison (ADR-014). Its key is the
source text ID, scope, `part_set_sha256`, method and its digest profile, tool
versions, and the other input's identity. `method` is `reconversion` (a
fresh conversion with the recorded settings) or `supplied_text` (another text).
It also records whether it is `independent` of the converter.

`scope` is a nonempty list of inclusive `{from, through}` ranges of part
indexes. Sort by `from` and join adjacent ranges. Ranges must not overlap.
`pages` lists only differing parts inside those ranges. Agreement is inferred
only inside them. `words` and `agreed_words` are the totals for the scope.

`part_set_sha256` is the SHA-256 of the ordered lines `index:digest` for the
indexes in the scope, with a final LF. It uses the compared digest, not the
part's file digest. A new run uses this short form.

A stored run without `scope` keeps its listed rows and is read without rewriting.

Each listed part has the compared digest, the words compared, the words
differing, agreement in thousandths, and up to 20 differing readings, with the
full count. The compared digest is the part's text digest. For a reconversion
it is joined with the as-converted reading, so that marking a correction ends
the run. A short run is current when `part_set_sha256` matches the scope, each
listed difference still names that part's digest, and the tool versions match.
For legacy runs, the listed digests must match. Supplied-text runs cover only
those rows. Reconversions also need a row for every current part and matching
versions for the tools this build knows.
For `source.original`, a short reconversion must cover every current part.
Choose the newest current full reconversion, even when a newer run is stale.

For Stemma's own converter, a reconversion's version matches when it is the one
whose rules this build applies to that source file's recorded version
(CONTRACT-007 I).

**Notes, claims, constructs, methods.** A note of type `extract` or
`paraphrase` MUST name at least one passage. A record is in effect from the
moment it is written until it is retired; nothing waits for approval. Records
that carry `review` are marked `unreviewed` or `reviewed`. The mark `reviewed`
applies while `review.content_sha256` equals the record's current content
digest, and never while the record's `created` or `review` breaks a rule of
this contract. The author's own edits keep a record reviewed: a writer that applies an
edit whose `changed.by.kind` is `person` to a reviewed record updates
`review.content_sha256` in the same write. An edit by a `model` or `software`
actor sets `review.state` to `unreviewed`; the record stays in effect. A
changed digest that no such write explains, such as a hand edit outside a
Stemma command, reads as unreviewed until the author marks the record again. A
record written by a model or software actor starts `unreviewed`; one the author
writes MAY start `reviewed`. The author reviews when they choose, one record or
a batch with a shared `batch` token, and retires or edits what is wrong.
`review` records what the author said and is not proof of who wrote it.
`origins` holds the manuscript passages behind a claim, or behind a construct or
method that takeover suggested. A suggestion's passages are copied by
`suggestion record` (CONTRACT-002 B10) from the chapter as it then reads: `import`
is the batch that made the chapter, and `document_position` is the place in the
chapter file, as `manuscript/<chapter id>.md, line <n>`, not in the original.
`record edit` does not change a construct's or method's `origins`. A construct needs `ownership` (`author` or
`borrowed`) and a definition to be complete; `borrowed` also needs
`origin_source`. `originators` names the agent records of the registered
originators used by the construct-credit check. One register holds the author's
own constructs, those stated at setup among them, and borrowed ones (FR-22). A
construct that is not yet complete breaks no rule: `construct.complete` reports
it (CONTRACT-002 C).

**Relations between claims, constructs and methods: record rules.** Each breaks
a rule (`record_invalid`):

| Record | Rule | Code |
|---|---|---|
| `inference` | At least one premise; a `warrant`, if given, is not blank | `empty_value` |
| `inference`, `construct`, `method` | No ID twice in `premises`, `originators`, `chapters`, or `draws_on` | `repeated_entry` |
| `inference` | The conclusion is neither one of its premises nor the record itself, and it is not its own premise | `concludes_on_premise` |
| `inference` | `undercuts` concludes on an inference; `supports` and `attacks` on a claim, read from the ID's prefix | `wrong_conclusion_kind` |
| `construct` | `label.value` is not blank; each relation has a `type` that is not blank and a `lid` of its own | `empty_value`, `bad_link_id`, `duplicate_name` |
| `construct` | No relation targets the construct itself | `relates_to_itself` |
| `method` | `statement` is not blank | `empty_value` |

That a named record exists and is of an allowed kind is the reference rule's
(F). A rival reading is a claim with role `rival_reading`, related to the claim
it answers by an inference that `attacks` it; an objection is related the same
way. No tool derives a relation, and none rejects a second claim with role
`thesis` (assumption).

**Own claims.** `claim.own` set to `true` marks a claim as the book's own
argument, which `quote.self` reads (assumption: an unset value counts as own for
role `thesis`, and as not own otherwise).

**Confirmed source details.** A person MAY record a `text_review` with scope
`source_details`: the title page or equivalent checked and the fields it shows.
No check requires one. It adds to coverage and applies only while the pages'
digests and the source's bibliographic digest are unchanged. It states what the
person said and is not verification or proof.

**Plans and AI activity: record rules.** An `outline` is a `plan` with no
`chapter`; a `chapter_spec` names its chapter. A change is a new record, and the
earlier one is retired with `replaced_by` (CONTRACT-002 B9). Each breaks a rule
(`record_invalid`):

| Record | Rule | Code |
|---|---|---|
| `plan` | `body` is not blank; `claims`, `constructs`, and `methods` hold no ID twice | `empty_value`, `repeated_entry` |
| `plan` | A `chapter_spec` has a `chapter`; an `outline` has none | `missing_field`, `value_not_allowed` |
| `ai_activity` | `mode`, `model`, and `summary` are not blank; `records` holds no ID twice | `empty_value`, `repeated_entry` |
| `ai_activity` | A `performed.by`, when present, is of kind `model` and its `name` is `model`: the record is of that model's work | `activity_not_by_model` |

**Audit findings: record rules.** Only `audit record` makes an
`audit_finding`, and none is edited (CONTRACT-002 B14). `claim` is the claim it
is raised about; for a rival reading, `claim` is the claim answered and `rival`
the new rival-reading claim. `result` names a check result the finding gave as
evidence, and `passages` the passages its model chose. Each breaks a rule
(`record_invalid`):

| Rule | Code |
|---|---|
| `text` is not blank; `passages` and `unexamined_sources` hold no ID twice | `empty_value`, `repeated_entry` |
| `found.by`, when it has a kind, is a model | `finding_not_by_model` |
| `confirmed` only with stage `citation_repair` and a `result` whose `outcome` is `fail`; passages never confirm | `confirmed_without_result` |

**Other feature records.** `plan` and `voice_profile` carry `review` as above.
`checkpoint_input` records an author's answer at a checkpoint; an unanswered
checkpoint stops nothing. `given.by.kind` MUST be `person`. An
`authorship_mark` applies to the exact `text` it holds, in the `version` it
names; changed or unmarked text is unmarked, never assumed human-written. Its
`chapter` is optional, since an assembled report has no chapter records.
`text_sha256` MUST be the SHA-256 of `text` normalized as E defines; otherwise
`record.valid` reports it and the mark applies to nothing. `marked` says who
declared the mark and when. A mark is a declaration, not proof of authorship.
How a report's
evidence ledger reads marks is CONTRACT-006 J. An `ai_activity` is written for AI
work that record stamps cannot show, such as drafting prose; the disclosure
reads it and is only as complete as these records. Examples of the author's
writing behind a profile change are saved as `voice_example` records, so they
are committed with the project. A governing record exists even with no entries;
an entry without a `date` is undated. `ai_role` is guidance and not access
control. `Project.persona.checkpoints` set to `0` turns every checkpoint off.
`Project.book_style` holds the book design settings, `Project.tools` the pinned
tools, and `Project.voice_profile` the profile in use.

**Governing records.** `setup` (CONTRACT-002 B6) creates one `governing_record`
each of type `changelog`, `errata`, and `decision_log`. It creates none of type
`register`: the claim and construct registers are views of the claim and
construct records, so that no second copy can drift. The type stays for a
register an author adds. A record's `name` and an entry's `text` are not empty;
a `path` is inside the project, written with `/`, and is no path on a computer;
an entry's `date`, when present, is a calendar day written `YYYY-MM-DD`. The
`decision_log` is about the work; a `decision` record is the author's admission
decision on a source.

**Image records (FR-58).** An `image` record describes one image file of the
book, named by `file_sha256`. `file_path`, when present, is where the file is:
a path inside the project written with `/`, with no step that is empty, `.`,
`..`, or begins with a dot, no drive, share, home folder, or `file:` address,
and not under the project's `sources/` or `records/` folder, whatever the case
of the folder's name (`bad_path`). `figure_id`, when present, begins `fig-` (`bad_figure_id`).
`credit`, `permission`, `rights`, `source`, `caption`, and `alt` are optional;
`image.credit` and `image.permission` (CONTRACT-002 C) report their absence,
and a build uses the figure block's own caption and `alt`. Image files stay
where the author keeps them in the project folder; Stemma copies none into
`records/` or `sources/` and never changes one. Whether git holds them is the
author's choice: `project.binary` reports one that git tracks or would add, so
the usual place is a folder git ignores. A copy of the project without them
reports their checks as unverifiable.

**Voice profile records.** One `voice_profile` is one choice of a shipped
profile or one change to it: `base_id` and `base_sha256` name the shipped text
it was made against, `entries` holds only what it adds or replaces, and
`previous` names the record that was in use before it. `voice record` writes it
(CONTRACT-002 B7), which also says how the records make the profile in effect.
Retiring one takes its change out. A guidance entry's `lid` and `overrides` are
at most 40 characters, `[a-z0-9]+(-[a-z0-9]+)*`; a record holds no `lid` twice;
an entry's text and a `voice_example`'s `text` are not empty. A `voice_example`
names the record made from it. That its text is the author's own writing is the
author's statement.

**Project settings.** `Project.citation_style` is optional: it is absent until
the author states a style. `setup` writes the one Stemma formats: `id`
`chicago-notes-bibliography`, the pinned style file's `sha256` (CONTRACT-006 G),
and `locale` `en-US`. A `citation_style` that holds only a name, as plain text,
breaks the record rules. Where that name is the one the author states, `setup`
writes the pinned form in its place and reports it `revised`, with no `replace`:
the style is the same. Any other recorded name `differs`, as a different value
does.

**Reviewers.** `Project.reviewers` is optional: a list of the names whose
`person` actors count, for this project, as human review. People write it; an
agent adds no name to it. Each entry is a name exactly as a `person` actor
writes it (`--actor person:<name>` writes `name`). With the list absent, nothing
reads it. With it set, `review.listed` (CONTRACT-002 C) reports each `person`
actor in a record in effect whose `name` is not on the list, comparing names
code point for code point. The list is a report setting: no command refuses a
record for it, and it changes no review mark, no count of what is unreviewed,
and no other check.

**Citations.** A `citation` record is written only for an occurrence in the
author's existing manuscript: by takeover for an imported one, by `rounds
choose` where the author binds a reference that takeover left as typed text, or
with `record add` (CONTRACT-002 B) for one Stemma has not imported (assumption). Occurrences in a Stemma-authored manuscript are read from
its text and MUST NOT be duplicated as records. The record keeps what intake
found. The manuscript, which links to it by the record ID, is authoritative for
the current key, locator, quotation, sentence, and claim links (CONTRACT-006
D); those record fields are never updated.

**Documents outside the manuscript** (ADR-013, FR-111). `Project.documents`
is optional: a list of glob patterns that name Markdown documents Stemma does
not hold, such as a host repository's own documents beside the project folder.
Each pattern is relative to the folder that holds `stemma.json`, with `/`
separators; it may begin with one or more `../` segments, and holds no other
`.` or `..` segment, no empty segment, no `\`, and no absolute or drive-letter
start. `*` matches within one segment, `**` any number of segments, and `?` one
character. Files whose names begin with `.` are matched only by a pattern that
names them so, and no symbolic link is followed. A path a pattern gives is
written in the same form: relative to the project folder, with `/`.

Stemma reads these files and never writes, formats, renames, or deletes one,
since a document may be sealed by the tool that governs it. A document carries
no Stemma markup: a citation in one is a `citation` record whose `document` is
the document's path, in the form above, and whose `sentence` is bound as E
says. Such a record is the authority for its key, locator, quotation, and
claims, as a record is when a project has no manuscript, and it names no
`chapter`. Its sentence is found in the document by its words: the text read
is the document without its YAML front matter, HTML comments, HTML tags, code
blocks, link and image targets, and the Markdown marks of headings, lists,
block quotes, tables, emphasis, and code spans, and with curly quotation marks
read as straight ones. Each paragraph, heading, list item, and table row is one
block, its lines joined and white space normalized as E says, and a sentence is
found within one block (assumption). A recorded sentence that is in no block is
stale (CONTRACT-002 C, `document.sentence`). Nothing else in a document, its
front matter included, is read.

**PDF manuscripts.** Takeover of a PDF (CONTRACT-003 I) uses these records, with
two additions. Its batch's `ImportBatch.format` is `pdf`, and
`ImportBatch.kept_hyphen_words` lists each word of the chapter in which a hyphen
was kept at a line end: the text between the white space on either side, without
surrounding punctuation, folded as `quote-fold/0` folds, with `|` after each
kept hyphen, as in `reef-|building`. Only a PDF batch has the field, and
quotation checks read it (CONTRACT-002 D). The `document_position` of a record
from a PDF begins with its page and line (CONTRACT-003 I, "Places").

**Takeover batches and chapters.** `ImportBatch.separate` is `true` when the
author said at takeover that the file is a different text from those already
taken over (CONTRACT-003 I). Each record takeover makes, the chapter included,
names its batch in `created.import`; the repeated-text comparison finds a
batch's chapters by it. A chapter's `manuscript_path`, when set, MUST be
`manuscript/<chapter id>.md`.

**Takeover rounds.** `intake_item` and `round_choice` records are never edited.
There is no round or session record: remaining work is computed from failing
results and intake items that have no applicable choice, so stopping and
resuming needs no saved state. A `round_choice` names its action, what it
replaced, the affected claims, and the recheck results observed when it was
made. A stored recheck is history; current outcomes are always recomputed.
`remove` retires the citation and keeps the record. The latest choice by
`chosen.at` applies. A `year_parenthesis` item records brackets that
intake left unlinked, or a part with a year kept beside a citation, and may
name as `candidates` the listed sources that the text may cite; it asks for nothing, so it is counted and listed but is
not remaining work. A `round_choice` with action `restore_text` records that an
occurrence read as a citation is not one. Only `rounds choose` writes a
`round_choice`; `record add` and `record edit` refuse it. `claim_sha256`, when
present, gives for each of `claims` in order the SHA-256 of the claim's `text`
when the choice was made, by which `takeover.removal` tells a rewritten claim.
A choice is invalid unless a person made it (`chosen.by`), `claim_sha256` has
one digest for each claim, and it names what its action decided on: `remove`, a
`citation` or a `previous_source` (a source taken off the bibliography list);
`repoint`, a citation and a source; `replace`, a citation and both sources;
`bind`, an `item` and a `new_source`; `close`, an item; `restore_text`, a
citation. `chosen.at` is written to the millisecond.

**Review comments.** A `review_comment` is untrusted text from outside the
project. It changes no claim. `claim_sha256` shows which claim text the
reviewer saw.

**Support records.** One record states one verdict for one claim and passage.
It is never edited. It is current only while `claim_sha256`, `passage_sha256`,
and the passage's page digests (`page_sha256`) all match. Staleness is computed and never stored.
Only `support record` makes one (CONTRACT-002 H). A record is invalid unless:
`claim_sha256` and `passage_sha256` are the digests of its `claim_text` and
`passage_text`; `page_sha256` is a non-empty list, the digests of the passage's
anchors in order; `separate_context` is `true`; `model`, `quoted`, `prompt_id`,
and `prompt_version` are not empty; `quoted` is a substring of `passage_text`,
where only white space and canonical equivalence may differ (each run of
Unicode white space, such as a no-break space or a line break, equals any other
run, and Unicode's composed and decomposed spellings of the same characters are
equal; punctuation, quotation marks, letters and case must be the same); a
`supported` verdict names no `problems`; and `checked.by.kind` is `model`. An invalid record counts for nothing. `separate_context` is what the
caller stated, and no rule can show that it is so. A retired record is out of
effect like any other; reports still name a retired verdict that did not find
support while what it judged is unchanged (CONTRACT-002 C). A record of the
claim and passage does not follow the manuscript: a sentence is never part of it
(FR-54). The verdict is a model's judgment and is never shown as proof.

**Annotations.** An annotation explains or dismisses one finding in reports. It
permits nothing, because no finding blocks anything. It binds `check` and
`finding_key` (CONTRACT-002) and at most one of:

- `sentence` and `source`, for a finding about a cited sentence;
- `item`, for a finding with no sentence about one record of any kind (such as
  a bibliography entry or an image): the record ID and its current item digest.

A finding with neither a sentence nor a record subject (such as
`build.uncommitted` or `package.leak`) binds only `check` and `finding_key`.

`effect` is `explain` or `dismiss`. An annotation about a near-match quotation
SHOULD hold `compared`: the cited text, the source text, the match profile, and
the source file. An annotation applies only while every bound value equals its
current value and it is not retired. `written.by` records who wrote it; a
`dismiss` takes effect only when `written.by.kind` is `person`. Which findings
can be dismissed is in CONTRACT-002. Annotations are listed in reports and the
disclosure. They record intent and are not forgery-proof.

**Tags and logged changes (FR-94).** A source's `tags` are unique, sorted
strings of at most 80 characters: lowercase letters (or letters with no case),
digits, `-`, `_`, and `.`, starting with a letter or digit, with an optional
namespace of the same form before one colon, such as `position:subsidence`. A
source's `changes` is an append-only log of what commands changed on it: `at`,
`by`, `action` (`added`, `replaced`, `removed`), `field` (`tags`,
`identifiers`, `authors`, a source field, or `bib.<name>`), `value`, and where
known `previous` and `from`. Neither is part of `SourceBinding` (E), so tagging
makes nothing stale. Commands enforce the tag form; `record.valid` does not yet.

**Searches.** A `search` record says what was searched for and what came back.
Stemma calls no search service and no model: a search outside the project
(`scope: external`) is run by whoever searched, with the host's tools, and is a
report of it (FR-16). Only `research record` and `research corpus --save` make
one (CONTRACT-002 B8), and `record edit` refuses it: it is history, and a wrong
one is retired and recorded again.

- `limits` holds the author's limits in their words. `bounds`, when present,
  holds those that can be compared: `sites` and `excluded_sites` (host names,
  each covering the hosts under it), `from` and `to` (a year or a day),
  `languages` (language codes), and `source_types` (CSL types). A limit is
  recorded, not enforced against any search tool, and nothing in a record shows
  that a search stayed inside it. What a record shows to be outside is reported
  by the `research` commands; it is not a check and breaks no rule.
- `locations` lists where was searched, each `searched`, `failed`, or `not_run`.
  A failed or unrun location was not searched.
- `candidates` lists source records. `candidate_origins` gives, for each, one
  entry for every place it was found, with the details that place supplied
  (`supplied_fields`), so one candidate may have several. A candidate is a
  `source` like any other, with `admission` as the author left it.
- `run_by` is `command` for a search Stemma ran itself (the corpus search),
  `agent` for one a model or software reports, and absent for a person's.
- A `decision` names in `search` the search that found its source, when one did
  (CONTRACT-002 B3).

`record.valid` reports as `record_invalid`: a blank `query`; a candidate listed
twice; an origin of a source that `candidates` does not list; a blank location,
or one that is a path on a computer; in a location, `query`, `tool`, `limits`,
`gaps`, `languages`, `periods`, or `regions`, a path that names someone's
machine (`bad_path`), an address with a user name or password (`bad_location`),
or one with a parameter that commonly holds a key, token, signature, or password
(`secret_in_address`), as CONTRACT-002 B8 lists them; a site
that is no host name; a date limit that is no year or day, or one that ends
before it starts. A source type that is no CSL type is a `csl_term`. A search
that found nothing, names no limit, or records no location is sound.

### H. Places and restricted coordinates

- Restriction applies to a location, not to a place. A place name, a gazetteer
  identifier, a relation such as `near`, another public location of the same
  place, or prose can still disclose the site. No tool derives or removes these.
- `geometry` positions are WGS 84 (the World Geodetic System), longitude then
  latitude, as decimal strings. A `Polygon` is one closed ring. Digits MUST NOT
  be read as uncertainty; `uncertainty_m` and `certainty` carry it.
- A location is restricted only when `sensitivity.class` is `restricted`. A
  location without `sensitivity` is public and is shown.
- A restricted location MUST NOT hold exact geometry. With `release` `area` it
  MAY hold an author-set broad `Polygon`; with `withhold` it MUST hold no
  geometry. Only class `public` may use `release` `exact`.
- Who stated what is recorded: `created` on every place record, `review` on
  place records (an unreviewed record is in effect and reported), and
  `sensitivity.decided` for the restriction. Any actor MAY
  mark a location restricted, effective at once. Only a `person` MAY change it
  to public.
- A project MUST NOT hold a restricted exact value, or a hash derived from one,
  in any tracked or derived file.
- **Whole-corpus digest exception.** The
  corpus digest (E) and the data identity (CONTRACT-005 J) are computed over
  every record file. When a record wrongly holds a restricted exact value, both
  are therefore hashes derived from it, and check reports, exports, and explorer
  pages write them. The value cannot be read from them, but someone who has
  every other input could test a guessed value against one. These two digests are
  excepted from the rule above, so that stale output can still be detected. No
  other digest is excepted. A graph export warns `restricted_in_project`.
- Rules `record.valid` checks on the four place kinds: a place's `label` and a
  name's value are not blank; `uncertainty_m` is not below zero; a position is a
  longitude from -180 to 180 and a latitude from -90 to 90 as decimal strings
  (`bad_position`); a `Point` has one position, and a `Polygon` at least four,
  the last equal to the first, with at least three different corners
  (`bad_geometry`); a `public` mark is not made by a model or software
  (`public_not_by_person`; they leave `sensitivity` out) and releases `exact`
  (`public_release_not_exact`); a `restricted` mark never releases `exact`
  (`restricted_release_exact`); and only a person chooses `area`
  (`release_not_by_person`). A location with no evidence breaks no rule: the
  places map lists it as untraced and does not draw it.
- A restricted location's geometry is a **released area** only when it is a
  `Polygon`, `release` is `area`, and `sensitivity.decided` names a person. Any
  other geometry in it is the exact position held wrongly. Where `sensitivity` is
  present and is not exactly a public mark released `exact`, a writer treats the
  location as restricted, so that a mistake in a mark hides rather than shows.
  Stemma does not judge how broad an area is.
- The restricted store is a directory outside the project tree, chosen by the
  `--restricted-dir` option, then `STEMMA_RESTRICTED_DIR`, then a per-user
  configuration directory keyed by `project_id`:
  `stemma/restricted/<project_id>/` under `%APPDATA%` on Windows,
  `~/Library/Application Support` on macOS, and `$XDG_CONFIG_HOME` or
  `~/.config` elsewhere. A directory named by the option or the variable holds
  the entries itself. A path inside the project, or inside the git work tree
  that holds it, MUST be refused, whatever link or letter case names it. Entries
  are written for the user only where the system keeps such modes.
- The agent MAY read the restricted store when a task needs exact coordinates.
  What it reads goes to its model. It MUST NOT write an exact restricted value
  into a tracked or derived file or a reviewer output; Stemma cannot enforce
  this.
- It holds `<location id>.json`:
  `{"schema":"stemma.restricted/0","location_id":…,"geometry":{…}}` in canonical
  form, with optional `strings`, a list of other text forms the author wants the
  release scan to report, and `earlier`, geometries the entry held before, which
  are still looked for. The commands that read and write it are CONTRACT-002
  B12.

### I. Provenance and preserved legacy data

`created` and `changed` are stamps: time (RFC 3339 with offset), actor, and
optional `activity` and `import`. A `model` actor SHOULD carry `version` and
`prompt_version`. `changed` records only the last change; git holds history.

`legacy` holds one entry per import that produced the record. `LegacyField`
keeps each native value under its native path. `mapped_to` names the record path
that received it, and `mapped_sha256` is the digest of that mapped value's
canonical JSON at import. `LegacyBlock` on the import batch keeps file-level
content. `legacy` values are data, MUST NOT be executed, and MUST survive every
rewrite. CONTRACT-003 defines their use.

### J. Standing rules

`rules.md` is UTF-8 plain text. Each rule begins with a level-two heading
`## RULE-<three or more digits> <title>`. A rule ID is never reused. Reports and
records cite rules by that ID.

### K. Extensions

Any record MAY hold `x`, an object whose keys are namespaced `<owner>.<name>`.
It is outside the UMF schema. Another unknown field is reported as a warning.
A writer MUST preserve unknown fields.

### L. Research notes

A research note is working prose: a search write-up, a source inventory, a
thesis test, open questions. It is not a record. It is not source text or
evidence, nothing cites it, and it admits no source and records no search or
decision. The corpus digest (E) leaves it out; a check report lists note
digests beside it, because `coordinate.stray` reads notes (CONTRACT-002 C). The
rule on restricted values (H) covers notes as it covers every tracked file.

A writer that creates a note names it `research/YYYY-MM-DD-<slug>.md`: the date
the note was started, then a slug matching `[a-z0-9]+(-[a-z0-9]+)*` of at most
60 characters. The slug says what the note is about; this is the one place where
a tool forms a file name from words, since a note has no ID. A writer MUST NOT
overwrite a different note: it appends `-2`, then `-3`. The first line is
`# <title>`. There is no front matter.

This grammar binds writers only. A reader MUST accept any name and form, in any
folder below `research/`, and MUST NOT report or rewrite a note for either.
`record.valid`, `validate`, and `fmt` ignore notes.

No index file exists. The index is worked out when asked for (`research list`,
CONTRACT-002 B). A committed index would conflict between branches and go stale
after a hand edit; numbers or random IDs would add a counter to allocate or make
names unreadable.

## Precedence and Compatibility

- Versioning: `schema` carries the record major version; `Project.format`
  carries the project format. A change that an older reader would misread
  increments both and ships with a repeatable migration.
- Precedence: record files outrank every index, export, and report. The UMF file
  governs declared shape; this contract governs behaviour and the rules it adds.
  A conflict between them is a defect in the newer change.
- Backward compatibility: new optional fields and new record kinds are additive.
  A reader MUST NOT rewrite a record whose major version is newer than it knows.
- Deprecation: field names and enumerated values are not reused.
- Merges: after a git merge, a tool MUST validate every record; conflict
  markers, duplicate keys, duplicate citation keys, and dangling references are
  errors.

## Error Semantics

| Condition | Outcome | Retry | Recovery Expectation |
|---|---|---|---|
| Unparseable JSON, duplicate key, lone surrogate | `record_unreadable`; the file is named; checks over it cannot run | no | Fix the file; no tool guesses its content |
| Valid JSON, not canonical form | `record_noncanonical` warning | yes | Run the formatter |
| Schema or contract rule violated | `record_invalid` with field path | no | Correct the record |
| ID does not match file name or kind directory | `record_misplaced` | no | Rename or correct |
| Reference missing or of the wrong kind | `reference_dangling` | no | Repoint or remove |
| Newer major version | `version_unsupported`; no write | no | Update Stemma |
| A source file's part is missing or differs from its manifest digest | `source.pages` fails; dependent checks are `unverifiable` | yes | Restore from git, or `source seal` after review |
| Restricted store absent while a record needs it | The release scan is `unverifiable` | yes | Supply the store |
| Exact geometry on a non-public location | `restricted_in_project`: a warning that blocks nothing; no output includes the geometry (assumption) | no | Move the value to the restricted store; git history may still hold it |

## Examples

All names, titles, and values are invented. The record is shown in canonical
form.

```json
{
  "basis": "The passage reports one harbour, not the whole coast.",
  "claim": "clm-4q7m2c9x0b5ke8dn1v3a",
  "created": {
    "at": "2026-01-05T09:58:00Z",
    "by": {
      "kind": "model",
      "name": "example-model",
      "prompt_version": "note-1"
    }
  },
  "evidence": "nte-9t1h6r3w8f2mz5pj7c4s",
  "id": "att-2n8d5k0y7g4qv1xb6e9r",
  "kind": "attestation",
  "review": {
    "content_sha256": "<64 hex>",
    "decided": {
      "at": "2026-01-05T10:00:00Z",
      "by": {
        "kind": "person",
        "name": "author"
      }
    },
    "state": "reviewed"
  },
  "schema": "stemma.record/0",
  "stance": "partly_supports"
}
```

A conformance test canonicalizes it twice and compares bytes. It edits `basis`
with a `model` actor in `changed` and expects the record to read as unreviewed
while staying in effect, then repeats the edit with a `person` actor and
expects it to stay reviewed.

## Non-Normative Notes

- `Project.bibliography_include` lists sources that belong in the built
  bibliography even when nothing cites them. Takeover adds every entry of the
  original reference list (CONTRACT-003 F). A listed source that is cited
  nowhere fails `bib.uncited` (CONTRACT-002) until the author removes it from
  the list or dismisses the finding with an annotation.
- A support record is bound to the claim, passage, and page digests, not to
  a manuscript sentence. A strengthened sentence leaves it current.
- Treating places as public unless marked means a site marked late may already
  be in git history, in an export, or sent to a model.
- A project whose material may not go to a hosted model can run its whole
  process on a local model. That is an unsupported experiment in v1; nothing in
  this format depends on which model is used.
- Field vocabulary borrows CSL variables and locator terms, Web Annotation text
  selectors (the W3C model for pointing into text), and PROV (the W3C
  provenance model) ideas of actor and activity.
- One flat directory per kind keeps paths short. Sharding would be a format
  migration.

## Proof Status

| Element | Evidence | Not shown |
|---|---|---|
| Upstream locations | Tests with invented records and faked fetches on one macOS system; the PostgreSQL worked example records real web-archive locations and what each gave on one day | That any location keeps giving what it gave |
| UMF schema file | UMF SDK 0.10.13 reported it valid, with and without the `umf.ddd` package, on one macOS system, run again after the latest record additions; every diagnostic was a warning (unknown extension, uninterpreted relationship qualifier, unchecked extension semantics). A generation-time check confirmed members, value targets, reference target kinds, and unique relationship names. The optional `voice_profile.previous` and `search.bounds` fields, and the `comparison_run` fields `scope`, `part_set_sha256`, `words` and `agreed_words` with the `PartRange` value, were added after that run, and the SDK has not been run on them. `scripts/generate-schema.ts` writes the table that `record.valid` checks record shapes against (`packages/records/src/schema.generated.ts`), and a test fails when that table differs from what the schema file generates (`tests/records.test.ts`, "the schema table matches the UMF schema") | UMF checks no `umf.ddd` semantics, and in a feasibility test accepted a bad scalar, a field mismatch, and a multi-source relationship that arras rejects. The generated table carries each record's fields with their types, cardinality and allowed values, the kind of each record, and reference targets; the other rules are Stemma's own code. The SDK has not been run with the pinned `@umf/core` 0.10.19 (ADR-004), which only the documentation build uses |
| Canonical form | A feasibility test wrote 70 synthetic records canonically on one system. It applied Unicode normalization, which this contract forbids | This exact form, on any system |
| Digest and applicability rules, links, `LegacyField` mapping | Tests over invented records and libraries on one macOS system: review marks that apply and lapse (`reviewed`, `record edit`, `unreviewed list`), and imported fields kept and exported again (CONTRACT-003) | A real author's project; files saved by real reference managers |
| Restricted store | In a feasibility test, structured restricted coordinates did not leak, but typed prose, misclassified records, and place names did. Tests with invented positions cover the record rules, the refusals, `restricted set`, `get` and `mark`, the default store under a temporary home, and what the check, the release scan, and an export print and write | Completeness of any scan; the store's Windows path and modes |

## Schema Basis

Inspected: UMF core `0.10.0` and the `umf.ddd` `0.1.0` extension, SDK release
`0.10.13`. Reused: records, fields, scalar families, keys, allowed values,
relationships with several target types, and `umf.ddd` entities and values.
Local additions: reference target rules and the behaviour in this contract.
Gaps: tagged variants are optional fields plus rules (`PartialDate`); `x` and
conditional requiredness are outside the schema. No citation vocabulary was
found in the UMF extensions that research examined, and UMF domain packs were
not searched for one. UMF is used at development time; the product ships no UMF
runtime (see the Architecture).
