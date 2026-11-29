// The `build` commands.
import { buildChapters } from "../chapter-build.ts";
import { buildReportCommand } from "../publish.ts";
import { type CommandGroup, FLAG } from "./command.ts";

export const group: CommandGroup = {
  name: "build",
  options: { check: FLAG, pdf: FLAG },
  usage: [
    "  build draft",
    "  build camera-ready",
    "  build report [<dir>] [--check] [--pdf]",
  ],
  commands: {
    "build draft": { options: [], args: 0, writes: true, run: (options) => buildChapters(options, "draft") },
    "build camera-ready": { options: [], args: 0, writes: true, run: (options) => buildChapters(options, "camera-ready") },
    // --check only compares, so it can run on a copy that is only read.
    "build report": { options: ["check", "pdf"], args: 1, writes: (options) => !options.check, run: (options, rest) => buildReportCommand(options, rest[0]) },
  },
  notYet: ["build reviewer"],
};
