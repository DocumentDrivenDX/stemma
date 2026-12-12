// Pending catalog saves (data design). A separate local record from the crash journal.
// It keeps the worktree, the starting HEAD, and the expected paths and hashes until
// Git commits those bytes or the author discards the save. It applies only on the
// worktree and branch lineage it was made on. Committed files match by content.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compareCodePoints, sha256 } from "@stemma/records";
import { headCatalogPaths, headCommit } from "./tree-state.ts";

const PENDING = ".stemma/pending-catalog.json";
const SEGMENT = /^catalog\/seg-([0-9a-f]{64})\.jsonl$/;

export interface PendingPath { path: string; sha256: string }
export interface PendingSave { id: string; head: string; add: PendingPath[]; remove: PendingPath[] }
interface PendingFile { worktree: string; saves: PendingSave[] }

function git(root: string, args: string[]): { status: number | null; stdout: Buffer } {
  const result = spawnSync("git", ["--no-optional-locks", "-C", root, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0) };
}

function ownRepo(root: string): string | undefined {
  try {
    const project = realpathSync(root);
    const top = git(project, ["rev-parse", "--show-toplevel"]);
    return top.status === 0 ? top.stdout.toString().trim() : undefined;
  } catch {
    return undefined;
  }
}

function here(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

const HEX = /^[0-9a-f]{64}$/;

function listedPaths(entries: PendingPath[]): PendingPath[] {
  return [...entries].map((entry) => ({ path: entry.path, sha256: entry.sha256 })).sort((a, b) => compareCodePoints(a.path, b.path) || compareCodePoints(a.sha256, b.sha256));
}

/** Stable for one published save. A later settlement keeps this id; it is not recomputed. */
function saveId(save: { head: string; add: PendingPath[]; remove: PendingPath[] }): string {
  return sha256(JSON.stringify({ add: listedPaths(save.add), head: save.head, remove: listedPaths(save.remove) }));
}

function asSave(value: unknown): PendingSave | undefined {
  if (!value || typeof value !== "object") return undefined;
  const save = value as Partial<PendingSave>;
  if (typeof save.head !== "string" || !Array.isArray(save.add) || !Array.isArray(save.remove)) return undefined;
  const add = save.add.filter((entry) => entry && typeof entry.path === "string" && typeof entry.sha256 === "string");
  const remove = save.remove.filter((entry) => entry && typeof entry.path === "string" && typeof entry.sha256 === "string");
  const id = typeof save.id === "string" && HEX.test(save.id) ? save.id : saveId({ head: save.head, add, remove });
  return { id, head: save.head, add, remove };
}

function readPending(root: string): PendingFile | undefined {
  const path = join(root, PENDING);
  if (!existsSync(path)) return undefined;
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<PendingFile>;
    if (typeof value.worktree !== "string" || !Array.isArray(value.saves)) return undefined;
    const saves = value.saves.flatMap((save) => {
      const parsed = asSave(save);
      return parsed ? [parsed] : [];
    });
    return { worktree: value.worktree, saves };
  } catch {
    return undefined;
  }
}

function writePending(root: string, file: PendingFile): void {
  const path = join(root, PENDING);
  if (file.saves.length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(file)}\n`);
  renameSync(temporary, path);
}

function applies(root: string, save: PendingSave): boolean {
  if (save.head === "") return true;
  if (!ownRepo(root)) return false;
  const current = headCommit(root);
  if (!current) return false;
  if (save.head === current) return true;
  return git(root, ["merge-base", "--is-ancestor", save.head, current]).status === 0;
}

function blobSha(root: string, path: string): string | undefined {
  const listed = git(root, ["ls-tree", "-r", "-z", "HEAD", "--", path]);
  if (listed.status !== 0) return undefined;
  const text = listed.stdout.toString();
  const line = text.split("\0").find((entry) => entry.endsWith(`\t${path}`));
  const sha = line?.split(/\s+/)[2];
  return sha && /^[0-9a-f]{40,64}$/.test(sha) ? sha : undefined;
}

function blobMatches(root: string, commit: string, entry: PendingPath): boolean {
  const listed = git(root, ["ls-tree", "-r", "-z", commit, "--", entry.path]);
  if (listed.status !== 0) return false;
  const line = listed.stdout.toString().split("\0").find((row) => row.endsWith(`\t${entry.path}`));
  const sha = line?.split(/\s+/)[2];
  if (!sha || !/^[0-9a-f]{40,64}$/.test(sha)) return false;
  const blob = git(root, ["cat-file", "blob", sha]);
  return blob.status === 0 && sha256(blob.stdout) === entry.sha256;
}

/** True once any commit from the save's HEAD through the current HEAD stored these bytes. A later revert does not reopen the save. */
function addCommitted(root: string, saveHead: string, entry: PendingPath): boolean {
  if (blobMatches(root, "HEAD", entry)) return true;
  if (saveHead === "") return false;
  const listed = git(root, ["rev-list", `${saveHead}..HEAD`, "--", entry.path]);
  if (listed.status !== 0) return false;
  return listed.stdout.toString().split("\n").filter(Boolean).some((commit) => blobMatches(root, commit, entry));
}

function removalCommitted(root: string, entry: PendingPath): boolean {
  if (!ownRepo(root) || !headCommit(root)) return false;
  return blobSha(root, entry.path) === undefined;
}

function stillOpen(root: string, save: PendingSave): PendingSave | undefined {
  const add = save.add.filter((entry) => !addCommitted(root, save.head, entry));
  const remove = save.remove.filter((entry) => !removalCommitted(root, entry));
  if (add.length === 0 && remove.length === 0) return undefined;
  return { id: save.id, head: save.head, add, remove };
}

function openSaves(root: string): PendingSave[] {
  const file = readPending(root);
  if (!file || file.worktree !== here(root)) return [];
  let changed = false;
  const saves = file.saves.flatMap((save) => {
    if (!applies(root, save)) return [save];
    const open = stillOpen(root, save);
    if (open === undefined || open.add.length !== save.add.length || open.remove.length !== save.remove.length) changed = true;
    return open ? [open] : [];
  });
  if (changed) writePending(root, { worktree: file.worktree, saves });
  return saves.filter((save) => applies(root, save));
}

/**
 * Paths the checkout must hold: HEAD's catalog, plus pending adds on this lineage,
 * minus pending removals. Undefined when this is still a legacy project.
 * `unverifiable` when catalog files are on disk and neither Git nor a pending save can account for them.
 */
export function catalogExpectation(root: string): { paths: string[] } | { unverifiable: true } | undefined {
  const head = headCatalogPaths(root);
  const saves = openSaves(root);
  let onDisk = false;
  try {
    onDisk = readdirSync(join(root, "catalog"), { withFileTypes: true }).some((entry) => /^seg-[0-9a-f]{64}\.jsonl$/.test(entry.name));
  } catch { /* no catalog directory */ }
  if (!head.known && saves.every((save) => save.add.length === 0)) return onDisk ? { unverifiable: true } : undefined;
  const paths = new Set(head.known ? head.paths : []);
  for (const save of saves) {
    for (const entry of save.remove) paths.delete(entry.path);
    for (const entry of save.add) paths.add(entry.path);
  }
  if (paths.size === 0 && !onDisk) return undefined;
  return { paths: [...paths].sort(compareCodePoints) };
}

/**
 * A pending replacement whose inputs have left HEAD while an output is still uncommitted.
 * Pending records do not excuse a missing line in committed history.
 */
export function strandedPending(root: string): string[] {
  const head = headCatalogPaths(root);
  const have = new Set(head.known ? head.paths : []);
  const stranded: string[] = [];
  for (const save of openSaves(root)) {
    const inputsGone = save.remove.length > 0 && save.remove.every((entry) => !have.has(entry.path));
    if (inputsGone && save.add.length > 0) stranded.push(...save.add.map((entry) => entry.path));
  }
  return [...new Set(stranded)].sort(compareCodePoints);
}

/** Records one published save. Paths Git already has by content are left out. The id is chosen once, from the published paths. */
export function recordPendingSave(root: string, save: { head: string; add: PendingPath[]; remove: PendingPath[]; id?: string }): void {
  const published = {
    head: save.head,
    add: save.add.filter((entry) => SEGMENT.test(entry.path)),
    remove: save.remove.filter((entry) => SEGMENT.test(entry.path)),
  };
  const id = typeof save.id === "string" && HEX.test(save.id) ? save.id : saveId(published);
  const open = stillOpen(root, { id, ...published });
  if (!open) return;
  const project = here(root);
  const current = readPending(root);
  const file: PendingFile = current?.worktree === project ? current : { worktree: project, saves: [] };
  file.saves.push(open);
  writePending(root, file);
}

/** Open saves on this worktree, with the paths each one still expects to add. */
export function pendingCatalogSaves(root: string): { id: string; add: string[] }[] {
  return openSaves(root).map((save) => ({ id: save.id, add: save.add.map((entry) => entry.path) }));
}

/**
 * Removes one pending save from this worktree. Segment files and Git are left as they are.
 * Undefined when this worktree has no save with that id. `unexplained` are added paths still
 * on disk, not in HEAD, and not in a remaining save.
 */
export function discardPendingSave(root: string, id: string): { unexplained: string[] } | undefined {
  const file = readPending(root);
  if (!file || file.worktree !== here(root)) return undefined;
  const index = file.saves.findIndex((save) => save.id === id);
  if (index < 0) return undefined;
  const gone = file.saves[index]!;
  file.saves.splice(index, 1);
  writePending(root, file);
  const kept = new Set(file.saves.flatMap((save) => save.add.map((entry) => entry.path)));
  const head = headCatalogPaths(root);
  const committed = new Set(head.known ? head.paths : []);
  const unexplained = [...new Set(gone.add.map((entry) => entry.path))]
    .filter((path) => !kept.has(path) && !committed.has(path) && existsSync(join(root, path)))
    .sort(compareCodePoints);
  return { unexplained };
}

/** sha256 named by a segment path, for a file this process just wrote. */
export function segmentHash(path: string): string | undefined {
  return SEGMENT.exec(path)?.[1];
}
