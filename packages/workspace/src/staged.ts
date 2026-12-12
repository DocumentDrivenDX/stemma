// A write of many files that happens whole or not at all (Data Design,
// Consistency; SD-015 BR-1501). Every file is staged, a journal names the
// renames, and only then is anything put in place. An interrupted write is
// finished, or its staged files discarded, by the next command. One writer at a
// time holds the project's write lock. Hand edits bypass both.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nextCatalogSave, segmentHash, sha256 } from "@stemma/records";
import { listCatalogFiles, listFiles, randomToken, safeTarget, UnsafePath, writeProjectFile } from "./index.ts";
import { catalogHistory } from "./catalog-history.ts";
import { catalogCheckout, type PendingSpec, pendingOrigin, recordPendingSave, validPending } from "./pending-catalog.ts";

const LOCK = ".stemma/write.lock";
const JOURNAL = ".stemma/journal.json";
const STAGING = ".stemma/staging";

/** Another command is writing in this project. */
export class ProjectBusy extends Error {}
/** A file changed between being read and being written, so nothing was written. */
export class StaleInput extends Error {}
export class CatalogSaveRefused extends Error {}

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
const writable = (path: string): boolean => path === "stemma.json" || path === "rules.md" || path === ".gitattributes"
  || Boolean(segmentHash(path))
  || /^(?:records\/[a-z-]+\/[0-9a-z-]+\.json|manuscript\/[0-9a-z-]+\.md|sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source\.md|text\.md|(?:pages\/p|sections\/s)\d{4,}\.md))$/.test(path);

interface Journal { token: string; files: string[]; pending?: PendingSpec }

function move(root: string, journal: Journal): void {
  for (const file of journal.files) {
    const staged = safeTarget(root, `${STAGING}/${journal.token}/${file}`);
    // A file no longer staged was put in place before the interruption.
    if (!existsSync(staged)) continue;
    const target = safeTarget(root, file);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(staged, target);
  }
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
  if (!journal.token || !/^[0-9a-z]{8,40}$/.test(journal.token) || !Array.isArray(journal.files) || !journal.files.every(writable)
    || (journal.pending !== undefined && (!validPending(journal.pending) || journal.pending.add.some((file) => !journal.files.includes(file))))) throw new UnsafePath(JOURNAL);
  move(root, journal);
}

/** Whether an earlier command left a write unfinished. */
export const writeInterrupted = (root: string): boolean => existsSync(join(root, JOURNAL));

export const LEGACY_RECORD = /^records\/[a-z-]+\/[0-9a-z-]+\.json$/;
const PART_FILE = /^sources\/([a-z0-9][a-z0-9-]{0,79})\/(?:pages\/p|sections\/s)\d{4,}\.md$/;
type SaveFile = { path: string; text: string };

/** Turn logical record files into immutable segments only on a converted project. */
export function catalogSaveFiles(root: string, records: SaveFile[], options?: Parameters<typeof nextCatalogSave>[3]): SaveFile[] | undefined {
  const catalog = listCatalogFiles(root);
  const { expectation, tree } = catalogCheckout(root, catalog);
  if (!expectation && catalog.length === 0) {
    const history = catalogHistory(root, false, tree);
    if ("unverifiable" in history || history.loss.length > 0) {
      throw new CatalogSaveRefused("The expected catalog is missing or its history cannot be checked. Restore any lost segments from Git.");
    }
    return undefined;
  }
  if (listFiles(root, "records").some((file) => /^records\/.*\.json$/.test(file.path))) {
    throw new CatalogSaveRefused("Legacy record files are still beside the catalog.");
  }
  const expected = expectation && "paths" in expectation ? expectation.paths : undefined;
  try {
    return nextCatalogSave(catalog, records, expected, options);
  } catch (error) {
    throw new CatalogSaveRefused(error instanceof Error ? error.message : "The catalog could not be read.");
  }
}

/**
 * Writes the files together. Each must be new, except those in `replacing`,
 * which must still hold the bytes given. Call it only while holding the lock.
 */
export function writeStaged(root: string, files: SaveFile[], replacing: Map<string, Uint8Array>): void {
  assertWriteLock(root, files[0]?.path ?? JOURNAL);
  const records = files.filter((file) => LEGACY_RECORD.test(file.path));
  const segments = records.length > 0 ? catalogSaveFiles(root, records, { replacing }) : undefined;
  if (segments) files = [...files.filter((file) => !LEGACY_RECORD.test(file.path)), ...segments];
  const add = files.filter((file) => segmentHash(file.path)).map((file) => file.path);
  const origin = add.length > 0 ? pendingOrigin(root) : undefined;
  if (add.length > 0) {
    const attributes = safeTarget(root, ".gitattributes");
    const before = existsSync(attributes) ? readFileSync(attributes) : undefined;
    const text = before?.toString() ?? "";
    if (!text.split(/\r?\n/).includes("catalog/seg-*.jsonl text eol=lf")) {
      files = [...files, { path: ".gitattributes", text: `${text}${text && !text.endsWith("\n") ? "\n" : ""}catalog/seg-*.jsonl text eol=lf\n` }];
      if (before) replacing = new Map(replacing).set(".gitattributes", before);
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
    const hash = segmentHash(path);
    if (hash && sha256(text) !== hash) throw new UnsafePath(path);
    const target = safeTarget(root, path);
    const before = replacing.get(path);
    if (before === undefined) {
      if (existsSync(target)) throw new UnsafePath(`${path} already exists`);
    } else if (!existsSync(target) || !readFileSync(target).equals(before)) throw new StaleInput(path);
    writeProjectFile(root, `${STAGING}/${token}/${path}`, text);
  }
  const journal: Journal = { token, files: files.map((file) => file.path),
    ...(origin ? { pending: { ...origin, add } } : {}) };
  writeProjectFile(root, JOURNAL, `${JSON.stringify(journal)}\n`);
  move(root, journal);
}
