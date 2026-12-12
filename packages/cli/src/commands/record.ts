// The `record` commands.
import { InvalidInput, MARK_LIMITS, prepareRecord, prepareRecords, PUBLIC_NOTICE, recordList, validateFiles } from "@stemma/core";
import { type JsonObject, KINDS, isObject, maybeRestricted, parseJson, PLACE_KINDS } from "@stemma/records";
import { randomToken, readProject, writeProjectFile, writeStaged } from "@stemma/workspace";
import { actorOf, openCorpus, type Options, readInput, reportRecords, requireProject, underWriteLock, usageError } from "../context.ts";
import { recordEdit } from "../edit.ts";
import { recordSearch, recordShow, recordTrace } from "../inspect.ts";
import { type CommandGroup, LIST, STRING } from "./command.ts";

function placeNotice(id: string, record: JsonObject): string[] {
  if (record.kind !== "place_location") return [`A place, a name and a relation carry no restriction mark: it is each location that is marked. ${PUBLIC_NOTICE}`, MARK_LIMITS];
  return maybeRestricted(record)
    ? [`${id} is restricted. Its exact position belongs outside the project: \`restricted set ${id} --input -\`.`, MARK_LIMITS]
    : [PUBLIC_NOTICE, MARK_LIMITS];
}

function recordAdd(options: Options, kind: string | undefined): Promise<number> {
  if (!kind || !Object.hasOwn(KINDS, kind)) throw usageError(`record add needs a record kind: ${Object.keys(KINDS).join(", ")}.`);
  if (!options.input) throw usageError("record add needs --input <file> or --input - for standard input.");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  const list = recordList(input);
  if (list) return underWriteLock(options, () => addList(options, root, kind, list));
  return underWriteLock(options, () => {
    const corpus = openCorpus(root);
    const supplied = parseJson(input).value;
    if (isObject(supplied) && typeof supplied.id === "string" && corpus.byId.has(supplied.id)) {
      throw new InvalidInput(`${supplied.id} already exists; record add does not overwrite.`);
    }
    const actor = actorOf(options);
    const { id, path, text } = prepareRecord({ kind, input, corpus, ...(actor ? { actor } : {}), now: new Date(), token: randomToken });
    if (corpus.catalog?.lines.some((line) => line.id === id) || readProject(root).records.some((f) => f.path === path)) throw new InvalidInput(`${path} already exists; record add does not overwrite.`);
    writeProjectFile(root, path, text);
    // Where places are recorded, it is said what will be shown (FR-81, LOC-08).
    const notice = PLACE_KINDS.has(kind) ? placeNotice(id, parseJson(text).value as JsonObject) : [];
    return reportRecords(options, validateFiles(openCorpus(root), new Set([path])), [`Added ${id}`, `  ${path}`, ...notice, ""].join("\n"),
      { added: { id, path }, ...(notice.length > 0 ? { notice } : {}) });
  });
}

/** How many of a list's new files the text output names. `--format json` gives them all. */
const PATHS_SHOWN = 10;

/** Adds every record a list gives, together or not at all. */
function addList(options: Options, root: string, kind: string, entries: unknown[]): number {
  const corpus = openCorpus(root);
  const actor = actorOf(options);
  const made = prepareRecords({ kind, entries, corpus, ...(actor ? { actor } : {}), now: new Date(), token: randomToken });
  writeStaged(root, made, new Map());
  const added = made.map(({ id, path }) => ({ id, path }));
  const notices = PLACE_KINDS.has(kind)
    ? [...new Set(made.flatMap(({ id, text }) => placeNotice(id, parseJson(text).value as JsonObject)))] : [];
  const more = added.length - PATHS_SHOWN;
  const head = [`Added ${added.length} ${kind} record(s).`, ...added.slice(0, PATHS_SHOWN).map((one) => `  ${one.path}`),
    ...(more > 0 ? [`  and ${more} more (--format json lists every one).`] : []), ...notices, ""].join("\n");
  return reportRecords(options, validateFiles(openCorpus(root), new Set(added.map((one) => one.path))), head,
    { added, ...(notices.length > 0 ? { notice: notices } : {}) });
}

export const group: CommandGroup = {
  name: "record",
  options: { actor: STRING, input: STRING, keep: STRING, "after-revert": LIST, kind: STRING, limit: STRING, offset: STRING },
  usage: [
    "  record add <kind> --input <file|-> [--actor <kind>:<name>]   one JSON object, or an array of them added together or not at all",
    "  record edit <id> --input <file|-> --actor <kind>:<name> [--after-revert <digest> ...]",
    "  record edit <id> --keep <digest> --actor person:<name> [--after-revert <digest> ...]",
    "  record show <id>",
    "  record search <text> [--kind <kind>] [--limit <n>] [--offset <n>]",
    "  record trace <record id | chp-id:line | chp-id#sentence>",
  ],
  commands: {
    "record add": { options: ["actor", "input"], args: 1, writes: "after_input", run: (options, rest) => recordAdd(options, rest[0]) },
    "record edit": { options: ["actor", "input", "keep", "after-revert"], args: 1, writes: "after_input", run: (options, rest) => recordEdit(options, rest[0]) },
    "record show": { options: [], args: 1, run: (options, rest) => recordShow(options, rest[0]) },
    "record search": { options: ["kind", "limit", "offset"], args: 1, run: (options, rest) => recordSearch(options, rest[0]) },
    "record trace": { options: [], args: 1, run: (options, rest) => recordTrace(options, rest[0]) },
  },
};
