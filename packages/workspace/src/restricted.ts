// The restricted store: a directory outside the project that holds the exact
// positions of restricted sites (CONTRACT-001 H). Stemma neither encrypts it nor
// copies it anywhere. No error made here quotes a file's content.
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createLock, ProjectBusy, releaseLock } from "./staged.ts";

/** A place the store may not be, or that cannot be used as one. */
export class RefusedStore extends Error {}

/** The path with every existing part followed to where it really is. */
function realOf(path: string): string {
  let head = resolve(path);
  const rest: string[] = [];
  while (!existsSync(head) && dirname(head) !== head) {
    rest.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync(head), ...rest);
}

/** The nearest directory at or above `from` that holds `.git`. */
function workTreeOf(from: string): string | undefined {
  for (let at = from; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return undefined;
  }
}

/**
 * Whether a path lies in the project, or in the git work tree that holds it,
 * where git could take it in. Directories are compared as the file system knows
 * them, not by their spelling, so neither a link nor another letter case hides one.
 */
export function insideProjectTree(root: string, path: string): boolean {
  const project = realpathSync(root);
  const tree = workTreeOf(project);
  const bounds = [project, ...(tree ? [tree] : [])].map((p) => statSync(p));
  for (let at = realOf(path); ; at = dirname(at)) {
    if (existsSync(at)) {
      const here = statSync(at);
      if (bounds.some((b) => b.ino === here.ino && b.dev === here.dev)) return true;
    }
    if (dirname(at) === at) return false;
  }
}

/** A path with its drive, or on a share: anything less is resolved against where the command happens to run. */
const WINDOWS_FULL = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/;

/** The per-user configuration directory of this system. A variable that names no whole path is not used. */
export function configHome(env: Record<string, string | undefined>, platform: string = process.platform): string {
  if (platform === "win32") return env.APPDATA && WINDOWS_FULL.test(env.APPDATA) ? env.APPDATA : join(homedir(), "AppData", "Roaming");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support");
  return env.XDG_CONFIG_HOME?.startsWith("/") ? env.XDG_CONFIG_HOME : join(homedir(), ".config");
}

export type StoreChoice = "option" | "environment" | "default";

/**
 * Where the store of a project is: `--restricted-dir`, then
 * `STEMMA_RESTRICTED_DIR`, then a directory of the user's configuration named by
 * the project's ID. A directory named by the first two holds the entries itself.
 */
export function restrictedDirectory(root: string, projectId: unknown, named: string | undefined, env: Record<string, string | undefined> = process.env): { directory: string; chosen: StoreChoice } {
  const chosen: StoreChoice = named !== undefined ? "option" : env.STEMMA_RESTRICTED_DIR ? "environment" : "default";
  let directory: string;
  if (chosen === "default") {
    if (typeof projectId !== "string" || !/^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/.test(projectId)) {
      throw new RefusedStore("stemma.json has no project_id that can name the restricted store's directory. Name one with --restricted-dir.");
    }
    directory = join(configHome(env), "stemma", "restricted", projectId);
  } else {
    // As every path given to a command, a relative one is resolved against the project (CONTRACT-002 A).
    directory = resolve(root, chosen === "option" ? named! : env.STEMMA_RESTRICTED_DIR!);
  }
  if (insideProjectTree(root, directory)) {
    throw new RefusedStore("The restricted store cannot be inside the project, or inside the git repository that holds it, where its values could be committed. Choose a directory outside them with --restricted-dir.");
  }
  return { directory, chosen };
}

const ENTRY = /^(loc-[0-9a-z]{8,40})\.json$/;
const ENTRY_BYTES = 4 * 1024 * 1024;

export interface StoreFiles {
  present: boolean;
  files: { id: string; text?: string }[];
}

const textOf = (path: string): string | undefined => {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size <= ENTRY_BYTES ? new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)) : undefined;
  } catch {
    return undefined;
  }
};

/** The entry files of a store. A name that is not an entry's is left alone. */
export function readStoreFiles(directory: string): StoreFiles {
  try {
    if (!statSync(directory).isDirectory()) return { present: false, files: [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { present: false, files: [] };
    return { present: true, files: [{ id: "the store itself" }] };
  }
  try {
    return {
      present: true,
      files: readdirSync(directory).sort().flatMap((name) => {
        const id = ENTRY.exec(name)?.[1];
        if (!id) return [];
        const text = textOf(join(directory, name));
        return [{ id, ...(text === undefined ? {} : { text }) }];
      }),
    };
  } catch {
    return { present: true, files: [{ id: "the store itself" }] };
  }
}

/** Another command holds the entry. The message is the file to delete where none is running. */
export class StoreBusy extends Error {}

const UNWRITABLE = "The restricted store could not be written. Check that its directory can be written, or choose another with --restricted-dir.";

/**
 * Runs `work` while holding the lock of one entry, so that of two commands that
 * read it and write it again neither drops a value the other stored. The lock
 * lies in the store, which several copies of a project can share.
 */
export function withEntryLock<T>(directory: string, id: string, work: () => T): T {
  if (!ENTRY.test(`${id}.json`)) throw new RefusedStore("That is not a location record's ID.");
  const path = join(directory, `${id}.lock`);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    createLock(path);
  } catch (error) {
    if (error instanceof ProjectBusy) throw new StoreBusy(error.guard ?? path);
    throw new RefusedStore(UNWRITABLE);
  }
  try {
    return work();
  } finally {
    releaseLock(path);
  }
}

/** Writes one entry whole, readable by this user only where the system keeps such modes. */
export function writeStoreEntry(directory: string, id: string, text: string): void {
  if (!ENTRY.test(`${id}.json`)) throw new RefusedStore("That is not a location record's ID.");
  const target = join(directory, `${id}.json`);
  const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(target, { throwIfNoEntry: false })?.isFile() === false) throw new RefusedStore("The store holds something that is not a plain file under this location's name.");
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    renameSync(temporary, target);
  } catch (error) {
    if (error instanceof RefusedStore) throw error;
    throw new RefusedStore(UNWRITABLE);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export interface ListedFiles {
  /** Paths relative to the project. */
  paths: string[];
  /** Whether git said what it holds; otherwise every file of the project but Stemma's working files is listed. */
  by_git: boolean;
}

/** Every plain file below a directory, links not followed. */
export function walkFiles(directory: string, skip: ReadonlySet<string> = new Set([".git"])): { files: string[]; links: string[]; unlisted: string[] } {
  const out = { files: [] as string[], links: [] as string[], unlisted: [] as string[] };
  const visit = (at: string) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      out.unlisted.push(at);
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (skip.has(entry.name)) continue;
      const path = join(at, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) out.files.push(path);
      else out.links.push(path);
    }
  };
  visit(directory);
  return out;
}

/** What git holds of the project, with files it would take in. Git is only asked to read. */
export function projectFiles(root: string): ListedFiles {
  const listed = spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (listed.status === 0) {
    return { by_git: true, paths: [...new Set(listed.stdout.split("\0").filter((p) => p !== "" && existsSync(join(root, p))))].sort() };
  }
  const walked = walkFiles(root, new Set([".git", ".stemma", "node_modules"]));
  return { by_git: false, paths: [...walked.files, ...walked.links].map((p) => p.slice(root.length + 1)).sort() };
}
