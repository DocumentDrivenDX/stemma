// `originals add`, `originals remove`, and `originals list`
// (CONTRACT-002 B; CONTRACT-005 M & N, "Originals").
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { lockDirectory, originalPlaces, readSavedOriginals, writeSavedOriginals } from "@stemma/server";
import { CommandError, emit, type Options, requireProject, usageError } from "./context.ts";

function projectRoot(options: Options): string {
  const root = requireProject(options);
  if (!existsSync(join(root, "stemma.json"))) {
    throw new CommandError(3, "no_project", `No stemma.json was found in ${root}. Pass --project <dir>, or run init.`);
  }
  return root;
}

function normalizedCandidates(root: string, given: string): Set<string> {
  const out = new Set<string>([given]);
  const resolved = resolve(root, given);
  out.add(resolved);
  try {
    out.add(join(realpathSync(dirname(resolved)), basename(resolved)));
  } catch {
    // Parent no longer exists; exact and resolved forms still match.
  }
  return out;
}

export async function originalsAdd(options: Options, paths: string[]): Promise<number> {
  if (paths.length === 0) throw usageError("originals add needs at least one folder or file path.");
  const root = projectRoot(options);
  const checked = await originalPlaces(root, paths);
  if (checked.warnings.length > 0) {
    throw new CommandError(5, "invalid_originals_place", `Nothing was saved. ${checked.warnings.join(" ")}`);
  }
  const dir = lockDirectory();
  const existing = readSavedOriginals(dir, root);
  const have = new Set(existing);
  const added: string[] = [];
  const alreadySaved: string[] = [];
  for (const place of checked.places) {
    if (have.has(place)) alreadySaved.push(place);
    else {
      have.add(place);
      added.push(place);
    }
  }
  const places = [...existing, ...added];
  if (added.length > 0) writeSavedOriginals(dir, root, places);
  const lines = [
    ...(added.length > 0 ? [`Saved ${added.length} originals place(s) on this computer for this project (outside the repository):`, ...added.map((p) => `  ${p}`)] : []),
    ...(alreadySaved.length > 0 ? [`Already saved (${alreadySaved.length}):`, ...alreadySaved.map((p) => `  ${p}`)] : []),
    "Used by `browse` and the explorer's `open` tool on this computer. If the explorer is already running, stop it and open it again to use new places.",
  ];
  emit(options, { places, added, already_saved: alreadySaved }, `${lines.join("\n")}\n`);
  return 0;
}

export async function originalsRemove(options: Options, paths: string[]): Promise<number> {
  if (paths.length === 0) throw usageError("originals remove needs at least one folder or file path.");
  const root = projectRoot(options);
  const dir = lockDirectory();
  const existing = readSavedOriginals(dir, root);
  const removed: string[] = [];
  const notListed: string[] = [];
  const remaining = [...existing];
  for (const given of paths) {
    const candidates = normalizedCandidates(root, given);
    const index = remaining.findIndex((saved) => candidates.has(saved));
    if (index >= 0) {
      removed.push(remaining.splice(index, 1)[0]!);
    } else {
      notListed.push(given);
    }
  }
  if (removed.length > 0) writeSavedOriginals(dir, root, remaining);
  const lines = [
    ...(removed.length > 0 ? [`Removed ${removed.length} saved originals place(s):`, ...removed.map((p) => `  ${p}`)] : []),
    ...(notListed.length > 0 ? [`Not in the saved list (${notListed.length}):`, ...notListed.map((p) => `  ${p}`)] : []),
    remaining.length === 0 ? "No external originals places are saved for this project on this computer." : `${remaining.length} saved place(s) remain.`,
  ];
  emit(options, { places: remaining, removed, not_listed: notListed }, `${lines.join("\n")}\n`);
  return 0;
}

export async function originalsList(options: Options): Promise<number> {
  const root = projectRoot(options);
  const dir = lockDirectory();
  const saved = readSavedOriginals(dir, root);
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
