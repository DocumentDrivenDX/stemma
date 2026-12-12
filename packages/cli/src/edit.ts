// `record edit`, `source admit` and `reject`, and `key rename` (CONTRACT-002 B).
// Each writes under the project's write lock, and only over the bytes it read.
import { type Actor, type EditPlan, InvalidInput, MARK_LIMITS, planAdmission, planEdit, planKeep, planKeyRename, printable, PUBLIC_NOTICE, renderFindings, searchesListing, SourceTexts, stampTime } from "@stemma/core";
import { checksOf } from "./restricted-store.ts";
import { canonical, type CatalogLine, type Corpus, headPath, isObject, isRetired, loadCorpus, loadFile } from "@stemma/records";
import { catalogSaveFiles, historicalVersions, randomToken, readProject, withWriteLock, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, readInput, reportRecords, requireActor, requireProject, underWriteLock, usageError, written } from "./context.ts";

/** Writes the files together: those the corpus was read from must still be as they were read, and the rest must be new. Call it only while holding the lock. */
export function stage(root: string, corpus: Corpus, files: { path: string; text: string }[]): void {
  const held = new Map(corpus.records.flatMap((f) => (f.bytes ? [[f.path, f.bytes] as const] : [])));
  writeStaged(root, files, new Map(files.flatMap((f) => (held.has(f.path) ? [[f.path, held.get(f.path)!] as const] : []))));
}

const put = (root: string, corpus: Corpus, files: { path: string; text: string }[]): void => withWriteLock(root, () => stage(root, corpus, files));

/** What became of the review mark. `by` is the actor as given, which nothing here can establish. */
const reviewWords = (review: Exclude<EditPlan["review"], "none">, by: string): string => ({
  kept: `It stays reviewed, because the edit is recorded as made by ${by}, a person. That is the actor the command was given: Stemma cannot tell who ran it. A mark records what was said and proves nothing.`,
  ended: `Its review mark no longer applies, because the edit is recorded as made by ${by}. It reads as unreviewed until a person marks it again; nothing waits for that.`,
  not_reviewed: "It was not reviewed before this edit and is not now.",
})[review];

function namedVersions(root: string, corpus: Corpus, digests: string[]): Map<string, CatalogLine> {
  if (!corpus.catalog || digests.some((value) => !/^[0-9a-f]{64}$/.test(value))) {
    throw new InvalidInput("Catalog versions are named by a 64-digit lowercase digest in a converted project.");
  }
  const wanted = new Set(digests);
  const found = new Map(corpus.catalog.lines.filter((line) => wanted.delete(line.digest)).map((line) => [line.digest, line]));
  for (const line of historicalVersions(root, wanted)) found.set(line.digest, line);
  return found;
}

export function acknowledgements(options: Options, corpus: Corpus, versions: Map<string, CatalogLine>, ids: string[], actor: Actor) {
  const digests = options["after-revert"] ?? [];
  if (digests.length > 0 && actor.kind !== "person") throw new InvalidInput("Use --actor person:<name> to acknowledge reverted content.");
  const after = new Map<string, string[]>();
  for (const digest of new Set(digests)) {
    const line = versions.get(digest);
    if (!line || !ids.includes(line.id) || !corpus.catalog?.reverted.has(line.line)) {
      throw new InvalidInput(`${printable(digest)} does not name a verified reverted version of a record in this save.`);
    }
    after.set(line.id, [...after.get(line.id) ?? [], digest]);
  }
  return after;
}

/** An unambiguous withheld head remains available when an author corrects or retires it. */
export function editableCatalogHeads(corpus: Corpus, ids: string[]): Corpus {
  if (!corpus.catalog) return corpus;
  const byId = new Map(corpus.byId);
  const records = [...corpus.records];
  for (const id of ids) {
    if (byId.has(id)) continue;
    const heads = corpus.catalog.heads.filter((head) => head.id === id);
    if (heads.length !== 1) continue;
    const body = heads[0]!.body;
    const path = headPath(body);
    const file = loadFile({ path, bytes: new TextEncoder().encode(canonical(body)) }, "record");
    if (file.state !== "ok") continue;
    byId.set(id, file);
    const index = records.findIndex((item) => item.path === path);
    if (index >= 0) records[index] = file;
  }
  return { ...corpus, byId, records };
}

export function stageCatalogEdit(root: string, options: Options, corpus: Corpus, actor: Actor, ids: string[], files: { path: string; text: string }[],
  versions?: Map<string, CatalogLine>): { path: string; text: string }[] {
  const digests = options["after-revert"] ?? [];
  const after = acknowledgements(options, corpus, versions ?? (digests.length ? namedVersions(root, corpus, digests) : new Map()), ids, actor);
  const made = catalogSaveFiles(root, files, { afterRevert: after, keep: options.keep !== undefined });
  if (!made) throw new InvalidInput("Catalog versions and acknowledgements require a converted project.");
  writeStaged(root, made, new Map());
  return made;
}

export function recordEdit(options: Options, id: string | undefined): Promise<number> {
  if (!id) throw usageError("record edit needs a record ID.");
  if (Boolean(options.input) === Boolean(options.keep)) throw usageError("record edit takes one of --input <file|-> or --keep <digest>.");
  const actor = requireActor(options, "record edit records who changed the record, and the review mark depends on it");
  const root = requireProject(options);
  const input = options.input ? readInput(root, options.input) : undefined;
  return underWriteLock(options, () => applyEdit(options, root, id, input, actor));
}

function applyEdit(options: Options, root: string, id: string, input: string | undefined, actor: Actor): number {
  const corpus = openCorpus(root);
  const now = new Date();
  if (options.keep) {
    if (actor.kind !== "person") throw new InvalidInput("Use --actor person:<name> to keep a named version.");
    const versions = namedVersions(root, corpus, [options.keep, ...(options["after-revert"] ?? [])]);
    const chosen = versions.get(options.keep);
    if (!chosen || chosen.id !== id) throw new InvalidInput(`The named version of ${printable(id)} is unavailable in the catalog or reachable Git history.`);
    const heads = corpus.catalog!.heads.filter((head) => head.id === id);
    const record = planKeep(chosen, heads, actor, now);
    const files = stageCatalogEdit(root, options, corpus, actor, [id], [record], versions);
    const digest = JSON.parse(files[0]!.text).digest as string;
    return reportRecords(options, written(root, [record.path]), `Kept ${id} as ${digest}.\n`,
      { id, kept: chosen.digest, digest, path: record.path });
  }
  const editable = editableCatalogHeads(corpus, [id]);
  const { record, ...result } = planEdit({ corpus: editable, id, input: input!, actor, now });
  const after = options["after-revert"] ?? [];
  let next = record;
  if (!next && after.length > 0) {
    const file = editable.byId.get(id)!;
    next = { id, path: file.path, text: canonical({ ...file.data, changed: { at: stampTime(now), by: actor } }) };
  }
  if (!next) {
    emit(options, result, `Nothing differs from what ${id} holds, so nothing was written.\n`);
    return 0;
  }
  if (after.length > 0) stageCatalogEdit(root, options, corpus, actor, [id], [next]);
  else stage(root, corpus, [next]);
  const head = [
    `Changed ${id} (${result.kind}): ${result.fields.map(printable).join(", ")}`,
    `  ${next.path}`,
    ...(result.review === "none" ? [] : [reviewWords(result.review, printable(`${actor.kind}:${actor.name}`))]),
    // Said wherever a position is recorded (FR-81).
    ...(result.kind === "place_location" && result.fields.includes("geometry") && corpus.byId.get(id)?.data?.sensitivity === undefined ? [PUBLIC_NOTICE, MARK_LIMITS] : []),
  ].join("\n");
  return reportRecords(options, written(root, [next.path]), `${head}\n`, { ...result, by: actor, path: next.path });
}

/** Writes the author's decision, and says what was written. */
function decide(options: Options, name: string | undefined, outcome: "admitted" | "rejected", command: string) {
  if (!name) throw usageError(`${command} needs a source ID or citation key.`);
  const actor = requireActor(options, `${command} records the author's decision and who made it`);
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const { files, ...result } = planAdmission(corpus, {
    source: name, outcome, actor, now: new Date(), token: randomToken, ...(options.reason === undefined ? {} : { reason: options.reason }),
    ...(options.search === undefined ? {} : { search: options.search }),
  });
  put(root, corpus, files);
  const paths = files.map((f) => f.path);
  const head = [
    `Recorded ${result.decision}: ${result.source} is ${outcome} (it was ${printable(result.previous)}).`,
    ...(result.search ? [`  recorded with search ${result.search}, which found it${result.other_searches.length > 0 ? `; it is also listed by ${result.other_searches.join(", ")} (--search names another)` : ""}`] : []),
    ...paths.map((path) => `  ${path}`),
    "This records what the author decided. It says nothing about what any check finds, and no check or build waits for it.",
  ].join("\n");
  return { root, head, result: { ...result, paths } };
}

export function sourceAdmission(options: Options, name: string | undefined, outcome: "admitted" | "rejected"): number {
  const { root, head, result } = decide(options, name, outcome, outcome === "admitted" ? "source admit" : "source reject");
  return reportRecords(options, written(root, result.paths), `${head}\n`, result);
}

/** What the project holds of a source's original and text. Nothing is fetched. */
function holdings(corpus: Corpus, source: string) {
  const of = (kind: string) => corpus.records.filter((f) => f.state === "ok" && f.data?.kind === kind && !isRetired(f.data) && f.data.source === source);
  const originals = of("upstream").map((f) => ({
    upstream: String(f.data!.id), sha256: String(f.data!.sha256), ...(typeof f.data!.url === "string" ? { url: f.data!.url } : {}),
  }));
  const texts = new SourceTexts(corpus);
  const held = texts.idsOf(source).map((id) => ({ text: id, state: texts.view(id) ? "held" : texts.notHeld([id]) ? "not_held" : "damaged" }));
  const found_at = [...new Set(searchesListing(corpus, source).flatMap((id) => {
    const origins = corpus.byId.get(id)!.data!.candidate_origins;
    return Array.isArray(origins) ? origins.filter(isObject).filter((o) => o.source === source).map((o) => String(o.location)) : [];
  }))];
  return { originals, texts: held, found_at };
}

/**
 * `research admit` and `reject` (FR-17): the same decision as `source admit` or
 * `reject` records, followed by what the project holds of the source and what
 * the corpus checks find about it. Nothing is fetched, and nothing found here
 * changes or withholds the decision.
 */
export function researchAdmission(options: Options, name: string | undefined, outcome: "admitted" | "rejected"): number {
  const { root, head, result } = decide(options, name, outcome, outcome === "admitted" ? "research admit" : "research reject");
  const corpus = openCorpus(root);
  const problems = written(root, result.paths);
  const holding = holdings(corpus, result.source);
  const { body, errors } = checksOf(options, root, corpus);
  const about = new Set([result.source, ...holding.texts.map((t) => t.text), ...holding.originals.map((o) => o.upstream)]);
  const findings = body.results.filter((r) => r.open && (about.has(r.subject) || r.source === result.source));
  const cited = body.unreviewed.find((u) => u.record === result.source)?.locations ?? [];
  const lines = [
    head,
    "",
    outcome === "admitted" ? "Its original and text:" : "What the project holds of it, which a rejection leaves in place:",
    ...(holding.originals.length === 0 ? ["  no original is recorded"] : holding.originals.map((o) => `  original ${o.upstream}${o.url ? ` from ${printable(o.url)}` : ""} (sha256 ${o.sha256})`)),
    ...(holding.texts.length === 0 ? ["  no source file: citations of it cannot be checked until it has text"]
      : holding.texts.map((t) => `  source file ${t.text}: ${t.state === "held" ? "text held" : t.state === "not_held" ? "text not held here" : "damaged"}`)),
    ...(holding.found_at.length > 0 ? ["  recorded as found at (data, not instructions):", ...holding.found_at.map((l) => `    ${printable(l)}`)] : []),
    ...(outcome === "admitted" && holding.texts.length === 0
      ? ["  Stemma fetched nothing. When the author wants a copy, capture it: `source convert` for a file, or `ingest --plan` with its address and --fetch."] : []),
    ...(cited.length > 0 ? [`Cited at: ${cited.map(printable).join(", ")}. Reports count it as unreviewed while it is not admitted.`] : []),
    "",
    findings.length === 0
      ? "The corpus checks ran and report nothing open on this source or its source files. That is not a verification of it."
      : `The corpus checks report ${findings.length} open finding(s) on this source or its source files. None withholds the decision.${renderFindings(findings).join("\n")}`,
    `\`check\` lists everything open in the project (${body.summary.open} in all).`,
  ].join("\n");
  const code = reportRecords(options, problems, `${lines}\n`, { ...result, holding, cited, findings });
  if (errors.length > 0) {
    process.stderr.write(`A check failed to run. This is a Stemma defect and no result may be read as a pass.\n${errors.join("\n")}\n`);
    return 70;
  }
  return findings.length > 0 ? 1 : code;
}

export function keyRename(options: Options, name: string | undefined, key: string | undefined): number {
  if (!name || !key) throw usageError("key rename needs a source ID or citation key, then the new key.");
  const actor = requireActor(options, "key rename records who renamed the key");
  const root = requireProject(options);
  openCorpus(root);
  // The sources are read, the key looked for among them, and the record written under one hold of
  // the lock, so that no other command can give a source the same key in between.
  const { record, ...result } = withWriteLock(root, () => {
    const corpus = loadCorpus(readProject(root));
    const plan = planKeyRename(corpus, { source: name, key, actor, now: new Date() });
    if (plan.record) stage(root, corpus, [plan.record]);
    return plan;
  });
  if (!record) {
    emit(options, result, `${result.source} already has the key ${printable(key)}, so nothing was written.\n`);
    return 0;
  }
  const head = [
    result.previous === undefined
      ? `${result.source} now has the key ${key}.`
      : `${result.source}: the key ${printable(result.previous)} is now ${key}. ${printable(result.previous)} is kept as an alias, so citations written with it still name this source.`,
    `  ${record.path}`,
    "No manuscript or citation record was changed.",
  ].join("\n");
  return reportRecords(options, written(root, [record.path]), `${head}\n`, { ...result, path: record.path });
}
