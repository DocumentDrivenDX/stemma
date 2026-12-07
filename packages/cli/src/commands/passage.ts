// `passage find`, `passage capture` and `passage link`.
import { passageBatch, passageRow } from "../passage-batch.ts";
import { passageLink } from "../passage-link.ts";
import { passageCapture, passageFind } from "../sources.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "passage",
  options: { source: STRING, actor: STRING, address: STRING, to: STRING, row: STRING, table: STRING, input: STRING, save: FLAG },
  usage: [
    "  passage find --source <id|key> <words>",
    "  passage capture --address <address> [--to <last address>] --actor <kind>:<name>   an address as passage find prints it, or",
    "             <text id>/lines:<first>-<last> for whole lines of a file from a code repository",
    "  passage capture --source <id|key> --row <label> [--table <words>] --actor <kind>:<name>   one table row, whole, by the words",
    "             of its first cell; --table narrows it to tables whose caption or heading holds the words. Only where one row fits",
    "  passage capture --input <file|-> [--save --actor <kind>:<name>]   many at once, from JSON lines: {\"source\", \"words\"} or",
    "             {\"source\", \"row\", \"table\"?}. Captures each that stands in one place only and lists the rest with what was found;",
    "             without --save it writes nothing and shows what it would capture",
    "  passage link [--actor <kind>:<name>]   find the words each chapter citation quotes in its source's text, copy them",
    "             into a passage and name it in the citation record, so the manuscript browser highlights them.",
    "             Only where the words stand in one place that fits the cited page; every other citation is listed",
  ],
  commands: {
    "passage find": { options: ["source"], args: 1, run: (options, rest) => passageFind(options, rest[0]) },
    "passage capture": {
      options: ["actor", "address", "to", "source", "row", "table", "input", "save"], args: 0,
      // A run of many reads its input first, and takes the lock itself only to save.
      writes: (options) => options.input === undefined,
      run: (options) => (options.input !== undefined ? passageBatch(options) : options.row !== undefined ? passageRow(options) : passageCapture(options)),
    },
    "passage link": { options: ["actor"], args: 0, writes: true, run: passageLink },
  },
};
