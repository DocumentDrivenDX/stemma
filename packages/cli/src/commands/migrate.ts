// `migrate` (CONTRACT-002 B): port the checked-out tree from one JSON file per record onto the catalog.
// A topic whose main has already migrated is merged in the old layout first. This command does not
// replay that topic onto the migrated tree, which would open a false clash for records only main changed.
import { spawnSync } from "node:child_process";
import { planStorageMigration } from "@stemma/records";
import { headCommit, readProject, writeStaged } from "@stemma/workspace";
import { CommandError, emit, type Options, requireProject, usageError } from "../context.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

function plan(root: string) {
  const content = readProject(root);
  const expectation = content.catalogExpectation;
  const expected = expectation ? ("unverifiable" in expectation ? "unverifiable" as const : expectation.paths) : undefined;
  const commit = headCommit(root);
  return planStorageMigration({
    records: content.records, sources: content.sources, catalog: content.catalog ?? [],
    ...(expected !== undefined ? { expected } : {}),
    ...(commit ? { commit } : {}),
  });
}

function dirtyWarning(root: string): string | undefined {
  const git = spawnSync("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8" });
  if (git.status !== 0) return undefined;
  return git.stdout.trim() === "" ? undefined : "The work tree has uncommitted changes. Commit first if you want git revert to be the way back.";
}

function migrate(options: Options): number {
  if (options.list === true && options.apply !== undefined) throw usageError("migrate takes --list or --apply, not both.");
  if (options.list !== true && options.apply === undefined) throw usageError("migrate needs --list, or --apply <digest>.");
  if (options.apply !== undefined) {
    throw new CommandError(2, "not_built", "migrate --apply is not built. Nothing was written.");
  }
  const root = requireProject(options);
  const made = plan(root);
  if (made.error) throw new CommandError(5, "invalid_input", `${made.error} Nothing was written.`);
  const warning = dirtyWarning(root);
  if (options.list) {
    const lines = [
      made.write.length + made.replace.length + made.remove.length === 0
        ? "Already in the catalog layout. Nothing to change."
        : "Move this project onto the catalog. Records and part digests stay. Comparison runs are not rewritten.",
      ...made.write.map((file) => `Add ${file.path}`),
      ...made.replace.map((file) => `Replace ${file.path}`),
      ...made.remove.map((path) => `Remove ${path}`),
      ...made.left.map((file) => `Leave ${file.path}: ${file.reason}`),
      "No review mark, support record, confirmation, or annotation ends.",
      ...(warning ? [warning] : []),
      `Digest: ${made.digest}`,
    ];
    emit(options, { digest: made.digest, add: made.write.map((file) => file.path), replace: made.replace.map((file) => file.path), remove: made.remove, left: made.left, ended: [], ...(warning ? { warning } : {}) }, `${lines.join("\n")}\n`);
    return 0;
  }
  return 0;
}

export const group: CommandGroup = {
  name: "migrate",
  options: { list: FLAG, apply: STRING },
  usage: [
    "  migrate --list                                  what the port would change, and its digest",
    "  migrate --apply <digest>                        not built; writes nothing",
  ],
  commands: {
    migrate: { options: ["list", "apply"], writes: true, run: (options) => migrate(options) },
  },
};
