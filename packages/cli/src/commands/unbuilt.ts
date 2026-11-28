// Commands CONTRACT-002 B names that this version has nothing of yet. Whoever
// builds one takes its line out and gives the command a file of its own.
import type { CommandGroup } from "./command.ts";

export const group: CommandGroup = {
  name: "unbuilt",
  options: {},
  usage: [],
  commands: {},
  notYet: [
    "migrate",
    "key",
    "rounds",
    "support",
    "import",
    "export",
    "index",
    "setup",
    "log",
    "activity",
    "plan",
    "voice",
    "audit",
    "checkpoint",
    "authorship",
    "restricted",
    "disclosure",
    "scan",
    "map",
  ],
};
