// The `record` commands.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { InvalidInput, prepareRecord, validateFiles } from "@stemma/core";
import { KINDS } from "@stemma/records";
import { randomToken, readProject, writeProjectFile } from "@stemma/workspace";
import { actorOf, openCorpus, type Options, reportRecords, requireProject, usageError } from "../context.ts";
import { recordEdit } from "../edit.ts";
import { recordSearch, recordShow, recordTrace } from "../inspect.ts";
import { type CommandGroup, STRING } from "./command.ts";

function recordAdd(options: Options, kind: string | undefined): number {
  if (!kind || !Object.hasOwn(KINDS, kind)) throw usageError(`record add needs a record kind: ${Object.keys(KINDS).join(", ")}.`);
  if (!options.input) throw usageError("record add needs --input <file> or --input - for standard input.");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  let input: string;
  try {
    input = readFileSync(options.input === "-" ? 0 : resolve(root, options.input), "utf8");
  } catch {
    throw new InvalidInput("The input file cannot be read.");
  }
  const actor = actorOf(options);
  const { id, path, text } = prepareRecord({ kind, input, corpus, ...(actor ? { actor } : {}), now: new Date(), token: randomToken });
  if (readProject(root).records.some((f) => f.path === path)) throw new InvalidInput(`${path} already exists; record add does not overwrite.`);
  writeProjectFile(root, path, text);
  return reportRecords(options, validateFiles(openCorpus(root), new Set([path])), `Added ${id}\n  ${path}\n`, { added: { id, path } });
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
    "record add": { options: ["actor", "input"], args: 1, writes: true, run: (options, rest) => recordAdd(options, rest[0]) },
    "record edit": { options: ["actor", "input"], args: 1, writes: true, run: (options, rest) => recordEdit(options, rest[0]) },
    "record show": { options: [], args: 1, run: (options, rest) => recordShow(options, rest[0]) },
    "record search": { options: ["kind", "limit", "offset"], args: 1, run: (options, rest) => recordSearch(options, rest[0]) },
    "record trace": { options: [], args: 1, run: (options, rest) => recordTrace(options, rest[0]) },
  },
};
