// `restricted set`, `restricted get` and `restricted mark` (CONTRACT-002 B12).
// Only `get` prints a position. No other line, result or error here holds one.
import {
  entryText, guardedEntries, InvalidInput, MARK_LIMITS, planRestrictedMark, planRestrictedSet, printable, renderFindings, type RestrictedEntry,
  restrictedMatcher, restrictedResults, type Result,
} from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { insideProjectTree, writeStoreEntry, RefusedStore, StoreBusy, withEntryLock } from "@stemma/workspace";
import { resolve } from "node:path";
import { CommandError, emit, openCorpus, type Options, readInput, requireActor, requireProject, usageError, written } from "./context.ts";
import { stage } from "./edit.ts";
import { readStore, storeDirectory } from "./restricted-store.ts";
import { shownPath, shownResults } from "./scan.ts";

const REACHED = "Git history, earlier exports, builds and pages, and anything already sent to a model may still hold the position; nothing done now recalls them. `scan release <output folder>` searches earlier outputs.";

/**
 * Reads, changes and writes one entry under its lock, and gives what was
 * written. Without the lock, the later of two commands would drop the value the
 * earlier one stored, which would then no longer be looked for.
 */
function rewrite<T>(directory: string, id: string, change: (held: RestrictedEntry | undefined) => { entry: RestrictedEntry; made: T }): T {
  try {
    return withEntryLock(directory, id, () => {
      const { entry, made } = change(entryOf(directory, id).entry);
      writeStoreEntry(directory, id, entryText(entry));
      return made;
    });
  } catch (error) {
    if (error instanceof RefusedStore) throw new CommandError(5, "restricted_store_refused", `${error.message} Nothing was changed.`);
    if (error instanceof StoreBusy) {
      throw new CommandError(3, "busy", `Another Stemma command is writing this location's entry in the restricted store, so nothing was changed. Wait for it to finish, then run this again. If none is running, delete ${printable(error.message)}.`);
    }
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

/** Where stored values stand in the project's files now: positions only, and no path that itself holds one. */
const found = (corpus: Corpus, directory: string): Result[] => {
  const read = readStore(directory);
  return shownResults(restrictedResults(corpus, read).filter((r) => r.open), restrictedMatcher(guardedEntries(corpus, read)));
};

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
  // Whatever could refuse the input is asked before the store is touched.
  planRestrictedSet(corpus, id, input, undefined);
  const entry = rewrite(directory, id, (held) => {
    const entry = planRestrictedSet(corpus, id, input, held);
    return { entry, made: entry };
  });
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
    // The store first: if writing the record then fails, the value is in both places rather than in neither.
    plan = rewrite(directory, id, (held) => {
      const made = planRestrictedMark({ ...asked, held });
      return { entry: made.store!, made };
    });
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
  let digestIn = plan.digest_in;
  try {
    const held = directory ?? storeDirectory(options, root, after).directory;
    open = found(after, held);
    const matcher = restrictedMatcher(guardedEntries(after, readStore(held)));
    digestIn = digestIn.map((path, i) => shownPath(path, i + 1, matcher));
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
    ...(digestIn.length > 0 ? [`These files also hold a digest made from the earlier record. Take it out by hand: ${digestIn.map((p) => printable(p)).join(", ")}.`] : []),
    ...(plan.class === "restricted" && plan.release === "area" && record.data?.geometry === undefined
      ? [`No broad area is recorded, so nothing is shown yet. The author can set one: \`record edit ${id}\` with a Polygon in \`geometry\`. Stemma does not judge how broad an area is.`] : []),
    ...(plan.class === "restricted" ? [REACHED, MARK_LIMITS]
      : ["It is public: what its record holds is shown on maps and written into exports. A value in the restricted store stays there and is not put back; once public, it is no longer looked for."]),
    ...(problems.length > 0 ? [`Record problems:${renderFindings(problems).join("\n")}`] : []),
    ...(plan.class === "restricted" ? foundLines(open) : []),
  ];
  emit(options, {
    location: id, changed: true, class: plan.class, release: plan.release, paths: plan.files.map((f) => f.path),
    moved: plan.moved, area_removed: plan.area_removed, notes_cleared: plan.notes_cleared, digest_in: digestIn, results: [...problems, ...open],
  }, `${lines.join("\n")}\n`);
  return problems.length + open.length + plan.digest_in.length > 0 ? 1 : 0;
}
