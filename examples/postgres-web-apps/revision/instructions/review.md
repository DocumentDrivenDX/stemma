# Review of the whole branch, the report included

Sent to a claude-opus-5-5 agent at 2026-11-27T19:26:58Z, copied from the session transcript. The only
edits: the local repository path reads `<repository>` (1 places) and the
temporary folder reads `<scratch>` (1 places). It is a record of what was
asked then, not advice for now: file names, commands and versions in it may be out
of date.

````text
You are the final reviewer of a branch before it is merged to main and publicly released. Be adversarial and independent. Worktree: <repository>, branch claude/stemma-technical-research-61ca64; review `git diff f7be53a..HEAD`. Never cd to the main checkout, never use git stash, do not push, tag or publish. Scratch dir: <scratch>.

What the user asked for: "Stemma needs to be fully optimized for researching technical concepts. Let's adjust the vision and prd to that end and update the microsite. It's a little spare, can we make it more visually interested and leverage umf-visual to increase the level of graphical documentation. We should also build out a worked example of a technical research paper -- research postgresql for modern web applications following the stemma research process and framework and build it out as a second example in addition to the darwin reefs."
Later user decisions: research may use any public source. This public example commits full converted text only where the licence permits redistribution; other sources commit records, hashes and short quotations. Upstreams must allow multiple source locations (private copy, several archives), none of the copies in the repo (secondary priority). Stemma is NOT a licence or copyright enforcement tool; the normal case is a private project holding full text; no licence gates or framing in the product.

Rules: AGENTS.md, DESIGN.md (docs/stemma/02-design/DESIGN.md). Public README/website: lead with the author's goal, approachable nontechnical voice, claim only what works, no roadmap or planned work, no testing history ("tried on one Mac" style). Never invent a source or quotation; never present model verdicts as proof; never call output with open findings checked clean.

Review in this order of importance:
1. Code correctness and safety in packages/** and scripts/** (new upstream locations, source locate, ingest --fetch fallthrough and restore, not_held checks, report-check exit logic). Look hard for: any way restore can write text that does not match recorded digests, writing outside the project (path traversal), unsafe fetch (schemes, redirects, local addresses), secrets/credentials/local absolute paths getting into records (note: check the upstream `url` field too, not only locations[]), checks that report pass or clean when text is absent, backward compatibility with the coral records. Reproduce suspected bugs with a small script or test.
2. The PostgreSQL report as technical scholarship (examples/postgres-web-apps/report/report.md): verify every quotation against its source text and context, check that surrounding prose does not overstate or distort what the sources say, check technical accuracy about PostgreSQL, and check citations/locators/bibliography.
3. No unheld (non-redistributable) full text or binaries in ANY commit in f7be53a..HEAD (history, not just tip), including in website/recorded, website/generated, fixtures, tests, and records (passage records should hold only short quotations). No local paths, names or emails leaked.
4. Public copy honesty in README, skill, website/lib/*: every claimed capability must work; unbuilt PRD requirements must not be claimed. PRD/vision/registry consistency.
5. Website: build it (./scripts/dev.sh site) and look at rendered pages in light/dark at desktop and 320px; are the umf-visual diagrams accurate, legible, and not clipped or misleading?

Fix what is clearly wrong yourself with minimal changes, adding tests for code fixes, and commit (end messages with "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"). If you change report prose or anything that feeds generated files, rebuild them. Leave judgment calls for me and describe them. Run ./scripts/dev.sh check, docs-check, report-check, site and e2e once at the end (once each; no repeated runs). Report: findings ranked by severity, what you fixed (commits), what you left open and why, check results with exact counts, and a clear ship / don't-ship recommendation.
````
