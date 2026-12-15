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
import type { Evidence, Result } from "../report.ts";
import { active } from "./bibliography.ts";
import { cited } from "./cited.ts";
import { itemOf } from "./records.ts";

const CHECK = "reference.implicit";

/** One finding per active claim cited nowhere whose wording a bare sentence alludes to. */
export function referenceImplicitResults(corpus: Corpus): Result[] {
  const held = new Set(cited(corpus).uses.flatMap((use) => use.claims));
  return active(corpus, "claim").flatMap((claim) => {
    const id = idOf(claim);
    // Rule 8 reads citation the same way: a claim any citation use carries is cited, wherever.
    if (id === undefined || held.has(id)) return [];
    const allusion = findAllusion(corpus, id);
    if (!allusion) return [];
    const evidence: Evidence[] = [
      { name: "claim_file", class: "location", value: claim.path },
      { name: "claim_text", class: "manuscript", value: String(claim.data!.text ?? "") },
      { name: "kind", class: "metadata", value: "allusion" },
      { name: "allusive_sentence", class: "manuscript", value: allusion.text },
      { name: "match", class: "metadata", value: allusion.match },
    ];
    return [result({
      check: CHECK, outcome: "fail", reason: "allusion",
      subject: id, locus: claim.path, evidence, item: itemOf(claim),
    })];
  });
}