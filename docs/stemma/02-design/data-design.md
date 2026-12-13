---
ddx:
  id: stemma.data-design
  type: data-design
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.architecture
    - stemma.adr-002
    - stemma.adr-006
    - stemma.adr-010
    - stemma.adr-014
    - CONTRACT-001
    - CONTRACT-005
    - CONTRACT-006
    - CONTRACT-007
  schemas:
    - id: stemma.record
      version: "0"
      title: Stemma records
      path: docs/stemma/02-design/contracts/schemas/stemma-record.umf.json
      schemaFormat: umf
---

# Data Design

## Data Summary

- Scope: storage for one author's project: the evidence graph, source files,
  derived data, and their lifecycle. Shapes and rules are in CONTRACT-001, source
  files in CONTRACT-007; graph exports and the query port are in CONTRACT-005.
- Storage systems: catalog segments and source files in git, an ignored originals
  cache, a restricted store, a SQLite index, and generated outputs.
- Main concerns: one source of truth, deterministic rebuild, a chain from each
  original to each citation, restricted material, three operating systems.
- Data Architecture, the HELIX artifact for data pipelines, is not applicable:
  Stemma has no pipeline platform or medallion layers.

## Entities and Stores

| Entity or Store | Purpose | Key Fields | Volume / Growth | Notes |
|-----------------|---------|------------|-----------------|-------|
| Catalog segments | The evidence graph and source of truth | `id`, `kind` (CONTRACT-001 C) | Thousands of questions, each with thousands of references. One file per record does not meet that | In git; immutable JSON Lines. Current heads are the records (ADR-002) |
| `stemma.json`, `rules.md` | Settings, trim size, and standing rules | `project_id`, rule IDs | One each | In git |
| `manuscript/` | Stemma's copy of the manuscript, marked-up Markdown (CONTRACT-006) | chapter ID file names | One book | In git; takeover and fixes write here, never to originals |
| Source files | Each captured source's whole text, one `text.md` of marked parts (CONTRACT-007) | manifest `id`, part digests | The worked example holds 12,824,216 bytes in 5,022 parts across fourteen sources | In git under `sources/`. One `text.md` per source (ADR-010) |
| Originals cache | Originals fetched or supplied for conversion and comparison | SHA-256 | As large as the originals | `.stemma/originals/`, ignored; nothing depends on it |
| Restricted store | Exact restricted coordinates | location ID | Small | Outside the project |
| Saved lookups | Catalogue and identifier responses that checks read | source, identifier, query, date | Per lookup | `resolution` records, in git, with the response |
| SQLite index (not built) | Disposable queries | record ID | Proportional to records | `.stemma/`, ignored |
| Reports | Latest check reports | corpus digest | Per run | `.stemma/`, ignored |
| Build outputs | PDFs, packages, build records | commit, report digest | Per build | `build/`, ignored; an author keeps releases deliberately |
| Graph export | arras module, graph, manifest, optional offline page | corpus digest, audience | Grows with records | `build/graph/`; never committed |

### What the repository holds

| Data | Committed |
|---|---|
| The graph as catalog segments, settings, rules, manuscript text | Yes |
| The whole text of every captured source, as source files | Yes. Anyone who can read the repository can read it |
| Passage quotes and note extracts | Yes, inside records |
| Preserved legacy values | Yes, inside records, as imported |
| Originals: binaries, page images, paper | Never; tied to the text by hash and size, or by description and where held |
| Restricted exact values, and hashes of them | Never |
| Index and reports | Never |
| Generated browser graph, typeset outputs | Never; rebuilt when needed |

Current heads are canonical. After a fresh clone, `graph export --audience author
--page` rebuilds the browser graph from the repository alone (CONTRACT-005 C).
An export is never edited or read back.

### Source files and originals

- A source file is the working text of one captured original: its manifest is a
  `source_text` record, and its parts are marked spans of one `text.md`
  (CONTRACT-007, ADR-010). Every check, excerpt, build, and view reads these
  files. Part files remain readable until that source is migrated.
- Originals are never committed. An `upstream` record keeps the address,
  retrieval time, hash, size, and identifiers of each fetched or supplied
  original; the manifest keeps the hash and size of what was converted, or the
  description and holder of a paper or physical original.
- An upstream record may list other locations of the same original, in order
  (FR-98; CONTRACT-001 G): live and archive addresses, and private copies named
  by a label. They are references; no copy is committed and no path of a private
  copy is recorded. A location's bytes count only when their digest is the
  original's.
- A copy of a project may hold a source file's manifest without its parts. That
  text is "not held" (FR-104): checks say they could not check what rests on it
  (CONTRACT-002 C), and `ingest` writes the parts again from the original only
  when every part has its recorded digest (CONTRACT-007 H).
- Verifying against an original is optional. Given the file, by path or from the
  originals cache, `source verify` and `ingest` match its hash, convert it again
  with the recorded settings, and record the comparison. ADR-014 stores the
  part set once and lists only parts that differ. A run that lists every part
  stays valid. The writer still stores a row per part.
- A part edited by hand is reported until `source seal` records the new digests.
  git keeps the history. Reviews and comparison runs bind to page text digests,
  so they go stale on a change of words and not on a change of layout.
- Retiring a source file rewrites only its manifest. Removing text from git
  history is the author's step.
- The repository holds no binary of a source. A book's own image files (FR-58)
  are the author's files, named by path and hash in their image records.

## Relationships

Allowed target kinds for each reference are in the UMF schema's relationships.
The ones that shape storage:

| From | To | Type | Cardinality | On Delete |
|------|----|------|-------------|-----------|
| upstream | source | original of | N:1 | Kept as history |
| source_text | source | text of | N:1 | RESTRICT: retire, flag dependants |
| passage | source_text, source | anchored in page or section digests | N:1 each | RESTRICT |
| citation | passage | quotes | N:1 | RESTRICT |
| resolution | source | catalogue response about | N:1 | Kept |
| text_review, comparison_run | source_text, source | judged or compared pages at digests | N:1 | Kept; stale when the pages change |
| note | passage, source | reports | N:M, N:1 | RESTRICT |
| attestation | claim, note or passage | evidence with stance | N:1 each | RESTRICT |
| inference | claims or attestations; claim or inference | argument relation | N:M; N:1 | RESTRICT |
| citation | source, claims | occurrence | N:1, N:M | RESTRICT |
| round_choice | citation or intake item; sources; claims | author's resolution | N:1 | Kept as history |
| review_comment | claim | outside comment | N:1 | Kept; marked when claim text differs |
| support_record | claim, passage | saved verdict | N:1 each | Kept; becomes stale |
| annotation | sentence and source, one item of any kind, or only the finding | explains or dismisses a finding | N:1 | Kept; ends when bound content changes |
| plan, ai_activity, audit_finding, governing, voice, image, and other feature records | chapters, claims, sources | CONTRACT-001 G | N:M | Kept |
| place records | place, evidence | sourced assertion | N:1, N:M | RESTRICT |

Deletion is retirement: a `put` of the full body, with `retired` set, the
citation key, and `replaced_by` kept (CONTRACT-001). The earlier line stays.
There is no bodyless delete. A reference to a retired id stays linkable and is
reported. Two heads are `record.clash`. Removing a current line outside that
`put` does not retire the id, and a surviving line whose `prev` is then missing
makes the catalog incomplete.

## Access Patterns and Constraints

| Access Pattern | Frequency | Performance Need | Supporting Index or Cache |
|----------------|-----------|------------------|---------------------------|
| Record by ID or citation key | Constant | Interactive | `record`, `source_key` |
| Changed records, parts, and dependants (FR-10, FR-31) | Each agent edit | Within the `check --changed` target | Digest comparison, reverse `link` closure |
| Uncited entries, incomplete claims, stale support | Each check | Seconds | `link` anti-joins |
| Search names, titles, claims, and optionally passages across scripts | Often | Interactive | Folded `search_text` |
| Evidence chain, argument and map subgraphs | Views | Interactive | `link` traversal |
| Full export | On request | Seconds | Ordered scans |
| Quotation matching | Each affected check | Bounded by cited sources | Source file streams, per-run cache |

Logical index tables (internal; they may change with the index version):

| Table | Primary key | Content |
|---|---|---|
| `meta` | name | Index schema version, corpus digest, fold profile |
| `record` | id | Kind, record digest, canonical JSON, retired flag. Segment path and line are a lookup aid and are omitted from `index dump` |
| `link` | source ID, field path, ordinal | Target ID and expected kinds |
| `source_key` | folded key | Source ID, alias flag |
| `search_text` | record ID, field | Text under `search-fold` |
| `problem` | path, code | Load errors |

A full-text virtual table may be built over `search_text`.

**Rebuild determinism**

- Input is only the current heads, source files, `stemma.json`, and `rules.md`. The index holds
  no fact of its own: no generated ID, sequence, or timestamp.
- Heads are the digest-set difference of `prev` (CONTRACT-001). File names,
  line order, and clocks do not choose a head. Other files are processed in
  path order by code point, never directory order.
- `index dump` omits segment path, line, and the physical corpus digest from
  `meta`. It reports physical load problems separately. Two dumps of the same
  heads compare equal when only the catalog's file layout differs. A missing or
  cut-short segment makes the catalog incomplete.
- `index dump` writes each logical table in the order above, rows sorted by
  primary key by code point, one canonical JSON object per line, LF. It excludes
  full-text structures and anything machine specific.
- Two rebuilds, and an incremental refresh against a rebuild, MUST give equal
  dumps. Database bytes are not compared: they differed between runtimes, and on
  macOS Bun uses the system SQLite, so a Bun pin does not pin SQLite.
- Sorting and folding are Stemma code, not SQLite collations or tokenizers.
  `search-fold` is versioned; a version change forces a rebuild.
- Before a query, the corpus digest is compared with the indexed one. A
  difference refreshes the index or fails with `index_stale`. File times are not
  trusted as proof of sameness.
- A schema or fold version change deletes and rebuilds the index.
- Change flags and staleness also depend on inputs that are not references:
  citation keys, part digests, rules, settings, and saved resolutions. The
  closure includes them.

A relational interface specification (UMF TableSpec per table) is omitted: no
other component reads these tables, and the `GraphStore` port is the interface.
The graph engine design revisits this if the schema becomes long-lived, as does
the `relational-data-modeling` concern.

Evidence: a one-file indexer rebuilt 25,000 synthetic records in about 1 s with
equal dumps across rebuilds and two runtimes on one macOS system. Full-text
search alone found 3 of 12 diacritic cases; a custom fold found 12 of 12 on six
seeded phrases. Hashing every record before each query, incremental refresh, and
other systems are unmeasured.

**Consistency**

- One writer: a project lock covers commands that write. Agent and hand edits
  bypass it, so every command validates what it reads.
- A multi-record command writes all files to a staging directory, validates the
  resulting graph, writes a journal of intended renames under `.stemma/`, then
  renames. An interrupted write is completed or rolled back at the next command.
  The lock is built (CONTRACT-002 A says which commands take it). The staged,
  journaled write is built for conversions, takeover, library import, and the
  commands of CONTRACT-002 B3; it checks the paths and the bytes it replaces, not
  the resulting graph. Other commands replace one file at a time. Atomicity
  across three file systems is unproven.
- Pending catalog saves have a separate local record after publishing. Keep
  the worktree, starting HEAD, and expected paths and hashes until Git commits
  them or the author explicitly discards the pending save. Match committed
  files by content. Report pending saves separately from committed damage,
  and keep pending records scoped to their worktree and branch lineage.
- Compare worktree identities and containment with native real paths. Windows
  short and long names must share a write lock and pending-save record.
  Read older pending records by resolving their stored worktree too. The
  saved originals list is the file named by the hash of the project's native
  real path. That file is the list whenever it exists, including when it
  cannot be read. Only when it does not exist, and only when the name
  differs, the one file named by the hash of the non-native real path (the
  name version 0.0.29 used) is read if that file exists, with the same checks
  as a damaged native file. Writes always go to the native-key file and
  record the native path. The older file is never changed or deleted. Writing
  an empty list writes an empty native-key file when that older file exists,
  and removes the native-key file when none exists. Reading that empty
  native-key file gives an empty list. One lock, on the native-key file,
  covers the update. A list saved by 0.0.29 under a second spelling of the
  path may have to be added again.
- File handles opened for storage reads and writes are closed before renaming
  or removing those files. A failed migration rename leaves its journal for
  recovery. There is no directory fsync; process-interruption tests do not
  prove durability after power loss.
- After a git merge, `validate` reports duplicate keys, dangling references, and
  conflict markers. Correctness does not depend on a custom merge driver.

The 2026-12-12 storage checks used Bun 1.4.5 and Git 2.56.1 on arm64
macOS 27.2.1. Synthetic checks exercised CRLF legacy files, LF catalog
checkout under `core.autocrlf=true`, a failed manifest replacement followed
by journal recovery, and reset/clean undo. An injected `EPERM` tests the
recovery path, not Windows sharing semantics. Execution of these fixes on
Windows, Linux and macOS 15 remains untested. Real Windows short names,
sharing locks and long paths remain unproven.

## Validation and Security

| Field or Data Type | Rules / Classification | Protection or Error Handling |
|--------------------|------------------------|------------------------------|
| All records | Schema and CONTRACT-001 rules | Reject on read; no partial repair |
| Record file names | Lowercase prefix and token | Safe on case-insensitive systems and Windows |
| Source text, library fields, manuscript text, resolver payloads | Untrusted data | Size limits, no execution, never instructions |
| Rights fields | Optional metadata the author states | They gate nothing |
| Source files and excerpts in records | Often copyrighted | In the author's repository; reviewer packages leave out source files unless asked |
| Source text quoted in check evidence | Often copyrighted | Classed `source_text`; shortened in a report that leaves the project (CONTRACT-002 E1) |
| Reviewer comment files | Untrusted | Limits, plain text only, writes only comment records |
| Restricted coordinates | Sensitive; only locations marked restricted | Outside store, no derived hash; the agent reads it only when a task needs exact values, which then reach its model; structured values excluded from outputs. Release and package scans warn of stray coordinates. Unmarked locations are public; other identifiers can still disclose a site |
| Place names and prose | Can disclose a site | Scan reports listed forms only; author review |
| Review marks, support records, annotations, text reviews, comparison runs | Records of what was said, judged, or compared | Not forgery-proof; applicability and staleness recomputed |

The restricted store is not encrypted by Stemma. Its protection is the author's
account and disk protection.

## Migration Strategy

- Tooling: a versioned `migrate` step in the command line, one per format
  increment. The catalog migration uses this command, and automatic conversion
  runs the same `planMigration` and `writeMigration` path
  (`plan-2026-12-12-auto-convert.md`). The index is rebuilt.
- Approach: explicit `migrate --list` lists every file change and the review
  marks, support records, confirmations, and annotations that will end, and
  writes nothing; `migrate --apply` with that list's digest writes them
  (CONTRACT-002 B). Automatic conversion runs through that same path when a
  project-writing command opens an eligible old project under the write lock,
  never weakening any safety check of `migrate`; read-only commands, `browse`,
  MCP tools, `fmt`, output-only builds, `ledger sheet`, `migrate`, and
  `catalog` maintenance commands never auto-convert. Where `migrate` refuses,
  automatic conversion refuses too, leaves the project usable in the old
  format, and says why once on standard error. A migration is deterministic and
  repeatable, needs a project whose records are valid, writes through the
  staged write above, and reports every changed file. Running it twice changes
  nothing. It preserves `legacy`, `x`, unknown fields, and IDs. It changes no
  source text, and it never rewrites a binding to keep one alive.
- Rollback: the author commits before migrating, and rollback is git. `migrate`
  requires a clean committed project tree on a branch, with no merge, rebase,
  or other Git operation in progress, before publishing. Conversion raises
  `stemma.json` from `format: 0` to `format: 1`, so older Stemma releases
  (`<= 0.0.29`) exit 3 with `version_unsupported` instead of misreading the
  converted layout; Stemma 0.0.30+ reads both `format: 0` and `format: 1`.
  Automatic conversion also refuses on branches that have diverged in records,
  sources, or catalog from upstream, the default branch, or another local
  branch (`plan-2026-12-12-auto-convert.md`).
  The storage migration's pin, staged check, replay, unmigrated branch, and
  revert limits are the storage plan. A revert that drops a line a later line
  names leaves the catalog incomplete.
- Backfill or cleanup: takeover is an import (CONTRACT-003), not a migration.
  The move from the disposable index to the graph engine needs no data
  migration.

## Schema Basis

The record model is the UMF document named in `ddx.schemas`; CONTRACT-001 lists
reuse, local additions, limits, and validation evidence. The graph module is a
generated projection (CONTRACT-005). Index tables are internal.

## Cross-References

- Architecture: module ownership and ports.
- CONTRACT-001, CONTRACT-003, CONTRACT-005, CONTRACT-007: exact shapes and
  rules.
- Data quality expectations: not authored; the check catalogue in CONTRACT-002
  is the executable rule set.
