import { type Corpus, idOf } from "@stemma/records";
import { findAllusion } from "../allusion.ts";
import { result } from "../findings.ts";
import type { Result } from "../report.ts";
import { activeRecords } from "../corpus-index.ts";
import { currentCitedClaims } from "../current-citations.ts";

const CHECK = "reference.implicit";

export function referenceImplicitResults(corpus: Corpus): Result[] {
  const held = currentCitedClaims(corpus);
  return activeRecords(corpus, "claim").flatMap((claim) => {
    const id = idOf(claim);
    if (id === undefined || held.has(id)) return [];
    const allusion = findAllusion(corpus, id);
    if (!allusion) return [];
    return [result({
      check: CHECK, outcome: "fail", reason: "allusion",
      subject: id, locus: allusion.locus,
      evidence: [
        { name: "locus", class: "location", value: allusion.locus },
        { name: "match", class: "metadata", value: allusion.match },
      ],
    })];
  });
}
