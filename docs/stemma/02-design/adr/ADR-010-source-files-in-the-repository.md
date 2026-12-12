---
ddx:
  id: stemma.adr-010
  type: adr
  activity: design
  authoring:
    home: repo
  depends_on:
    - stemma.prd
    - stemma.adr-002
---

# ADR-010: Each source is one marked text file in the repository

## Problem

The author's repository has to capture the whole body of research behind a book,
so that a finished output can be traced to it and checked again from a clone
(FR-6, FR-85). Originals are binaries or paper. Checks must also verify that a
conversion is complete and in order, and that a cited page is the right one,
which flat extracted text cannot show (FR-87). One file per page makes a
multi-page corpus hundreds of thousands of files.

## Decision

We will hold every captured source in the author's repository as Markdown with
Stemma annotations: one directory for each conversion, a `source.md` manifest,
and one `text.md` for that source (CONTRACT-007). The owner accepted this on
2026-12-11. Each part keeps its front matter and starts at a marker line. The
part digest covers the part bytes, not the marker. A directory holds `text.md`
or the older part files, not both.

Binaries and paper originals stay outside the repository and are tied by
content hash and size, or by a description and where they are held. Checks,
excerpts, builds, and the explorer read the source files. A copy of a project
may hold a source's records and manifest and not its text. What needs that text
is then reported as not held and could not be checked (FR-104, CONTRACT-007 H).
Verifying against an original held elsewhere is optional, by path and digest.

Text-native originals are the core path: plain text, Markdown, HTML, EPUB, DOCX,
and text-layer PDF, whether from a library such as Project Gutenberg or supplied
by the author. Recognized text from scans is secondary and labelled as such.
Source text comes only from deterministic converters, a recognition tool, or a
person. No language model produces or corrects it, so that errors stay
recognizable transcription errors that checks, comparisons, and reviews can find.

Stemma drives four stages, and Claude runs them for the author. Those stages
capture upstream sources, convert and reverify them, capture the references,
and assemble the outputs.

## Why We Chose This

### Over one file for each page or section

Page boundaries stay, and a person can still read one part. The file count does
not. The worked example is 5,022 part files for 14 sources. Slicing `text.md`
at the marker gave those same bytes for every part, so the digest matches the
part file. The owner chose to do this now, not after a later ADR change.

### Over a private content store outside the repository

The research behind the book would not travel with it. A clone could check
nothing, and the record would depend on one person's backups.

### Over committing the originals

Binaries do not compare in git and grow without bound, and paper cannot be
committed.

### Over one unmarked text file for each source

Page boundaries, running heads, footnotes, and page numbers would be mixed or
lost. Completeness and page claims could not be verified from the repository.
The marker names each part. The recorded length is the boundary.

### Over a structured JSON text format

An author could not comfortably read or correct it.

### Over a pack framing

A shared pack that both branches extend conflicts. Packs are not a format.
`text.md` is ordinary Markdown.

## Consequences

**Good**: A clone that holds the source files holds the text every check reads.
A multi-page source is one file. Corrections and comparisons are visible in git.
A missing, reordered, or edited part is detected by script. The part digest is
unchanged from the part-file bytes.

**Trade-offs**: The repository holds full source texts, many under copyright, and
anyone who can read it can read them. A one-line correction is a diff of a large
`text.md`. Layout that a converter cannot determine stays marked undetermined.
Stemma owns the format and its converters. A conversion can be wrong, so what
was compared with the original is recorded and shown.

The slice length is the boundary, so a marker-shaped line inside a part stays
body (CONTRACT-007). A new conversion still writes `<` as `&lt;`. A wholly
absent `text.md` is text not held. A short or altered `text.md` is damage.

**Drift signals to watch**: A binary anywhere in the repository (`project.binary`
reports it). A check that needs a file outside the clone to read text. A
converter that assigns structure with no stated rule. A part edited and not
sealed. A directory that holds both `text.md` and part files.

## Assumptions

- Source texts for a book stay small enough for git: a corpus of many hundred
  megabytes of text would invalidate this.
- Text-native files, existing text layers, and text the author supplies cover
  most sources authors hold: many image-only or paper originals would call for a
  built-in recognition engine (SD-002).
- The slice evidence is the worked example on one macOS system. It is not a
  test of the product converter.

## Validation

**Result**: partly tested
**Evidence**: The worked example converts public originals into source files on
one macOS system, and the checks run from the committed files. A marker plus
the part-file bytes sliced back to those bytes for all 5,022 parts. The product
converter still writes one file per part. Large corpora, other systems, and an
author's own material are untested.

## Concern Impact

- **No concern impact**: The decision applies `plain-file-graph`,
  `citation-integrity`, `deterministic-checks`, and `security-owasp`. It
  narrows `rights-and-permissions` to recording what the author states.
