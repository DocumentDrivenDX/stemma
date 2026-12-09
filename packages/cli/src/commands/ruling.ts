// `ruling record` and `ruling list`.
import { rulingListCommand, rulingRecordCommand } from "../rulings.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "ruling",
  options: {
    input: STRING,
    "from-sheet": STRING,
    actor: STRING,
    version: STRING,
    date: STRING,
    "log-changes": FLAG,
    chapter: STRING,
    decision: STRING,
    specialist: STRING,
  },
  usage: [
    "  ruling record (--input <file|-> | --from-sheet <file>) --actor person:<name> [--version <label>] [--date <YYYY-MM-DD>] [--log-changes]",
    "             record dated, word-for-word author rulings (A/accept, M/modify, K/keep, B/defer) in the decision log, and optionally log accepted/modified changes in changelog and errata",
    "  ruling list [--chapter <id>] [--decision accept|modify|keep|defer] [--specialist <name>]",
    "             list recorded editorial rulings",
  ],
  commands: {
    "ruling record": {
      options: ["input", "from-sheet", "actor", "version", "date", "log-changes"],
      args: 0,
      writes: "after_input",
      run: (options) => rulingRecordCommand(options),
    },
    "ruling list": {
      options: ["chapter", "decision", "specialist"],
      args: 0,
      run: (options) => rulingListCommand(options),
    },
  },
};
