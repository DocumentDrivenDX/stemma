// Machine-local originals places saved for a project on this computer
// (CONTRACT-005 M, "Originals"; CONTRACT-005 N, "Originals"; SEC-038).
// Kept outside the repository, under the plugin's data directory keyed by the
// SHA-256 of the project's real path, so no local path enters git and no
// cloned repository can name a place on the author's computer.
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { originalPlaces, type Places } from "./originals.ts";

const SCHEMA = "stemma.originals/0";
export const MAX_ORIGINALS_STORE_BYTES = 64 * 1024;
const LOCK_WAIT_MS = 5_000;
const LOCK_SLEEP_MS = 15;
const STORE_NAME = /^[a-f0-9]{64}\.json$/;

export class OriginalsStoreError extends Error {
  constructor(readonly code: "unusable_store" | "too_large" | "busy" | "io_error", message: string, readonly path?: string) {
    super(message);
  }
}

export type SavedOriginalsInspection =
  | { state: "absent"; path: string; places: [] }
  | { state: "ok"; path: string; places: string[] }
  | { state: "unusable"; path: string; reason: string; places: [] };

type ReadableStore = { path: string; places: string[] };

function storePath(directory: string, real: string): string {
  return join(directory, "originals", `${createHash("sha256").update(real).digest("hex")}.json`);
}

function projectReal(project: string): string {
  return realpathSync.native(project);
}

/** The native-key store file path; always the write target. */
export function savedOriginalsPath(directory: string, project: string): string {
  return storePath(directory, projectReal(project));
}

function storeBelongsToProject(path: string, real: string): boolean {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ORIGINALS_STORE_BYTES) return false;
    const saved = JSON.parse(readFileSync(path, "utf8"));
    return typeof saved?.project === "string" && realpathSync.native(saved.project) === real;
  } catch {
    return false;
  }
}

function readableStore(path: string): ReadableStore | { state: "unusable"; reason: string } | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (stat.isSymbolicLink()) return { state: "unusable", reason: "it is a symbolic link, which is not followed" };
  if (!stat.isFile()) return { state: "unusable", reason: "it is not a regular file" };
  if (stat.size > MAX_ORIGINALS_STORE_BYTES) {
    return { state: "unusable", reason: `it is larger than ${MAX_ORIGINALS_STORE_BYTES} bytes` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { state: "unusable", reason: "it is not usable JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "unusable", reason: "it is not a JSON object" };
  }
  const obj = parsed as { schema?: unknown; places?: unknown };
  if (obj.schema !== SCHEMA) {
    return {
      state: "unusable",
      reason: `its schema is ${typeof obj.schema === "string" ? JSON.stringify(obj.schema) : "missing"} (expected ${JSON.stringify(SCHEMA)})`,
    };
  }
  if (!Array.isArray(obj.places)) return { state: "unusable", reason: "its `places` field is not a list" };
  const seen = new Set<string>();
  const places: string[] = [];
  for (const item of obj.places) {
    if (typeof item !== "string" || item.length === 0 || item.includes("\0") || !isAbsolute(item)) {
      return { state: "unusable", reason: "it holds an entry that is not an absolute path" };
    }
    if (!seen.has(item)) {
      seen.add(item);
      places.push(item);
    }
  }
  return { path, places };
}

function mergePlaces(sources: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const places of sources) {
    for (const place of places) {
      if (!seen.has(place)) {
        seen.add(place);
        out.push(place);
      }
    }
  }
  return out;
}

/** Older keyed store files for this project, sorted by name; excludes the native-key path. */
function olderStorePaths(directory: string, real: string): string[] {
  const natives = storePath(directory, real);
  let names: string[];
  try { names = readdirSync(join(directory, "originals")); } catch { return []; }
  const out: string[] = [];
  for (const name of names) {
    if (!STORE_NAME.test(name)) continue;
    const path = join(directory, "originals", name);
    if (path === natives) continue;
    if (storeBelongsToProject(path, real)) out.push(path);
  }
  out.sort();
  return out;
}

/**
 * Inspects the saved originals store for this project, distinguishing absent
 * from damaged, oversized, symlinked, or another schema version.
 */
export function inspectSavedOriginals(directory: string, project: string): SavedOriginalsInspection {
  let real: string;
  let natives: string;
  try {
    real = projectReal(project);
    natives = storePath(directory, real);
  } catch {
    return { state: "absent", path: join(directory, "originals"), places: [] };
  }
  const native = readableStore(natives);
  if (native && "state" in native) {
    return { state: "unusable", path: natives, reason: native.reason, places: [] };
  }
  const older = olderStorePaths(directory, real);
  const readable: string[][] = [];
  if (native) readable.push(native.places);
  for (const path of older) {
    const parsed = readableStore(path);
    if (parsed && !("state" in parsed)) readable.push(parsed.places);
  }
  if (readable.length === 0) return { state: "absent", path: natives, places: [] };
  return { state: "ok", path: natives, places: mergePlaces(readable) };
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

async function acquireLock(lockPath: string, deadline: number): Promise<void> {
  while (true) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try {
        writeFileSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") {
        throw new OriginalsStoreError("io_error", `Cannot lock the originals store (${lockPath}): ${error instanceof Error ? error.message : String(error)}.`, lockPath);
      }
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
  const real = projectReal(project);
  const deadline = Date.now() + LOCK_WAIT_MS;
  const held: string[] = [];
  try {
    const nativeLock = `${storePath(directory, real)}.lock`;
    await acquireLock(nativeLock, deadline);
    held.push(nativeLock);
    for (const path of olderStorePaths(directory, real)) {
      const lockPath = `${path}.lock`;
      await acquireLock(lockPath, deadline);
      held.push(lockPath);
    }
  } catch (error) {
    for (const lockPath of held) rmSync(lockPath, { force: true });
    throw error;
  }
  try {
    // olderStorePaths is consulted again inside work() once every lock is held.
    return await work();
  } finally {
    for (const lockPath of held) rmSync(lockPath, { force: true });
  }
}

function removeReadableOlderStores(directory: string, real: string): void {
  for (const path of olderStorePaths(directory, real)) {
    const parsed = readableStore(path);
    if (!parsed || "state" in parsed) continue;
    try {
      rmSync(path, { force: true });
    } catch (error) {
      throw new OriginalsStoreError("io_error", `Cannot remove ${path}: ${error instanceof Error ? error.message : String(error)}.`, path);
    }
  }
}

/** Saves the places for this project on this computer, or removes the file when none remain. */
export function writeSavedOriginals(directory: string, project: string, places: string[]): void {
  const real = projectReal(project);
  const path = storePath(directory, real);
  const dir = join(directory, "originals");
  const unique = [...new Set(places.filter((p) => p.length > 0 && isAbsolute(p)))];
  if (unique.length === 0) {
    try {
      rmSync(path, { force: true });
    } catch (error) {
      throw new OriginalsStoreError("io_error", `Cannot remove ${path}: ${error instanceof Error ? error.message : String(error)}.`, path);
    }
    removeReadableOlderStores(directory, real);
    return;
  }
  const body = `${JSON.stringify({ schema: SCHEMA, project: real, places: unique }, null, 2)}\n`;
  if (Buffer.byteLength(body) > MAX_ORIGINALS_STORE_BYTES) {
    throw new OriginalsStoreError(
      "too_large",
      `The saved originals list would exceed ${MAX_ORIGINALS_STORE_BYTES} bytes, so nothing was saved. Remove unused entries with \`originals remove\`.`,
      path,
    );
  }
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
  removeReadableOlderStores(directory, real);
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