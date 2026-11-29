// The `record` commands.
import { InvalidInput, MARK_LIMITS, prepareRecord, PUBLIC_NOTICE, validateFiles } from "@stemma/core";
import { type JsonObject, KINDS, maybeRestricted, parseJson, PLACE_KINDS } from "@stemma/records";
import { randomToken, readProject, writeProjectFile } from "@stemma/workspace";
import { actorOf, openCorpus, type Options, readInput, reportRecords, requireProject, underWriteLock, usageError } from "../context.ts";
import { recordEdit } from "../edit.ts";
import { recordSearch, recordShow, recordTrace } from "../inspect.ts";
import { type CommandGroup, STRING } from "./command.ts";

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
  return underWriteLock(options, () => {
    const corpus = openCorpus(root);
    const actor = actorOf(options);
    const { id, path, text } = prepareRecord({ kind, input, corpus, ...(actor ? { actor } : {}), now: new Date(), token: randomToken });
    if (readProject(root).records.some((f) => f.path === path)) throw new InvalidInput(`${path} already exists; record add does not overwrite.`);
    writeProjectFile(root, path, text);
    // Where places are recorded, it is said what will be shown (FR-81, LOC-08).
    const notice = PLACE_KINDS.has(kind) ? placeNotice(id, parseJson(text).value as JsonObject) : [];
    return reportRecords(options, validateFiles(openCorpus(root), new Set([path])), [`Added ${id}`, `  ${path}`, ...notice, ""].join("\n"),
      { added: { id, path }, ...(notice.length > 0 ? { notice } : {}) });
  });
}

export const group: CommandGroup = {
  name: "record",
  options: { actor: STRING, input: STRING, kind: STRING, limit: STRING, offset: STRING },
  usage: [
    "  record add <kind> --input <file|-> [--actor <kind>:<name>]",
    "  record edit <id> --input <file|-> --actor <kind>:<name>",
    "  record show <id>",
    "  record search <text> [--kind <kind>] [--limit <n>] [--offset <n>]",
    "  record trace <record id | chp-id:line | chp-id#sentence>",
  ],
  commands: {
    "record add": { options: ["actor", "input"], args: 1, writes: "after_input", run: (options, rest) => recordAdd(options, rest[0]) },
    "record edit": { options: ["actor", "input"], args: 1, writes: "after_input", run: (options, rest) => recordEdit(options, rest[0]) },
    "record show": { options: [], args: 1, run: (options, rest) => recordShow(options, rest[0]) },
    "record search": { options: ["kind", "limit", "offset"], args: 1, run: (options, rest) => recordSearch(options, rest[0]) },
    "record trace": { options: [], args: 1, run: (options, rest) => recordTrace(options, rest[0]) },
  },
};
