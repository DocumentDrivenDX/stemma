import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { LIMITS, PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { ZIP_LIMITS } from "@stemma/extract";
import { LEGACY_LIMITS, WORD_LIMITS } from "@stemma/intake";
import { FETCH_LIMITS, initProject } from "@stemma/workspace";
import { emit, type Options, tools, usageError, VERSION } from "../context.ts";
import { ISOLATION_FLAGS, PINNED_BUN, startedWith } from "../runtime.ts";
import type { CommandGroup } from "./command.ts";

const PUBLICATION = "The project holds the full text of its sources: anyone who can read the repository can read them, so publishing it publishes them.";

function version(options: Options): number {
  emit(options, { stemma: VERSION, bun_pinned: PINNED_BUN }, `stemma ${VERSION} (needs Bun ${PINNED_BUN})\n`);
  return 0;
}

function doctor(options: Options): number {
  const flags = Object.fromEntries(ISOLATION_FLAGS.map((f) => [f, startedWith(f, process.execArgv)]));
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
    fetch_limits: FETCH_LIMITS,
    archive_limits: ZIP_LIMITS,
    library_limits: {
      file_bytes: LEGACY_LIMITS.fileBytes, entries: LEGACY_LIMITS.entries, depth: LEGACY_LIMITS.depth,
      field_bytes: LEGACY_LIMITS.fieldBytes, expanded_utf16_units: LEGACY_LIMITS.expandedUnits, faults: LEGACY_LIMITS.faults,
    },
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
    `Limits on a fetch: ${FETCH_LIMITS.bytes / 1048576} MiB, ${FETCH_LIMITS.milliseconds / 1000} seconds and ${FETCH_LIMITS.redirects} redirects.`,
    `Limits on an archive that a converter opens: ${ZIP_LIMITS.entries.toLocaleString("en-US")} entries, ${ZIP_LIMITS.entry_bytes / 1048576} MiB an entry and ${ZIP_LIMITS.total_bytes / 1048576} MiB expanded.`,
    `Limits on a reference library file: ${LEGACY_LIMITS.fileBytes / 1048576} MiB a file, ${LEGACY_LIMITS.entries.toLocaleString("en-US")} entries, ${LEGACY_LIMITS.depth} levels of nesting, ${LEGACY_LIMITS.fieldBytes / 1048576} MiB a field, ${LEGACY_LIMITS.expandedUnits.toLocaleString("en-US")} UTF-16 code units of expanded text and ${LEGACY_LIMITS.faults} faults.`,
    missing.length === 0
      ? "Start flags: no run-time downloads, and no .env or bunfig.toml is loaded."
      : `WARNING: started without ${missing.join(" ")}. A .env or bunfig.toml in the working directory could run code or change settings.`,
  ];
  emit(options, info, `${lines.join("\n")}\n`);
  return 0;
}

function init(options: Options): number {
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
