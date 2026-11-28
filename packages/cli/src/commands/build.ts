// The `build` commands.
import { buildReportCommand } from "../publish.ts";
import { type CommandGroup, FLAG } from "./command.ts";

export const group: CommandGroup = {
  name: "build",
  options: { check: FLAG, pdf: FLAG },
  usage: [
    "  build report [<dir>] [--check] [--pdf]",
  ],
  commands: {
    // --check only compares, so it can run on a copy that is only read.
    "build report": { options: ["check", "pdf"], args: 1, writes: (options) => !options.check, run: (options, rest) => buildReportCommand(options, rest[0]) },
  },
  notYet: ["build draft", "build camera-ready", "build reviewer"],
};
