import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface TreeState {
  available: boolean;
  commit?: string;
  changed: string[];
}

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
    let at = project;
    while (dirname(at) !== at && !existsSync(join(at, ".git"))) at = dirname(at);
    return existsSync(join(at, ".git")) ? unknown : { available: true, changed: [] };
  }
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  const status = git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", "."]);
  if (status.status !== 0) return unknown;
  const under = prefix.stdout.replace(/\n$/, "");
  const changed = status.stdout.split("\0").filter(Boolean).map((entry) => entry.slice(3).slice(under.length))
    .filter((path) => !path.startsWith(".stemma/")).sort();
  const commit = head.status === 0 ? head.stdout.trim() : "";
  return { available: true, ...(commit ? { commit } : {}), changed };
}
