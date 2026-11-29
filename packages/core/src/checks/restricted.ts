// restricted.leak (CONTRACT-002 C, "Restricted values"): stored restricted
// values written in project files, and restricted records that still hold their
// geometry. A finding gives the file and position and nothing else. The same
// rule takes any such value out of what the other checks report.
import { type Corpus, hidesGeometry, idOf, isObject, isRetired, maybeRestricted, type SourceFile } from "@stemma/records";
import { result } from "../findings.ts";
import type { ReportBody, Result } from "../report.ts";
import { lineColumns, type RestrictedEntry, restrictedMatcher, type RestrictedRead } from "../restricted-match.ts";
import { scannedGroups } from "./coordinates.ts";

const CHECK = "restricted.leak";

const locations = (corpus: Corpus) => corpus.records.filter((f) => f.state === "ok" && f.data?.kind === "place_location");

/** Whether any record says a site is restricted, retired ones too: retiring a record releases nothing. */
export const needsStore = (corpus: Corpus): boolean => locations(corpus).some((f) => maybeRestricted(f.data!));

/**
 * The entries whose values are to be looked for: all but those of a location a
 * person has since made public. An entry whose record is gone is still looked for.
 */
export function guardedEntries(corpus: Corpus, store: RestrictedRead): RestrictedEntry[] {
  const open = new Set(locations(corpus).filter((f) => !isRetired(f.data!) && !maybeRestricted(f.data!)).map((f) => idOf(f)));
  return store.entries.filter((e) => !open.has(e.location_id));
}

const decoded = (file: SourceFile): string | undefined => {
  try {
    return file.bytes ? new TextDecoder("utf-8", { fatal: true }).decode(file.bytes) : undefined;
  } catch {
    return undefined;
  }
};

export function restrictedResults(corpus: Corpus, store: RestrictedRead): Result[] {
  const needed = needsStore(corpus);
  const entries = guardedEntries(corpus, store);
  if (!needed && entries.length === 0 && store.unreadable.length === 0) return [];
  const out: Result[] = [];
  const at = (path: string) => [{ name: "file", class: "location" as const, value: path }];

  const holding = new Set<string>();
  for (const file of locations(corpus)) {
    if (!hidesGeometry(file.data!)) continue;
    holding.add(file.path);
    out.push(result({ check: CHECK, outcome: "fail", reason: "record_holds_value", subject: file.path, locus: `${file.path}#geometry`, evidence: at(file.path) }));
  }
  if (needed && !store.present) {
    out.push(result({ check: CHECK, outcome: "unverifiable", reason: "store_absent", subject: "project", locus: "store" }));
  }
  if (store.unreadable.length > 0) {
    out.push(result({
      check: CHECK, outcome: "unverifiable", reason: "store_unreadable", subject: "project", locus: "store-entries",
      evidence: [{ name: "count", class: "metadata", value: `${store.unreadable.length} entry file(s)` }],
    }));
  }

  const matcher = restrictedMatcher(entries);
  if (!matcher.empty) {
    const { report } = corpus;
    const reportInputs = report ? [report.spec, ...(report.template ? [report.template] : [])].map((f) => ({ subject: f.path, files: [f] })) : [];
    for (const { subject, files } of [...scannedGroups(corpus), ...reportInputs]) {
      const grouped = files.length > 1 || files[0]!.path !== subject;
      const found: { file: string; line: number; column: number }[] = [];
      for (const file of files) {
        const text = decoded(file);
        if (text === undefined) {
          out.push(result({ check: CHECK, outcome: "unverifiable", reason: "file_unreadable", subject: file.path, locus: file.path, evidence: at(file.path) }));
        } else if (!holding.has(file.path)) {
          found.push(...lineColumns(text, matcher.find(text)).map((p) => ({ file: file.path, ...p })));
        }
      }
      if (found.length === 0) continue;
      if (grouped) {
        out.push(result({
          check: CHECK, outcome: "fail", reason: "value_found", subject, locus: subject,
          evidence: [...at(subject), { name: "positions", class: "location", value: found.map((p) => `${p.file.slice(subject.length + 1)} line ${p.line}, column ${p.column}`).join("; ") }],
        }));
      } else {
        out.push(...found.map((p, ordinal) => result({
          check: CHECK, outcome: "fail", reason: "value_found", subject, locus: `${subject}#${ordinal}`,
          evidence: [...at(subject), { name: "position", class: "location", value: `line ${p.line}, column ${p.column}` }],
        })));
      }
    }
  }
  if (out.length > 0) return out;
  return [result({
    check: CHECK, outcome: "pass", subject: "project", locus: "project",
    evidence: [{ name: "compared", class: "metadata", value: `${entries.length} stored restricted value(s)` }],
  })];
}

export const WITHHELD_VALUE = "(withheld: it holds part of a restricted location's value)";

/** The parts of a report that quote what the project's files say. */
const QUOTING = ["results", "unreviewed", "verification", "not_quotes", "numbers_left_out", "takeover"] as const;

/**
 * No report field holds a restricted value (CONTRACT-002 E1). Where one could,
 * the whole string is withheld, and a finding whose text was withheld loses the
 * digests made from that text, which would let a guess be tested.
 */
export function withholdRestricted(body: ReportBody, corpus: Corpus, store: RestrictedRead): ReportBody {
  const matcher = restrictedMatcher(guardedEntries(corpus, store));
  if (matcher.empty) return body;
  let withheld = false;
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (!matcher.touches(value)) return value;
      withheld = true;
      return WITHHELD_VALUE;
    }
    if (Array.isArray(value)) return value.map(clean);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, clean(one)])) : value;
  };
  const out: Record<string, unknown> = { ...body };
  for (const part of QUOTING) {
    if (out[part] === undefined) continue;
    if (part !== "results") {
      out[part] = clean(out[part]);
      continue;
    }
    out.results = body.results.map((found) => {
      // Fixed template text is Stemma's own, and keys and digests hold no number as written.
      const { message, why, suggestions, finding_key, item, sentence, ...rest } = found;
      withheld = false;
      const quoted = sentence === undefined ? undefined : clean(sentence);
      const cleaned = clean(rest) as typeof rest;
      return {
        ...cleaned, message, why, suggestions, finding_key,
        ...(withheld ? { withheld: true } : { ...(item === undefined ? {} : { item }), ...(quoted === undefined ? {} : { sentence }) }),
      } as Result;
    });
  }
  return out as unknown as ReportBody;
}
