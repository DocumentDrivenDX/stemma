// What every command shares: options, errors, output, and the tool versions.
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Actor, InvalidInput, renderFindings, type Result, validateFiles } from "@stemma/core";
import { CONVERTER_VERSION, PDFJS_VERSION } from "@stemma/extract";
import { canonical, type Corpus, loadCorpus } from "@stemma/records";
import { autoConvertProject, findProject, findProjectsBelow, hasWriteLock, holdWriteLock, readProject, withWriteLock, writeInterrupted } from "@stemma/workspace";
import manifest from "../../../.claude-plugin/plugin.json";

export const VERSION: string = manifest.version;
export const USER_AGENT = `stemma/${VERSION}`;

export class CommandError extends Error {
  constructor(readonly exit: 2 | 3 | 4 | 5 | 70, readonly code: string, message: string, readonly paths: string[] = []) {
    super(message);
  }
}

export interface Options {
  project?: string; format: "text" | "json"; input?: string; keep?: string; "after-revert"?: string[]; actor?: string; changed?: boolean; all?: boolean;
  source?: string; origin?: string; "acquired-at"?: string; "source-version"?: string; "held-at"?: string; description?: string;
  image?: string[]; "text-layer"?: string; transcription?: string; method?: string; recognition?: string; tool?: string;
  "tool-version"?: string; "page-map"?: string; "auto-pages"?: boolean; "page-numbers"?: string; identity?: string;
  "coverage-note"?: string; note?: string; name?: string; out?: string; original?: string; with?: string; against?: string;
  independent?: boolean; scope?: string; pages?: string; passage?: string; fields?: string; outcome?: string; flag?: string[];
  "original-sha256"?: string; address?: string; to?: string; via?: string; identifier?: string; chapters?: boolean; plan?: string; originals?: string[];
  fetch?: boolean; reconvert?: boolean; "refresh-lookups"?: boolean; reason?: string; "replaced-by"?: string;
  finding?: string; effect?: string; "add-identifier"?: string[]; set?: string[]; author?: string[]; lookup?: string;
  replace?: boolean; from?: string; url?: string; kind?: string; private?: string; add?: string[]; remove?: string[]; tag?: string[]; stage?: string; has?: string[];
  audience?: string; page?: boolean; chapter?: string; citation?: string; quotation?: string;
  separate?: boolean; again?: boolean; library?: string[]; batch?: string; policy?: string;
  check?: boolean; pdf?: boolean; "tiff-converter"?: string; "eps-converter"?: string; "no-open"?: boolean; "idle-minutes"?: string; opener?: string;
  limit?: string; offset?: string; depth?: string; record?: string;
  repository?: string; commit?: string; path?: string; claim?: string[];
  export?: string; file?: string; reviewer?: string;
  "restricted-dir"?: string; class?: string; release?: string; branch?: string;
  save?: boolean; search?: string; row?: string; table?: string; list?: boolean; apply?: string;
  summary?: boolean; full?: boolean; only?: string;
  action?: string; item?: string; locator?: string; prefix?: string; suffix?: string; occurrence?: string; repeats?: boolean; unlinked?: boolean;
  "from-sheet"?: string; version?: string; date?: string; "log-changes"?: boolean; decision?: string; specialist?: string;
  actionable?: boolean; sheet?: string;
}

export const sqliteVersion = (): string => {
  const database = new Database(":memory:");
  try {
    return (database.query("select sqlite_version() as v").get() as { v: string }).v;
  } finally {
    database.close();
  }
};

/** Every tool that can change a result, as reports record them. */
export const tools = (): Record<string, string> => ({
  stemma: VERSION, bun: Bun.version, sqlite: sqliteVersion(), "stemma-convert": CONVERTER_VERSION, "pdfjs-dist": PDFJS_VERSION,
});

export function emit(options: Options, json: unknown, text: string): void {
  process.stdout.write(options.format === "json" ? canonical(json) : text);
}

export function requireProject(options: Options): string {
  const root = options.project ? resolve(options.project) : findProject(process.cwd());
  if (!root) throw new CommandError(3, "no_project", "No stemma.json was found here or above. Pass --project <dir>, or run init.");
  // A directory above the project, such as a repository that keeps it in a subfolder: name what is below, and pick none.
  if (options.project && !existsSync(join(root, "stemma.json"))) {
    const below = findProjectsBelow(root);
    if (below.names.length > 0) {
      throw new CommandError(3, "no_project", `${options.project} holds no stemma.json, but ${below.names.length === 1 ? "this folder below it holds a project" : "these folders below it hold projects"}: ${below.names.join(", ")}${below.complete ? "" : " (the search stopped early, so there may be more)"}. Pass the one meant as --project; nothing was changed.`, below.names);
    }
  }
  return root;
}

/**
 * Runs a command that writes under the write lock of its project. Where there is
 * no project, nothing is locked or created, and the command itself says what is
 * wrong with the request.
 */
export async function underWriteLock(options: Options, work: () => number | Promise<number>): Promise<number> {
  const root = options.project ? resolve(options.project) : findProject(process.cwd());
  return root && existsSync(join(root, "stemma.json")) ? holdWriteLock(root, work) : work();
}

/**
 * What --input names, or standard input for "-". It is read before the write
 * lock is taken: whatever writes to a pipe may be slow, or may itself be a
 * command that needs the lock. What is decided from the project is read after.
 */
export function readInput(root: string, input: string): string {
  try {
    return readFileSync(input === "-" ? 0 : resolve(root, input), "utf8");
  } catch {
    throw new InvalidInput("The input file cannot be read.");
  }
}

let autoConvertAllowed = false;
const autoConvertAttempted = new Set<string>();

/** Scope automatic conversion to one command invocation, attempting each project at most once. */
export async function withAutoConvertScope<T>(allowed: boolean, work: () => T | Promise<T>): Promise<T> {
  const previous = autoConvertAllowed;
  autoConvertAllowed = allowed;
  autoConvertAttempted.clear();
  try {
    return await work();
  } finally {
    autoConvertAllowed = previous;
    autoConvertAttempted.clear();
  }
}

function maybeAutoConvert(root: string): void {
  const result = autoConvertProject(root);
  if (result.status === "converted") {
    const leftLine = result.left.length === 0
      ? []
      : [`Left ${result.left.length} item(s) in place: ${result.left.map(({ path, reason }) => `${path} (${reason})`).join("; ")}.`];
    process.stderr.write([
      `Converted this project to Stemma's new storage format (${result.add.length} new, ${result.replace.length} changed, ${result.remove.length} legacy file(s) replaced).`,
      ...leftLine,
      "Commit the project changes together in Git. Older Stemma versions cannot read this format, so teammates should upgrade before pulling it.",
      "To undo before committing: run `git reset --hard HEAD` and `git clean -fd` (this also discards uncommitted changes from this command; if this command also saved a record, run `stemma check` and `stemma catalog discard-pending <save-id>` to clear it). After committing: run `git revert <commit>`.",
      "",
    ].join("\n"));
  } else if (result.status === "refused" && result.notify) {
    if (result.code === "previously_undone") {
      process.stderr.write([
        "Automatic storage conversion did not run because a previous conversion was undone on this project; it remains in the old format and is still usable.",
        "When you are ready to convert again, run `stemma migrate --list` and `stemma migrate --apply <digest>`.",
        "",
      ].join("\n"));
    } else {
      process.stderr.write([
        "Automatic storage conversion did not run; this project remains in the old format and is still usable.",
        `Reason: ${result.message}`,
        "Once resolved, the next Stemma write will convert it, or run `stemma migrate --list` and `stemma migrate --apply <digest>`.",
        "",
      ].join("\n"));
    }
  }
}

export function openCorpus(root: string): Corpus {
  // A write that was interrupted is finished before anything is read (Data Design, Consistency).
  if (writeInterrupted(root)) withWriteLock(root, () => {});
  if (autoConvertAllowed && hasWriteLock(root)) {
    const key = realpathSync.native(root);
    if (!autoConvertAttempted.has(key)) {
      autoConvertAttempted.add(key);
      maybeAutoConvert(root);
    }
  }
  const corpus = loadCorpus(readProject(root));
  const { state, data } = corpus.settings;
  if (state === "version_unsupported") {
    throw new CommandError(3, "version_unsupported", "stemma.json was written by a newer Stemma. Update Stemma; nothing was changed.", ["stemma.json"]);
  }
  if (!data) {
    throw new CommandError(3, "project_unreadable", "stemma.json is missing or cannot be read as JSON, so nothing was checked.", ["stemma.json"]);
  }
  return corpus;
}

export const usageError = (message: string) => new CommandError(2, "usage", `${message}\nRun with --help to see every command.`);

export function actorOf(options: Options): Actor | undefined {
  const named = /^(person|model|software):(.+)$/.exec(options.actor ?? "");
  if (options.actor !== undefined && !named) throw usageError("--actor is person:<name>, model:<name> or software:<name>.");
  return named ? { kind: named[1] as Actor["kind"], name: named[2]! } : undefined;
}

export function requireActor(options: Options, why: string): Actor {
  const actor = actorOf(options);
  if (!actor) throw usageError(`${why}: give --actor <person|model|software>:<name>.`);
  return actor;
}

/** A file the author names for this command; read whole, within a size limit. */
export function namedFile(base: string, file: string | undefined, limit: number): Uint8Array | undefined {
  if (file === undefined) return undefined;
  const path = resolve(base, file);
  try {
    const stat = statSync(path);
    if (stat.isFile() && stat.size <= limit) return new Uint8Array(readFileSync(path));
  } catch {
    // Reported below.
  }
  throw new InvalidInput(`${file} cannot be read, is not a regular file, or is over the size limit.`);
}

/** Record results for chosen files, with the exit code they imply. */
export function reportRecords(options: Options, results: Result[], head: string, extra: object): number {
  const open = results.filter((r) => r.open);
  const body = open.length === 0 ? "No record problems found.\n" : `${open.length} record problem(s). Nothing is blocked.${renderFindings(results).join("\n")}\n`;
  emit(options, { ...extra, results }, `${head}${body}`);
  return open.length > 0 ? 1 : 0;
}

/** Validates what a command just wrote. */
export const written = (root: string, paths: string[]): Result[] => validateFiles(openCorpus(root), new Set(paths));
