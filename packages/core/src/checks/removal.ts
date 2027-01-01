import { type Corpus, idOf, isObject, type LoadedFile, sha256 } from "@stemma/records";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { active } from "./bibliography.ts";
import { citedForCertain, unreadManuscript } from "./cited.ts";
import { itemOf } from "./records.ts";

const chosenAt = (choice: LoadedFile): number => {
  const { chosen } = choice.data!;
  const at = isObject(chosen) ? Date.parse(String(chosen.at)) : Number.NaN;
  return Number.isNaN(at) ? 0 : at;
};

function latestByCitation(corpus: Corpus): LoadedFile[] {
  const latest = new Map<string, LoadedFile>();
  for (const choice of active(corpus, "round_choice")) {
    const { citation } = choice.data!;
    if (typeof citation !== "string") continue;
    const held = latest.get(citation);
    if (!held || chosenAt(choice) >= chosenAt(held)) latest.set(citation, choice);
  }
  return [...latest.values()];
}

export function removalResults(corpus: Corpus): Result[] {
  const removals = latestByCitation(corpus).filter((c) => c.data!.action === "remove");
  if (removals.length === 0) return [];
  const claims = new Map(active(corpus, "claim").map((c) => [idOf(c)!, c]));
  const citedClaims = new Set(citedForCertain(corpus).flatMap((use) => use.claims));
  const unread = unreadManuscript(corpus).length > 0;
  return removals.flatMap((choice) => {
    const data = choice.data!;
    const named = Array.isArray(data.claims) ? data.claims.map(String) : [];
    const digests = Array.isArray(data.claim_sha256) ? data.claim_sha256.map(String) : [];
    return named.flatMap((id, n) => {
      const claim = claims.get(id);
      if (!claim) return [];
      const text = String(claim.data!.text ?? "");
      const rewritten = digests[n] !== undefined && sha256(text) !== digests[n];
      const uncited = !citedClaims.has(id) && !rewritten;
      const evidence: Evidence[] = [
        { name: "claim_file", class: "location", value: claim.path },
        { name: "claim_text", class: "manuscript", value: text },
        { name: "removed_by", class: "location", value: choice.path },
        ...(typeof data.citation === "string" ? [{ name: "removed_citation", class: "location" as const, value: data.citation }] : []),
      ];
      return [result({
        check: "takeover.removal",
        outcome: !uncited ? "pass" : unread ? "unverifiable" : "fail",
        ...(uncited ? { reason: unread ? "manuscript_unreadable" : "claim_uncited" } : {}),
        subject: id, locus: `${idOf(choice)}#${id}`, evidence, item: itemOf(claim),
      })];
    });
  });
}
