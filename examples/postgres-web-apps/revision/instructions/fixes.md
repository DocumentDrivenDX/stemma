# Three fixes after review

Sent to a claude-sonnet-5-5 agent at 2026-11-27T19:49:36Z, copied from the session transcript. The only
edits: the local repository path reads `<repository>` (1 places) and the
temporary folder reads `<scratch>` (0 places). It is a record of what was
asked then, not advice for now: file names, commands and versions in it may be out
of date.

````text
Worktree <repository> (never cd to the main checkout, no git stash, do not push). Three fairness gaps in examples/postgres-web-apps (report manuscript and its report/report.json and records). Read the stored source texts under sources/sentry2015, figma2024, notion2021 first and confirm each point before changing anything:
1. The report says Sentry had tuned vacuum "to avoid this situation", but the same account later admits its settings were too lax (autovacuum_freeze_max_age; maintenance_work_mem capped at 1GB). Say so.
2. "Figma did not leave PostgreSQL" omits Figma's statement that it will reassess against NewSQL or managed options. Say so.
3. "Notion divided its data by workspace": it sharded only the tables reachable from `block`. Make that accurate.
Make minimal edits in the report's existing scholarly voice: no mention of tooling, no typed quotations or citations. If a sentence needs a quotation or footnote, capture the passage by script with the built CLI (dist/stemma.js, see skills/stemma/SKILL.md) and cite it the normal way; otherwise a plain accurate paraphrase tied to the existing footnote is fine. See commit ea276af for how citation records whose sentence text changed must be updated to match (sentence text and sha256). Commit only short quotations; the full text of these three sources must stay git-ignored. Rebuild with ./scripts/dev.sh report, rerun ./scripts/dev.sh record-example if website/recorded changes, and ./scripts/dev.sh docs if a diagram or count changes. Update any site or README counts that change. Then run once each: ./scripts/dev.sh check, report-check, docs-check. Commit (message ends "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"). Report the exact before/after sentences, the supporting source locations, and check results.
````
