import { spawnSync } from "node:child_process";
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

export class MigrationRefused extends Error {}

export function checkMigrationIgnores(root: string, additions: string[]): void {
  const ignored = gitIgnored(root, additions);
  if (!ignored) throw new MigrationRefused("Git could not check the files migration would add against its ignore rules.");
  if (ignored.length) throw new MigrationRefused(
    `Git ignores files migration would add. Change the rules before migrating:\n${ignored.map(({ path, rule }) => `${path} (${rule})`).join("\n")}`,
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
    throw new MigrationRefused(`Git could not check the new files against the sparse checkout rules. ${advice}`);
  }
  const included = new Set(checked.stdout.toString().split("\0"));
  const hidden = additions.filter((path) => !included.has(fromRoot + path));
  if (hidden.length) throw new MigrationRefused(
    `The sparse checkout excludes files migration would add: ${hidden.map((path) => JSON.stringify(path)).join(", ")}. ${advice}`,
  );
}
