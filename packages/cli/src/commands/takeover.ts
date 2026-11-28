// `takeover`.
import { takeover } from "../takeover.ts";
import { type CommandGroup, FLAG, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "takeover",
  options: { actor: STRING, separate: FLAG, again: FLAG, library: LIST },
  usage: [
    "  takeover <file.docx> [--actor <kind>:<name>] [--separate]",
    "             take one Word chapter into the project: records, an unverified graph and a Stemma copy;",
    "             the original is only read. Run once for each file",
  ],
  commands: {
    takeover: { options: ["actor", "separate", "again", "library"], writes: true, run: takeover },
  },
};
