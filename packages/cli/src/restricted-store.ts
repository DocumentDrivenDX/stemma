// How a command reaches the restricted store (CONTRACT-001 H). Only `check` and
// the commands that run the checks, `scan release` and the `restricted` commands
// read it. No export, map, search, or served page does.
import { type CheckReport, type FreshComparison, needsStore, NO_STORE, readEntry, type RestrictedRead, runChecks } from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { readStoreFiles, RefusedStore, restrictedDirectory, type StoreChoice } from "@stemma/workspace";
import { CommandError, type Options, tools } from "./context.ts";

export function storeDirectory(options: Options, root: string, corpus: Corpus): { directory: string; chosen: StoreChoice } {
  try {
    return restrictedDirectory(root, corpus.settings.data?.project_id, options["restricted-dir"]);
  } catch (error) {
    if (error instanceof RefusedStore) throw new CommandError(5, "restricted_store_refused", `${error.message} Nothing was done.`);
    throw error;
  }
}

export function readStore(directory: string): RestrictedRead {
  const { present, files } = readStoreFiles(directory);
  const out: RestrictedRead = { present, entries: [], unreadable: [] };
  for (const { id, text } of files) {
    const entry = text === undefined ? undefined : readEntry(text, id);
    if (entry) out.entries.push(entry);
    else out.unreadable.push(id);
  }
  return out;
}

/**
 * The store as the checks see it. A directory the author named that may not be
 * used is refused. Any other that may not be used counts as no store, and is
 * said only where the project has a restricted location to compare: a check is
 * never kept from running.
 */
export function storeForChecks(options: Options, root: string, corpus: Corpus): RestrictedRead {
  if (options["restricted-dir"] !== undefined) return readStore(storeDirectory(options, root, corpus).directory);
  try {
    return readStore(storeDirectory(options, root, corpus).directory);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    if (needsStore(corpus)) process.stderr.write(`The restricted store was not read: ${error.message.replace(/ Nothing was done\.$/, "")}\n`);
    return NO_STORE;
  }
}

/** One run of every check, as `check` makes it: restricted values are compared where the store is here. */
export const checksOf = (options: Options, root: string, corpus: Corpus, fresh?: ReadonlyMap<string, FreshComparison>): { body: CheckReport["body"]; errors: string[] } =>
  runChecks(corpus, tools(), storeForChecks(options, root, corpus), fresh);
