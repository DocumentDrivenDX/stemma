---
ddx:
  id: stemma.adr-006
  type: adr
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
---

# ADR-006: Build an arras-compatible graph engine off the pilot path

## Problem

The graph needs queries and a service for arras, the DocumentDrivenDX graph
application. The family has no local graph engine in TypeScript.

## Decision

We will build a graph engine compatible with arras, in TypeScript on Bun and
SQLite, as a family contribution. Its first scope is the data reads that arras's
static browser needs, with no writes. Writes and wider server compatibility come
later. Its database is rebuildable from the current heads of the catalog
segments (ADR-002, CONTRACT-001).

The graph generated for the browser is not committed and is rebuilt when needed.
Those segments are official. The owner accepted this on 2026-12-11. The first
pilot does not wait for the engine. It reads those heads with a disposable index.

Truss, the DocumentDrivenDX storage engine, is a derived working store when a
deployment uses it. Git remains the official copy. Stemma loads a validated
projection of the resolved heads, reports omissions, and rebuilds when the
projection and Git disagree. A partial or stale projection is unavailable as
current data. The adapter and write-back are follow-up work in the storage plan.

## Why We Chose This

### Over rebuilding from one JSON file per record

That rebuild matches a catalog a person can open file by file. ADR-002 rejects
that layout at the target scale. The engine follows the official heads.

### Over a generated graph file and disposable index only

That meets the measured pilot queries with less work, but leaves the family
without a local engine.

### Over a first engine with writes and the full arras server interface

It is much more work than the reads the explorer needs first.

### Over a thin read-only backend with no engine of its own

It would give fresher views and leave the family without the engine that later
adds writes and wider server compatibility.

### Over building the engine before the pilot

It would delay author feedback on checks and takeover.

### Over treating Truss as the official copy

A working store can be rebuilt. The clone that travels with the book is git.

## Consequences

**Good**: The family gains a local engine, the pilot is not blocked, and the
repository holds no generated graph that can go stale or conflict on merge.

**Trade-offs**: A large body of work, and a later switch from the disposable
index. Current contracts of Truss require PostgreSQL tables, so the engine may
be a separate component. arras restricts keys, link properties, and relationship
end types, which the design must resolve. A checkout holds no ready browser
graph; it has to be rebuilt first. Loading Truss is Stemma's work, one way,
from a validated git snapshot. Truss does not read JSON Lines or git.

The native pilot uses the disposable index. Truss is optional and is not that
pilot.

**Drift signals to watch**: A write that exists only in the database. A pilot
feature blocked on the engine. A check that treats a Truss key as official
while the segment head differs.

## Assumptions

- The reads arras's static browser needs form a bounded interface: if they
  cannot be served without wider server behavior, the first scope grows.

## Validation

**Result**: not tested
**Evidence**: The engine is not built. The product index still reads one JSON
file per record. A throwaway model resolved clashes from line links, including
after compaction, and did not use a bodyless delete. It did not call Truss.
Truss 0.0.58 was read, not modified.
