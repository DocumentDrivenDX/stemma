// `originals add`, `originals remove`, and `originals list`
// (CONTRACT-002 B; CONTRACT-005 M & N, "Originals").
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  inspectSavedOriginals, originalPlaces, OriginalsStoreError, withSavedOriginalsLock, writeSavedOriginals,
} from "@stemma/server";
import { CommandError, emit, type Options, requireProject, usageError } from "./context.ts";

function projectRoot(options: Options): string {
  const root = requireProject(options);
  if (!existsSync(join(root, "stemma.json"))) {
    throw new CommandError(3, "no_project", `No stemma.json was found in ${root}. Pass --project <dir>, or run init.`);
  }
  return root;
}

function dataDirectory(): string {
  const data = process.env.STEMMA_DATA;
  if (!data) {
    throw new CommandError(
      4,
      "no_data_directory",
      "The plugin's data directory is not known (`STEMMA_DATA` is unset), so saved originals places cannot be stored or read. Run Stemma through its launcher.",
    );
  }
  return data;
}

function resolveNearestExisting(path: string): string {
  let head = path;
  const tail: string[] = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  try {
    return join(realpathSync.native(head), ...tail);
  } catch {
    return path;
  }
}

function normalizedCandidates(root: string, given: string): Set<string> {
  const out = new Set<string>([given]);
  const resolved = resolve(root, given);
  out.add(resolved);
  out.add(resolveNearestExisting(resolved));
  try {
    out.add(join(realpathSync.native(dirname(resolved)), basename(resolved)));
  } catch {
    // Immediate parent does not exist; nearest-existing form above still matches.
  }
  return out;
}

function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  if (process.platform === "darwin" || process.platform === "win32") return a.toLowerCase() === b.toLowerCase();
  return false;
}

function mapStoreError(error: unknown): never {
  if (error instanceof OriginalsStoreError) {
    if (error.code === "busy") throw new CommandError(3, "busy", error.message, error.path ? [error.path] : []);
    throw new CommandError(5, error.code, error.message, error.path ? [error.path] : []);
  }
  throw error;
}

export async function originalsAdd(options: Options, paths: string[]): Promise<number> {
  if (paths.length === 0) throw usageError("originals add needs at least one folder or file path.");
  const root = projectRoot(options);
  const dir = dataDirectory();
  const checked = await originalPlaces(root, paths);
  if (checked.warnings.length > 0) {
    throw new CommandError(5, "invalid_originals_place", `Nothing was saved. ${checked.warnings.join(" ")}`);
  }
  try {
    const result = await withSavedOriginalsLock(dir, root, () => {
      const inspected = inspectSavedOriginals(dir, root);
      if (inspected.state === "unusable") {
        throw new OriginalsStoreError(
          "unusable_store",
          `Nothing was saved. The saved originals file at ${inspected.path} cannot be used (${inspected.reason}); it was left as it is.`,
          inspected.path,
        );
      }
      const existing = inspected.places;
      const added: string[] = [];
      const alreadySaved: string[] = [];
      const places = [...existing];
      for (const place of checked.places) {
        if (places.some((saved) => samePath(saved, place))) alreadySaved.push(place);
        else {
          places.push(place);
          added.push(place);
        }
      }
      if (added.length > 0) writeSavedOriginals(dir, root, places);
      return { places, added, alreadySaved };
    });
    const lines = [
      ...(result.added.length > 0 ? [`Saved ${result.added.length} originals place(s) on this computer for this project (outside the repository):`, ...result.added.map((p) => `  ${p}`)] : []),
      ...(result.alreadySaved.length > 0 ? [`Already saved (${result.alreadySaved.length}):`, ...result.alreadySaved.map((p) => `  ${p}`)] : []),
      "Used by `browse`, `spot-check`, and the explorer's `open` tool on this computer. If the explorer is already running, stop it and open it again to use new places.",
    ];
    emit(options, { places: result.places, added: result.added, already_saved: result.alreadySaved }, `${lines.join("\n")}\n`);
    return 0;
  } catch (error) {
    mapStoreError(error);
  }
}

export async function originalsRemove(options: Options, paths: string[]): Promise<number> {
  if (paths.length === 0) throw usageError("originals remove needs at least one folder or file path.");
  const root = projectRoot(options);
  const dir = dataDirectory();
  try {
    const result = await withSavedOriginalsLock(dir, root, () => {
      const inspected = inspectSavedOriginals(dir, root);
      if (inspected.state === "unusable") {
        throw new OriginalsStoreError(
          "unusable_store",
          `Nothing was removed. The saved originals file at ${inspected.path} cannot be used (${inspected.reason}); it was left as it is.`,
          inspected.path,
        );
      }
      const remaining = [...inspected.places];
      const removed: string[] = [];
      const notListed: string[] = [];
      for (const given of paths) {
        const candidates = [...normalizedCandidates(root, given)];
        const index = remaining.findIndex((saved) => candidates.some((c) => samePath(saved, c)));
        if (index >= 0) removed.push(remaining.splice(index, 1)[0]!);
        else notListed.push(given);
      }
      if (removed.length > 0) writeSavedOriginals(dir, root, remaining);
      return { remaining, removed, notListed };
    });
    const lines = [
      ...(result.removed.length > 0 ? [`Removed ${result.removed.length} saved originals place(s):`, ...result.removed.map((p) => `  ${p}`)] : []),
      ...(result.notListed.length > 0 ? [`Not in the saved list (${result.notListed.length}; run \`originals list\` to see saved paths):`, ...result.notListed.map((p) => `  ${p}`)] : []),
      result.remaining.length === 0 ? "No external originals places are saved for this project on this computer." : `${result.remaining.length} saved place(s) remain.`,
    ];
    emit(options, { places: result.remaining, removed: result.removed, not_listed: result.notListed }, `${lines.join("\n")}\n`);
    return 0;
  } catch (error) {
    mapStoreError(error);
  }
}

export async function originalsList(options: Options): Promise<number> {
  const root = projectRoot(options);
  const dir = dataDirectory();
  const inspected = inspectSavedOriginals(dir, root);
  if (inspected.state === "unusable") {
    const warning = `Saved originals file at ${inspected.path} cannot be read (${inspected.reason}); treating saved places as empty.`;
    emit(options, { places: [], valid: [], warnings: [warning] }, `WARNING originals_store: ${warning}\n`);
    return 0;
  }
  const saved = inspected.places;
  const checked = await originalPlaces(root, saved);
  const lines = saved.length === 0
    ? ["No external originals places are saved for this project on this computer. Originals are looked for only in .stemma/originals/."]
    : [
        `Saved originals places on this computer (${saved.length}; stored outside the repository):`,
        ...saved.map((p) => `  ${p}`),
        ...checked.warnings.map((w) => `WARNING originals_place: ${w}`),
      ];
  emit(options, { places: saved, valid: checked.places, warnings: checked.warnings }, `${lines.join("\n")}\n`);
  return 0;
}
