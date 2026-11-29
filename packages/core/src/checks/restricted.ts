// restricted.leak (CONTRACT-002 C, "Restricted values"): stored restricted
// values written in project files, and restricted records that still hold their
// geometry. A finding gives the file and position and nothing else. The same
// rule takes any such value out of what the other checks report.
import { canonical, compareCodePoints, type Corpus, digest, hidesGeometry, idOf, isObject, isRetired, maybeRestricted, type SourceFile } from "@stemma/records";
import { result, sortResults } from "../findings.ts";
import { HIDDEN_KEY, KEYED_FROM, type ReportBody, type Result } from "../report.ts";
import { lineColumns, type RestrictedEntry, type RestrictedMatcher, restrictedMatcher, type RestrictedRead } from "../restricted-match.ts";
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

/**
 * The parts of a report that quote or name what the project's files hold. A
 * build's notes name keys, terms and paths, and the inputs name files.
 */
const QUOTING = ["results", "unreviewed", "verification", "not_quotes", "numbers_left_out", "takeover", "build", "inputs", "changed"] as const;

/** Replaces each string that could hold part of a value, and says that it did. */
function cleaner(matcher: RestrictedMatcher) {
  const state = { withheld: false };
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (!matcher.touches(value)) return value;
      state.withheld = true;
      return WITHHELD_VALUE;
    }
    if (Array.isArray(value)) return value.map(clean);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, clean(one)])) : value;
  };
  return { state, clean };
}

/**
 * What can be compared without reading the store: the geometry that restricted
 * records still hold, which no output may repeat. A program that may not read
 * the store guards with this. A value that only the store holds is not in it.
 */
export const recordedRestricted = (corpus: Corpus): RestrictedRead => ({
  present: false, unreadable: [],
  entries: locations(corpus).filter((f) => hidesGeometry(f.data!)).flatMap((f) => {
    const { geometry } = f.data!;
    return isObject(geometry) ? [{ location_id: String(idOf(f)), geometry, strings: [], earlier: [] }] : [];
  }),
});

/** Any value that is about to be shown or written, with each such string replaced. */
export function withholdValues<T>(value: T, corpus: Corpus, store: RestrictedRead): T {
  const matcher = restrictedMatcher(guardedEntries(corpus, store));
  return matcher.empty ? value : cleaner(matcher).clean(value) as T;
}

/**
 * Gives each withheld finding a key made only from its check, its subject as it
 * is now shown, and its place among the withheld findings that share both. Their
 * order comes from what is shown, never from the keys they had.
 */
function rekey(results: Result[]): Result[] {
  const shown = (r: Result): string => {
    const { finding_key: _, ...rest } = r;
    return canonical(JSON.parse(JSON.stringify(rest)));
  };
  const seen = new Map<string, number>();
  const keys = new Map<Result, string>();
  for (const [found] of results.filter((r) => r.withheld).map((r) => [r, shown(r)] as const).sort(([, a], [, b]) => compareCodePoints(a, b))) {
    const { check, subject } = found;
    const group = canonical({ check, subject });
    const ordinal = seen.get(group) ?? 0;
    seen.set(group, ordinal + 1);
    keys.set(found, digest({ check, subject, withheld: ordinal }));
  }
  return sortResults(results.map((r) => (keys.has(r) ? { ...r, finding_key: keys.get(r)! } : r)));
}

function withholdResults(results: Result[], matcher: RestrictedMatcher): Result[] {
  const { state, clean } = cleaner(matcher);
  return rekey(results.map((found) => {
    // Fixed template text is Stemma's own, and keys and digests hold no number as written.
    const { message, why, suggestions, finding_key, item, sentence, [KEYED_FROM]: keyedFrom, [HIDDEN_KEY]: hidden, ...rest } = found;
    state.withheld = false;
    const quoted = sentence === undefined ? undefined : clean(sentence);
    const cleaned = clean(rest) as typeof rest;
    // The key may hold a digest of text that the finding itself does not quote.
    const withheld = state.withheld || rest.withheld === true || (keyedFrom ?? []).some((text) => matcher.touches(text));
    return {
      ...cleaned, message, why, suggestions, finding_key,
      ...(withheld
        ? { withheld: true, [HIDDEN_KEY]: hidden ?? finding_key }
        : { ...(item === undefined ? {} : { item }), ...(quoted === undefined ? {} : { sentence }), ...(keyedFrom ? { [KEYED_FROM]: keyedFrom } : {}) }),
    } as Result;
  }));
}

/** Results made outside `runChecks`, as a report would show them. */
export function withholdFindings(results: Result[], corpus: Corpus, store: RestrictedRead): Result[] {
  const matcher = restrictedMatcher(guardedEntries(corpus, store));
  return matcher.empty ? results : withholdResults(results, matcher);
}

/**
 * No report field holds a restricted value (CONTRACT-002 E1). Where one could,
 * the whole string is withheld, and a finding whose text was withheld loses the
 * digests made from that text, its finding key's among them, which would let a
 * guess be tested.
 */
export function withholdRestricted(body: ReportBody, corpus: Corpus, store: RestrictedRead): ReportBody {
  const matcher = restrictedMatcher(guardedEntries(corpus, store));
  if (matcher.empty) return body;
  const { clean } = cleaner(matcher);
  const out: Record<string, unknown> = { ...body };
  for (const part of QUOTING) {
    if (out[part] === undefined) continue;
    out[part] = part === "results" ? withholdResults(body.results, matcher) : clean(out[part]);
  }
  return out as unknown as ReportBody;
}
