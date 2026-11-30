// `version`, `doctor` and `init`.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { LIMITS, PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { WORD_LIMITS } from "@stemma/intake";
import { initProject } from "@stemma/workspace";
import { emit, type Options, tools, usageError, VERSION } from "../context.ts";
import { ISOLATION_FLAGS, PINNED_BUN, startedWith } from "../runtime.ts";
import type { CommandGroup } from "./command.ts";

const PUBLICATION = "The project holds the full text of its sources: anyone who can read the repository can read them, so publishing it publishes them.";

function version(options: Options): number {
  emit(options, { stemma: VERSION, bun_pinned: PINNED_BUN }, `stemma ${VERSION} (needs Bun ${PINNED_BUN})\n`);
  return 0;
}

function doctor(options: Options): number {
  const flags = Object.fromEntries(ISOLATION_FLAGS.map((f) => [f, startedWith(f, process.execArgv, process.platform)]));
  const root = options.project ? resolve(options.project) : undefined;
  const project = root ?? "";
  const versions = tools() as { stemma: string; bun: string; sqlite: string; "stemma-convert": string; "pdfjs-dist": string };
  const info = {
    ...versions,
    bun_pinned: PINNED_BUN,
    bun_path: process.execPath,
    bundle_path: Bun.main,
    working_directory: process.cwd(),
    project,
    start_flags: flags,
    platform: `${process.platform}-${process.arch}`,
    platform_status: "Development tests run on macOS, Linux and Windows build machines, with some tests skipped on Linux and more on Windows. No release has been observed in a desktop app.",
    source_limits: LIMITS,
    word_limits: WORD_LIMITS,
    pdf_manuscript_limits: PDF_MANUSCRIPT_LIMITS,
    originals_cache: project ? existsSync(join(project, ".stemma/originals")) : false,
  };
  const missing = ISOLATION_FLAGS.filter((f) => !flags[f]);
  const lines = [
    `stemma ${info.stemma}`,
    `Bun ${info.bun} (pinned ${PINNED_BUN}) at ${info.bun_path}`,
    `SQLite ${info.sqlite}`,
    `Converters: stemma-convert ${info["stemma-convert"]}, pdfjs-dist ${info["pdfjs-dist"]}. No recognition engine is built in.`,
    `Command line: ${info.bundle_path}`,
    `Working directory: ${info.working_directory}`,
    `Project: ${project || "none named"}`,
    `Platform: ${info.platform}. ${info.platform_status}`,
    `Limits on originals: ${LIMITS.input_bytes / 1048576} MiB a file, ${LIMITS.text_bytes / 1048576} MiB of text and ${LIMITS.parts} pages or sections. A command that reads a PDF keeps within ${LIMITS.pdf_memory_bytes / 1073741824} GiB of memory, and takes no PDF of more than ${LIMITS.pdf_pieces.toLocaleString("en-US")} pieces of text.`,
    `Limits on a Word manuscript: ${WORD_LIMITS.file_bytes / 1048576} MiB a file, ${WORD_LIMITS.total_bytes / 1048576} MiB expanded, ${WORD_LIMITS.entries} archive entries. No Word file saved by a real tool has been tested.`,
    `Limits on a PDF manuscript: ${PDF_MANUSCRIPT_LIMITS.file_bytes / 1048576} MiB a file, ${PDF_MANUSCRIPT_LIMITS.pages} pages, ${PDF_MANUSCRIPT_LIMITS.text_bytes / 1048576} MiB of text, ${PDF_MANUSCRIPT_LIMITS.pieces} pieces of text, ${PDF_MANUSCRIPT_LIMITS.annotations} annotations and ${PDF_MANUSCRIPT_LIMITS.milliseconds / 1000} seconds. Reading it is stopped past ${PDF_MANUSCRIPT_LIMITS.memory_bytes / 1073741824} GiB of memory. No PDF saved by a real tool has been tested.`,
    missing.length === 0
      ? "Start flags: no run-time downloads, and no .env or bunfig.toml is loaded."
      : `WARNING: started without ${missing.join(" ")}. A .env or bunfig.toml in the working directory could run code or change settings.`,
  ];
  emit(options, info, `${lines.join("\n")}\n`);
  return 0;
}

function init(options: Options): number {
  // No default: the documented invocation's working directory is the plugin root.
  if (!options.project) throw usageError("init needs --project <dir>.");
  const root = resolve(options.project);
  const made = initProject(root);
  emit(options, { project: root, ...made }, `Created a Stemma project in ${root}\n${made.written.map((f) => `  wrote ${f}`).join("\n")}\n${PUBLICATION}\n`);
  return 0;
}

export const group: CommandGroup = {
  name: "project",
  options: {},
  usage: [
    "  version",
    "  doctor",
    "  init --project <dir>",
  ],
  commands: {
    version: { options: [], args: 0, run: version },
    doctor: { options: [], args: 0, run: doctor },
    init: { options: [], args: 0, run: init },
  },
};
