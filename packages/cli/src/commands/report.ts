// `report record` (CONTRACT-002 B11; FR-105): the records behind a report, in
// one run from one file.
import { planReportRecords, printable } from "@stemma/core";
import { randomToken, readProject, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, readInput, requireActor, requireProject, underWriteLock, usageError } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

function reportRecord(options: Options): Promise<number> {
  if (!options.input) throw usageError("report record needs --input <file> or --input - for standard input.");
  const actor = requireActor(options, "report record records who added each record");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  return underWriteLock(options, () => {
    // Said where the project cannot be read, as for every command.
    openCorpus(root);
    const content = readProject(root);
    const { files, written, not_written } = planReportRecords({ content, input, actor, now: new Date(), token: randomToken });
    // Together or not at all, and only as new files.
    if (files.length > 0) writeStaged(root, files, new Map());
    const name = (one: { entry: string; ref?: string }) => `${one.entry}${one.ref === undefined ? "" : ` (${printable(one.ref)})`}`;
    const lines = [
      written.length === 0 ? "Nothing was written." : `Wrote ${written.length} record(s), each unreviewed and recorded as added by ${printable(`${actor.kind}:${actor.name}`)}. None waits for review.`,
      ...written.map((w) => `  ${name(w)} -> ${w.id}`),
      ...(not_written.length === 0 ? [] : [
        `NOT WRITTEN: ${not_written.length}. Correct these and run a file that holds only them: an entry run again is added again. Name a record that was written by its ID.`,
        ...not_written.map((n) => `  ${name(n)}: ${printable(n.why)}`),
      ]),
      "The record rules were applied, and nothing else was checked: `check` compares the quotations and places, and says which claims are incomplete. Nothing here shows that a source supports a sentence.",
    ];
    emit(options, { written, not_written, by: actor }, `${lines.join("\n")}\n`);
    return not_written.length > 0 ? 1 : 0;
  });
}

export const group: CommandGroup = {
  name: "report",
  options: { actor: STRING, input: STRING },
  usage: ["  report record --input <file|-> --actor <kind>:<name>   add the notes, claims, attestations, citations and cited sentences a file lists"],
  commands: {
    "report record": { options: ["actor", "input"], args: 0, writes: "after_input", run: reportRecord },
  },
};
