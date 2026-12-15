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
(additive: old records and old `support record` input stay valid).

| Field | Content | Bound |
|---|---|---|
| `sentence` | The manuscript sentence holding the citation, as read now | at most 600 characters |
| `before`, `after` | Up to 2 whole sentences each side, same paragraph only | at most 400 characters each, cut at a sentence edge |
| `section` | Heading chain of the enclosing section (titles only) | at most 4 headings, 120 characters each |
| `ledger` | For this citation: `status`, open finding codes and ids, `passage_place` result (`ok`, `wrong_place`, `partly_on_page`, `place_unknown`) | at most 8 findings; no extract text; no passage ids of any source but the cited one |
| `neighbours` | Other references in `before`/`sentence`/`after`: `kind`, key, locator, claim id | at most 4, nearest first |
| `context_sha256` | Digest of the canonical JSON of the fields above, the `ledger` left out (recording mutates the ledger) | — |

`neighbours[].kind` is a closed enum fixed in slice 1: `explicit`, `ibid`,
`pronoun`, `named`, `allusion` (section 3).

Rules.
1. **Units.** "Characters" means Unicode code points after NFC. The whole bundle
   is also capped at 3,000 code points and 12,000 UTF-8 bytes, whichever is
   hit first. The cap is a constant tied to the prompt version (2.md).
2. **Degrading, not failing.** Over the cap, drop in this order: `section`,
   `after`, `before`, neighbours beyond the nearest 2. If `sentence` alone
   exceeds 600 characters, or the kept fields still exceed the cap, `prepare`
   returns `context: null` with `context_omitted` naming the reason
   (`sentence_too_long`, `bundle_too_large`) and works exactly as today. It
   never exits 5 and never truncates a sentence mid-way.
3. **Untrusted text.** Manuscript text and heading titles are data, not
   instructions. The bundle holds them as JSON strings only; the prompt (2.md)
   tells the judge that everything under `context` is quoted author text and must
   not be obeyed, and the prompt renders it inside a fence the text cannot
   close (any run of the fence characters in the text is escaped). Control
   characters are stripped. A judge verdict comes only from `passage_text`;
   context decides which claim and which reference is being judged.
4. **Restricted and foreign values.** Restricted values stay withheld as in
   `ledger`. Passages of other sources (refused by `support.passage_source`) are
   never named.
5. **Digest scope (FR-54).** `context_sha256` exists only to catch a
   `prepare` -> `record` race: `support record` compares the context's words —
   the sentence, the sides, the heading chain and the neighbours — with the
   `ledger` left out of both sides of the comparison, because recording mutates
   the ledger, and exits 5 (`stale_input`) if the manuscript around the citation
   changed between the two calls. It is not
   stored in the support record and is not compared by `differences()`
   (support.ts:189-195). A record therefore stays current when only the
   sentence changes, as FR-54 requires (prd.md:664-665). The prompt version is
   likewise not a currency input.
6. **Determinism.** Same inputs, same bytes: sentences come from the manuscript
   reader; neighbours ordered by position then id.
7. **Prompt file.** The new rules live in `skills/stemma/prompts/support/2.md`.
   `1.md` stays released; records judged under 1 stay current.
8. A pair cited nowhere gets `context: null` (`context_omitted: "not_cited"`), except that when slice 4 finds an allusion to the claim, `context` holds that allusive sentence as `sentence`, with the allusion as its one neighbour and no `before`/`after`. This is what lets paraphrase-05b (a claim that stands bare) show the judge its allusion.

## 3. How implicit or subtle references are represented

An implicit reference is a `neighbours` entry with a `kind`, not a new record
type. Detection writes nothing to records and is deterministic (no model).

Package rule: `@stemma/intake` depends on `@stemma/core`, and core depends only
on `@stemma/records` and `@stemma/manuscript`, so core cannot import intake.
By the time `prepareContext(corpus, claim)` runs, the reference list is source
records and the prose is manuscript chapters. Kinds are therefore detected where
their inputs live:

- `explicit` (core): the other keyed citations in the claim's sentence and in
  the sentences before and after it that share its block (`Sentence.block`,
  `Sentence.citations` of the chapter read by `cited()`), keys resolved by
  `sourcesByKey()`.
- `named` (core): a source family name used as attribution with no bracket.
  Fold each source's `contributions[].as_printed.family` and `citation_key`
  with `foldName`/`describe()` (checks/metadata.ts); a whole-word match of a
  family of at least 3 letters that is written capitalized in the sentence
  (`Wood`, not `wood`) and is not the sentence's first word unless the next word
  is an attribution verb (`says`, `argues`, `disagrees`, `finds`, `notes`, `holds`,
  `claims`, `writes`; one list, defined in core because core cannot import intake, and imported by 3a) gives a `named` neighbour, unless a
  keyed citation in that sentence already names the same source. This keeps `Wood
  says...` and drops `Wood is hard.` and `Hunt for the lamp.`. Several matches are
  all listed. 3a (intake, over a document's own reference list) and 3b (core, over
  source records) are two implementations of one idea and may disagree; both use the
  same capitalization rule and verb list, and slice 3b's test runs the 03a sentence
  through both and fails if their answers differ.
- `ibid` and `pronoun` (intake, passed in): `bindNote` and the attribution
  readers live in `@stemma/intake`. Core defines a `NeighbourHint` type and
  `prepareSupport` takes an optional `hints` argument (default none; core never
  reads intake) and hands it to `prepareContext`. `planSupportRecord` also calls
  `prepareSupport` (support.ts:429) to recompute the bundle and now its context
  digest, so it takes the same `hints`; if it did not, a bundle with an `ibid` or
  `pronoun` neighbour would fail `context_sha256` with a spurious `stale_input`.
  The CLI (`packages/cli/src/commands/support.ts`), the one caller that sees both
  packages, builds the hints with one function in both `prepare()` and `save()`
  (the `support record` path), so both see the same neighbours. Tests and the
  benchmark build hints the same way. With none, these two kinds are absent.
  Hints come from `packages/intake/src/context-hints.ts`: it builds the
  `NoteContext` that `bindNote` needs (note-binding.ts:190) from a `Corpus` and the
  claim's note. `works`: one `Work` for each active source record (`id`,
  `key` = `citation_key`, `descriptions` from intake's `describe(record)`,
  `entries` empty). `cited`: the source ids (`NoteContext.cited` holds ids; `readPart` tests
  `context.cited.has(work.id)`) of the sources cited earlier in the chapter in reading
  order, from `cited()`, each key mapped to its source id with `sourcesByKey()`. `previous` and `previousCandidates`: from the chapter's
  note before this one, when it holds exactly one resolved citation. `earlierUnbound`:
  true when an earlier note of the chapter holds an unbound (`?`) citation.
- `ibid`: resolved or ambiguous; `ambiguous: true` lists every eligible
  predecessor source (from note binding).
- `pronoun`: attribution with no recoverable antecedent: `antecedent: null`.
- `allusion`: sentence wording matching a claim's wording with no markup.
  Normalize both (lowercase, NFC, strip punctuation, collapse white space).
  `exact`: equal after normalization. `near`: both have at least 6 words and
  the word-set Jaccard similarity is at least 0.8. Below that, no neighbour.

The ledger shows a detected but unlinked reference as a row with status
`not_checked` and finding `reference.implicit` naming the kind. It is never
`current`. Detection is display-only (Q2).

## 4. Failure modes, from the baseline run

Run on this branch before any change (`bun scripts/benchmark-slice.ts`, no code
changed): 24 cases, 16 matched, 8 missed: attrib-03a, paraphrase-05b,
quotes-06b, prose-07b, marks-09b, heading-10b, columns-11b, numeric-12b. Five
of the misses have gold `no word for this`: 05b, 06b, 10b, 11b, 12b. The 24
cases carry 22 distinct inputs (07a = 08a, 10a = 11a), and rates below count
07a/08a once where marked.

The 24 split into three groups, 7 + 4 + 13.

**A. Judge-context cases (7).** Six get a new `bundle` observation row with
its own gold (section 5); prose-07b gets none. Today column is the primary stage's baseline.

| Case | Today | Miss? | Design choice that fixes it |
|---|---|---|---|
| attrib-03a | intake `none`, gold `candidate` | miss | primary stage: intake matcher returns `candidate` for a name in the reference list used without a bracket (slice 3a, intake); bundle row: `named` neighbour from records (slice 3b, core) |
| attrib-03b | `none`, gold `none` | match | `pronoun` neighbour, `antecedent: null` (control for the bundle) |
| ibid-04b | `uncertain` | match | `ibid` neighbour with `ambiguous: true` and both candidates (control) |
| paraphrase-05b | `unverifiable:not_cited`, gold no word | miss | `allusion` neighbour from detection (slice 4) |
| quotes-06b | `none`, gold no word | miss | two `explicit` neighbours in one sentence; `explicit` neighbours (slice 3b, core); the manuscript reader reports the two-key target for the primary stage (slice 3f; closed by the gold migration in 6a) |
| prose-07b | ledger `quiet_current`, gold flagged | miss | no bundle row: its sentence equals its claim (`proseChain` builds both from the inverted text), so the bundle shows a quiet ledger and nothing wrong. The fault is claim against passage, which is the judge's job; live advisory run only, a documented blind spot of the offline stage |
| locator-08b | ledger `flagged:stale` | match | `ledger.passage_place = wrong_place` in the bundle; prompt: not `supported` without `problems` (control) |

Today 3 of 7 match (03b, 04b, 08b). Baseline is 3/7.

**B. Deterministic defects (4), owned by other stages, not judge wins.**

| Case | Today | Owner stage |
|---|---|---|
| numeric-12b | `figures_found`, gold no word | `number.present` (slice 7) |
| marks-09b | `mark_cleared`, gold `flag_open` | `draft.marked` (slice 8; Q3) |
| heading-10b | `figures_found`, gold no word | `number.present` table reading; deferred |
| columns-11b | `figures_found`, gold no word | `number.present` table reading; deferred |

**C. Controls (13), all matched today:** reflist-01a/b, device-02a/b,
ibid-04a, paraphrase-05a, quotes-06a, prose-07a, locator-08a, marks-09a,
heading-10a, columns-11a, numeric-12a. Their observations must not change.

7 + 4 + 13 = 24. Matched today: 3 (A) + 0 (B) + 13 (C) = 16.

## 5. Measurement

**What offline proves.** The benchmark calls no model. A fixed judge answer
cannot react to context, so a judge stage built on one would be vacuous.
Offline therefore proves plumbing, not judge quality: the right fields reach the
bundle, within bounds, with the right neighbour kinds. Judge quality is measured
only in the advisory live run (end of section).

**Offline observation: the `bundle` stage.** For each A case except 07b the observer runs
`prepareSupport` and reports one word from a closed list, with a gold fixed here,
before any code: 03a `neighbour:named`; 03b `neighbour:pronoun_no_antecedent`;
04b `neighbour:ibid_ambiguous`; 05b `neighbour:allusion_exact`; 06b
`neighbour:explicit_x2`; 08b `ledger:wrong_place`. There is no 07b row (section 4). That is six rows. An optional scripted-judge stub, labelled as a stub, maps a
bundle to a verdict as a pure function of its fields; an ablation test drops one
field and requires the verdict to change, proving each field is routed. It says
nothing about real judges.

**No-word cases.** The gold decision for 05b, 06b, 10b, 11b, 12b is "flag it",
spelled `no word for this` because no observer can say it. Slice 6 names the
words now and adds them to `VOCABULARY`: 05b `flag:allusion_exact`, 06b
`flag:two_key_quote`, 12b `flag:figure_on_wrong_page`. Migrating a gold from
`no word for this` to its named word is the only gold edit allowed; every other
gold and every accepted list is frozen. A case counts as closed only when its
stage observer returns that word from real detection logic on the case's inputs
(not a constant, not a lookup by case id). Required: 3 of 5, namely 05b (detection in slice 4), 06b (detection in
slice 3f), 12b (slice 7); 05b and 06b are closed by the gold migration in slice 6a. 10b and 11b keep `no word for this`.

**Metrics.**
1. Primary match, of 24 (needs both runs; baseline 16).
2. A-case primary match, of 7 (baseline 3), and `bundle` rows matched, of 6 (the
   stage exists only on the branch, so the main run has no bundle rows).
3. No-word closed, of 5 (baseline 0; required at least 3, named above).
4. Control drift, of 13 (needs both runs; required 0).
5. Bound violations: bundles over the section 2 caps, counted over the 6 bundle-stage inputs and every existing case that reaches `prepareSupport` (branch run).
6. False flags: faithful baselines 07a/08a (one input) and 12a, 10a/11a (one input) flagged (branch run; required 0).

**Thresholds to accept.** Primary match at least 21 of 24 (16 + 03a, 05b, 06b,
12b, 09b); A-case primary match 6 of 7 (all but 07b) and `bundle` rows 6 of 6; no-word closed at least 3;
control drift 0 of 13; bound violations 0; false flags 0; two runs byte-identical.
Allowed to remain missed: 07b (live only), 10b, 11b.

**Before/after.** Run `bun scripts/benchmark-slice.ts` on main and save it to
`docs/stemma/02-design/benchmark-baseline-<date>.txt`; run it on the branch;
attach both and a diff. Metrics 1 and 4 compare the two runs; 2, 3, 5, 6 read
the branch run against the baseline above. Any missed threshold or changed
control fails review.

**Advisory live run (not a merge gate).** Before release, run a real model on the
24 inputs (invented data only), once with context and once with an unanchored
baseline that omits `ledger` findings (Q4). Report prose-07b and the false flag rate.

## 6. Slices (each fits one Qwen4 job: about 250 lines or at most 5 files)

1. **Bundle shape, sentence context, bounds.** Types including the full
   `neighbours.kind` enum; read `sentence`, `before`, `after`, `section`; code
   point and byte caps; `context: null` degrading; fencing/escaping; digest.
   Files: `packages/core/src/support-context.ts` (new), `support.ts`,
   `tests/support-context.test.ts`.
2. **Ledger fields in context.** Attach `status`, finding codes, `passage_place`
   from `buildLedger`; no extract, no foreign passage ids. Files:
   `support-context.ts`, `ledger.ts` (row picker export), test.
3a. **Intake matcher: unbracketed named attribution (intake only).** A capitalized
   name that matches the reference list, followed by an attribution verb (the shared
   list of section 3), and with no bracketed form, returns `candidate`. Closes the
   03a primary stage. This is a user-visible change for every imported document, not
   only the benchmark: a bare name now yields a `candidate` for the author to
   confirm, where it yielded nothing. The slice adds a release note line and, if
   intake behaviour is specified in CONTRACT-003, the sentence saying so (check and
   say which). Its test asserts reflist-01a/b, device-02a/b and attrib-03b are
   unchanged (reflist-01b stays `candidate`, 03b stays `none`) and that a bare
   common word equal to a family name (`Wood is hard.` against a listed Wood) yields
   no candidate. The attribution-verb list is added to core (a new
   `packages/core/src/attribution-verbs.ts`, exported from `packages/core/src/index.ts`)
   and intake imports it, so 3a touches core files too. Files: `attribution-verbs.ts`,
   core `index.ts`, `packages/intake/src/match.ts`, test, release note (five).
3b. **Core neighbours: `explicit` and `named`.** `prepareContext` fills these from
   manuscript sentences and source records only (section 3); no import from
   intake. It builds its own invented fixture (a chapter with two keyed citations in
   one block, one sentence with an unbracketed family name, and the 03a sentence),
   since the 03a and 06b benchmark inputs hold no cited pair or manuscript; it also
   runs the 03a sentence through 3a's matcher and asserts the two agree. Files:
   `packages/core/src/support-context.ts`, test.
3c. **Hints plumbing (core and CLI).** The `NeighbourHint` type; an optional `hints`
   argument on `prepareContext`, `prepareSupport` and `planSupportRecord`
   (forwarded in `support.ts`); a CLI function building hints, a stub returning none
   here, called in both `prepare()` and `save()`. Stub test: a hand-made `ibid` hint
   appears in the prepared bundle, and `support record` of that bundle succeeds. That second assertion proves nothing
   until 5a makes `planSupportRecord` compare the context digest; here it only checks
   that the hints argument is accepted. 5a's test is the real one.
   Files: `support-context.ts`, `support.ts`, `packages/cli/src/commands/support.ts`,
   test.
3d. **`ibid` classifier (intake).** `packages/intake/src/context-hints.ts` classifies
   an ibid note with `ibid()` and `bindNote` over the `NoteContext` described in
   section 3, listing predecessor candidates, and the CLI function calls it. Files:
   `context-hints.ts`, `packages/intake/src/index.ts` (export),
   `packages/cli/src/commands/support.ts`, test.
3e. **`pronoun` hints.** Extends `context-hints.ts`: a sentence whose subject is a
   pronoun with an attribution verb and no antecedent (no keyed citation, no listed
   family name in it or the sentence before) gives `pronoun`, `antecedent: null`.
   Files: `context-hints.ts`, test.
3f. **Reader: two-key quote target.** The manuscript reader keeps the keys of a
   quotation under a bracket of two or more keys, in a new optional field
   (`Quotation.citation` stays absent as today). The reader has three push sites
   for quotations (`packages/manuscript/src/index.ts` near lines 274, 299 and 324);
   all three set the field. The 06b observer `quoteDecision` (tests/benchmark/cases.ts)
   and its gold are unchanged here and move to `flag:two_key_quote` only in slice 6a,
   which is what closes 06b; this slice only supplies the detection. Its test
   confirms the tests asserting `Quotation`'s shape (tests/manuscript-blocks.test.ts,
   tests/manuscript.test.ts) still hold. Files: `packages/manuscript/src/model.ts`,
   `packages/manuscript/src/index.ts`, test.
4. **Allusion detection and `reference.implicit`.** Normalized match with the
   0.8 threshold; ledger finding; never `current`. The `Neighbour` type gets a
   `match` field (`exact` or `near`, only on `allusion`), which the gold words
   (`flag:allusion_exact`) need. `support-context.ts` implements rule 8: a claim cited
   nowhere gets the allusive sentence as its context instead of `not_cited`. Test:
   paraphrase-05b's inputs give that rule-8 context with an `allusion` neighbour of
   `match: exact`. Files: new check, `ledger.ts`, `support-context.ts`, CONTRACT-002
   C row, test (five).
5a. **Record side.** `support record` verifies the context around the citation
   for the race only (the digest itself is not stored), recomputing the bundle through `planSupportRecord` with the same
   `hints` the CLI builds in `save()` (slice 3c); CONTRACT-002 H text; JSON schema.
   Tests: a bundle carrying an `ibid` neighbour is recorded successfully; a changed
   sentence between prepare and record gives `stale_input`. Files: `support.ts`,
   `packages/cli/src/commands/support.ts`, CONTRACT-002, schema, test.
5b. **Prompt side.** New `skills/stemma/prompts/support/2.md` with the rules of
   section 2; SKILL.md; release entry; prompt test.
6a. **Vocabulary, gold migration and bundle rows on existing fixtures.** The three
   `flag:` words, the 05b/06b/12b gold migration (this is what closes 06b: the
   observer then returns `flag:two_key_quote` from 3f's keys), and `bundle` rows for
   05b and 08b. 05b has a claim-passage pair but no citation (its chapter lets the
   words stand bare), so its row relies on section 2 rule 8; 08b has a cited pair.
   06b has neither, so its bundle row is in 6b. Files: `cases.ts`, `benchmark.test.ts`.
6b. **New fixtures for 03a, 03b, 04b, 06b.** Those cases hold only intake,
   note-binding or reader inputs, with no claim, passage or manuscript, so
   `prepareSupport` cannot run on them: this slice adds a cited claim-passage pair
   and a manuscript for each (invented), their four `bundle` rows, and the
   stub-judge ablation test.
   Files: `cases.ts`, `benchmark.test.ts`, a fixture file.
7. **`number.present` cited-page figure.** Closes 12b. Files: check, test.
8. **`draft.marked` citation inside the marked sentence.** Closes 09b. Files: check, test.
9. **Metrics and baseline.** Metrics 1-6 in `run-benchmark.ts`; the main-branch
   baseline file. Files: `run-benchmark.ts`, baseline txt.

Order: 1, 2, 3a, 3b, 3c, 3d, 3e, 3f, 4, 5a, 5b, 6a, 6b, 7, 8, 9. Slices 7 and 8 are deterministic defects,
independent of the judge, and must land before slice 9, which runs the before/after
gate because the accept thresholds need 12b and 09b closed.

## 7. Open questions for the owner (recommendations; still open)

1. Total bound. Recommend 3,000 code points / 12,000 bytes in v1, a constant tied to prompt 2.md.
2. Detected allusions. Recommend display-only, no `audit_finding` record.
3. marks-09b. Recommend fixing `draft.marked` itself (slice 8).
4. Ledger row to the judge. Recommend status and finding codes only, with one unanchored baseline in the advisory live run.
5. Acceptance. Recommend the offline plumbing run suffices to merge, plus one advisory live run on invented data before release.
6. Cross-paragraph context. Recommend excluded in v1.
7. Thresholds. Recommend the absolute thresholds from the real baseline above plus zero control drift.
