// `spot-check`.
import { spotCheckCommand } from "../spot-check.ts";
import { type CommandGroup, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "spot-check",
  options: { out: STRING, originals: LIST, note: STRING },
  usage: [
    "  spot-check <citation or passage id>... [--out <file>] [--originals <path>]... [--note <text>]",
    "             build an author working PDF showing original source pages with deterministic highlights or scan estimates",
  ],
  commands: {
    "spot-check": { options: ["out", "originals", "note"], run: (options, rest) => spotCheckCommand(options, rest) },
  },
};
