import { assertWriteLock, migrationWasApplied, planMigration, writeInterrupted, writeMigration } from "@stemma/workspace";
import { CommandError, emit, type Options, requireProject, usageError } from "../context.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

function migrate(options: Options): number {
  if (Boolean(options.list) === Boolean(options.apply)) throw usageError("migrate takes one of --list or --apply <digest>.");
  if (options.apply !== undefined && !/^[0-9a-f]{64}$/.test(options.apply)) throw usageError("migrate --apply takes the SHA-256 digest printed by --list.");
  const root = requireProject(options);
  if (options.list && writeInterrupted(root)) {
    throw new CommandError(3, "busy", "An earlier write was interrupted. Rerun the write to recover it before listing a migration.");
  }
  if (options.apply && migrationWasApplied(root, options.apply)) {
    emit(options, { digest: options.apply, written: [] }, "That migration has already been applied. Nothing was written.\n");
    return 0;
  }
  const plan = planMigration(root);
  const add = plan.changes.filter((file) => !file.before).map((file) => file.path);
  const replace = plan.changes.filter((file) => file.before).map((file) => file.path);
  const remove = plan.remove.map((file) => file.path);
  const result = { digest: plan.digest, add, replace, remove, left: plan.left, ended: [] };
  if (options.list) {
    emit(options, result, [
      ...add.map((path) => `Add ${path}`), ...replace.map((path) => `Replace ${path}`), ...remove.map((path) => `Remove ${path}`),
      ...plan.left.map(({ path, reason }) => `Leave ${path}. ${reason}`),
      "No review mark, support record, confirmation, or annotation ends.",
      `Digest: ${plan.digest}`, "",
    ].join("\n"));
    return 0;
  }
  assertWriteLock(root, "migrate");
  if (options.apply !== plan.digest) throw new CommandError(5, "stale_input", "The project changed since migrate --list. List it again. Nothing was written.");
  if (plan.changes.length === 0) {
    emit(options, { ...result, written: [] }, "There are no eligible files to migrate. Nothing was written.\n");
    return 0;
  }
  writeMigration(root, { ...plan, origin: plan.origin! });
  emit(options, { ...result, written: [...add, ...replace], removed: remove }, `Migrated ${add.length} new, ${replace.length} changed and ${remove.length} replaced legacy files. Commit the project changes together.\n`);
  return 0;
}

export const group: CommandGroup = {
  name: "migrate",
  options: { list: FLAG, apply: STRING },
  usage: ["  migrate --list | --apply <digest>               list or apply the catalog migration"],
  commands: { migrate: { options: ["list", "apply"], writes: (options) => options.apply !== undefined, run: migrate } },
};
