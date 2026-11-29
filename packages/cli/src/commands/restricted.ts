// The `restricted` commands and `scan release` (CONTRACT-002 B12).
import { restrictedGet, restrictedMark, restrictedSet } from "../restricted.ts";
import { scanReleaseCommand } from "../scan.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "restricted",
  options: { actor: STRING, input: STRING, reason: STRING, class: STRING, release: STRING },
  usage: [
    "  restricted set <location id> --input <file outside the project|->",
    "  restricted get <location id>",
    "  restricted mark <location id> --class public|restricted --release exact|area|withhold [--reason <text>] --actor <kind>:<name>",
    "  scan release [<path>...]",
  ],
  commands: {
    // The store lies outside the project, so only `mark` writes the project. Both lock the entry they rewrite.
    "restricted set": { options: ["input"], args: 1, run: (options, rest) => restrictedSet(options, rest[0]) },
    "restricted get": { options: [], args: 1, run: (options, rest) => restrictedGet(options, rest[0]) },
    "restricted mark": { options: ["actor", "reason", "class", "release"], args: 1, writes: true, run: (options, rest) => restrictedMark(options, rest[0]) },
    "scan release": { options: [], run: (options, rest) => scanReleaseCommand(options, rest) },
  },
};
