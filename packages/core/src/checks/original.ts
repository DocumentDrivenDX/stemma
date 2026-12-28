import { type Corpus, isObject } from "@stemma/records";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { currentRun, fullRun, reconversions, scopeIndexes } from "../verification.ts";
import { activeWhere } from "../corpus-index.ts";
import { itemOf, subjectOf } from "./records.ts";
import { activeTexts } from "./structure.ts";

const at = (name: string, value: string): Evidence => ({ name, class: "location", value });
const meta = (name: string, value: string): Evidence => ({ name, class: "metadata", value });

export interface FreshComparison {
  parts: number;
  differing: { index: number; differing_words: number; differences: { reading: string; other: string }[] }[];
  from: "now" | "remembered";
}

export function originalResults(corpus: Corpus, tools: Record<string, string>, fresh: ReadonlyMap<string, FreshComparison> = new Map(), unheld: ReadonlySet<string> = new Set()): Result[] {
  const check = "source.original";
  return activeTexts(corpus).flatMap(([id, text]) => {
    const data = text.manifest.data!;
    const upstreams = activeWhere(corpus, "upstream", "source", data.source);
    const runs = reconversions(corpus, id);
    if (upstreams.length === 0 && runs.length === 0) return [];
    const files = isObject(data.original) && Array.isArray(data.original.files) ? data.original.files.filter(isObject) : [];
    const shared = {
      check, subject: subjectOf(text.manifest), source: String(data.source), item: itemOf(text.manifest),
    };
    const evidence: Evidence[] = [at("source_text", text.manifest.path), ...files.map((f) => meta("original_sha256", String(f.sha256)))];
    if (upstreams.length > 0 && !upstreams.some((u) => files.some((f) => f.sha256 === u.data!.sha256))) {
      return [result({ ...shared, outcome: "fail", reason: "original_not_upstream", locus: `${id}#upstream`, evidence: [...evidence, ...upstreams.map((u) => at("upstream_file", u.path))] })];
    }
    const upstreamWords = upstreams.length > 0 ? [meta("upstream", "the original's digest matches an upstream record")] : [];
    if (text.notHeld) {
      return [result({
        ...shared, outcome: "unverifiable", reason: "text_not_held", locus: id, coverage: true,
        evidence: [...evidence, ...upstreamWords, meta("coverage", "not compared with its original: its text is not here")],
      })];
    }
    const live = fresh.get(id);
    if (live && live.differing.length > 0) {
      const shown: Evidence[] = live.differing.slice(0, 5).flatMap((p) => p.differences.slice(0, 2).flatMap((d): Evidence[] => [
        { name: `committed_reading_at_index_${p.index}`, class: "source_text", value: d.reading },
        { name: `fresh_reading_at_index_${p.index}`, class: "source_text", value: d.other },
      ]));
      return [result({
        ...shared, outcome: "fail", reason: "conversion_differs", locus: `${id}#conversion`,
        evidence: [...evidence, meta("differing", `${live.differing.length} of ${live.parts} parts differ, at index ${live.differing.slice(0, 20).map((p) => p.index).join(", ")}`), ...shown],
      })];
    }
    if (live) {
      return [result({ ...shared, outcome: "pass", locus: id, evidence: [...evidence, ...upstreamWords, meta("fresh_conversion", `all ${live.parts} parts agree with a conversion of the original made on this computer`)] })];
    }
    if (runs.length === 0) {
      if (unheld.has(id)) {
        return [result({
          ...shared, outcome: "unverifiable", reason: "original_not_held", locus: id, coverage: true,
          evidence: [...evidence, ...upstreamWords,
            meta("coverage", "not compared with its original: no copy of the original recorded for it is held on this computer, and no comparison is recorded"),
            meta("supply_the_original", "`ingest` with the source's address fetches the original and keeps a copy in .stemma/originals/; a folder that already holds it can be given with `ingest --originals <dir>` or `source verify <text id> --original <file>`"),
          ],
        })];
      }
      return [result({ ...shared, outcome: "pass", locus: id, evidence: [...evidence, ...upstreamWords, meta("fresh_conversion", "none recorded, and the original could not be converted again here (`ingest` records a comparison only when it finds a difference): this says nothing about the text against the original")] })];
    }
    const run = runs.find((r) => currentRun(r.data!, text, tools) && fullRun(r.data!, text));
    if (!run) {
      return [result({ ...shared, outcome: "unverifiable", reason: "comparison_stale", locus: id, evidence: [...evidence, at("comparison_file", runs[0]!.path)] })];
    }
    const pages = (Array.isArray(run.data!.pages) ? run.data!.pages : []).filter(isObject);
    const parts = scopeIndexes(run.data!).length;
    const differing = pages.filter((p) => Number(p.differing_words) > 0);
    if (differing.length > 0) {
      const shown: Evidence[] = differing.slice(0, 5).flatMap((p) => (Array.isArray(p.differences) ? p.differences : []).filter(isObject).slice(0, 2).flatMap((d): Evidence[] => [
        { name: `committed_reading_at_index_${String(p.index)}`, class: "source_text", value: String(d.reading) },
        { name: `fresh_reading_at_index_${String(p.index)}`, class: "source_text", value: String(d.other) },
      ]));
      return [result({
        ...shared, outcome: "fail", reason: "conversion_differs", locus: `${id}#conversion`,
        evidence: [...evidence, at("comparison_file", run.path), meta("differing", `${differing.length} of ${parts} parts differ, at index ${differing.slice(0, 20).map((p) => String(p.index)).join(", ")}`), ...shown],
      })];
    }
    return [result({ ...shared, outcome: "pass", locus: id, evidence: [...evidence, ...upstreamWords, at("comparison_file", run.path), meta("fresh_conversion", `all ${parts} parts agree with a fresh conversion of the original`)] })];
  });
}
