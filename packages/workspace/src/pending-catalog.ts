// Pending saves describe unpublished segments on one worktree and branch.
import { lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { type SourceFile, segmentHash, sha256 } from "@stemma/records";
import { catalogEntries, catalogGit, readBlobs } from "./catalog-git.ts";

export const MIGRATION_RECEIPT = ".stemma/migration-receipt.json";
export const PENDING = ".stemma/pending-catalog.json";
const HASH = /^[0-9a-f]{64}$/;
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export interface PendingSpec { head: string; branch: string; add: string[]; migration?: string }
export type PendingOrigin = Pick<PendingSpec, "head" | "branch">;
export interface MigrationSave {
  origin: PendingOrigin;
  digest: string;
  publish: { path: string }[];
  remove?: { path: string }[];
}
interface PendingSave extends PendingSpec { id: string }
interface PendingFile { worktree: string; saves: PendingSave[] }

export function pendingOrigin(root: string): PendingOrigin | undefined {
  const ref = catalogGit(root, ["symbolic-ref", "-q", "HEAD"]);
  const rev = catalogGit(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (ref.status !== 0 && rev.status !== 0) return undefined;
  return { branch: ref.stdout.toString().trim(), head: rev.stdout.toString().trim() };
}

export function validPending(value: unknown): value is PendingSpec {
  if (!value || typeof value !== "object") return false;
  const save = value as PendingSpec;
  return typeof save.branch === "string" && typeof save.head === "string" && (save.head === "" || OID.test(save.head))
    && (save.migration === undefined || typeof save.migration === "string" && HASH.test(save.migration))
    && Array.isArray(save.add) && save.add.every((path) => typeof path === "string" && segmentHash(path));
}

function readPending(root: string): PendingSave[] {
  try {
    const file = JSON.parse(readFileSync(join(root, PENDING), "utf8")) as PendingFile;
    if (typeof file.worktree === "string" && realpathSync.native(file.worktree) === realpathSync.native(root) && Array.isArray(file.saves)) {
      return file.saves.filter((save) => validPending(save) && HASH.test(save.id));
    }
  } catch { /* Missing or unreadable pending data cannot explain files in the checkout. */ }
  return [];
}

function writePending(root: string, saves: PendingSave[]): void {
  const path = join(root, PENDING);
  if (saves.length === 0) {
    rmSync(path, { force: true });
    return;
  }
  // A random name opened with `wx` fails rather than writing through a link
  // planted at a guessable pid-named temp file.
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ worktree: realpathSync.native(root), saves })}\n`, { flag: "wx" });
  renameSync(temporary, path);
}

/** Settle all matching paths with one blob query, including committed saves later removed. */
function settleSaves(root: string, saves: PendingSave[], tree: Map<string, string> | undefined) {
  if (saves.length === 0) return { active: [], inactive: [] };
  const origin = pendingOrigin(root);
  const commits = new Map<string, string[]>();
  if (origin?.head && saves.some((save) => save.branch === origin.branch && save.head !== origin.head)) {
    const listed = catalogGit(root, ["rev-list", "--parents", origin.head]);
    if (listed.status === 0) for (const row of listed.stdout.toString().trim().split("\n")) {
      const [id, ...parents] = row.split(" ");
      commits.set(id!, parents);
    }
  }
  const active: PendingSave[] = [];
  const inactive: PendingSave[] = [];
  for (const save of saves) {
    const sameBranch = origin && origin.branch === save.branch;
    if (sameBranch && (save.head === "" || save.head === origin.head || commits.has(save.head))) active.push(save);
    else inactive.push(save);
  }
  if (!origin?.head || !tree || active.length === 0) return { active, inactive };
  const wanted = new Set(active.flatMap((save) => save.add));
  const matches = new Map<string, { commit: string; blob: string }[]>();
  // A path missing from HEAD after the branch advanced could have been committed and then reverted.
  // Inspect changed paths only, and only if any pending file could have left the tree.
  const checkHistory = active.some((save) => save.head !== origin.head && save.add.some((path) => !tree.has(path)));
  if (checkHistory) {
    const history = catalogGit(root, ["log", "--no-show-signature", "--full-history", "-m", "--no-renames", "--raw", "--no-abbrev",
      "--format=COMMIT %H", "--relative", origin.head, "--", "catalog"]);
    let commit = "";
    if (history.status === 0) for (const row of history.stdout.toString().split("\n")) {
      if (row.startsWith("COMMIT ")) commit = row.slice(7);
      const match = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AMT]\t(.+)$/.exec(row);
      if (!match || !wanted.has(match[2]!)) continue;
      const [, blob, path] = match;
      const found = matches.get(path!) ?? [];
      found.push({ commit, blob: blob! });
      matches.set(path!, found);
    }
  }
  const blobs = readBlobs(root, [...wanted].flatMap((path) => [
    ...(tree.has(path) ? [tree.get(path)!] : []), ...(matches.get(path) ?? []).map((match) => match.blob),
  ]));
  const hashes = new Map(blobs && [...blobs].map(([id, bytes]) => [id, sha256(bytes)]));
  // On a linear branch an index answers reachability in constant space per save.
  // On a merge history retain only the ancestors needed by the current save.
  const linear = [...commits.values()].every((parents) => parents.length <= 1);
  const position = linear ? new Map([...commits.keys()].map((commit, i) => [commit, i])) : undefined;
  function ancestors(head: string): Set<string> {
    const seen = new Set<string>();
    const queue = [head];
    for (const id of queue) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(commits.get(id) ?? []));
    }
    return seen;
  }
  const pending = active.flatMap((save) => {
    let beforeSave: Set<string> | undefined;
    const alreadyReachable = (commit: string) => {
      if (save.head === "") return false;
      if (position) return position.get(commit)! >= position.get(save.head)!;
      return (beforeSave ??= ancestors(save.head)).has(commit);
    };
    const add = save.add.filter((path) => {
      const expected = segmentHash(path);
      if (hashes.get(tree.get(path) ?? "") === expected) return false;
      return !(matches.get(path) ?? []).some(({ commit, blob }) =>
        commits.has(commit) && hashes.get(blob) === expected && !alreadyReachable(commit));
    });
    return add.length > 0 ? [{ ...save, add }] : [];
  });
  return { active: pending, inactive };
}

export function migrationReceipt(root: string): MigrationSave | undefined {
  try {
    const receipt = JSON.parse(readFileSync(join(root, MIGRATION_RECEIPT), "utf8")) as MigrationSave;
    if (HASH.test(receipt.digest) && Array.isArray(receipt.publish)
      && receipt.publish.every((file) => typeof file?.path === "string")
      && (receipt.remove === undefined || (Array.isArray(receipt.remove) && receipt.remove.every((file) => typeof file?.path === "string")))
      && validPending({ ...receipt.origin, add: [] })) return receipt;
  } catch { /* An old pending save without a matching receipt stays pending. */ }
}

export function isMigrationSave(save: PendingSpec, migration: MigrationSave): boolean {
  if (save.migration) return save.migration === migration.digest;
  const added = new Set(migration.publish.filter((file) => segmentHash(file.path)).map((file) => file.path));
  return save.head === migration.origin.head && save.branch === migration.origin.branch
    && save.add.length === added.size && save.add.every((path) => added.has(path));
}

/** Keep the save receipt while Git still holds one of its segments in a stash. */
function stashedSegments(root: string, saves: Iterable<PendingSave>): Set<string> {
  const wanted = new Set([...saves].flatMap((save) => save.add));
  const stashes = catalogGit(root, ["reflog", "show", "--format=%H %P", "refs/stash"]);
  const found = new Set<string>();
  if (stashes.status !== 0) return found;
  for (const row of stashes.stdout.toString().trim().split("\n")) {
    const [stash, , , untracked] = row.split(" ");
    for (const tree of [stash, untracked]) {
      if (!tree || !OID.test(tree)) continue;
      const entries = catalogEntries(root, tree);
      const matches = [...entries ?? []].filter(([path]) => wanted.has(path) && !found.has(path));
      const blobs = readBlobs(root, matches.map(([, oid]) => oid));
      for (const [path, oid] of matches) {
        const bytes = blobs?.get(oid);
        if (bytes && sha256(bytes) === segmentHash(path)) found.add(path);
      }
      if (found.size === wanted.size) return found;
    }
  }
  return found;
}

function missingOnDisk(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

function noSegmentsOnDisk(root: string): boolean {
  const directory = join(root, "catalog");
  if (missingOnDisk(directory)) return true;
  try {
    return lstatSync(directory).isDirectory()
      && !readdirSync(directory).some((name) => segmentHash(`catalog/${name}`));
  } catch { return false; }
}

/** The index records which legacy files Git still expects in this checkout.
 * Edits to their contents and deletions staged with git rm are both allowed. */
function indexedLegacyRecordsPresent(root: string): boolean {
  const listed = catalogGit(root, ["ls-files", "--cached", "-z", "--", "records/"]);
  if (listed.status !== 0) return false;
  const paths = listed.stdout.toString().split("\0").filter((path) => path.endsWith(".json"));
  const directories = new Set(["."]);
  function plainDirectory(path: string): boolean {
    if (directories.has(path)) return true;
    if (!plainDirectory(dirname(path)) || !lstatSync(join(root, path)).isDirectory()) return false;
    directories.add(path);
    return true;
  }
  try {
    return paths.length > 0 && paths.every((path) => plainDirectory(dirname(path)) && lstatSync(join(root, path)).isFile());
  } catch { return false; }
}

export function catalogCheckout(root: string, disk: SourceFile[], pruneUndone = false, interrupted?: MigrationSave) {
  const tree = catalogEntries(root, "HEAD");
  const pending = readPending(root);
  const { active } = settleSaves(root, pending, tree);
  // Git restored the legacy layout. The original legacy bytes were committed
  // before conversion, so edits to the restored records do not keep its save alive.
  const undone = new Map<string, PendingSave>();
  if (tree?.size === 0 && disk.length === 0 && active.length > 0
    && noSegmentsOnDisk(root) && indexedLegacyRecordsPresent(root)) {
    const receipt = migrationReceipt(root);
    const candidates = [interrupted, receipt].filter((value) => value !== undefined);
    const originals = new Map(pending.map((save) => [save.id, save]));
    for (const save of active) {
      const original = originals.get(save.id)!;
      const evidence = candidates.find((plan) => isMigrationSave(original, plan));
      if (original.migration || evidence) {
        undone.set(save.id, original);
      }
    }
  }
  if (undone.size > 0 && pruneUndone) {
    const stashed = stashedSegments(root, undone.values());
    const keep = pending.filter((save) => !undone.has(save.id) || save.add.some((path) => stashed.has(path)));
    if (keep.length !== pending.length) writePending(root, keep);
  }
  const saves = active.filter((save) => !undone.has(save.id));
  const paths = tree && [...new Set([...tree.keys(), ...saves.flatMap((save) => save.add)])];
  const expectation = paths?.length || disk.some((file) => segmentHash(file.path))
    ? paths ? { paths } : { unverifiable: true as const }
    : undefined;
  return { expectation, saves, tree, undone: [...undone.values()] };
}

/** Called under the write lock by the journal, and idempotent on recovery. */
export function recordPendingSave(root: string, save: PendingSpec): void {
  const id = sha256(JSON.stringify(save));
  const saves = readPending(root);
  if (!saves.some((entry) => entry.id === id)) saves.push({ ...save, id });
  const { active, inactive } = settleSaves(root, saves, catalogEntries(root, "HEAD"));
  writePending(root, [...inactive, ...active]);
}

export function discardPendingSave(root: string, id: string): { unexplained: string[] } | undefined {
  const saves = readPending(root);
  const gone = saves.find((save) => save.id === id);
  if (!gone) return undefined;
  const tree = catalogEntries(root, "HEAD");
  const { active, inactive } = settleSaves(root, saves.filter((save) => save !== gone), tree);
  writePending(root, [...inactive, ...active]);
  const expected = new Set([...(tree?.keys() ?? []), ...active.flatMap((save) => save.add)]);
  return { unexplained: gone.add.filter((path) => !expected.has(path) && Bun.file(join(root, path)).size > 0) };
}
