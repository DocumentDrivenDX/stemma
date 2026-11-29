// The `build` commands.
import { buildChapters } from "../chapter-build.ts";
import type { Options } from "../context.ts";
import { buildReportCommand } from "../publish.ts";
import { buildReviewer } from "../reviewer.ts";
import { type Command, type CommandGroup, FLAG, STRING } from "./command.ts";

/** A build of the chapter files. A converter is a program, so only the command names one. */
const chapters = (mode: "draft" | "camera-ready"): Command => ({
  options: ["tiff-converter", "eps-converter"], args: 0, writes: true, run: (options: Options) => buildChapters(options, mode),
});

export const group: CommandGroup = {
  name: "build",
  options: { check: FLAG, pdf: FLAG, "tiff-converter": STRING, "eps-converter": STRING },
  usage: [
    "  build draft [--tiff-converter <program>] [--eps-converter <program>]",
    "  build camera-ready [--tiff-converter <program>] [--eps-converter <program>]",
    "  build reviewer",
    "             a package for a reviewer: PDF, offline explorer, redacted report and disclosure; no source text",
    "  build report [<dir>] [--check] [--pdf]",
  ],
  commands: {
    "build draft": chapters("draft"),
    "build camera-ready": chapters("camera-ready"),
    // --check only compares, so it can run on a copy that is only read.
    "build report": { options: ["check", "pdf"], args: 1, writes: (options) => !options.check, run: (options, rest) => buildReportCommand(options, rest[0]) },
    "build reviewer": { options: [], args: 0, writes: true, run: (options: Options) => buildReviewer(options) },
  },
};
