// reference.implicit (CONTRACT-002 C; SD-016 section 2 rule 8, slice 4b): a claim
// record that no citation holds, whose wording a bare sentence of the manuscript
// alludes to, is reported on the claim record. Advisory like every check: it never
// stops writing, and no ledger row is made for it (SD-016 open question 8). The
// matcher comes from `allusion.ts`, never from `support-context.ts`, which would
// close the cycle run -> check -> support-context -> ledger -> run (SD-016 slice
// 4a2). It reads claim records and manuscript sentences only.
import { type Corpus, idOf } from "@stemma/records";
import { findAllusion } from "../allusion.ts";
import { result } from "../findings.ts";
import type { Result } from "../report.ts";
import { activeRecords } from "../corpus-index.ts";
import { manuscriptOf } from "../manuscript-reader.ts";

const CHECK = "reference.implicit";

/** One finding per active claim cited nowhere whose wording a bare sentence alludes to. */
export function referenceImplicitResults(corpus: Corpus): Result[] {
  const chapters = manuscriptOf(corpus).chapters;
  const held = new Set<string>();
  for (const chapter of chapters) for (const span of chapter.claims) if (span.citations.length) span.ids.forEach((id) => held.add(id));
  for (const citation of activeRecords(corpus, "citation")) if (Array.isArray(citation.data?.claims)) citation.data.claims.forEach((id) => held.add(String(id)));
  return activeRecords(corpus, "claim").flatMap((claim) => {
    const id = idOf(claim);
    // Rule 8 reads citation the same way: a claim any citation use carries is cited, wherever.
    if (id === undefined || held.has(id)) return [];
    const allusion = findAllusion(corpus, id);
    if (!allusion) return [];
    return [result({
      check: CHECK, outcome: "fail", reason: "allusion",
      subject: id, locus: allusion.locus,
      evidence: [{ name: "locus", class: "location", value: allusion.locus }],
    })];
  });
}
