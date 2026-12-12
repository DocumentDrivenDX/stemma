// Pending saves describe unpublished segments on one worktree and branch.
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type SourceFile, segmentHash, sha256 } from "@stemma/records";
import { catalogEntries, catalogGit, readBlobs } from "./catalog-git.ts";

export const MIGRATION_RECEIPT = ".stemma/migration-receipt.json";
export const PENDING = ".stemma/pending-catalog.json";
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export interface PendingSpec { head: string; branch: string; add: string[] }
interface PendingSave extends PendingSpec { id: string }
interface PendingFile { worktree: string; saves: PendingSave[] }

export function pendingOrigin(root: string): Omit<PendingSpec, "add"> | undefined {
  const ref = catalogGit(root, ["symbolic-ref", "-q", "HEAD"]);
  const rev = catalogGit(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (ref.status !== 0 && rev.status !== 0) return undefined;
  return { branch: ref.stdout.toString().trim(), head: rev.stdout.toString().trim() };
}

export function validPending(value: unknown): value is PendingSpec {
  if (!value || typeof value !== "object") return false;
  const save = value as PendingSpec;
  return typeof save.branch === "string" && typeof save.head === "string" && (save.head === "" || OID.test(save.head))
    && Array.isArray(save.add) && save.add.every((path) => typeof path === "string" && segmentHash(path));
}

function readPending(root: string): PendingSave[] {
  try {
    const file = JSON.parse(readFileSync(join(root, PENDING), "utf8")) as PendingFile;
    if (file.worktree === realpathSync(root) && Array.isArray(file.saves)) {
      return file.saves.filter((save) => validPending(save) && /^[0-9a-f]{64}$/.test(save.id));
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
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ worktree: realpathSync(root), saves })}\n`);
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

/** A Git reset can remove an entire unpublished conversion while the local
 * receipt survives. Its own save is obsolete once the exact old records are back. */
function undoneMigration(root: string, saves: PendingSave[], records: () => SourceFile[]): PendingSave | undefined {
  try {
    const receipt = JSON.parse(readFileSync(join(root, MIGRATION_RECEIPT), "utf8")) as {
      origin: Omit<PendingSpec, "add">; publish: { path: string }[]; remove: { path: string; before: string }[];
    };
    const added = receipt.publish.filter((file) => segmentHash(file.path)).map((file) => file.path);
    const migration = saves.find((save) => save.head === receipt.origin.head && save.branch === receipt.origin.branch
      && save.add.length === added.length && save.add.every((path) => added.includes(path)));
    if (!migration) return undefined;
    const removed = receipt.remove.filter((file) => file.path.startsWith("records/") && file.path.endsWith(".json"));
    if (removed.length === 0) return undefined;
    const restored = new Map(records().map((file) => [file.path, file.bytes]));
    return removed.every(({ path, before }) => {
      const bytes = restored.get(path);
      return bytes && sha256(bytes) === before;
    }) ? migration : undefined;
  } catch { /* No receipt showing that the old records have been restored. */ }
}

export function catalogCheckout(root: string, disk: SourceFile[], records: () => SourceFile[], pruneUndone = false) {
  const tree = catalogEntries(root, "HEAD");
  const pending = readPending(root);
  const { active } = settleSaves(root, pending, tree);
  const undone = tree?.size === 0 && disk.length === 0 && active.length > 0
    ? undoneMigration(root, active, records) : undefined;
  if (undone && pruneUndone) writePending(root, pending.filter((save) => save.id !== undone.id));
  const saves = active.filter((save) => save !== undone);
  const paths = tree && [...new Set([...tree.keys(), ...saves.flatMap((save) => save.add)])];
  const expectation = paths?.length || disk.some((file) => segmentHash(file.path))
    ? paths ? { paths } : { unverifiable: true as const }
    : undefined;
  return { expectation, saves, tree };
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
