// `catalog discard-pending` (CONTRACT-002 B). Compaction and merge repair are named and not built.
// Discarding removes one pending-save entry. It does not delete a segment or change Git.
import { discardPendingSave } from "@stemma/workspace";
import { CommandError, emit, type Options, requireProject, usageError } from "../context.ts";
import { type CommandGroup } from "./command.ts";

function discardPending(options: Options, id: string | undefined): number {
  if (!id) throw usageError("catalog discard-pending needs the save ID.");
  const root = requireProject(options);
  const cleared = discardPendingSave(root, id);
  if (!cleared) throw new CommandError(5, "invalid_input", "No pending save on this worktree has that ID. Nothing was changed.");
  const lines = [
    "Discarded the pending catalog save.",
    ...cleared.unexplained.map((path) => `${path} is still in the work tree, and it is not in Git or another pending save. Commit the intended save, or move the uncommitted segment aside.`),
  ];
  emit(options, { discarded: id, unexplained: cleared.unexplained }, `${lines.join("\n")}\n`);
  return 0;
}

export const group: CommandGroup = {
  name: "catalog",
  options: {},
  usage: [
    "  catalog discard-pending <save-id>              drop one pending catalog save, and leave its files",
  ],
  commands: {
    "catalog discard-pending": { options: [], args: 1, writes: true, run: (options, rest) => discardPending(options, rest[0]) },
  },
  notYet: ["catalog compact", "catalog repair-merge"],
};
