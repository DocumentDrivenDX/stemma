---
ddx:
  id: stemma.adr-014
  type: adr
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
    - stemma.adr-010
    - CONTRACT-001
---

# ADR-014: A comparison stores the part set once, and only the parts that differ

## Problem

A comparison run stores every part of a source: the compared digest, a word
count, agreement in thousandths, and the differing readings. In the worked
example every part agrees, each of fourteen sources has two runs, and those
runs are 2,258,914 bytes of inventories the manifest already identifies by
digest. `source verify` writes a new run on every call, so a second verify of
an unchanged source adds another full inventory. Passage text is a different
cost: the example's 125 passages hold 18,542 bytes of `quote.exact`.

## Decision

We will keep one new comparison for a given source text, compared page ranges
and their digest, method and digest profile, tool versions, and other-input
identity. The
owner accepted the short form on 2026-12-11. The record shape is CONTRACT-001.

`pages` lists only differing parts inside that scope. An index outside the
scope does not count as agreeing. A run that already lists every part stays
valid and is not rewritten. `quote.exact` stays on the passage.

## Why We Chose This

### Over a row for every agreeing part
The row repeats work the manifest and the part digest already do. When nothing
differs, the row's difference list is empty. The worked example stores that
inventory twice for each source.

### Over deleting the passage quotation
FR-90 requires the captured words on the passage. A project that does not hold
the part text can still show them. The copy is small beside the part text.

### Over dropping front matter that varies by part
`undetermined` and `columns` vary inside a source in the worked example. They
are facts about that part. This decision does not move them.

## Consequences

**Good**: A second verify of an unchanged source writes nothing. A clean
comparison is one short record. A disagreement stays attached to the part that
differs.

**Trade-offs**: CONTRACT-001, the record schema, `planComparison`, `currentRun`,
coverage, and `source.original` change together. A reader keeps accepting a run
that lists every part. Coverage counts agreement only inside the recorded
scope, and uses the run's scope totals when it needs a denominator. The schema
file changes with the writer, because generating it rewrites product code.

**Drift signals to watch**: A clean run that again lists every part. A new copy
of part text added to a comparison, a support record, or a citation beyond the
passage quotation FR-90 already requires.

## Assumptions

- The two runs on each worked-example source repeat the same part digests and
  differ by tool version. A full read of the fourteen pairs on 2026-12-11 found
  that, and all 10,044 page rows agreed. A pair whose page rows actually differ
  would still be two comparisons, and this decision would keep both. Because the
  tool version differs, this decision also keeps both of these pairs. It drops
  the agreeing rows, not the second run.

## Validation

**Result**: not tested
**Evidence**: On 2026-12-11 the worked example's 28 runs held 2,258,914 bytes
and 10,044 page rows, every row at agreement 1000 with an empty difference list.
Slimming each run to its part-set digest and an empty page list measures 12,842
bytes. The writer stores the short form, and a repeated comparison writes
nothing (`tests/sources-review.test.ts`, "ADR-014"); the worked example's runs
have not been measured again.

## Concern Impact

- **No concern impact**: The decision applies `plain-file-graph` and
  `citation-integrity`. Source text stays in the repository.
