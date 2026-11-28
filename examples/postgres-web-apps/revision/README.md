# Revising the PostgreSQL report

What a later revision of *The Cost of One Writer* needs, with better models,
instructions or tools. Written by model:claude-sonnet-5-5 on 2026-11-28 from the
session transcripts and the repository. Unreviewed.

A rebuild is not a revision. `./scripts/dev.sh report-rebuild` shows that the
committed records and saved originals still give the committed report. Doing the
research again will not give the same report, even with the same instructions.

## What to start from

| Material | Where |
|---|---|
| Report, its manuscript and its quotation list | [`../report/`](../report/) |
| Theses tried and why they changed | [`../report/research-log.md`](../report/research-log.md) |
| Source choice, access and gaps | [`../research/`](../research/) |
| Sources, passages, notes, claims, citations | [`../records/`](../records/) |
| The instructions the agents were given | [`instructions/`](instructions/) |
| Original files, 17, each named by its SHA-256 | Not here. Kept in `.stemma/originals/` (ignored by Git) and in the private repository `DocumentDrivenDX/stemma-example-originals` |

Keep the originals. When the example was released, 4 of the 17 recorded web
archive captures gave the recorded bytes ([`../README.md`](../README.md)), and
one live page gave different bytes on each request seen. Do not count on getting
the same files again. [`../README.md`](../README.md) says how to restore the text
from them.

**After a converter update,** a working copy can still hold ignored text from
before it, because Git does not update ignored files. `check` then calls that text
missing or damaged. On 2026-11-28 this happened to `pgbouncer`: moving its
ignored `sections/` folder out of the project and running `report-rebuild` again
restored matching text.

## How the first version was made

Dates and times are UTC.

| Stage | Model | When | Instructions |
|---|---|---|---|
| Planning and direction | claude-fable-5-2 | 2026-11-27 17:46 to 19:26 | Not copied: it covered the vision, requirements and website too |
| Research, records and first report | claude-sonnet-5-5 | 2026-11-27 17:48 to 18:17 | [research](instructions/research.md) |
| Review | claude-opus-5-5 | 2026-11-27 19:26 to 19:49 | [review](instructions/review.md), [quotation check](instructions/quotation-review.md) |
| Three fixes | claude-sonnet-5-5 | 2026-11-27 19:49 to 19:55 | [fixes](instructions/fixes.md) |

Between research and review, other claude-sonnet-5-5 agents changed the tool and
connected the example to it. The transcript of the research agent shows no
further instructions from the agent that directed it. The reviewer also changed
the report (commit `ea276af`).

| What | Version |
|---|---|
| Research process | [`skills/stemma/SKILL.md`](../../../skills/stemma/SKILL.md) as of commit `f7be53a` (Stemma 0.0.18), which the research started from |
| Tool during research | Built from the branch that became 0.0.19, with that agent's own fixes as it made them (`90e9062`, `19e68af`) |
| First release | Tag `v0.0.19`: all 17 source texts converted by `stemma-convert` 1; the two PDFs also record `pdfjs-dist` 6.5.438 |
| Later | At tag `v0.0.21`, 15 texts record `stemma-convert` 1 and 2 record version 2. The report and records changed after 0.0.19; see `git log -- examples/postgres-web-apps` |

**Not saved here:** the host's own system instructions to each agent, the full
transcripts, the research agent's temporary scripts, and what a model already
knew. The last matters: sources were chosen from that knowledge, with no
systematic search. The instructions alone do not reproduce the work.

## Decisions made while it ran

The instructions above carry most of these. In short:

- Research any publicly accessible source. Do not work around a refusal, a login
  or a paywall.
- This public example commits full text only where it may be redistributed;
  otherwise records, hashes and short quotations. This is a choice about this
  example. Stemma enforces no licence, and a private project normally holds all
  its text.
- A source may list several places to get it. No copy at those places belongs in
  the repository.

## What to improve

**The research**

- No systematic search and no search records. A revision should state its search
  before choosing sources.
- No measurement of PostgreSQL 18 or 19, and no current comparison with other
  databases beyond the sources read.
- Nothing shows how often applications meet the limits discussed. The operators'
  accounts are few, self-selected, from 2015 to 2024, and about large systems.
- OpenAI's 2026 article on scaling PostgreSQL and Uber's 2016 article were not
  used. The [research note](../research/2026-11-27-source-choice-and-gaps.md)
  says why.
- Notion's terms could not be read.
- It examines PostgreSQL 18, with 19's release notes only. Check for newer
  versions and newer accounts first.
- The research log says version 18's documentation withdraws the single-user-mode
  recovery that Sentry used. Review found that wrong as stated: the same page
  still gives single-user mode for truncating or dropping unneeded tables. The
  report was corrected; see the note added to the log.

**Context the review wanted, still not added.** The reviewer raised these. On
2026-11-28 the cited wording was found in the stored text for the first four; that
is not a judgment that the report must change.

- The 9.6 release note says the vacuum improvement mainly helps large tables of
  mostly unchanging data. The report quotes the passage without that sentence.
- PostgreSQL 19's notes also raise the warning distance for transaction ID and
  multixact wraparound to 100 million, and make multixact members 64-bit.
- Figma's article says some constraints, foreign keys among them, still work when
  the foreign key is the sharding key. The report's quotation on what can no
  longer be enforced does not say so.
- The Pavlo and Zhang quotation on dead versions building up omits the start of
  its sentence, which grants that autovacuum removes them eventually.
- The Wu and others quotation about no scheme being best for every workload was
  reported to come from a discussion of the designs, not from the results. Not
  checked again.

**The tool.** The research agent reported these on 2026-11-27, and none was
tested again for this list: a place in an unpaged web page is only a paragraph
count over the whole page, menus included; there are no heading or anchor places;
navigation and site news are converted as ordinary text; quotation marks inside a
quotation are not turned into single ones; version numbers can be taken for
figures to check; and no command makes citation records from a report. Check
which still hold before working around them.

## Comparing a new version with this one

Keep the new version beside the old one (its own tag or branch) until it has been
compared. Note the models, instructions, Stemma version and converter versions
used, in the table form above.

1. **Quotations:** every one is copied by script from a stored text, and its page
   or paragraph is right. Read the text around each.
2. **Support:** for each claim, does the cited passage support the sentence, with
   the source's own limits kept? Stemma does not judge this.
3. **Against the thesis:** is the strongest contrary evidence stated fairly, and
   could the thesis have lost?
4. **Search:** what was searched, what was left out, and why? Is anything newer?
5. **Weaknesses:** for each item above, say fixed, still open, or no longer
   relevant.
6. **Checks:** run `check --all` and list what is open and what was not run. No
   open finding does not mean the argument is right.
7. **Reading:** a person, or a reviewer that has not seen the drafting, reads both
   versions and says which argues better and why. Record who. A model's review is
   not proof.

More quotations, sources or passing checks do not by themselves make a report
better.
