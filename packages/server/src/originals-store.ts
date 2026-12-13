// Machine-local originals places saved for a project on this computer
// (CONTRACT-005 M, "Originals"; CONTRACT-005 N, "Originals"; SEC-038).
// Kept outside the repository, under the plugin's data directory keyed by the
// SHA-256 of the project's native real path, so no local path enters git and no
// cloned repository can name a place on the author's computer.
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { originalPlaces, type Places } from "./originals.ts";

const SCHEMA = "stemma.originals/0";
export const MAX_ORIGINALS_STORE_BYTES = 64 * 1024;
const LOCK_WAIT_MS = 5_000;
const LOCK_SLEEP_MS = 15;

export class OriginalsStoreError extends Error {
  constructor(readonly code: "unusable_store" | "too_large" | "busy" | "io_error", message: string, readonly path?: string) {
    super(message);
  }
}

export type SavedOriginalsInspection =
  | { state: "absent"; path: string; places: [] }
  | { state: "ok"; path: string; places: string[] }
  | { state: "unusable"; path: string; reason: string; places: [] };

function storePath(directory: string, real: string): string {
  return join(directory, "originals", `${createHash("sha256").update(real).digest("hex")}.json`);
}

/** The native-key store file. Writes and the lock use this path. */
export function savedOriginalsPath(directory: string, project: string): string {
  return storePath(directory, realpathSync.native(project));
}

/**
 * The file named by `legacy` (the real path version 0.0.29 hashed), when that
 * name differs from the native-key file and the file is present.
 */
function olderStorePath(directory: string, native: string, legacy: string): string | undefined {
  const current = storePath(directory, native);
  const older = storePath(directory, legacy);
  if (older === current) return undefined;
  return lstatSync(older, { throwIfNoEntry: false }) ? older : undefined;
}

function readStore(path: string): SavedOriginalsInspection {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return { state: "absent", path, places: [] };
  if (stat.isSymbolicLink()) return { state: "unusable", path, reason: "it is a symbolic link, which is not followed", places: [] };
  if (!stat.isFile()) return { state: "unusable", path, reason: "it is not a regular file", places: [] };
  if (stat.size > MAX_ORIGINALS_STORE_BYTES) {
    return { state: "unusable", path, reason: `it is larger than ${MAX_ORIGINALS_STORE_BYTES} bytes`, places: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { state: "unusable", path, reason: "it is not usable JSON", places: [] };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "unusable", path, reason: "it is not a JSON object", places: [] };
  }
  const obj = parsed as { schema?: unknown; places?: unknown };
  if (obj.schema !== SCHEMA) {
    return {
      state: "unusable",
      path,
      reason: `its schema is ${typeof obj.schema === "string" ? JSON.stringify(obj.schema) : "missing"} (expected ${JSON.stringify(SCHEMA)})`,
      places: [],
    };
  }
  if (!Array.isArray(obj.places)) {
    return { state: "unusable", path, reason: "its `places` field is not a list", places: [] };
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of obj.places) {
    if (typeof item !== "string" || item.length === 0 || item.includes("\0") || !isAbsolute(item)) {
      return { state: "unusable", path, reason: "it holds an entry that is not an absolute path", places: [] };
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return { state: "ok", path, places: out };
}

/**
 * Inspects the list named by `native` (realpathSync.native). That file is the
 * list whenever it exists. Only when it does not, the one older name is read.
 * Tests pass both resolved paths when this computer's two realpath results match.
 */
export function inspectSavedOriginalsResolved(directory: string, native: string, legacy: string): SavedOriginalsInspection {
  const path = storePath(directory, native);
  if (lstatSync(path, { throwIfNoEntry: false })) return readStore(path);
  const older = olderStorePath(directory, native, legacy);
  if (older) return readStore(older);
  return { state: "absent", path, places: [] };
}

/**
 * Inspects the saved originals store for this project, distinguishing absent
 * from damaged, oversized, symlinked, or another schema version.
 */
export function inspectSavedOriginals(directory: string, project: string): SavedOriginalsInspection {
  try {
    return inspectSavedOriginalsResolved(directory, realpathSync.native(project), realpathSync(project));
  } catch {
    return { state: "absent", path: join(directory, "originals"), places: [] };
  }
}

/** Saved places for this project on this computer. Returns [] when absent or unusable. */
export function readSavedOriginals(directory: string, project: string): string[] {
  return inspectSavedOriginals(directory, project).places;
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/**
 * Serializes read-modify-write operations on the project's machine-local
 * originals file using an exclusive lock beside it (never inside the project).
 */
export async function withSavedOriginalsLock<T>(directory: string, project: string, work: () => T | Promise<T>): Promise<T> {
  const dir = join(directory, "originals");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  } catch (error) {
    throw new OriginalsStoreError("io_error", `Cannot create or access the originals store directory ${dir}: ${error instanceof Error ? error.message : String(error)}.`, dir);
  }
  const lockPath = `${savedOriginalsPath(directory, project)}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let acquired = false;
  while (!acquired) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try {
        writeFileSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      acquired = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") {
        throw new OriginalsStoreError("io_error", `Cannot lock the originals store in ${dir}: ${error instanceof Error ? error.message : String(error)}.`, lockPath);
      }
      // Reclaim abandoned locks whose owner process has exited.
      try {
        const holder = Number(readFileSync(lockPath, "utf8").trim());
        if (holder > 0 && !pidAlive(holder)) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        // Lock disappeared or is being written; retry below.
      }
      if (Date.now() >= deadline) {
        throw new OriginalsStoreError("busy", `Another Stemma command is updating the saved originals list (${lockPath}). Try again in a moment.`, lockPath);
      }
      await Bun.sleep(LOCK_SLEEP_MS);
    }
  }
  try {
    return await work();
  } finally {
    rmSync(lockPath, { force: true });
  }
}

function writeStore(directory: string, path: string, project: string, places: string[]): void {
  const body = `${JSON.stringify({ schema: SCHEMA, project, places }, null, 2)}\n`;
  if (Buffer.byteLength(body) > MAX_ORIGINALS_STORE_BYTES) {
    throw new OriginalsStoreError(
      "too_large",
      `The saved originals list would exceed ${MAX_ORIGINALS_STORE_BYTES} bytes, so nothing was saved. Remove unused entries with \`originals remove\`.`,
      path,
    );
  }
  const dir = join(directory, "originals");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  } catch (error) {
    throw new OriginalsStoreError("io_error", `Cannot create or access ${dir}: ${error instanceof Error ? error.message : String(error)}.`, dir);
  }
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, body, { flag: "wx", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  } catch (error) {
    throw new OriginalsStoreError("io_error", `Cannot write ${path}: ${error instanceof Error ? error.message : String(error)}.`, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Writes the native-key file and records `native`. The older file is left as it
 * is. An empty list leaves an empty native-key file when that older file exists,
 * so a later read does not return it, and removes the native-key file otherwise.
 */
export function writeSavedOriginalsResolved(directory: string, native: string, legacy: string, places: string[]): void {
  const path = storePath(directory, native);
  const unique = [...new Set(places.filter((p) => p.length > 0 && isAbsolute(p)))];
  if (unique.length === 0) {
    if (olderStorePath(directory, native, legacy)) {
      writeStore(directory, path, native, []);
      return;
    }
    try {
      rmSync(path, { force: true });
    } catch (error) {
      throw new OriginalsStoreError("io_error", `Cannot remove ${path}: ${error instanceof Error ? error.message : String(error)}.`, path);
    }
    return;
  }
  writeStore(directory, path, native, unique);
}

/** Saves the places for this project on this computer, or removes the file when none remain. */
export function writeSavedOriginals(directory: string, project: string, places: string[]): void {
  writeSavedOriginalsResolved(directory, realpathSync.native(project), realpathSync(project), places);
}

/** Merges explicit places with saved ones, deduplicated in order. */
export function mergeOriginalPlaces(explicit: string[], saved: string[]): string[] {
  return [...new Set([...explicit, ...saved])];
}

/**
 * Resolves explicit (`--originals`) and saved machine-local places together,
 * reporting any unusable store or missing/invalid places as warnings without stopping.
 */
export async function resolveProjectOriginals(
  dataDirectory: string | undefined,
  project: string,
  explicit: string[] = [],
): Promise<Places & { savedCount: number; savedWarnings: string[] }> {
  const storeWarnings: string[] = [];
  let saved: string[] = [];
  if (dataDirectory) {
    const inspected = inspectSavedOriginals(dataDirectory, project);
    if (inspected.state === "ok") saved = inspected.places;
    else if (inspected.state === "unusable") {
      storeWarnings.push(`Saved originals list at ${inspected.path} could not be read (${inspected.reason}); continuing without saved places.`);
    }
  }
  const checked = await originalPlaces(project, mergeOriginalPlaces(explicit, saved));
  const savedChecked = saved.length === 0 ? { places: [], warnings: [] } : await originalPlaces(project, saved);
  return {
    places: [...new Set(checked.places)],
    warnings: [...storeWarnings, ...checked.warnings],
    savedCount: saved.length,
    savedWarnings: [...storeWarnings, ...savedChecked.warnings],
  };
}
