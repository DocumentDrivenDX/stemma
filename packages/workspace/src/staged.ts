// A write of many files that happens whole or not at all (Data Design,
// Consistency; SD-015 BR-1501). Every file is staged, a journal names the
// renames, and only then is anything put in place. An interrupted write is
// finished, or its staged files discarded, by the next command. One writer at a
// time holds the project's write lock. Hand edits bypass both.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nextCatalogSave } from "@stemma/records";
import { listFiles, randomToken, safeTarget, UnsafePath, writeProjectFile } from "./index.ts";
import { catalogExpectation, recordPendingSave, segmentHash } from "./pending-catalog.ts";
import { headCommit } from "./tree-state.ts";

const LOCK = ".stemma/write.lock";
const JOURNAL = ".stemma/journal.json";
const STAGING = ".stemma/staging";

/** Another command is writing in this project. */
export class ProjectBusy extends Error {}
/** A file changed between being read and being written, so nothing was written. */
export class StaleInput extends Error {}

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * The locks this process holds, with how many times each was taken. A process
 * runs one command, so a command's own helpers may take its lock again.
 */
const held = new Map<string, number>();

const keyOf = (root: string): string => join(realpathSync(root), LOCK);

/** Makes a lock file, or throws ProjectBusy where a running process holds it. One left by a process that has ended is taken over. */
export function createLock(path: string): void {
  const take = () => writeFileSync(path, `${process.pid}\n`, { flag: "wx" });
  try {
    take();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let holder: number;
    try {
      holder = Number(readFileSync(path, "utf8").trim());
    } catch (gone) {
      // Released between the two calls.
      if ((gone as NodeJS.ErrnoException).code !== "ENOENT") throw gone;
      holder = 0;
    }
    if (existsSync(path)) {
      if (!Number.isInteger(holder) || holder <= 0 || running(holder)) throw new ProjectBusy(LOCK);
      rmSync(path, { force: true });
    }
    try {
      take();
    } catch (again) {
      if ((again as NodeJS.ErrnoException).code !== "EEXIST") throw again;
      throw new ProjectBusy(LOCK);
    }
  }
}

/** Takes the write lock, or takes again one this process holds. Returns what gives it back. */
function acquire(root: string): () => void {
  const path = safeTarget(root, LOCK);
  mkdirSync(dirname(path), { recursive: true });
  const key = keyOf(root);
  const times = held.get(key) ?? 0;
  if (times === 0) createLock(path);
  held.set(key, times + 1);
  return () => {
    const left = held.get(key)! - 1;
    if (left > 0) held.set(key, left);
    else {
      held.delete(key);
      rmSync(path, { force: true });
    }
  };
}

/** Runs `work` while holding the write lock. A lock left by a process that has ended is taken over. */
export function withWriteLock<T>(root: string, work: () => T): T {
  const release = acquire(root);
  try {
    finishInterrupted(root);
    return work();
  } finally {
    release();
  }
}

/** The same for work that ends later: the lock is held until it has ended. */
export async function holdWriteLock<T>(root: string, work: () => T | Promise<T>): Promise<T> {
  const release = acquire(root);
  try {
    finishInterrupted(root);
    return await work();
  } finally {
    release();
  }
}

/** Fails where a command writes the project without the lock, which is a defect in that command. */
export function assertWriteLock(root: string, path: string): void {
  if (!held.has(keyOf(root))) throw new Error(`${path} was about to be written without the project's write lock.`);
}

/** Only what a staged write may put in place. */
const SEGMENT = /^catalog\/seg-[0-9a-f]{64}\.jsonl$/;

const writable = (path: string): boolean => path === "stemma.json" || path === "rules.md"
  || /^(?:records\/[a-z-]+\/[0-9a-z-]+\.json|manuscript\/[0-9a-z-]+\.md|catalog\/seg-[0-9a-f]{64}\.jsonl|sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source\.md|text\.md|(?:pages\/p|sections\/s)\d{4,}\.md))$/.test(path);

/** A migration may remove a legacy record or a part file. It may not remove an arbitrary path. */
const removable = (path: string): boolean =>
  /^records\/.*\.json$/.test(path) || /^sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:pages\/p|sections\/s)\d{4,}\.md$/.test(path);

interface PendingSpec { head: string; add: { path: string; sha256: string }[]; remove: { path: string; sha256: string }[] }

/** An in-progress rename. `pending` is copied onto the separate pending-save record once the files are in place. */
interface Journal { token?: string; files?: string[]; remove?: string[]; pending?: PendingSpec }

function validPending(pending: PendingSpec | undefined): boolean {
  if (pending === undefined) return true;
  const named = (entry: { path: string; sha256: string }) => SEGMENT.test(entry.path) && entry.sha256 === segmentHash(entry.path);
  return typeof pending.head === "string" && Array.isArray(pending.add) && Array.isArray(pending.remove)
    && pending.add.every(named) && pending.remove.every(named);
}

function readJournal(root: string): Journal | undefined {
  const path = safeTarget(root, JOURNAL);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Journal;
  } catch {
    return undefined;
  }
}

function move(root: string, journal: Journal): void {
  for (const file of journal.files ?? []) {
    const staged = safeTarget(root, `${STAGING}/${journal.token}/${file}`);
    // A file no longer staged was put in place before the interruption.
    if (!existsSync(staged)) continue;
    const target = safeTarget(root, file);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(staged, target);
  }
  // Removals follow the new files, so a crash before this still has the journal and retries them.
  for (const file of journal.remove ?? []) rmSync(safeTarget(root, file), { force: true });
  if (journal.pending) recordPendingSave(root, journal.pending);
  rmSync(safeTarget(root, JOURNAL), { force: true });
  rmSync(join(root, STAGING), { recursive: true, force: true });
}

/**
 * Finishes a write that was interrupted after its journal was saved, and
 * discards what was staged without one. Call it only while holding the lock.
 */
function finishInterrupted(root: string): void {
  const path = safeTarget(root, JOURNAL);
  if (!existsSync(path)) {
    rmSync(join(root, STAGING), { recursive: true, force: true });
    return;
  }
  let journal: Journal;
  try {
    journal = JSON.parse(readFileSync(path, "utf8")) as Journal;
  } catch {
    throw new UnsafePath(JOURNAL);
  }
  const remove = journal.remove ?? [];
  if (!journal.token || !/^[0-9a-z]{8,40}$/.test(journal.token) || !Array.isArray(journal.files) || !journal.files.every(writable)
    || !Array.isArray(remove) || !remove.every(removable) || !validPending(journal.pending)) throw new UnsafePath(JOURNAL);
  move(root, journal);
}

/** Whether an earlier command left a write unfinished. The pending-save record is not an unfinished rename. */
export function writeInterrupted(root: string): boolean {
  if (!existsSync(join(root, JOURNAL))) return false;
  const journal = readJournal(root);
  return !journal || Boolean(journal.token);
}

/**
 * Writes the files together. Each must be new, except those in `replacing`,
 * which must still hold the bytes given. Call it only while holding the lock.
 */
const LEGACY_RECORD = /^records\/[a-z-]+\/[0-9a-z-]+\.json$/;
const PART_FILE = /^sources\/([a-z0-9][a-z0-9-]{0,79})\/(?:pages\/p|sections\/s)\d{4,}\.md$/;

export function writeStaged(root: string, files: { path: string; text: string }[], replacing: Map<string, Uint8Array>, remove: string[] = []): void {
  assertWriteLock(root, files[0]?.path ?? JOURNAL);
  const catalogOn = listFiles(root, "catalog").some((file) => SEGMENT.test(file.path));
  if (catalogOn) {
    const records = files.filter((file) => LEGACY_RECORD.test(file.path));
    if (records.length > 0) {
      if (listFiles(root, "records").some((file) => /^records\/.*\.json$/.test(file.path))) {
        throw new UnsafePath("Legacy record files are still beside the catalog. Finish migrate before writing a record.");
      }
      const expectation = catalogExpectation(root);
      const paths = expectation && "paths" in expectation
        ? expectation.paths
        : listFiles(root, "catalog").filter((file) => SEGMENT.test(file.path)).map((file) => file.path);
      if (paths.length === 0) throw new UnsafePath("Catalog completeness cannot be checked, so nothing was written.");
      const rest = files.filter((file) => !LEGACY_RECORD.test(file.path));
      for (const record of records) replacing.delete(record.path);
      try {
        files = [...rest, ...nextCatalogSave(listFiles(root, "catalog"), records, paths)];
      } catch (error) {
        throw new UnsafePath(error instanceof Error ? error.message : "catalog");
      }
    }
  }
  for (const file of files) {
    const part = PART_FILE.exec(file.path);
    if (part && existsSync(safeTarget(root, `sources/${part[1]}/text.md`))) {
      throw new UnsafePath(`${file.path} is a part file, and this source is already stored as text.md.`);
    }
  }
  const token = randomToken();
  for (const { path, text } of files) {
    if (!writable(path)) throw new UnsafePath(path);
    const target = safeTarget(root, path);
    const before = replacing.get(path);
    if (before === undefined) {
      if (existsSync(target)) throw new UnsafePath(`${path} already exists`);
    } else if (!existsSync(target) || !readFileSync(target).equals(before)) throw new StaleInput(path);
    writeProjectFile(root, `${STAGING}/${token}/${path}`, text);
  }
  if (!remove.every(removable)) throw new UnsafePath(remove.find((path) => !removable(path)) ?? "remove");
  const named = (path: string) => {
    const hash = segmentHash(path);
    return hash ? [{ path, sha256: hash }] : [];
  };
  const pending: PendingSpec = {
    head: headCommit(root) ?? "",
    add: files.flatMap((file) => named(file.path)),
    remove: remove.flatMap(named),
  };
  const journal: Journal = {
    token, files: files.map((f) => f.path), ...(remove.length > 0 ? { remove } : {}),
    ...(pending.add.length > 0 || pending.remove.length > 0 ? { pending } : {}),
  };
  writeProjectFile(root, JOURNAL, `${JSON.stringify(journal)}\n`);
  move(root, journal);
}
