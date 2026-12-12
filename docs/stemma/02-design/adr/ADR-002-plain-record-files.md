---
ddx:
  id: stemma.adr-002
  type: adr
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
---

# ADR-002: Stemma records are canonical JSON in immutable segments

## Problem

References and all supporting data form a graph (FR-62). The format must hold
what legacy bibliography formats cannot, and must diff, merge, and outlive any
one tool. UMF is the DocumentDrivenDX schema format. A catalog of thousands of
questions, each with thousands of references, cannot be one file per record.

## Decision

We will make Stemma's own graph records the official format: canonical JSON
defined in UMF, stored in git as immutable JSON Lines segments (CONTRACT-001).
The owner accepted this on 2026-12-11. Legacy bibliography formats are imports
and exports. Importing a legacy library and exporting the same format keeps its
information; layout may change. Indexes, graph databases, and arras graph files
are derived and rebuild from the current heads of those segments.

A `source_text` record stays the front matter of its manifest (CONTRACT-007).
Every other record is a line in `catalog/`. There is no committed file per
record id.

## Why We Chose This

### Over one canonical JSON file per record

That file is easy to open, hand-edit, and diff. It does not meet the catalog
this project is for. A local clone of 200,000 synthetic citation files took
75.945 seconds, and committing them took 150.327 seconds. The same shape at
25,000,000 files was not built. From that 200,000-file rate it would be about
95 GiB of allocated blocks and about 9,500 seconds to clone.

One synthetic save of 1,000,000 citations, split at the cap, made eight segments.
CONTRACT-001 bounds the normalized file count by stored bytes. Compaction joins
similarly sized small files and preserves each operation. Git's tree records the
expected files. The storage plan measures many saves and the resulting history.

The owner accepted the losses: no per-record file to open or hand-edit,
a reader to find a record, and same-record branch edits that merge silently in
git. `record.clash` reports those clashes (CONTRACT-002). Stemma does not pick
a head.

### Over holding the records inside a UMF extension vocabulary

Research reading of UMF found that it chiefly describes structures, and that
holding a corpus would need upstream work on cross-file references and stable
rewriting.

### Over a web-standards graph without UMF

It would give up the family schema tool, and arras would still need a UMF
definition file.

### Over a legacy bibliography format as the official record

Legacy formats cannot hold passages, claims, constructs, places, or their
links.

### Over a separate pack framing

Given the same immutable-segment rule, packs measured the same as JSON Lines.
An append-only pack that both branches extend still conflicts. Packs are not a
format.

## Consequences

**Good**: Records stay canonical JSON. Saves create immutable segments.
Compaction reduces the number of small files without losing ancestry. Indexes
and databases stay rebuildable.

**Trade-offs**: There is no per-record file to open or hand-edit. Finding a
record needs a reader. Two branches that change the same record merge silently
in git, and Stemma must report the clash. A segment near the 48 MiB cap is not
a useful review diff. Stemma owns the converters and must keep unrecognized
legacy values. Exporting Stemma data to a legacy format may lose what that
format cannot hold.

**Drift signals to watch**: A fact stored only in a database. A model field
dropped because a legacy format lacks it. A new save that appends to a
committed segment. A committed tree that still has `records/<kind>/<id>.json`
beside `catalog/`. A clash that git shows as a clean merge and no check names.

## Assumptions

- UMF can express the record types: an unsupported tagged variant or constraint
  would invalidate this. A feasibility test accepted two broken definitions that
  the arras loader rejected, so UMF validation alone is not enough.
- The million-citation timings used synthetic repeated sentences. They are not
  a forecast for records that hold long quotations.

## Validation

**Result**: not tested
**Evidence**: A feasibility test wrote hard humanities records as canonical JSON
on one system with synthetic data. The segment timings are in the storage plan.
They used synthetic citations, not the product writer. The product writer still
stores one JSON file per record. 25,000,000 citations were extrapolated, not
built.

The storage plan reports standalone model results and their limits.
