---
ddx:
  id: stemma.adr-013
  type: adr
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
    - stemma.adr-003
    - stemma.adr-009
---

# ADR-013: Documents outside the manuscript are cited through records and only read

## Problem

Stemma checks citations and quotations, and traces sentences, only in chapter
files under `manuscript/`, written in Stemma's own markup (CONTRACT-006). A
Stemma project can also be the evidence layer for documents it did not write:
a host repository keeps its Stemma project in a subfolder, and its own Markdown
documents in a sibling folder. Those documents carry YAML front matter, are
governed by another tool, and may be sealed, so that changing one byte breaks
the seal. In a pilot, such a project captured 25 web pages and 46 passages for
documents of this kind, and nothing could tell when a document's sentence no
longer said what its records said it did.

Two questions follow. How does Stemma find these documents, and how does a
citation look in a file that was not written for Stemma?

## Decision

1. **Roots.** `stemma.json` may name document roots: `documents`, a list of
   glob patterns relative to the project folder, which may begin with `../`
   and so reach outside it, such as `../docs/**/*.md` (CONTRACT-001 G,
   "Documents outside the manuscript").
2. **Read only.** Stemma reads files under those roots and never writes,
   formats, renames, normalizes or deletes one, in any command. Nothing it
   writes names a document's bytes as something to fix.
3. **A ledger, not markup.** A citation in such a document is a `citation`
   record that names the document in `document` and binds the sentence as any
   citation record does (`sentence.text` and its digest, CONTRACT-001 E). The
   document carries no Stemma syntax. `report record` writes these records from
   a report's sentences (CONTRACT-002 B11), and `record add citation` writes
   one.
4. **Checks.** `check` reads each named document and reports, under
   `document.sentence` (CONTRACT-002 C): a recorded sentence the document no
   longer holds, as stale; words the sentence quotes that no passage it cites
   holds; and a root that matches no file. The citation records are checked as
   recorded by every other citation check, as when a project has no manuscript.

## Why We Chose This

### Over inline citation keys

Writing `[@key, page="12"]` into the document would let the reader of
CONTRACT-006 find citations as it does in a chapter. But the document belongs to
another tool: adding the keys changes a sealed file, renders as literal brackets
in that tool and on a code host, and asks every other writer of the document to
learn Stemma markup. CONTRACT-006 is also strict by design, and refuses HTML,
front matter and most of the Markdown such documents use.

### Over an HTML comment beside each sentence

A comment such as `<!-- stemma: psg-… -->` is hidden when the document is shown,
so it costs readers nothing. It still changes the file, breaking a seal, and it
moves with edits in ways nobody sees: a comment left beside a rewritten sentence
looks bound and is not. The record's sentence digest says exactly when the
words changed.

### Over front matter

Front matter is per document. It can say that a document rests on certain
sources, but not which sentence rests on which passage, and writing it changes
the file as the other forms do.

### For the sidecar ledger

Records are already the source of truth (ADR-002), and `report record` already
binds a report's sentences to passages this way. The ledger needs nothing from
the document's own tool, works for a sealed file, and turns a changed sentence
into a finding instead of a silent drift.

## Consequences

**Good**: A project can stand behind documents it does not own. A sealed file is
never at risk from Stemma. Recording a sentence and checking it use the commands
and records that already exist.

**Trade-offs**: The ledger names sentences by their words, so it cannot tell
which of two identical sentences in one document it means, and a sentence that
is edited becomes stale until it is recorded again; no command yet rebinds a
stale record. Sentences of a document that no record names are not read: an
uncited quotation in one is not found. Front matter is not read for metadata.

**Drift signals to watch**: any command that opens a document root for writing;
a finding whose suggestion is to edit the sealed file in place rather than
through its own tool; citation syntax proposed for documents outside the
manuscript.

## Assumptions

- A document's sentence is found by its words once Markdown markup is set
  aside (emphasis, code spans, link targets, heading and list markers, HTML
  comments and tags): if writers record sentences with markup in them, or the
  documents use markup this leaves in place, sentences will read as stale when
  they are not.
- A glob relative to the project folder is enough to name the documents: if a
  host keeps them where no relative path reaches, or a project is moved apart
  from them, roots need another form.

## Validation

**Result**: not tested on an author's real project. Tested on invented
documents with front matter, in a project in a subfolder of a temporary
repository.
