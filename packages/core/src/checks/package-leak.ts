import { sha256, unsafeText } from "@stemma/records";
import { result, sortResults } from "../findings.ts";
import type { Result } from "../report.ts";
import type { RestrictedMatcher } from "../restricted-match.ts";
import { foldForCompare, type SourceGuard } from "../source-guard.ts";
import { findCoordinates } from "./coordinates.ts";

const CHECK = "package.leak";
const SHOWN = 200;
const MOST_PAGES = 20;

export type PdfPageTexts = { page: number; text: string }[] | undefined;

const pagesWords = (pages: number[]): string =>
  `PDF page ${pages.slice(0, MOST_PAGES).join(", ")}${pages.length > MOST_PAGES ? ` and ${pages.length - MOST_PAGES} more` : ""}`;

function pagesAt(pages: { page: number; text: string }[], start: number, end: number): number[] {
  const out: number[] = [];
  let at = 0;
  for (const { page, text } of pages) {
    if (start < at + text.length + 1 && end > at) out.push(page);
    at += text.length + 1;
  }
  return out;
}

export interface PdfScan {
  pages: PdfPageTexts;
  own: string[];
  guard: SourceGuard;
  matcher: RestrictedMatcher;
}

export function pdfLeakResults({ pages, own, guard, matcher }: PdfScan): Result[] {
  const subject = "book.pdf";
  const out: Result[] = [];
  if (guard.uncompared.length > 0) {
    out.push(result({
      check: CHECK, outcome: "unverifiable", reason: "source_not_held", subject: "project", locus: "sources",
      evidence: [{ name: "source_files_with_no_text", class: "metadata", value: guard.uncompared.join(", ") }],
    }));
  }
  if (!pages || !pages.some((p) => p.text.trim() !== "")) {
    out.push(result({ check: CHECK, outcome: "unverifiable", reason: "part_unreadable", subject, locus: subject }));
    return out;
  }
  const whole = pages.map((p) => p.text).join("\n");
  const seen = new Map<string, { run: string; pages: Set<number> }>();
  for (const { start, end } of guard.spans(whole, own, true)) {
    const run = whole.slice(start, end);
    const key = sha256(foldForCompare(run).text);
    const held = seen.get(key) ?? { run, pages: new Set<number>() };
    seen.set(key, held);
    for (const page of pagesAt(pages, start, end)) held.pages.add(page);
  }
  for (const [key, { run, pages: on }] of seen) {
    const letters = [...run];
    out.push(result({
      check: CHECK, outcome: "fail", reason: "source_text_in_part", subject, locus: `${subject}#${key}`, keyedFrom: [run],
      evidence: [
        { name: "positions", class: "location", value: pagesWords([...on].sort((a, b) => a - b)) },
        { name: "length", class: "metadata", value: `${foldForCompare(run).text.length} letters and digits that source text also holds` },
        { name: "text_found", class: "source_text", value: `${letters.slice(0, SHOWN).join("")}${letters.length > SHOWN ? "…" : ""}` },
      ],
    }));
  }
  const paged = (holds: (text: string) => boolean): number[] => pages.filter((p) => holds(p.text)).map((p) => p.page);
  const paths = paged((text) => text.split("\n").some((line) => unsafeText(line) !== undefined));
  if (paths.length > 0) {
    out.push(result({ check: CHECK, outcome: "fail", reason: "local_path_in_part", subject, locus: `${subject}#paths`, evidence: [{ name: "positions", class: "location", value: pagesWords(paths) }] }));
  }
  for (const [check, reason, holds] of [
    ["restricted.leak", "value_found", (text: string) => !matcher.empty && matcher.find(text).length > 0],
    ["coordinate.stray", "coordinate_text", (text: string) => text.split("\n").some((line) => findCoordinates(line).length > 0)],
  ] as const) {
    const at = paged(holds);
    if (at.length === 0) continue;
    out.push(result({ check, outcome: "fail", reason, subject, locus: `package#${subject}`, evidence: [{ name: "positions", class: "location", value: pagesWords(at) }] }));
  }
  if (!out.some((r) => r.check === CHECK)) {
    out.push(result({ check: CHECK, outcome: "pass", subject: "project", locus: "package" }));
  }
  return sortResults(out);
}

export interface GeneratedPart { name: string; strings: string[] }

export function generatedLeakResults(parts: GeneratedPart[], own: string[], guard: SourceGuard, matcher: RestrictedMatcher): Result[] {
  guard.prepare(parts.flatMap((p) => p.strings));
  const shown = new Set(own);
  return parts.flatMap(({ name, strings }) => {
    const kinds = [
      strings.some((s) => !shown.has(s) && guard.spans(s, own).length > 0) ? "source text" : undefined,
      strings.some((s) => unsafeText(s) !== undefined) ? "a local path or a key" : undefined,
      !matcher.empty && strings.some((s) => matcher.find(s).length > 0) ? "a stored restricted value" : undefined,
    ].filter((k) => k !== undefined);
    if (kinds.length === 0) return [];
    return [result({
      check: CHECK, outcome: "fail", reason: "left_in_generated_part", subject: name, locus: name,
      evidence: [{ name: "kinds", class: "metadata", value: kinds.join("; ") }],
    })];
  });
}

export const leaked = (results: Result[]): Result[] => results.filter((r) => r.check === CHECK && r.open);
