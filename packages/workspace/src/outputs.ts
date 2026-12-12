// Where generated files may be written (CONTRACT-005 C): never where git would
// take them in, and never among the files the project is made of.
import { segmentHash } from "@stemma/records";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class RefusedOutput extends Error {}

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

const within = (base: string, path: string): boolean => {
  const rel = relative(base, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
};

/** Directories whose files are the project itself. */
const PROJECT_CONTENT = ["records", "sources", "manuscript", "research"];

/** A generated file or directory must not occupy a path reserved for a segment. */
export function isCatalogOutputPath(project: string, target: string): boolean {
  const [directory, entry] = relative(project.toLowerCase(), target.toLowerCase()).split(sep);
  return directory === "catalog" && entry !== undefined && segmentHash(`catalog/${entry}`) !== undefined;
}

/**
 * Throws unless every named file may be generated in `directory`. In a git work
 * tree, git must ignore each file, which it never does for a tracked one. With no
 * repository, a directory inside the project must be under `build/`, which is
 * what `init` makes git ignore.
 */
export function checkOutputDirectory(root: string, directory: string, names: string[]): void {
  const refuse = (why: string): never => {
    throw new RefusedOutput(why);
  };
  const project = realpathSync(root);
  if (existsSync(directory) && !statSync(directory).isDirectory()) refuse("It is not a directory.");
  const target = realOf(directory);
  if (within(target, project)) refuse("It holds the project itself.");
  if (isCatalogOutputPath(project, target) || names.some((name) => isCatalogOutputPath(project, join(target, name)))
    || PROJECT_CONTENT.some((name) => within(join(project, name), target))) refuse("It is among the files the project is made of.");
  let existing = target;
  while (!existsSync(existing)) existing = dirname(existing);
  const git = (args: string[]) => spawnSync("git", ["-C", existing, ...args], { encoding: "utf8" });
  const tree = git(["rev-parse", "--is-inside-work-tree"]);
  let repository: string | undefined;
  for (let at = existing; repository === undefined && dirname(at) !== at; at = dirname(at)) if (existsSync(join(at, ".git"))) repository = at;
  if (repository !== undefined) {
    if (tree.status !== 0) refuse("It is in a git repository, and git cannot say whether it would take these files in.");
    if (tree.stdout.trim() !== "true") refuse("It is inside git's own directory.");
    for (const name of names) {
      if (git(["check-ignore", "--quiet", "--", join(target, name)]).status !== 0) {
        refuse(`git would take ${name} in. Choose a directory git ignores, such as one under build/, or leave --out out.`);
      }
    }
  } else if (within(project, target) && !within(join(project, "build"), target)) {
    refuse("The project is not in a git repository, so inside it only build/ is used for generated files.");
  }
}

/**
 * Where a write to `path` would land: every symbolic link in it followed, one
 * that leads to nothing and the last part included. `realOf` follows only what
 * exists. Undefined where the links go round.
 */
function leadsTo(path: string, links = 0): string | undefined {
  const full = resolve(path);
  if (dirname(full) === full) return full;
  const parent = leadsTo(dirname(full), links);
  if (parent === undefined) return undefined;
  const here = join(parent, basename(full));
  if (lstatSync(here, { throwIfNoEntry: false })?.isSymbolicLink() !== true) return here;
  return links >= 40 ? undefined : leadsTo(resolve(parent, readlinkSync(here)), links + 1);
}

const refuse = (why: string): never => {
  throw new RefusedOutput(why);
};

/** Throws unless one new file the author names may be written at `path`. */
export function checkNewFile(root: string, path: string): void {
  let landing: string | undefined;
  try {
    landing = leadsTo(path);
  } catch {
    // A part of the path is a file, or cannot be looked at.
  }
  if (landing === undefined) refuse("It cannot be written there.");
  // Compared without case, as the file system may be. Where it would land is looked at first, so
  // that a link into the project's files is called that, not a file already there.
  const project = realpathSync(root).toLowerCase();
  const target = landing!.toLowerCase();
  if (isCatalogOutputPath(project, target) || [...PROJECT_CONTENT, ".git", ".stemma"].some((name) => within(join(project, name), target))
    || ["stemma.json", "rules.md"].some((name) => target === join(project, name))) {
    refuse("It is, or leads through a symbolic link, among the files the project is made of or Stemma works with.");
  }
  if (lstatSync(path, { throwIfNoEntry: false }) !== undefined) refuse("A file of that name is already there, and it is never overwritten.");
}

/**
 * Writes one new file the author names, such as an exported library. It never
 * overwrites, so an original cannot be lost to it, and it writes nothing among
 * the files the project is made of.
 */
export function writeNewFile(root: string, path: string, text: string): void {
  checkNewFile(root, path);
  try {
    mkdirSync(dirname(resolve(path)), { recursive: true });
    writeFileSync(path, text, { flag: "wx" });
  } catch {
    refuse("It cannot be written there.");
  }
}

/**
 * Writes generated files, each through a temporary file, which replaces a link
 * rather than following it. A file's content is its bytes in pieces, written one
 * after another.
 */
export function writeOutputFiles(directory: string, files: { name: string; content: Uint8Array[] }[]): void {
  mkdirSync(directory, { recursive: true });
  for (const { name, content } of files) {
    const full = join(directory, name);
    const temporary = `${full}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      const handle = openSync(temporary, "wx");
      try {
        for (const piece of content) writeFileSync(handle, piece);
      } finally {
        closeSync(handle);
      }
      renameSync(temporary, full);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

/** A plain file in a generated directory, or undefined. */
export function readOutputFile(directory: string, name: string): Uint8Array | undefined {
  try {
    const path = join(directory, name);
    return lstatSync(path).isFile() ? new Uint8Array(readFileSync(path)) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether anything, a link or a directory included, has this name. */
export const outputExists = (directory: string, name: string): boolean => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== undefined;

export const removeOutputFile = (directory: string, name: string): void => rmSync(join(directory, name), { force: true });
