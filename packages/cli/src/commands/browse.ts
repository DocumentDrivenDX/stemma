// `browse`.
import { browse } from "../browse.ts";
import { type CommandGroup, FLAG, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "browse",
  options: { "no-open": FLAG, "idle-minutes": STRING, originals: LIST },
  usage: [
    "  browse [--no-open] [--idle-minutes <n>] [--originals <path>]...",
    "             serves the explorer to a browser on this computer until stopped;",
    "             originals are shown from .stemma/originals/, named places, and places saved with `originals add`",
  ],
  commands: {
    browse: { options: ["no-open", "idle-minutes", "originals"], args: 0, run: (options) => browse(options) },
  },
};
