// The stemma command line (CONTRACT-002). Findings never stop a command: exit 1
// only says that something is open. Each command group is a file in commands/.
import { parseArgs } from "node:util";
import "./collector.ts";
import { ActorNeeded, DuplicateOriginal, InvalidInput } from "@stemma/core";
import { Unconvertible } from "@stemma/extract";
import { canonical } from "@stemma/records";
import { AlreadyInitialized, CatalogSaveRefused, MigrationInterrupted, MigrationRefused, MigrationStorageError, ProjectBusy, StaleInput, UnsafePath, UnsupportedFile } from "@stemma/workspace";
import { group as annotate } from "./commands/annotate.ts";
import { group as audit } from "./commands/audit.ts";
import { group as browse } from "./commands/browse.ts";
import { group as build } from "./commands/build.ts";
import { group as catalog } from "./commands/catalog.ts";
import { group as check } from "./commands/check.ts";
import { group as cite } from "./commands/cite.ts";
import { type Command, type CommandGroup, FLAG, STRING } from "./commands/command.ts";
import { group as excerpt } from "./commands/excerpt.ts";
import { group as files } from "./commands/files.ts";
import { group as graph } from "./commands/graph.ts";
import { group as ingest } from "./commands/ingest.ts";
import { group as key } from "./commands/key.ts";
import { group as ledger } from "./commands/ledger.ts";
import { group as library } from "./commands/library.ts";
import { group as map } from "./commands/map.ts";
import { group as migrate } from "./commands/migrate.ts";
import { group as mcp } from "./commands/mcp.ts";
import { group as originals } from "./commands/originals.ts";
import { group as passage } from "./commands/passage.ts";
import { group as plan } from "./commands/plan.ts";
import { group as project } from "./commands/project.ts";
import { group as record } from "./commands/record.ts";
import { group as report } from "./commands/report.ts";
import { group as research } from "./commands/research.ts";
import { group as resolve } from "./commands/resolve.ts";
import { group as restricted } from "./commands/restricted.ts";
import { group as retire } from "./commands/retire.ts";
import { group as setup } from "./commands/setup.ts";
import { group as rounds } from "./commands/rounds.ts";
import { group as ruling } from "./commands/ruling.ts";
import { group as review } from "./commands/review.ts";
import { group as reviewed } from "./commands/reviewed.ts";
import { group as specialist } from "./commands/specialist.ts";
import { group as source } from "./commands/source.ts";
import { group as spotCheck } from "./commands/spot-check.ts";
import { group as status } from "./commands/status.ts";
import { group as suggestion } from "./commands/suggestion.ts";
import { group as support } from "./commands/support.ts";
import { group as takeover } from "./commands/takeover.ts";
import { group as unbuilt } from "./commands/unbuilt.ts";
import { group as voice } from "./commands/voice.ts";
import { CommandError, type Options, underWriteLock, usageError, VERSION, withAutoConvertScope } from "./context.ts";
import { runtimeProblem } from "./runtime.ts";

/** Every command group, in the order --help lists them. */
export const GROUPS: CommandGroup[] = [
  project,
  setup,
  ruling,
  voice,
  plan,
  ingest,
  source,
  review,
  specialist,
  passage,
  cite,
  build,
  spotCheck,
  takeover,
  suggestion,
  rounds,
  library,
  record,
  migrate,
  catalog,
  status,
  ledger,
  report,
  key,
  resolve,
  files,
  check,
  excerpt,
  retire,
  reviewed,
  annotate,
  support,
  audit,
  research,
  graph,
  restricted,
  map,
  browse,
  originals,
  mcp,
  unbuilt,
];

const USAGE = `stemma ${VERSION}
The plugin runs this through its launcher: sh scripts/stemma.sh <data directory> <command> [options]

${GROUPS.flatMap((group) => group.usage).join("\n")}

Options: --project <dir> (default: nearest ancestor holding stemma.json), --format text|json,
--restricted-dir <dir> (the restricted store; outside the project)
Only ingest --fetch, ingest --refresh-lookups, source locate --fetch and resolve use the network, and build draft, build camera-ready or build report --pdf once, to fetch the pinned Typst.
Exit codes: 0 done, nothing open; 1 done, findings open; 2 usage or not implemented;
3 project unreadable; 4 wrong runtime; 5 request not valid; 70 internal error.
`;

const OPTIONS: NonNullable<CommandGroup["options"]> = Object.assign({ project: STRING, format: STRING, "restricted-dir": STRING, help: FLAG },...GROUPS.map((group) => group.options));

const COMMANDS: Record<string, Command> = Object.assign({}, ...GROUPS.map((group) => group.commands));

const notYet = GROUPS.flatMap((group) => group.notYet ?? []);
const NOT_YET = new Set(notYet.filter((name) => !name.includes(" ")));
const NOT_YET_SUB = new Set(notYet.filter((name) => name.includes(" ")));

/** The first words of two-word commands. */
const TWO_WORDS = new Set([...Object.keys(COMMANDS), ...NOT_YET_SUB].filter((name) => name.includes(" ")).map((name) => name.split(" ")[0]!));

/** Write-lock commands that never trigger automatic storage conversion. */
export const NO_AUTO_CONVERT = new Set([
  "migrate",
  "catalog discard-pending",
  "fmt",
  "build draft",
  "build camera-ready",
  "build report",
  "build reviewer",
  "ledger sheet",
]);

export async function main(argv: string[]): Promise<number> {
  let migration = false;
  let wrote = false;
  let json = argv.includes("--format=json") || argv[argv.indexOf("--format") + 1] === "json";
  try {
    const wrong = runtimeProblem(Bun.version, process.execArgv);
    if (wrong) throw new CommandError(4, "wrong_runtime", wrong);
    let parsed;
    try {
      parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: OPTIONS as Record<string, { type: "string" | "boolean"; multiple?: boolean }> });
    } catch (error) {
      throw usageError(error instanceof Error ? error.message : "Bad arguments.");
    }
    const { format = "text", help, ...values } = parsed.values;
    if (format !== "text" && format !== "json") throw usageError("--format is text or json.");
    json = format === "json";
    if (help) {
      process.stdout.write(USAGE);
      return 0;
    }
    const [first, ...others] = parsed.positionals;
    if (!first) throw usageError("No command given.");
    const two = TWO_WORDS.has(first);
    const name = two ? `${first} ${others[0] ?? ""}`.trim() : first;
    const rest = two ? others.slice(1) : others;
    if (NOT_YET.has(first) || NOT_YET_SUB.has(name)) {
      throw new CommandError(2, "not_implemented", `\`${NOT_YET.has(first) ? first : name}\` is not implemented in this version. Nothing was done.`);
    }
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) throw usageError(`Unknown command: ${name}`);
    // An option a command does not take is a mistake, not something to drop silently.
    const taken: string[] = ["project", "restricted-dir", ...command.options];
    const extra = Object.keys(values).find((option) => !taken.includes(option));
    if (extra) throw usageError(`--${extra} is not an option of this command.`);
    if (command.args !== undefined && rest.length > command.args) throw usageError(`Too many arguments for ${name}.`);
    const options = { ...values, format } as Options;
    const run = () => command.run(options, rest);
    const writes = typeof command.writes === "function" ? command.writes(options) : command.writes === true;
    wrote = writes || command.writes === "after_input" || (name === "passage capture" && options.save === true);
    migration = name === "migrate" && writes;
    const allowAutoConvert = !NO_AUTO_CONVERT.has(name);
    return await withAutoConvertScope(allowAutoConvert, () => (writes ? underWriteLock(options, run) : run()));
  } catch (error) {
    const code = error instanceof MigrationStorageError ? error.code : (error as NodeJS.ErrnoException | undefined)?.code;
    const storageProblem = code === "ENOSPC" || code === "EDQUOT" ? "There is no space left to write the migration. Free some space"
      : code === "EROFS" || code === "EACCES" || code === "EPERM" ? "The migration could not write to the project folder. Make the folder writable"
      : undefined;
    const writeStorageProblem = code === "ENOSPC" || code === "EDQUOT" ? "There is no space left to write to the project folder. Free some space"
      : code === "EROFS" || code === "EACCES" || code === "EPERM" ? "The project folder is not writable, so nothing was changed or converted. Make the folder writable"
      : undefined;
    const known = error instanceof CommandError ? error
      : (migration || error instanceof MigrationStorageError) && storageProblem ? new CommandError(5, "migration_storage", `${storageProblem} and run the same command again. No records or source text were lost.`)
      : wrote && writeStorageProblem ? new CommandError(5, "migration_storage", `${writeStorageProblem} and run the same command again. No records or source text were lost.`)
      : error instanceof InvalidInput ? new CommandError(5, "invalid_input", `${error.message} Nothing was written.`)
      : error instanceof UnsupportedFile ? new CommandError(5, "unsupported_file", error.message)
      : error instanceof Unconvertible ? new CommandError(5, "invalid_input", `${error.message} Nothing was written.`)
      : error instanceof DuplicateOriginal ? new CommandError(5, "already_held", `A source file already holds this original: ${error.holders.map((h) => `source ${h.source} (${h.text})`).join(", ")}. Nothing was written and nothing was merged. To add another conversion or attach it to another source, name that source with --source.`, error.holders.map((h) => h.source))
      : error instanceof ProjectBusy ? new CommandError(3, "busy", "Another Stemma command is writing in this project. Wait for it to finish. If none is running, delete .stemma/write.lock.")
      : error instanceof MigrationRefused ? new CommandError(5, "migration_refused", error.message)
      : error instanceof MigrationInterrupted ? new CommandError(5, "stale_input", `Migration recovery stopped because ${error.message} changed. Inspect the working tree and restore the pre-migration files from Git if needed.`, [error.message])
      : error instanceof StaleInput ? new CommandError(5, "stale_input", "A file changed while the command ran, so nothing was written. Run it again.", [error.message])
      : error instanceof ActorNeeded ? usageError("The input has no `created` stamp, so say who is adding it with --actor.")
      : error instanceof CatalogSaveRefused ? new CommandError(5, "catalog_problem", `The catalog could not be saved. ${error.message} Run \`check\` for catalog findings. Nothing was written.`)
      : error instanceof UnsafePath ? new CommandError(5, "unsafe_path", "That path leaves the project, is not a plain file, or would overwrite something. Nothing was written there.", [error.message])
      : error instanceof AlreadyInitialized ? new CommandError(5, "already_initialized", "This directory already holds stemma.json; init changed nothing.")
      : new CommandError(70, "internal_error", `Internal error; no result may be read as a pass. ${error instanceof Error ? error.message : ""}`);
    if (json) process.stdout.write(canonical({ error: { code: known.code, message: known.message, paths: known.paths } }));
    else process.stderr.write(`${known.message}\n`);
    return known.exit;
  }
}

/**
 * A reader that stops early, as `| head` does, closes the pipe. What is left to
 * print then has nowhere to go, which is no error: it is dropped without a word.
 * The command still runs to its end, so that stopping the output never stops its
 * work halfway, and it exits with the code it would have had.
 */
function dropClosedPipe(stream: NodeJS.WriteStream): void {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
}

if (import.meta.main) {
  dropClosedPipe(process.stdout);
  dropClosedPipe(process.stderr);
  process.exitCode = await main(process.argv.slice(2));
}
