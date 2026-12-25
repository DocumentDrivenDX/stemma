---
ddx:
  id: stemma.research-graph-plan
  type: plan
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - FEAT-011
    - stemma.adr-002
    - stemma.adr-006
    - stemma.adr-012
    - CONTRACT-005
    - SD-011
    - stemma.architecture
    - stemma.data-design
    - stemma.storage-layout-plan
---

# Plan: The research graph on Truss and the family libraries

**Status**: proposed. Nothing here changes a specification until the product
owner accepts it; the spec changes it would bring are listed below.

## Why

The product owner decided: "Queue up the implementing, stemma needs to start
leveraging truss and friends for the research graph." The planned index and
engine (FEAT-011 IDX-03, IDX-04, IDX-06, ENG-01 to ENG-05) are therefore
neither deferred nor dropped: they are built, on the family libraries instead
of on a store Stemma writes itself.

The specifications say otherwise today. ENG-01, FR-63, ADR-006, and
CONTRACT-005 I require an engine Stemma writes in TypeScript on SQLite;
FEAT-011 and US-089 put "claiming conformance to Truss" out of scope; Truss is
only an optional derived store (ADR-006, storage plan item 6). This plan says
how the graph sits on the family libraries and what has to change.

## Starting point in the code

- Every command loads the whole corpus into memory (`loadCorpus` in
  `packages/records`). Checks, `check --changed` (`dependants` in
  `packages/core`), the export, and the local server read that memory.
- `packages/graph` is pure: it projects the corpus into arras files and holds no
  store. There is no `GraphStore` port, no index, and no engine. SQLite appears
  only in `doctor`, which reports its version.
- The local server (CONTRACT-005 M) runs arras's static executor over an export
  held in memory, and its search is a scan (ADR-012).

## Design

| Layer | Holds | Official? |
|---|---|---|
| Git: catalog segment heads and source files (ADR-002, CONTRACT-001) | Every fact | Yes, the only official copy |
| UMF: the record schema (`stemma-record.umf.json`) | Record definitions; Stemma generates from it the definition Truss is given, as it generates the arras module today | Definitions only |
| Truss | A derived working store of the graph, loaded one way from validated heads | No; rebuildable, deletable |
| Weft | Compiles graph reads (the `GraphStore` operations and arras's reads) into queries over Truss | No state |
| Ashlar | Not used, unless Truss needs it for its tables | — |

1. **Git stays the official copy.** Nothing in Truss is a fact that Git lacks
   (IDX-02). Stemma writes to Git first and then loads; it never reads a fact
   back from Truss into a record, a check, or a build decision (CONTRACT-005 A).
2. **Stemma owns the load.** An adapter in `packages/graph` turns the current
   heads into deterministic, dependency-ordered batches, tagged with the corpus
   digest and data identity. A repeated or interrupted load gives the same
   result; branch switches and reverts rebuild from Git (storage plan item 6).
3. **Freshness by content.** Truss records which corpus digest it holds. Before
   a read, Stemma compares it with the current one; a difference reloads or
   returns `index_stale` (IDX-03, BR-1109). A partial load is not current.
4. **One read port.** `core` gains `GraphStore` (CONTRACT-005 H). It has two
   implementations that pass one conformance suite: an in-memory store over
   the loaded corpus, for every P0 feature, and the Truss store, read through
   Weft, which is the graph engine of FR-63. No P0 feature needs Truss (ENG-04).
5. **Comparison by dump.** Both stores produce the canonical logical dump of
   the Data Design. Two loads of the same heads give equal dumps (IDX-04);
   bytes in Truss are not compared.
6. **arras reads first.** The engine's first scope stays the reads of arras's
   static profile, with writes refused (ENG-05, CONTRACT-005 I). The local
   server keeps the static executor until the Truss engine passes the same read
   corpus; then it may answer behind the same surface.
7. **Folding stays Stemma's.** Search folding is Stemma code (IDX-05); Weft
   and Truss are not asked to fold.
8. **Write-back is later.** Truss write-back (storage plan item 7) waits until
   reads are proved; it must not echo an import into Git or drop an export.

### What becomes of the SQLite index and engine

- **The TypeScript-on-SQLite engine is replaced** by Truss read through Weft.
  Its requirements stay: rebuildable (ENG-02), the same content as a direct load
  (ENG-03), arras static reads first (ENG-05), off the pilot path (ENG-04). Only
  the stack in ENG-01 and US-089-AC5 changes.
- **The disposable SQLite index is not built.** The P0 disposable index
  (IDX-06) is the in-memory `GraphStore` over the loaded corpus. That is how
  commands already work, and ADR-012 measured a scan faster than a SQLite
  full-text index. IDX-01 to IDX-04 apply to it unchanged. A persistent local
  index is reconsidered only if a measured project is too slow in memory and
  Truss cannot yet run on the author's computer.

### Risks

- ADR-006 records that Truss's contracts require PostgreSQL tables. Stemma runs
  on the author's computer with Bun and no server, so the Truss engine stays
  optional until Truss can run there or a deployment provides PostgreSQL.
- Truss does not read JSON Lines or Git (ADR-006). The load format and its
  limits are unknown until Truss answers.
- Weft may not compile arras's reads, or may order and page differently from
  arras. The read corpus below decides.

## Spec text that changes if this is accepted

| File | Sentence today | Change |
|---|---|---|
| `01-frame/prd.md` FR-63 | "written in TypeScript on Bun and SQLite, serves the graph from a rebuildable database" | Served from Truss, read through Weft, rebuilt from the heads |
| `01-frame/prd.md` Data/Storage | "SQLite indexes are rebuildable (ADR-002, ADR-006)." | Truss stores and the in-memory index are rebuildable |
| `01-frame/prd.md` Family tools | "Truss ..., Weft ..., and Ashlar ... are candidates that may need porting." | Truss and Weft are used for the graph; Ashlar only if Truss needs it |
| `00-discover/competitive-analysis.md` Graph engine row | "Porting candidates; the engine design decides (ADR-006)" | Truss and Weft chosen |
| `01-frame/features/FEAT-011-...md` ENG-01 | "written in TypeScript on Bun and SQLite" | Truss read through Weft |
| FEAT-011 Dependencies | "External services: UMF, arras, Bun, SQLite." | Add Truss and Weft; drop SQLite |
| FEAT-011 Out of Scope | "Claiming conformance to Truss, a DocumentDrivenDX storage engine." | Removed |
| `01-frame/user-stories/US-088-...md` | "External: SQLite." and the edge case "Different SQLite versions on two systems" | In-memory store; dumps compared |
| `01-frame/user-stories/US-089-...md` | Context "The family has no local graph engine in TypeScript."; AC5 "TypeScript running on Bun with SQLite storage"; Out of Scope "Claiming conformance to Truss." | Truss and Weft stack; out-of-scope line removed |
| `02-design/adr/ADR-006-arras-graph-engine.md` | "We will build a graph engine compatible with arras, in TypeScript on Bun and SQLite, as a family contribution." and "The native pilot uses the disposable index. Truss is optional and is not that pilot." | Amended by a new ADR: the engine is Truss with Weft; Git stays official; the pilot still uses the in-memory index |
| `02-design/adr/ADR-012-local-explorer-server.md` | "A SQLite engine remains the later FEAT-011 engine, with its own conformance suite." | The Truss engine |
| `02-design/contracts/CONTRACT-005-...md` I | "The first engine, in TypeScript on SQLite, serves the data reads ..." | Truss through Weft |
| CONTRACT-005 Proof Status | "`GraphStore`, offline preview data, engine conformance: Design only; a one-file indexer ..." | Restated per slice as built |
| `02-design/architecture.md` Technology table | "Derived index: SQLite through `bun:sqlite` ... later replaced behind one port by the graph engine, also on SQLite." | In-memory index; Truss engine |
| architecture.md diagrams | `Index["SQLite index"]`, `Index["SQLite index (derived)"]` | In-memory index; Truss (derived) |
| architecture.md module map, `packages/graph` | Allowed: "`bun:sqlite` in its index code" | The Truss and Weft clients |
| architecture.md Integration Owners | "SQLite and arras export -> `graph`" | Truss, Weft, and arras export |
| architecture.md decision table | "First engine scope: arras static-profile reads, TypeScript on SQLite, no writes" | "... Truss through Weft, no writes" |
| architecture.md Performance row | "Disposable SQLite index" | In-memory index |
| `02-design/data-design.md` | "a SQLite index" (storage systems); "SQLite index (not built)" (table); the SQLite version notes under Rebuild determinism | In-memory index; Truss as a derived store |
| `02-design/solution-designs/SD-011-...md` | "Disposable SQLite index behind `GraphStore`"; "Read-only engine over a rebuildable SQLite database"; "Approach 2: Disposable SQLite index ..."; "Serve arras's static-profile reads from SQLite."; "`bun:sqlite` with the system SQLite on macOS" | In-memory store; Truss engine |
| `02-design/plan-2026-12-11-storage.md` item 6 | "**Optional Truss adapter.**" | The Truss adapter; still optional for P0 |

## Build slices

| Rank | Slice | Size | Depends on | Proof |
|---|---|---|---|---|
| 1 | `GraphStore` port in `core` and an in-memory store over the loaded corpus: `status`, `get`, `list`, `links`, `dependants`, `search` | M | Nothing | One conformance suite over seeded fixtures; a record edited after load is detected before an answer (US-088-AC2) |
| 2 | Canonical logical dump of the store (`index dump`, Data Design) | S | 1 | Two loads of the same heads give identical dumps (US-088-AC3); dumps agree across compaction |
| 3 | Move `check --changed` and other reverse-link readers onto `GraphStore` | M | 1 | `--changed` against `--all` on randomized edits gives the same subjects |
| 4 | arras read corpus as fixtures: record each static-profile read and the static executor's answer over a seeded export | M | Nothing | The harness passes against arras's own static executor |
| 5 | Spec amendment: new ADR amending ADR-006, and the changes listed above | S | Owner acceptance of this plan | `docs-check` passes; no spec names a Stemma SQLite engine |
| 6 | Truss definition generated from the UMF record schema | M | 5; Truss answers T1, T2; UMF graph answers G1, G2 | Truss accepts the generated definition for every record kind |
| 7 | Truss load adapter: dependency-ordered batches, corpus digest stamp, refusal of a stale or partial load | L | 6; Truss T3 to T5 | Repeated and interrupted loads give the same dump; branch switch reloads |
| 8 | Truss `GraphStore` read through Weft | L | 7; Weft W1, W2 | Passes the slice 1 suite; dump equals the in-memory dump (ENG-03) |
| 9 | arras static reads served from Truss through Weft; writes refused | L | 4, 8; Weft W3 | Every read in the slice 4 corpus matches; a write is not applied (US-089-AC7) |
| 10 | Local server may answer from the Truss engine behind the same surface | M | 9 | The server's tests pass with either backend |
| 11 | Truss write-back (storage plan item 7) | L | 10; Truss T6 | An import cannot echo into Git; a restart neither duplicates nor drops an export |

Slices 1 to 4 need nothing from another repository, and 1 to 3 are already
required by the current specs (IDX-03, IDX-04, IDX-06, CONTRACT-005 H).

## What Stemma needs from other repositories

- **Truss**: a way to run on the author's computer from Bun without a
  PostgreSQL server, or a statement that it cannot (T1); the definition format
  it reads (T2); a load interface with batches, receipts, and payload bounds
  (T3); idempotent and resumable loads (T4); a place to store the loaded corpus
  digest (T5); later, a change feed with transaction identity and cursors (T6).
- **Weft**: compiling the `GraphStore` reads over Truss (W1); a TypeScript entry
  point usable from Bun (W2); compiling arras's static-profile reads with
  arras's ordering and paging (W3).
- **UMF**: whether a graph definition can state several target types on one
  relationship end (G1) and properties on a link (G2), which arras cannot
  (CONTRACT-005 G).
- **arras**: nothing new for this plan; the needs in CONTRACT-005 G stand.
