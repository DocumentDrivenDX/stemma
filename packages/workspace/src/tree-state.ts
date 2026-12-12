// What git says of a project at the time of a build (FR-39; CONTRACT-002 F): the
// commit, and the files that are modified, staged, or untracked and not ignored.
// Stemma asks git only to read: no index is refreshed, and the file-system
// monitor, a program git's configuration can name, is turned off. To compare a
// file, `git status` can still run a clean filter that the repository's
// attributes assign to it and that git's configuration, the repository's own
// included, defines. Filters are left on: without them a file that a filter
// stores differently, as Git LFS does, would be reported as changed.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface TreeState {
  /** False where git could not be asked, so that nothing is known. */
  available: boolean;
  /** The commit checked out. Absent with no repository or no commit yet. */
  commit?: string;
  /** Paths relative to the project, sorted. Empty where there is no repository to compare with. */
  changed: string[];
}

/**
 * When the commit checked out was made, in seconds, or undefined with no commit. The commit is read as it is stored, so
 * that no setting of git's, such as one that checks signatures, runs anything.
 */
export function commitTime(root: string): number | undefined {
  const read = spawnSync("git", ["--no-optional-locks", "-C", root, "cat-file", "commit", "HEAD"], { encoding: "utf8" });
  if (read.status !== 0) return undefined;
  const found = /^committer .* (\d+) [+-]\d{4}$/m.exec(read.stdout.split("\n\n")[0]!);
  return found ? Number(found[1]) : undefined;
}

/**
 * Catalog paths in HEAD, relative to the project. `known` is false when there is
 * no commit to compare with, or git cannot be asked. An empty list is a commit
 * that has no catalog.
 */
export function headCatalogPaths(root: string): { known: true; paths: string[] } | { known: false } {
  let project: string;
  try {
    project = realpathSync(root);
  } catch {
    return { known: false };
  }
  const git = (args: string[]) => spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", project, ...args],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const top = git(["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return { known: false };
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head.status !== 0) return { known: false };
  const prefix = git(["rev-parse", "--show-prefix"]);
  if (prefix.status !== 0) return { known: false };
  const under = prefix.stdout.replace(/\n$/, "");
  const tree = git(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", `${under}catalog`]);
  if (tree.status !== 0) return { known: false };
  // A project is converted only by real immutable segments. Other files under
  // catalog/ belong to an unconverted project's own data.
  const paths = tree.stdout.split("\0").filter(Boolean).map((path) => path.slice(under.length))
    .filter((path) => /^catalog\/seg-[0-9a-f]{64}\.jsonl$/.test(path));
  return { known: true, paths };
}

/** The commit checked out, when there is one. */
export function headCommit(root: string): string | undefined {
  let project: string;
  try {
    project = realpathSync(root);
  } catch {
    return undefined;
  }
  const git = (args: string[]) => spawnSync("git", ["--no-optional-locks", "-C", project, ...args], { encoding: "utf8" });
  const top = git(["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return undefined;
  const read = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  return read.status === 0 ? read.stdout.trim() : undefined;
}

export function treeState(root: string): TreeState {
  const unknown: TreeState = { available: false, changed: [] };
  const project = realpathSync(root);
  const git = (args: string[]) => spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", project, ...args],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const prefix = git(["rev-parse", "--show-prefix"]);
  if (prefix.error) return unknown;
  if (prefix.status !== 0) {
    // With no repository at all there is no commit; a repository git will not read tells nothing.
    let at = project;
    while (dirname(at) !== at && !existsSync(join(at, ".git"))) at = dirname(at);
    return existsSync(join(at, ".git")) ? unknown : { available: true, changed: [] };
  }
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  const status = git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", "."]);
  if (status.status !== 0) return unknown;
  const under = prefix.stdout.replace(/\n$/, "");
  const changed = status.stdout.split("\0").filter(Boolean).map((entry) => entry.slice(3).slice(under.length))
    // Stemma's own working files, the write lock among them, are no part of the project.
    .filter((path) => !path.startsWith(".stemma/")).sort();
  const commit = head.status === 0 ? head.stdout.trim() : "";
  return { available: true, ...(commit ? { commit } : {}), changed };
}
