import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { segmentHash } from "@stemma/records";

export function catalogGit(root: string, args: string[], input?: Buffer | string): { status: number | null; stdout: Buffer } {
  const result = spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", root, ...args], {
    input, maxBuffer: 256 * 1024 * 1024,
  });
  return { status: result.status, stdout: Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0) };
}

export function readBlobs(root: string, shas: string[]): Map<string, Buffer> | undefined {
  const unique = [...new Set(shas)];
  const found = new Map<string, Buffer>();
  if (unique.length === 0) return found;
  const result = catalogGit(root, ["cat-file", "--batch"], Buffer.from(unique.map((sha) => `${sha}\n`).join("")));
  if (result.status !== 0) return undefined;
  let offset = 0;
  const bytes = result.stdout;
  for (const sha of unique) {
    const headerEnd = bytes.indexOf(0x0a, offset);
    if (headerEnd < 0) return undefined;
    const header = bytes.subarray(offset, headerEnd).toString();
    offset = headerEnd + 1;
    if (header.endsWith(" missing")) return undefined;
    const [object, type, length] = header.split(" ");
    if (object !== sha || type !== "blob") return undefined;
    const size = Number(length);
    if (!Number.isInteger(size) || size < 0 || bytes[offset + size] !== 0x0a) return undefined;
    found.set(sha, bytes.subarray(offset, offset + size));
    offset += size + 1;
  }
  return found;
}

/** Git reports paths relative to the project when ls-tree runs from its directory. */
export function catalogEntries(root: string, commit: string): Map<string, string> | undefined {
  const listed = catalogGit(root, ["ls-tree", "-z", commit, "--", "-r", "catalog/"]);
  if (listed.status !== 0) return undefined;
  const files = new Map<string, string>();
  for (const entry of listed.stdout.toString().split("\0")) {
    const match = /^(?:100644|100755) blob ([0-9a-f]+)\t(.+)$/.exec(entry);
    if (match && segmentHash(match[2]!)) files.set(match[2]!, match[1]!);
  }
  return files;
}

/** Match Git's effective ignore rules, including rules affecting tracked paths. */
export function gitIgnored(root: string, paths: string[], includeTracked = true): { path: string; rule: string }[] | undefined {
  if (paths.length === 0) return [];
  const listed = catalogGit(root, ["check-ignore", ...(includeTracked ? ["--no-index"] : []), "-v", "-z", "--stdin"], `${paths.join("\0")}\0`);
  if (listed.status === 1) return [];
  if (listed.status !== 0) return undefined;
  const fields = listed.stdout.toString().split("\0");
  const ignored = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [source, line, pattern, path] = fields.slice(i, i + 4) as [string, string, string, string];
    if (!pattern.startsWith("!")) ignored.push({ path, rule: `${source}:${line}: ${pattern}` });
  }
  return ignored;
}

export type MigrationRefusalCode =
  | "merge_in_progress"
  | "rebase_in_progress"
  | "git_operation_in_progress"
  | "detached_head"
  | "diverged_branches"
  | "uncommitted_changes"
  | "not_git"
  | "sparse_checkout"
  | "ignored_output"
  | "invalid_records"
  | "mixed_layout"
  | "catalog_incomplete"
  | "history_unavailable"
  | "other";

export class MigrationRefused extends Error {
  constructor(message: string, readonly code: MigrationRefusalCode = "other") {
    super(message);
  }
}

/** Refuse while a Git merge, rebase, cherry-pick, revert, or bisect is in progress in this worktree. */
export function checkMigrationGitOperation(root: string): void {
  const markers: readonly [string, MigrationRefusalCode, string][] = [
    ["MERGE_HEAD", "merge_in_progress", "A Git merge is in progress. Finish or abort the merge before migrating."],
    ["rebase-merge", "rebase_in_progress", "A Git rebase is in progress. Finish or abort the rebase before migrating."],
    ["rebase-apply", "rebase_in_progress", "A Git rebase is in progress. Finish or abort the rebase before migrating."],
    ["REBASE_HEAD", "rebase_in_progress", "A Git rebase is in progress. Finish or abort the rebase before migrating."],
    ["CHERRY_PICK_HEAD", "git_operation_in_progress", "A Git cherry-pick is in progress. Finish or abort it before migrating."],
    ["REVERT_HEAD", "git_operation_in_progress", "A Git revert is in progress. Finish or abort it before migrating."],
    ["BISECT_LOG", "git_operation_in_progress", "A Git bisect is in progress. Finish or reset the bisect before migrating."],
  ];
  const result = catalogGit(root, ["rev-parse", ...markers.flatMap(([name]) => ["--git-path", name])]);
  if (result.status !== 0) return;
  const paths = result.stdout.toString().split("\n");
  for (let i = 0; i < markers.length; i++) {
    const rel = paths[i]?.trim();
    if (!rel) continue;
    if (existsSync(resolve(root, rel))) {
      const [, code, message] = markers[i]!;
      throw new MigrationRefused(message, code);
    }
  }
}

export function checkMigrationIgnores(root: string, additions: string[]): void {
  const ignored = gitIgnored(root, additions);
  if (!ignored) throw new MigrationRefused("Git could not check the files migration would add against its ignore rules.", "ignored_output");
  if (ignored.length) throw new MigrationRefused(
    `Git ignores files migration would add. Change the rules before migrating:\n${ignored.map(({ path, rule }) => `${path} (${rule})`).join("\n")}`,
    "ignored_output",
  );
}

/** Ask Git about the paths before publishing them, even if they do not exist yet. */
export function checkMigrationSparseOutputs(root: string, additions: string[]): void {
  if (additions.length === 0) return;
  const sparse = catalogGit(root, ["config", "--bool", "--get", "core.sparseCheckout"]);
  if (sparse.status === 1 || (sparse.status === 0 && sparse.stdout.toString().trim() === "false")) return;

  const advice = "Run git sparse-checkout disable to show them, then retry migration.";
  const prefix = catalogGit(root, ["rev-parse", "--show-prefix"]);
  const fromRoot = prefix.stdout.toString().replace(/\n$/, "");
  const paths = additions.map((path) => fromRoot + path);
  const checked = catalogGit(root, ["sparse-checkout", "check-rules", "-z"], `${paths.join("\0")}\0`);
  if (sparse.status !== 0 || prefix.status !== 0 || checked.status !== 0) {
    throw new MigrationRefused(`Git could not check the new files against the sparse checkout rules. ${advice}`, "sparse_checkout");
  }
  const included = new Set(checked.stdout.toString().split("\0"));
  const hidden = additions.filter((path) => !included.has(fromRoot + path));
  if (hidden.length) throw new MigrationRefused(
    `The sparse checkout excludes files migration would add: ${hidden.map((path) => JSON.stringify(path)).join(", ")}. ${advice}`,
    "sparse_checkout",
  );
}

/**
 * Refuse automatic conversion when converting this branch separately from a peer
 * branch would create merge clashes or modify/delete conflicts that did not
 * exist in the legacy layout:
 * - Against upstream (`@{upstream}`) or the default branch (`main`/`master`/
 *   `origin/HEAD`), check both directions for commits touching this project's
 *   records, sources, or catalog.
 * - Against any other local branch, check whether that branch has commits
 *   touching this project's records, sources, or catalog that HEAD lacks.
 */
export function checkAutoConvertDivergence(root: string, currentBranch: string, currentHead: string): void {
  const refs = catalogGit(root, ["for-each-ref", "--format=%(refname)\t%(objectname)", "refs/heads", "refs/remotes"]);
  if (refs.status !== 0) return;
  const byRef = new Map<string, string>();
  for (const line of refs.stdout.toString().split("\n")) {
    const [name, oid] = line.split("\t");
    if (name && oid) byRef.set(name, oid);
  }
  const twoWay = new Map<string, string>();
  const oneWay = new Map<string, string>();

  const upstream = catalogGit(root, ["rev-parse", "--symbolic-full-name", "@{upstream}"]);
  if (upstream.status === 0) {
    const name = upstream.stdout.toString().trim();
    const oid = byRef.get(name);
    if (name && oid && name !== currentBranch) twoWay.set(name, oid);
  }
  const originHead = catalogGit(root, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]);
  const defaults = [
    ...(originHead.status === 0 ? [originHead.stdout.toString().trim()] : []),
    "refs/heads/main",
    "refs/heads/master",
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
  ];
  for (const name of defaults) {
    const oid = byRef.get(name);
    if (name && oid && name !== currentBranch) twoWay.set(name, oid);
  }
  for (const [name, oid] of byRef) {
    if (name.startsWith("refs/heads/") && name !== currentBranch && !twoWay.has(name)) {
      oneWay.set(name, oid);
    }
  }

  const cache = new Map<string, boolean>();
  const hasRange = (range: string): boolean => {
    let hit = cache.get(range);
    if (hit === undefined) {
      const listed = catalogGit(root, ["rev-list", "-n", "1", range, "--", "records", "sources", "catalog"]);
      hit = listed.status === 0 && listed.stdout.toString().trim().length > 0;
      cache.set(range, hit);
    }
    return hit;
  };

  const diverged: string[] = [];
  for (const [name, oid] of twoWay) {
    if (oid === currentHead) continue;
    if (hasRange(`${currentHead}..${oid}`) || hasRange(`${oid}..${currentHead}`)) {
      diverged.push(name.replace(/^refs\/(?:heads|remotes)\//, ""));
    }
  }
  for (const [name, oid] of oneWay) {
    if (oid === currentHead) continue;
    if (hasRange(`${currentHead}..${oid}`)) {
      diverged.push(name.replace(/^refs\/(?:heads|remotes)\//, ""));
    }
  }
  if (diverged.length > 0) {
    const unique = [...new Set(diverged)].sort();
    throw new MigrationRefused(
      `This branch has legacy record, source, or catalog commits that differ from ${unique.join(", ")}. Merge or align those branches before converting so they do not clash, or run \`migrate --list\` and \`migrate --apply <digest>\` when ready.`,
      "diverged_branches",
    );
  }
}
