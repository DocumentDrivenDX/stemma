# Plan: bring the explorer to the shared UX standards

Standards: [DESIGN.md, Shared UX Standards](../02-design/DESIGN.md). Views and
flows: [UF-012](../02-design/flows/UF-012-explorer/UF-012.md).

## What was looked at

On 2026-11-28, an author export of a copy of the PostgreSQL example, opened in
headless Chromium at 1280 pixels in light and 375 pixels in dark, together with
the explorer's styles. That copy shows 20 broken quotations, so its warning is
long. The served page, its search view and its originals were not looked at.

## Closed

Gaps 1 and 2 were fixed on 2026-11-28. `tests/explorer-appearance.test.ts` holds
their browser tests, on the offline page and the served page.

- **1, UX-10**: arras's record browser went dark while Stemma's notice and view
  switcher stayed light. Stemma's styles and utilities now use the role tokens.
  The tests look at the notice, views, manuscript and source pane, and the
  served page's search view. Originals were not looked at in dark.
- **2, UX-01 and UX-02**: at 375 pixels the notice took about 570 of 800 pixels.
  Each warning's record names are now folded, and its message stays in view. The
  record view's heading is on the first screen at 375 by 812 with one long
  warning. Several warnings at once can still push it below.

## Open gaps, in the order to take them

| Order | Standard | Seen | Change | Where |
|---|---|---|---|---|
| 3 | UX-03, UX-04 | The warning leads with `manuscript_incomplete`, shows `build report report` between literal backticks, and names 20 quotations in one unlinked run. State names such as `support_missing` appear as words of the text | Word each warning and state plainly, with the code after it; list the records as links. Decide whether the export's warning text or only its presentation changes | `src/Banner.tsx`, `packages/graph/src/export.ts` |
| 4 | UX-12 | The view switcher marks the current view with a filled button | Underline and bold, styled from `aria-current` | `build.ts` styles |
| 5 | UX-05 | Three bars are stacked: the data notice, Stemma's view switcher, and the arras header, which shows "Arras" and no project title | One frame with title, audience, data ID and views. First find whether arras 0.8.1 lets a host replace or hide its header; if not, propose it upstream (ADR-008) | `src/app.tsx`, arras |

## Not yet assessed

UX-07 and UX-11 in the source panel and manuscript, 24 by 24 pixel targets on
the page controls, focus return when the source panel closes, text at 200% zoom,
and the served page's views. UX-06, UX-08 and UX-09 were not reviewed view by
view.

## Done means

For each gap, a browser test of the standard's Check passes on the offline page
and the served page, in light and dark, and screenshots at 375 and 1280 pixels
have been looked at. The existing explorer tests still pass. A clean automated
accessibility run does not show conformance.
