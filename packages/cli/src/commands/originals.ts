// `originals add`, `originals remove`, and `originals list`.
import { originalsAdd, originalsList, originalsRemove } from "../originals.ts";
import type { CommandGroup } from "./command.ts";

export const group: CommandGroup = {
  name: "originals",
  options: {},
  usage: [
    "  originals add <path>...",
    "             save folders or files on this computer where browse and the MCP explorer look for originals",
    "  originals remove <path>...",
    "             remove saved originals places for this project on this computer",
    "  originals list",
    "             list saved originals places for this project on this computer",
  ],
  commands: {
    "originals add": { options: [], run: (options, rest) => originalsAdd(options, rest) },
    "originals remove": { options: [], run: (options, rest) => originalsRemove(options, rest) },
    "originals list": { options: [], args: 0, run: (options) => originalsList(options) },
  },
};
