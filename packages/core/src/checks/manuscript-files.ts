// What record.valid says about a manuscript (CONTRACT-006, Error Semantics): a
// chapter file the reader refuses, which no check could read, a citation or
// claim ID in a chapter that names no record, and a cross-reference or an
// anchor ID that cannot name one place. None repeats manuscript text.
import { compareCodePoints, type Corpus } from "@stemma/records";
import type { Chapter, Position } from "@stemma/manuscript";
import { result } from "../findings.ts";
import type { Result } from "../report.ts";
import { cited, holdsText, manuscriptOf, positionOf } from "./cited.ts";

const CHECK = "record.valid";

/**
 * Cross-references name headings, figures, tables and alternatives sections in
 * any chapter. While a chapter file cannot be read, a target found in none is
 * not called missing: it may be in that file.
 */
function crossReferenceResults(chapters: Chapter[], someUnread: boolean): Result[] {
  const anchors = new Map<string, { path: string; at: Position }[]>();
  for (const chapter of chapters) {
    for (const anchor of chapter.anchors) anchors.set(anchor.id, [...anchors.get(anchor.id) ?? [], { path: chapter.path, at: anchor }]);
  }
  const out: Result[] = [...anchors].filter(([, places]) => places.length > 1)
    .sort(([a], [b]) => compareCodePoints(a, b))
    .map(([id, places]) => result({
      check: CHECK, outcome: "fail", reason: "anchor_repeated", subject: places[1]!.path, locus: `manuscript#anchor#${id}`,
      evidence: [...places.map((p) => positionOf(p.path, p.at)), { name: "anchor", class: "location", value: id }],
    }));

  for (const chapter of chapters) {
    const missing = new Map<string, Position[]>();
    for (const reference of chapter.references) {
      if (!anchors.has(reference.id)) missing.set(reference.id, [...missing.get(reference.id) ?? [], reference]);
    }
    out.push(...[...missing].map(([id, places]) => result({
      check: CHECK, outcome: someUnread ? "unverifiable" : "fail",
      reason: someUnread ? "cross_reference_unread" : "cross_reference_unresolved",
      subject: chapter.path, locus: `${chapter.id}#cross-reference#${id}`,
      evidence: [...places.map((at) => positionOf(chapter.path, at)), { name: "points_at", class: "location", value: id }],
    })));
  }
  return out;
}

export function manuscriptFileResults(corpus: Corpus): Result[] {
  if (corpus.manuscript.length === 0) return [];
  const { chapters, problems, unread } = manuscriptOf(corpus);
  const standIn = problems.length > 0 ? cited(corpus).uses.filter((use) => !use.written).length : 0;
  const out: Result[] = problems.map((problem) => result({
    check: CHECK, outcome: "unverifiable", reason: problem.code, subject: problem.path, locus: `${problem.path}#chapter`,
    evidence: [positionOf(problem.path, problem), { name: "problem", class: "metadata", value: problem.detail },
      { name: "checked_instead", class: "metadata", value: standIn === 0
        ? "no citation record stands in for what this file cites"
        : `${standIn} citation record(s) that no chapter file read here names are checked as recorded` }],
  }));
  // A file that may hold manuscript text stays open, so that the project is not called checked clean. Another
  // file, such as a picture, is only said to be left out.
  out.push(...unread.map((path) => result({
    check: CHECK, outcome: "unverifiable", subject: path, locus: path,
    ...(holdsText(path) ? { reason: "manuscript_text_unread" } : { reason: "manuscript_file_unread", coverage: true }),
    evidence: [{ name: "file", class: "location", value: path },
      { name: "coverage", class: "metadata", value: "files under manuscript/ that are not .md chapter files were not read" }],
  })));

  out.push(...crossReferenceResults(chapters, problems.length > 0));

  // A record that cannot be read has its own finding, so its ID is not called missing.
  const unreadable = new Set(corpus.records.filter((f) => f.state !== "ok").map((f) => f.path.replace(/^.*\//, "").replace(/\.json$/, "")));
  for (const chapter of chapters) {
    const named = [
      ...chapter.citations.flatMap((c) => (c.id === undefined ? [] : [{ id: c.id, kind: "citation", at: c }])),
      ...chapter.claims.flatMap((span) => span.ids.map((id) => ({ id, kind: "claim", at: span }))),
    ];
    const seen = new Set<string>();
    for (const { id, kind, at } of named) {
      if (seen.has(id) || unreadable.has(id) || corpus.byId.get(id)?.data?.kind === kind) continue;
      seen.add(id);
      out.push(result({
        check: CHECK, outcome: "fail", reason: "reference_dangling", subject: chapter.path, locus: `${chapter.id}#reference#${id}`,
        evidence: [positionOf(chapter.path, at), { name: "points_at", class: "location", value: id },
          { name: "problem", class: "metadata", value: `no ${kind} record has this ID` }],
      }));
    }
  }
  return out;
}
