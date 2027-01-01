# Plan: bring the explorer to the shared UX standards

Standards: [DESIGN.md, Shared UX Standards](../02-design/DESIGN.md). Views and
flows: [UF-012](../02-design/flows/UF-012-explorer/UF-012.md).

## What was looked at

On 2026-11-28, an author export of a copy of the PostgreSQL example, opened in
headless Chromium at 1280 pixels in light and 375 pixels in dark, together with
the explorer's styles. That copy shows 20 broken quotations, so its warning is
long. The served page, its search view and its originals were not looked at.

## Closed

All five gaps were fixed on 2026-11-28. `tests/explorer-appearance.test.ts` holds
their browser tests, on the offline page and the served page.

- **1, UX-10**: arras's record browser went dark while Stemma's notice and view
  switcher stayed light. Stemma's styles and utilities now use the role tokens.
  The tests look at the notice, views, manuscript and source pane, and the
  served page's search view. Originals were not looked at in dark.
- **2, UX-01 and UX-02**: at 375 pixels the notice took about 570 of 800 pixels.
  Each warning's record names are now folded, and its message stays in view. The
  record view's heading is on the first screen at 375 by 812 with one long
  warning. Several warnings at once can still push it below.

- **3, UX-03 and UX-04**: warnings led with codes, showed Markdown backticks and
  ran record names together. A warning now leads with its words, with its code
  after them; commands are set as code; and a record or quotation it names is a
  link. Files left out of the graph, and paragraphs, notes and bibliography
  entries of the report, have no address of their own and stay plain text. The
  export's warning text is unchanged: only its presentation changed.
- **4, UX-12**: the current view was a filled button. It is now bold with the
  accent underline.
- **5, UX-05**: three bars were stacked, one headed "Arras". Stemma's frame is
  now the one header. arras 0.8.1 does not let a host remove its own bar, so it
  stays as the record view's search bar, named "Records" through its `brand`
  option. No arras change was needed. The frame shows the project ID: a project
  has no title setting.

## Open gaps

None of the five found. What follows has not been looked at.

## Not yet assessed

Now covered by tests: the served page's views, in light and dark and on a phone
(UX-01, UX-10, `tests/explorer-appearance.test.ts`, "the served explorer's
appearance"), and the phone layout of the documents view (UX-01,
`tests/documents-browser.test.ts`).

Still not assessed: UX-07 and UX-11 in the source panel and manuscript, 24 by 24
pixel targets on the page controls, focus return when the source panel closes,
and text at 200% zoom. UX-06, UX-08 and UX-09 were not reviewed view by view.

## Status

The five gaps are closed and tested on main; the items under "Not yet assessed"
that are still listed there stay open.

## Done means

For each gap, a browser test of the standard's Check passes on the offline page
and the served page, in light and dark, and screenshots at 375 and 1280 pixels
have been looked at. The existing explorer tests still pass. A clean automated
accessibility run does not show conformance.
