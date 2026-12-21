// A write of many files that happens whole or not at all (Data Design,
// Consistency; SD-015 BR-1501). Every file is staged, a journal names the
// renames, and only then is anything put in place. An interrupted write is
// finished, or its staged files discarded, by the next command. One writer at a
// time holds the project's write lock. Hand edits bypass both.
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonical, CATALOG_PROJECT_FORMAT, isObject, nextCatalogSave, parseJson, segmentHash, sha256 } from "@stemma/records";
import { listCatalogFiles, listFiles, randomToken, safeTarget, UnsafePath, writeProjectFile } from "./index.ts";
import { treeState } from "./tree-state.ts";
import { checkMigrationGitOperation, checkMigrationIgnores, checkMigrationSparseOutputs } from "./catalog-git.ts";
import { catalogHistory } from "./catalog-history.ts";
import { MIGRATION_RECEIPT, PENDING, catalogCheckout, isMigrationSave, type PendingSpec, type PendingOrigin, pendingOrigin, recordPendingSave, validPending } from "./pending-catalog.ts";

const LOCK = ".stemma/write.lock";
const JOURNAL = ".stemma/journal.json";
const STAGING = ".stemma/staging";

/** Another command is writing in this project. */
export class ProjectBusy extends Error {
  /** `guard` is the takeover guard that stood in the way: the file to delete where no command is running. */
  constructor(message: string, readonly guard?: string) {
    super(message);
  }
}
/** A file changed between being read and being written, so nothing was written. */
export class StaleInput extends Error {}
export class CatalogSaveRefused extends Error {}
export class MigrationInterrupted extends StaleInput {}
/** A filesystem space or permission fault stopped a migration cleanly. */
export class MigrationStorageError extends Error {
  readonly precheck: boolean;
  readonly path?: string;
  constructor(readonly code: string, message: string, options?: { precheck?: boolean; path?: string }) {
    super(message);
    this.precheck = options?.precheck === true;
    if (options?.path !== undefined) this.path = options.path;
  }
}

/** Internal signal: automatic conversion finished before the first write, so the lock owner should re-plan once. */
class ProjectConvertedRetry extends Error {}

const STORAGE_FAULT_CODES = new Set(["ENOSPC", "EDQUOT", "EROFS", "EACCES", "EPERM"]);
const storageFaultCode = (error: unknown): string | undefined => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code && STORAGE_FAULT_CODES.has(code) ? code : undefined;
};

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

const keyOf = (root: string): string => join(realpathSync.native(root), LOCK);

/** Where a takeover of a lock has got to; a test brings in another command at each. */
export type TakeoverStep = "held" | "stale" | "guarded" | "checked" | "removed" | "taken";

/** Makes a lock file that names this process; false where there is one already. */
function make(path: string): boolean {
  try {
    writeFileSync(path, `${process.pid}\n`, { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  }
}

/** The process a lock file names: 0 where it names none, nothing where there is no file. */
function holderOf(path: string): number | undefined {
  try {
    const pid = Number(readFileSync(path, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

/** Removes a lock file, only while it names this process. */
export function releaseLock(path: string): void {
  if (holderOf(path) === process.pid) rmSync(path, { force: true });
}

/**
 * Makes a lock file, or throws ProjectBusy where a running process holds it. One
 * left by a process that has ended is taken over, by one command at a time: the
 * one that makes the guard file beside it. No command removes a guard it did not
 * make, and none moves or removes the lock of a running process.
 */
export function createLock(path: string, reached: (step: TakeoverStep) => void = () => {}): void {
  if (make(path)) return;
  reached("held");
  const stale = () => {
    const holder = holderOf(path);
    if (holder !== undefined && (holder === 0 || running(holder))) throw new ProjectBusy(LOCK);
    return holder !== undefined;
  };
  // Released since the first try: there is nothing to take over.
  if (!stale()) {
    if (make(path)) return;
    throw new ProjectBusy(LOCK);
  }
  reached("stale");
  const guard = `${path}.reclaim`;
  if (!make(guard)) throw new ProjectBusy(LOCK, guard);
  try {
    reached("guarded");
    // Read again: another command may have taken the lock over before this one had the guard.
    if (stale()) {
      reached("checked");
      rmSync(path, { force: true });
      reached("removed");
    }
    if (!make(path)) throw new ProjectBusy(LOCK);
    reached("taken");
  } finally {
    releaseLock(guard);
  }
}

/** Takes the write lock, or takes again one this process holds. Returns what gives it back. */
function acquire(root: string): { release: () => void; outermost: boolean } {
  const path = safeTarget(root, LOCK);
  const key = keyOf(root);
  const times = held.get(key) ?? 0;
  try {
    mkdirSync(dirname(path), { recursive: true });
    if (times === 0) createLock(path);
  } catch (error) {
    const code = storageFaultCode(error);
    if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error));
    throw error;
  }
  held.set(key, times + 1);
  return {
    outermost: times === 0,
    release: () => {
      const left = held.get(key)! - 1;
      if (left > 0) held.set(key, left);
      else {
        held.delete(key);
        releaseLock(path);
      }
    },
  };
}

function pruneUndoneMigration(root: string): void {
  if (!existsSync(join(root, PENDING))) return;
  if (listCatalogFiles(root).length === 0) catalogCheckout(root, [], true);
}

/** Runs `work` while holding the write lock. A lock left by a process that has ended is taken over. */
export function withWriteLock<T>(root: string, work: () => T): T {
  const { release, outermost } = acquire(root);
  try {
    finishInterrupted(root);
    pruneUndoneMigration(root);
    if (!outermost || !beforeProjectWriteRestart) return work();
    canRestartOnConvert += 1;
    try {
      return work();
    } catch (error) {
      if (!(error instanceof ProjectConvertedRetry)) throw error;
    } finally {
      canRestartOnConvert -= 1;
    }
    return work();
  } finally {
    release();
  }
}

/** The same for work that ends later: the lock is held until it has ended. */
export async function holdWriteLock<T>(root: string, work: () => T | Promise<T>): Promise<T> {
  const { release, outermost } = acquire(root);
  try {
    finishInterrupted(root);
    pruneUndoneMigration(root);
    if (!outermost || !beforeProjectWriteRestart) return await work();
    canRestartOnConvert += 1;
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ProjectConvertedRetry)) throw error;
    } finally {
      canRestartOnConvert -= 1;
    }
    return await work();
  } finally {
    release();
  }
}

/** Whether this process currently holds the write lock for `root`. */
export function hasWriteLock(root: string): boolean {
  if (held.size === 0) return false;
  try {
    return held.has(keyOf(root));
  } catch {
    return false;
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

interface Journal { token: string; files: string[]; pending?: PendingSpec; migration?: MigrationJournal }
interface MigrationJournal {
  digest: string;
  origin: PendingOrigin;
  publish: { path: string; before?: string; after: string }[];
  remove: { path: string; before: string }[];
}
const HASH = /^[0-9a-f]{64}$/;
const removable = (path: string) => /^records\/.+\.json$/.test(path) || PART_FILE.test(path);
const migrationTarget = (path: string) => Boolean(segmentHash(path)) || path === ".gitattributes" || path === "stemma.json"
  || /^sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source|text)\.md$/.test(path);

function validMigration(plan: MigrationJournal): boolean {
  return Boolean(plan.origin?.head && validPending({ ...plan.origin, add: [] }) && HASH.test(plan.digest))
    && Array.isArray(plan.publish) && plan.publish.length > 0 && plan.publish.every((file) => migrationTarget(file.path)
      && HASH.test(file.after) && (file.before === undefined || HASH.test(file.before)))
    && Array.isArray(plan.remove) && plan.remove.every((file) => removable(file.path) && HASH.test(file.before));
}

function finishJournal(root: string): void {
  rmSync(safeTarget(root, JOURNAL), { force: true });
  rmSync(join(root, STAGING), { recursive: true, force: true });
}

function fileHash(root: string, path: string): string | undefined {
  const file = safeTarget(root, path);
  return existsSync(file) ? sha256(readFileSync(file)) : undefined;
}

/** Verify both sides of every change again before resuming any interrupted replacement. */
function moveMigration(root: string, token: string, plan: MigrationJournal): void {
  const origin = pendingOrigin(root);
  const staged = (path: string) => `${STAGING}/${token}/${path}`;
  try {
    if (origin?.head !== plan.origin.head || origin?.branch !== plan.origin.branch) throw new StaleInput("Git checkout");
    for (const { path, before, after } of plan.publish) {
      const current = fileHash(root, path);
      if (current !== after && (current !== before || fileHash(root, staged(path)) !== after)) throw new StaleInput(path);
    }
    for (const { path, before } of plan.remove) {
      const current = fileHash(root, path);
      if (current !== undefined && current !== before) throw new StaleInput(path);
    }
  } catch (error) {
    // Git or a hand edit superseded the migration. Keep the working files and
    // discard only our staging area, so another command can inspect the damage.
    const reset = error instanceof StaleInput && listCatalogFiles(root).length === 0
      && catalogCheckout(root, [], true, plan).undone.some((save) => isMigrationSave(save, plan));
    finishJournal(root);
    if (reset) return;
    if (error instanceof StaleInput || error instanceof UnsafePath) throw new MigrationInterrupted(error.message);
    throw error;
  }
  // Git's rules can change without changing HEAD while a journal is waiting.
  checkMigrationGitOperation(root);
  const additions = plan.publish.filter((file) => !file.before).map((file) => file.path);
  checkMigrationIgnores(root, additions);
  checkMigrationSparseOutputs(root, additions);
  try {
    for (const { path, after } of plan.publish) {
      if (fileHash(root, path) === after) continue;
      const target = safeTarget(root, path);
      mkdirSync(dirname(target), { recursive: true });
      renameSync(safeTarget(root, staged(path)), target);
    }
    for (const { path, after } of plan.publish) {
      if (fileHash(root, path) !== after) throw new StaleInput(path);
    }
    for (const { path, before } of plan.remove) {
      const current = fileHash(root, path);
      if (current === undefined) continue;
      if (current !== before) throw new StaleInput(path);
      rmSync(safeTarget(root, path));
    }
    recordPendingSave(root, {
      ...plan.origin, migration: plan.digest, add: plan.publish.filter((file) => segmentHash(file.path)).map((file) => file.path),
    });
    writeProjectFile(root, MIGRATION_RECEIPT, `${JSON.stringify(plan)}\n`);
    finishJournal(root);
  } catch (error) {
    const code = storageFaultCode(error);
    if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

/** A repeat of an already published plan writes nothing. */
export function migrationWasApplied(root: string, digest: string): boolean {
  try {
    const plan = JSON.parse(readFileSync(safeTarget(root, MIGRATION_RECEIPT), "utf8")) as MigrationJournal;
    return plan.digest === digest && validMigration(plan)
      && plan.publish.every((file) => fileHash(root, file.path) === file.after)
      && plan.remove.every((file) => fileHash(root, file.path) === undefined);
  } catch {
    return false;
  }
}

function move(root: string, journal: Journal): void {
  if (journal.migration) return moveMigration(root, journal.token, journal.migration);
  for (const file of journal.files) {
    const staged = safeTarget(root, `${STAGING}/${journal.token}/${file}`);
    // A file no longer staged was put in place before the interruption.
    if (!existsSync(staged)) continue;
    const target = safeTarget(root, file);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(staged, target);
  }
  if (journal.pending) recordPendingSave(root, journal.pending);
  finishJournal(root);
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
    || (journal.migration !== undefined && (!validMigration(journal.migration) || journal.files.length !== 0 || journal.pending !== undefined))
    || (journal.pending !== undefined && (!validPending(journal.pending) || journal.pending.add.some((file) => !journal.files.includes(file))))) throw new UnsafePath(JOURNAL);
  move(root, journal);
}

/** Whether an earlier command left a write unfinished. */
export const writeInterrupted = (root: string): boolean => existsSync(join(root, JOURNAL));

export const LEGACY_RECORD = /^records\/[a-z-]+\/[0-9a-z-]+\.json$/;
const PART_FILE = /^sources\/([a-z0-9][a-z0-9-]{0,79})\/(?:pages\/p|sections\/s)\d{4,}\.md$/;
const CONTENT_PATH = /^(?:(?:records|sources|manuscript)\/|(?:stemma\.json|rules\.md)$)/;
type SaveFile = { path: string; text: string };

export interface BeforeProjectWriteResult {
  /** Migration digest if automatic conversion ran during this write. */
  migrationDigest?: string;
  /** Pre- and post-conversion bytes of stemma.json if conversion bumped its format. */
  settingsBumped?: { before: Uint8Array; after: Uint8Array };
}

type BeforeProjectWriteHook = (root: string) => BeforeProjectWriteResult | undefined;
let beforeProjectWriteHook: BeforeProjectWriteHook | undefined;
let beforeProjectWriteRestart = false;
let canRestartOnConvert = 0;
const activeMigrations = new Map<string, string>();

/** Configure the per-command automatic conversion hook (set by the CLI for converting commands). */
export function setBeforeProjectWrite(
  hook: BeforeProjectWriteHook | undefined,
  options?: { restart?: boolean },
): () => void {
  const previousHook = beforeProjectWriteHook;
  const previousRestart = beforeProjectWriteRestart;
  beforeProjectWriteHook = hook;
  beforeProjectWriteRestart = Boolean(hook && options?.restart);
  activeMigrations.clear();
  return () => {
    beforeProjectWriteHook = previousHook;
    beforeProjectWriteRestart = previousRestart;
    activeMigrations.clear();
  };
}

/** Run the configured pre-write hook for `root`, recording any active migration digest for this command. */
export function runBeforeProjectWrite(root: string): BeforeProjectWriteResult | undefined {
  if (!beforeProjectWriteHook) return undefined;
  const result = beforeProjectWriteHook(root);
  if (result?.migrationDigest) {
    activeMigrations.set(keyOf(root), result.migrationDigest);
    if (canRestartOnConvert > 0) throw new ProjectConvertedRetry();
  }
  return result;
}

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
  const converted = files.some((file) => CONTENT_PATH.test(file.path) || Boolean(segmentHash(file.path)))
    ? runBeforeProjectWrite(root)
    : undefined;
  if (converted) {
    const nextReplacing = new Map(replacing);
    for (const [path, bytes] of replacing) {
      if (LEGACY_RECORD.test(path)) {
        nextReplacing.set(path, Buffer.from(Buffer.from(bytes).toString("utf8").replace(/\r\n/g, "\n")));
      }
    }
    if (converted.settingsBumped && files.some((file) => file.path === "stemma.json")) {
      const expectedBefore = nextReplacing.get("stemma.json");
      if (!expectedBefore || !Buffer.from(expectedBefore).equals(converted.settingsBumped.before)) {
        throw new StaleInput("stemma.json");
      }
      nextReplacing.set("stemma.json", converted.settingsBumped.after);
      files = files.map((file) => {
        if (file.path !== "stemma.json") return file;
        const parsed = parseJson(file.text).value;
        return isObject(parsed) ? { ...file, text: canonical({ ...parsed, format: CATALOG_PROJECT_FORMAT }) } : file;
      });
    }
    replacing = nextReplacing;
  }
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
  for (const { path, text } of files) {
    if (!writable(path)) throw new UnsafePath(path);
    const hash = segmentHash(path);
    if (hash && sha256(text) !== hash) throw new UnsafePath(path);
    const target = safeTarget(root, path);
    const before = replacing.get(path);
    if (before === undefined) {
      if (existsSync(target)) throw new UnsafePath(`${path} already exists`);
    } else if (!existsSync(target) || !readFileSync(target).equals(before)) throw new StaleInput(path);
    checkWritableDirectory(dirname(target));
    if (process.platform === "win32" && existsSync(target)) accessSync(target, constants.W_OK);
  }
  const token = randomToken();
  for (const { path, text } of files) {
    writeProjectFile(root, `${STAGING}/${token}/${path}`, text);
  }
  const migrationDigest = activeMigrations.get(keyOf(root));
  const journal: Journal = {
    token,
    files: files.map((file) => file.path),
    ...(origin ? { pending: { ...origin, ...(migrationDigest ? { migration: migrationDigest } : {}), add } } : {}),
  };
  writeProjectFile(root, JOURNAL, `${JSON.stringify(journal)}\n`);
  move(root, journal);
}

function checkWritableDirectory(directory: string): void {
  let current = directory;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  accessSync(current, constants.W_OK | constants.X_OK);
}

/** Verify write access to every publish and remove parent folder before staging or writing a journal. */
function checkMigrationWritable(root: string, publish: readonly { path: string; before?: string }[], remove: readonly { path: string }[]): void {
  const directories = new Map<string, string>([[join(root, ".stemma"), ".stemma"]]);
  for (const { path } of publish) {
    const dir = dirname(safeTarget(root, path));
    const rel = dirname(path);
    if (!directories.has(dir)) directories.set(dir, rel === "." ? "." : rel);
  }
  for (const { path } of remove) {
    const dir = dirname(safeTarget(root, path));
    const rel = dirname(path);
    if (!directories.has(dir)) directories.set(dir, rel === "." ? "." : rel);
  }
  for (const [dir, rel] of directories) {
    try {
      checkWritableDirectory(dir);
    } catch (error) {
      const code = storageFaultCode(error);
      if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error), { precheck: true, path: rel });
      throw error;
    }
  }
  if (process.platform === "win32") {
    for (const { path, before } of publish) {
      if (before === undefined) continue;
      try {
        accessSync(safeTarget(root, path), constants.W_OK);
      } catch (error) {
        const code = storageFaultCode(error);
        if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error), { precheck: true, path });
        throw error;
      }
    }
    for (const { path } of remove) {
      try {
        accessSync(safeTarget(root, path), constants.W_OK);
      } catch (error) {
        const code = storageFaultCode(error);
        if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error), { precheck: true, path });
        throw error;
      }
    }
  }
}

/** Stage and verify a pinned migration, including the destinations of every removed file. */
export function writeMigration(root: string, options: {
  digest: string;
  changes: readonly { path: string; bytes: Uint8Array; before?: string }[];
  remove: MigrationJournal["remove"];
  origin: MigrationJournal["origin"];
  validate: (files: { path: string; bytes: Uint8Array }[]) => void;
}): void {
  assertWriteLock(root, JOURNAL);
  const token = randomToken();
  const publish = options.changes.map(({ path, bytes, before }) => ({
    path, ...(before ? { before } : {}), after: sha256(bytes),
  }));
  const migration: MigrationJournal = { digest: options.digest, origin: options.origin, publish, remove: options.remove };
  if (!validMigration(migration)) throw new UnsafePath("migration plan");
  checkMigrationWritable(root, publish, options.remove);
  let staged: { path: string; bytes: Uint8Array }[];
  try {
    staged = options.changes.map(({ path, bytes }) => {
      const target = safeTarget(root, `${STAGING}/${token}/${path}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: "wx" });
      return { path, bytes: readFileSync(target) };
    });
    options.validate(staged);
    const tree = treeState(root);
    if (!tree.available || tree.commit !== options.origin.head || tree.changed.length > 0) throw new StaleInput("Git checkout");
    const journal: Journal = { token, files: [], migration };
    writeProjectFile(root, JOURNAL, `${JSON.stringify(journal)}\n`);
  } catch (error) {
    // Nothing was journaled or published yet: discard partial staged files.
    rmSync(join(root, STAGING, token), { recursive: true, force: true });
    const code = storageFaultCode(error);
    if (code) throw new MigrationStorageError(code, error instanceof Error ? error.message : String(error));
    throw error;
  }
  const journal: Journal = { token, files: [], migration };
  move(root, journal);
}
