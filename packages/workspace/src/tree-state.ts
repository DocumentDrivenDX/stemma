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
