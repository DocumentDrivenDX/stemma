// catalog.revert_resurrected: a current head still reaches a line an authorized
// revert introduced. The history walk lives in the workspace; this check reports it.
import type { Corpus } from "@stemma/records";
import { result } from "../findings.ts";
import type { Result } from "../report.ts";

export function revertResults(corpus: Corpus): Result[] {
  const found = corpus.catalogRevert;
  if (!found) return [];
  const check = "catalog.revert_resurrected";
  if ("unverifiable" in found) {
    return [result({
      check, outcome: "unverifiable", reason: "history_unavailable", subject: "catalog", locus: "catalog",
      evidence: [{ name: "catalog", class: "location", value: "catalog" }],
    })];
  }
  return found.findings.map((finding) => result({
    check, outcome: "fail", reason: "reverted_line", subject: finding.id, locus: `${finding.head}:${finding.digest}:${finding.revert}`,
    evidence: [
      { name: "head", class: "metadata", value: finding.head },
      { name: "digest", class: "metadata", value: finding.digest },
      { name: "location", class: "location", value: finding.path },
      { name: "revert", class: "metadata", value: finding.revert },
      { name: "inspect", class: "metadata", value: `git show ${finding.revert}:catalog and the current head ${finding.head}` },
    ],
  }));
}
