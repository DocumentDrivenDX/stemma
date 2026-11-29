// `restricted set`, `restricted get` and `restricted mark` (CONTRACT-002 B11).
// Only `get` prints a position. No other line, result or error here holds one.
import { entryText, InvalidInput, MARK_LIMITS, planRestrictedMark, planRestrictedSet, printable, renderFindings, restrictedResults, type Result } from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { insideProjectTree, writeStoreEntry, RefusedStore } from "@stemma/workspace";
import { resolve } from "node:path";
import { CommandError, emit, openCorpus, type Options, readInput, requireActor, requireProject, usageError, written } from "./context.ts";
import { stage } from "./edit.ts";
import { readStore, storeDirectory } from "./restricted-store.ts";

const REACHED = "Git history, earlier exports, builds and pages, and anything already sent to a model may still hold the position; nothing done now recalls them. `scan release <output folder>` searches earlier outputs.";

function store(directory: string, id: string, text: string): void {
  try {
    writeStoreEntry(directory, id, text);
  } catch (error) {
    if (error instanceof RefusedStore) throw new CommandError(5, "restricted_store_refused", `${error.message} Nothing was changed.`);
    throw error;
  }
}

/** The entry held for one location. One that cannot be read is never overwritten. */
function entryOf(directory: string, id: string) {
  const read = readStore(directory);
  if (read.unreadable.includes(id) || read.unreadable.includes("the store itself")) {
    throw new CommandError(5, "restricted_store_refused", `The store's entry for ${printable(id)}, or the store, cannot be read, so it is not overwritten. Repair it or move it aside. Nothing was changed.`);
  }
  return { read, entry: read.entries.find((e) => e.location_id === id) };
}

/** Where stored values stand in the project's files now: positions only. */
const found = (corpus: Corpus, directory: string): Result[] => restrictedResults(corpus, readStore(directory)).filter((r) => r.open);

const foundLines = (results: Result[]): string[] => (results.length === 0
  ? ["No stored value was found in the project files that were compared. That is not proof that none of them gives the site away."]
  : [`Open in the project files:${renderFindings(results).join("\n")}`]);

export function restrictedSet(options: Options, id: string | undefined): number {
  if (!id) throw usageError("restricted set needs a location ID.");
  if (!options.input) throw usageError("restricted set needs --input - (standard input), or --input <file> outside the project.");
  const root = requireProject(options);
  // A file inside the project can be committed, which is what the store is there to prevent.
  if (options.input !== "-" && insideProjectTree(root, resolve(root, options.input))) {
    throw new InvalidInput("The input file is inside the project, or the git repository that holds it, where git can take it in. Delete that file, check that git does not hold it, and pass the value on standard input (--input -).");
  }
  const input = readInput(root, options.input);
  const corpus = openCorpus(root);
  const { directory } = storeDirectory(options, root, corpus);
  const entry = planRestrictedSet(corpus, id, input, entryOf(directory, id).entry);
  store(directory, id, entryText(entry));
  const open = found(corpus, directory);
  const lines = [
    `Stored the position of ${id} in the restricted store, outside the project: ${printable(directory)}`,
    "It is not repeated here. Stemma does not encrypt the store or copy it anywhere: keeping and backing it up is yours to do.",
    ...(entry.earlier.length > 0 ? ["The value it replaced is kept in the entry, so that the scan still looks for it."] : []),
    "A value that passed through a conversation with a model has reached that model.",
    ...(options.input === "-" ? [] : ["The input file still holds the value. Delete it when you no longer need it."]),
    MARK_LIMITS,
    ...foundLines(open),
  ];
  emit(options, { location: id, directory, results: open }, `${lines.join("\n")}\n`);
  return open.length > 0 ? 1 : 0;
}

export function restrictedGet(options: Options, id: string | undefined): number {
  if (!id) throw usageError("restricted get needs a location ID.");
  const root = requireProject(options);
  const { directory } = storeDirectory(options, root, openCorpus(root));
  const { read, entry } = entryOf(directory, id);
  if (!entry) {
    throw new InvalidInput(read.present
      ? `The restricted store holds no value for ${printable(id)}.`
      : "The restricted store is not here, so no value can be read. Name it with --restricted-dir.");
  }
  const warning = "This is the exact position of a restricted site. It now goes to whatever reads this output, a model included where an agent ran the command. Do not write it into the project, an output, a log, or a message.";
  const value = { location: id, geometry: entry.geometry, ...(entry.strings.length > 0 ? { strings: entry.strings } : {}) };
  emit(options, { warning, ...value }, `WARNING: ${warning}\n${JSON.stringify(value)}\n`);
  return 0;
}

export function restrictedMark(options: Options, id: string | undefined): number {
  if (!id) throw usageError("restricted mark needs a location ID.");
  if (!options.class || !options.release) throw usageError("restricted mark needs --class public|restricted and --release exact|area|withhold.");
  const actor = requireActor(options, "restricted mark records who marked the location, and only a person can make one public");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const asked = {
    corpus, id, class: options.class, release: options.release, actor, now: new Date(),
    ...(options.reason === undefined ? {} : { reason: options.reason }),
  };
  let plan = planRestrictedMark({ ...asked, held: undefined });
  let directory: string | undefined;
  if (plan.store) {
    ({ directory } = storeDirectory(options, root, corpus));
    plan = planRestrictedMark({ ...asked, held: entryOf(directory, id).entry });
    // The store first: if writing the record then fails, the value is in both places rather than in neither.
    store(directory, id, entryText(plan.store!));
  }
  if (plan.files.length === 0) {
    emit(options, { location: id, changed: false }, `${id} is already marked so, and nothing was written.\n`);
    return 0;
  }
  stage(root, corpus, plan.files);
  const after = openCorpus(root);
  const problems = written(root, plan.files.map((f) => f.path)).filter((r) => r.open);
  // Where nothing moved, the store need not be reachable for the mark to take effect.
  let open: Result[] = [];
  try {
    open = found(after, directory ?? storeDirectory(options, root, after).directory);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
  }
  const record = after.byId.get(id)!;
  const lines = [
    `Marked ${id} ${plan.class}, release ${plan.release}.`,
    ...plan.files.map((f) => `  ${f.path}`),
    ...(plan.moved ? [`Its geometry left the record and is in the restricted store, outside the project: ${printable(directory!)}. It is not repeated here.`] : []),
    ...(plan.area_removed ? ["The broad area left the record, so nothing of this location is shown."] : []),
    ...(plan.notes_cleared.length > 0 ? [`Cleared the digest of the earlier record in ${plan.notes_cleared.join(", ")}, which a guess of the position could be tested against. Those notes no longer apply.`] : []),
    ...(plan.digest_in.length > 0 ? [`These files also hold a digest made from the earlier record. Take it out by hand: ${plan.digest_in.map((p) => printable(p)).join(", ")}.`] : []),
    ...(plan.class === "restricted" && plan.release === "area" && record.data?.geometry === undefined
      ? [`No broad area is recorded, so nothing is shown yet. The author can set one: \`record edit ${id}\` with a Polygon in \`geometry\`. Stemma does not judge how broad an area is.`] : []),
    ...(plan.class === "restricted" ? [REACHED, MARK_LIMITS]
      : ["It is public: what its record holds is shown on maps and written into exports. A value in the restricted store stays there and is not put back; once public, it is no longer looked for."]),
    ...(problems.length > 0 ? [`Record problems:${renderFindings(problems).join("\n")}`] : []),
    ...(plan.class === "restricted" ? foundLines(open) : []),
  ];
  emit(options, {
    location: id, changed: true, class: plan.class, release: plan.release, paths: plan.files.map((f) => f.path),
    moved: plan.moved, area_removed: plan.area_removed, notes_cleared: plan.notes_cleared, digest_in: plan.digest_in, results: [...problems, ...open],
  }, `${lines.join("\n")}\n`);
  return problems.length + open.length + plan.digest_in.length > 0 ? 1 : 0;
}
