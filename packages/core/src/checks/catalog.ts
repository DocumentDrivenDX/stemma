// catalog.revert_resurrected: a current head still reaches a line an authorized
// revert introduced. The history walk lives in the workspace; this check reports it.
import { type CatalogLine, type Corpus, versionsById } from "@stemma/records";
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
      { name: "inspect", class: "metadata", value: `Read ${finding.path} and look up the current head ${finding.head} in catalog/.` },
    ],
  }));
}

export function catalogCompleteness(corpus: Corpus): Result[] {
  const catalog = corpus.catalog;
  if (!catalog) return [];
  const check = "catalog.incomplete";
  const legacy = corpus.catalogFiles.length === 0 && corpus.records.some((file) => /^records\/.*\.json$/.test(file.path));
  const findings = catalog.problems.map(({ path, detail, id, loss }) => {
    const save = catalog.saves.find((save) => save.add.includes(path));
    return result({
      check, outcome: "fail", reason: save ? "pending_save" : "missing_or_invalid", subject: id ?? path,
      locus: `${path}:${detail}`,
      evidence: [
        { name: "location", class: "location", value: path },
        { name: "problem", class: "metadata", value: detail },
        ...(loss ? [
          { name: "removed_by", class: "metadata" as const, value: loss.commit },
          { name: "restore", class: "metadata" as const, value: `${legacy ? "If a Git revert restored the legacy layout, undo that revert before restoring segments. " : ""}Restore ${loss.path} from the Git parent of ${loss.commit} with blob ${loss.blob}, then commit the repair.` },
        ] : []),
        ...(save ? [{ name: "pending_save", class: "metadata" as const, value: save.id }] : []),
      ],
    });
  });
  for (const { path, rule } of catalog.ignored?.() ?? []) findings.push(result({
    check, outcome: "fail", reason: "ignored_segment", subject: path, locus: path,
    evidence: [{ name: "location", class: "location", value: path }, { name: "ignore_rule", class: "metadata", value: rule }],
  }));
  if (catalog.unverifiable) findings.push(result({
    check, outcome: "unverifiable", reason: "history_unavailable", subject: "catalog", locus: "catalog",
  }));
  if (findings.length === 0) findings.push(result({ check, outcome: "pass", subject: "catalog", locus: "catalog" }));
  return findings;
}

export function recordClashes(corpus: Corpus): Result[] {
  const catalog = corpus.catalog;
  if (!catalog) return [];
  const check = "record.clash";
  return [...versionsById(catalog.heads)].flatMap(([id, versions]) => {
    const evidence = versions.map((head: CatalogLine) => ({
      name: "head", class: "location" as const, value: `${head.digest} at ${head.path}:${head.row}`,
    }));
    if (versions.length > 1) return [result({ check, outcome: "fail", reason: "multiple_heads", subject: id, locus: id, evidence })];
    return catalog.unverifiable || catalog.problems.length > 0 ? [] : [result({ check, outcome: "pass", subject: id, locus: id, evidence })];
  });
}
