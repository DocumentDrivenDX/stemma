---
ddx:
  id: SD-016
  type: solution-design
  activity: design
  authoring:
    home: repo
  depends_on:
    - FEAT-007
    - CONTRACT-001
    - CONTRACT-002
    - SD-007
---

# Solution design: the support judge sees surrounding context

Status: proposed. Design only; no code changes. Owner direction (15 Dec 2026):
capture enough context to represent each reference, detect implicit or subtle
references in text, close failure modes, and measure quantitatively.

## 1. Problem

Today `support prepare` (CONTRACT-002 H) gives the judge the claim text and the
passage text and nothing else: it "holds no manuscript sentence". The judge
cannot see what the author wrote around the citation, which neighbouring
reference is meant, or what the ledger already knows about the row. Deterministic
checks (`quote.page`, `number.present`, ledger attribution) catch some of this,
but every case where the sentence's meaning depends on its neighbours is either
judged blind or not judged at all.

## 2. Contract: the context bundle

`support prepare` gains an optional `context` object in `stemma.support-input/0`
(additive: old records and old `support record` input stay valid; the context
digest is covered by the same stale-input rule as the other digests).

| Field | Content | Bound |
|---|---|---|
| `sentence` | The manuscript sentence holding the citation, as read now | one sentence, at most 600 characters |
| `before`, `after` | Up to 2 whole sentences each side, same paragraph only | at most 400 characters each, cut at a sentence edge |
| `section` | Heading chain of the enclosing section (titles only, no body) | at most 4 headings, 120 characters each |
| `ledger` | The ledger row for this citation: `status`, open finding ids and codes, locator, passage attribution result | at most 8 findings; no extract text |
| `neighbours` | Other citations within `before`/`sentence`/`after`: key, locator, claim id, kind (`explicit`, `ibid`, `pronoun`, `allusion`) | at most 4, nearest first |
| `context_sha256` | Digest of the canonical JSON of the five fields above | — |

Rules.
1. Whole bundle at most 3,000 characters. When over, drop in this order:
   `section`, `after`, `before`, `neighbours` beyond the nearest 2. `sentence`,
   `ledger` and the nearest neighbour are never dropped; if they alone exceed the
   bound `prepare` exits 5 (`context_too_large`) rather than truncate silently.
2. Context is evidence of what is being asserted, never of what the source says.
   The prompt (new version, `support/<next>.md`) tells the judge to verdict only
   from `passage_text`, and to use context to decide *which claim and which
   reference* the passage is judged against.
3. Restricted values stay withheld exactly as in `ledger` (CONTRACT-002 B/ledger).
4. Same inputs give the same bytes: sentences are read by the manuscript reader,
   neighbours are ordered by position then id.
5. `support record` accepts the bundle back, recomputes `context_sha256`, and
   exits 5 (`stale_input`) if the manuscript sentence changed since `prepare`.
6. A pair with no manuscript use (claim cited nowhere) gets `context: null`;
   behaviour is exactly today's.

## 3. How implicit or subtle references are represented

A reference the text makes without a bracket is a `neighbours` entry with a
`kind`, not a new record type. Nothing is written to records by detection; it is
shown to the judge and to the ledger only.

- `explicit`: a keyed citation (today's behaviour).
- `ibid`: resolved or ambiguous, with the candidate source ids (from note binding).
  An ambiguous ibid lists every eligible predecessor and sets `ambiguous: true`.
- `pronoun`: attribution with no recoverable antecedent: `antecedent: null`.
- `named`: a name from the reference list used as attribution with no bracket
  (intake `candidate`), with the candidate source id.
- `allusion`: words matching a claim's wording with no markup around them,
  found by comparing sentences to claim text (normalized, same rules as
  `quote.page`). Carries `claim` and a `match` of `exact` or `near`.

Detection is advisory and deterministic (no model). The judge may disagree and
say so in `problems`; the ledger shows a detected but unlinked reference as a row
with status `not_checked` and finding `reference.implicit` naming the kind. It
never becomes `current`.

## 4. Failure modes the context closes (24-case benchmark)

The benchmark (`tests/benchmark/cases.ts`) has 12 families × 2 variants. Only some
cases are judge-context failures; the rest are listed so the boundary is clear.

| Case | Failure today | Design choice that fixes it |
|---|---|---|
| prose-07b | Reversed claim: judge sees only claim and passage, and a recorded `supported` stays quiet (support = `pass_quiet`) | `ledger` in context carries the open wording finding; the judge sees `sentence` against `claim_text`, so a changed sentence is a stated disagreement, not silence |
| locator-08b | Cited page 1, passage on page 2; support still `pass_quiet` | `ledger.passage_place` result is in context; prompt rule: a `wrong_place` row cannot be `supported` without `problems` |
| paraphrase-05b | Allusion with no markup; gold is `no word for this` | `neighbours.kind = allusion` is the new word; benchmark vocabulary gains `allusion_detected` |
| attrib-03a | Name used as attribution, no bracket | `named` neighbour with candidate source |
| attrib-03b | Pronoun with no antecedent; gold `none` | `pronoun` neighbour with `antecedent: null`; judge told not to assume a source |
| ibid-04b | Two possible predecessors; gold `uncertain` | `ibid` neighbour with `ambiguous: true` and both candidates |
| quotes-06b | One quote under two keys; gold `no word` | two `explicit` neighbours in the same sentence; judge is shown both and must name which one the quote rests on |
| numeric-12b, heading-10b, columns-11b | Figure present only on an unrelated page, table heading lost, columns swapped; gold `no word` | `section` (heading chain) and `sentence` give the judge the stated figures and their order; the held-text side stays in `passage_text`. Needs a vocabulary word (`figure_context_mismatch`) |
| marks-09b | Citation inside the marked sentence clears `needs-source` | `sentence` shows the mark and the citation together; closes only the judge side, see Open question 3 |

Not closed by this change (deterministic intake or manuscript reading, not the
judge): reflist-01a/b, device-02a/b, quotes-06a, ibid-04a, paraphrase-05a,
prose-07a, locator-08a, heading-10a, columns-11a, numeric-12a. They are
controls: the change must not alter their observations.

## 5. Measurement

Add a `judge` stage to the benchmark. It stays offline and deterministic: each
case supplies a fixed invented judge answer, with and without context, and the
stage observes what the pipeline does with the answer. It measures that the
context reaches the judge and that the pipeline reacts correctly, not how good a
real model is; a live-model run is a separate, optional, advisory report.

Metrics (computed by `run-benchmark.ts`, printed in TOTALS):
1. **Gold match rate**: primary expectations matched / 24 (today's number, the baseline).
2. **Judge-case match rate**: matched / the 12 cases in section 4's table.
3. **No-word count**: cases whose gold is `no word for this`; must fall.
4. **Control drift**: controls whose observation changed; must be 0.
5. **Bound compliance**: bundles over the section 2 limits; must be 0.
6. **False flag rate**: faithful baselines (prose-07a, locator-08a, numeric-12a) flagged; must be 0.

Acceptance thresholds. Judge-case match rate rises from the recorded baseline to
at least 10 of 12; no-word count falls by at least 5; control drift 0; bound
compliance 0 violations; false flags 0; two runs give identical rows.

Before/after run required to accept: run `bun scripts/benchmark-slice.ts` on main
and save the output under `docs/stemma/02-design/benchmark-baseline-<date>.txt`,
run it on the branch, and attach both and the diff to the pull request. Both
runs on the same invented inputs; the pull request fails review if any threshold
above is missed or any control changed.

## 6. Slices (each fits one Qwen4 job: about 250 lines or at most 5 files)

1. **Sentence context and bounds.** Read the sentence, `before`, `after`, `section` from the manuscript reader; build and size-cap the bundle; `context_sha256`. Files: `packages/core/src/support-context.ts` (new), `support.ts`, `tests/support-context.test.ts`.
2. **Ledger row in context.** Attach `ledger` fields from `buildLedger` to the bundle; omit extract; restricted withholding. Files: `support-context.ts`, `ledger.ts` (export a row picker), test.
3. **Neighbour references.** Compute `explicit`, `ibid`, `pronoun`, `named` neighbours from intake and note binding; order and cap. Files: `support-context.ts`, `packages/intake/src/index.ts` export, test.
4. **Allusion detection and `reference.implicit` finding.** Normalized sentence-to-claim match; ledger finding; never `current`. Files: `checks/` new check, `ledger.ts`, CONTRACT-002 C row, test.
5. **Record side.** `support record` accepts and verifies `context_sha256`; `stale_input` on change; CONTRACT-002 H text updated; JSON schema for the bundle. Files: `support.ts`, contract, schema, test.
6. **Prompt version.** New `skills/stemma/prompts/support/<next>.md` with the context rules of section 2; SKILL.md note. Files: prompt, SKILL.md, release-file entry, prompt test.
7. **Benchmark judge stage.** Vocabulary words, `judge` stage in `cases.ts` for the 12 cases, metrics 1–6 in `run-benchmark.ts`, baseline file. Files: `cases.ts`, `run-benchmark.ts`, `benchmark.test.ts`, baseline txt.

Order: 1, 2, 3, 5, 4, 6, 7; slice 7 runs the before/after gate. Slices 1–3 and 5
are independent of the prompt.

## 7. Open questions for the owner

1. Is 3,000 characters the right total bound, or should it follow the judge's token budget?
2. Should a detected allusion ever write an `audit_finding` record, or stay display-only as proposed?
3. marks-09b is a deterministic `draft.marked` defect (the citation inside the marked sentence clears the flag); should that be fixed in the check, with the judge only reinforcing it?
4. May the ledger row (including its open findings) go to the judge, or does showing prior findings risk anchoring the verdict? An alternative is sentence and neighbours only.
5. Is an offline benchmark with fixed judge answers enough for acceptance, or is a live-model run on invented data also required?
6. Cross-paragraph context (a claim set up two paragraphs earlier) is excluded; is that acceptable for the first release?
7. Which threshold applies if the baseline already matches more than expected: absolute (10 of 12) or relative improvement?
