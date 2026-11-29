// A write of many files that happens whole or not at all (Data Design,
// Consistency; SD-015 BR-1501). Every file is staged, a journal names the
// renames, and only then is anything put in place. An interrupted write is
// finished, or its staged files discarded, by the next command. One writer at a
// time holds the project's write lock. Hand edits bypass both.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomToken, safeTarget, UnsafePath, writeProjectFile } from "./index.ts";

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
const writable = (path: string): boolean => path === "stemma.json" || path === "rules.md"
  || /^(?:records\/[a-z-]+\/[0-9a-z-]+\.json|manuscript\/[0-9a-z-]+\.md|sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source\.md|(?:pages\/p|sections\/s)\d{4,}\.md))$/.test(path);

interface Journal { token: string; files: string[] }

function move(root: string, journal: Journal): void {
  for (const file of journal.files) {
    const staged = safeTarget(root, `${STAGING}/${journal.token}/${file}`);
    // A file no longer staged was put in place before the interruption.
    if (!existsSync(staged)) continue;
    const target = safeTarget(root, file);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(staged, target);
  }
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
  const journal = JSON.parse(readFileSync(path, "utf8")) as Journal;
  if (!/^[0-9a-z]{8,40}$/.test(journal.token) || !Array.isArray(journal.files) || !journal.files.every(writable)) throw new UnsafePath(JOURNAL);
  move(root, journal);
}

/** Whether an earlier command left a write unfinished. */
export const writeInterrupted = (root: string): boolean => existsSync(join(root, JOURNAL));

/**
 * Writes the files together. Each must be new, except those in `replacing`,
 * which must still hold the bytes given. Call it only while holding the lock.
 */
export function writeStaged(root: string, files: { path: string; text: string }[], replacing: Map<string, Uint8Array>): void {
  assertWriteLock(root, files[0]?.path ?? JOURNAL);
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
  const journal: Journal = { token, files: files.map((f) => f.path) };
  writeProjectFile(root, JOURNAL, `${JSON.stringify(journal)}\n`);
  move(root, journal);
}
