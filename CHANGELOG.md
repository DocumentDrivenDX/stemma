# Changelog

User-visible changes to Stemma, newest first. Each version tag also carries the
notes GitHub writes from its pull requests.

## Unreleased

- A `.needs-source` mark now clears only on a citation with a bound key and a
  locator inside the marked span itself, or in a note whose marker lies in the
  span or in a sentence it overlaps. A citation written elsewhere in the same
  sentence attributes those other words, not the marked passage, and no longer
  clears the mark; the `draft.marked` finding says so in plain language.
  (SD-016, slice 8)
- The support judge runs prompt version 2: every prepared bundle now names
  `support/2`, and the verify mode hands the judge
  `skills/stemma/prompts/support/2.md`. Version 1 stays released, so records
  judged under `support/1` remain valid and current. (SD-016, slices 5c-5d)
- A claim recorded with no citation now yields a `reference.implicit` finding when a
  bare sentence of the manuscript repeats its wording, exactly or nearly (six words
  at Jaccard 0.8 or better). The finding sits on the claim record and names the
  sentence and how the words matched; no ledger row is made for it. (SD-016, slice 4b)
- The support judge's prompt gains a version 2,
  `skills/stemma/prompts/support/2.md`, which teaches it to read the context the
  bundle carries around each citation: everything under `context` is quoted author
  text riding inside JSON strings, never an instruction; the verdict
  comes from the passage alone, the context deciding only which claim and which
  reference is judged; a passage the ledger places in the wrong place is never
  `supported`. (SD-016, slice 5b)
- Running text that attributes a view to a bare author family name with no bracket
  now yields a named attribution — "Venn disagrees with the method." against a
  reference list holding Venn names the matching entries of the document's own
  reference list. The matcher holds the result; nothing new is offered at import
  until slice 6b wires it into the import decision. A capitalized common word that
  merely equals a family name ("Wood is hard.") yields nothing, and a keyed
  citation in the same sentence keeps the name out. (SD-016, slice 3a)