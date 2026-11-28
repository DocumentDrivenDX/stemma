// `takeover`.
import { takeover } from "../takeover.ts";
import { type CommandGroup, FLAG, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "takeover",
  options: { actor: STRING, separate: FLAG, again: FLAG, library: LIST },
  usage: [
    "  takeover <file.docx> [--library <file>]... [--again] [--separate] [--actor <kind>:<name>]",
    "             take one Word chapter into the project: records, an unverified graph and a Stemma copy;",
    "             the originals are only read. Run once for each file. --library reads a .bib, .json, or",
    "             .ris library with it; --again reads the same file once more and changes nothing you did",
  ],
  commands: {
    takeover: { options: ["actor", "separate", "again", "library"], writes: true, run: takeover },
  },
};
