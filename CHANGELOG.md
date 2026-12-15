# Changelog

User-visible changes to Stemma, newest first. Each version tag also carries the
notes GitHub writes from its pull requests.

## Unreleased

- Running text that attributes a view to a bare author family name with no bracket
  now yields a named attribution — "Venn disagrees with the method." against a
  reference list holding Venn names the matching entries of the document's own
  reference list. The matcher holds the result; nothing new is offered at import
  until slice 6b wires it into the import decision. A capitalized common word that
  merely equals a family name ("Wood is hard.") yields nothing, and a keyed
  citation in the same sentence keeps the name out. (SD-016, slice 3a)