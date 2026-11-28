// `import` and `export`: reference libraries.
import { exportCommand, importCommand } from "../library.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "library",
  options: { actor: STRING, kind: STRING, again: FLAG, out: STRING, batch: STRING, policy: STRING },
  usage: [
    "  import <file> --kind <csl-json|biblatex|ris> [--again] [--actor <kind>:<name>]",
    "             bring a reference library in as candidate sources, keeping every field; the file is only read",
    "  export --kind <csl-json|biblatex|ris> --out <new file> [--batch <import id>] [--policy report|strict]",
    "             write the project's sources as one library, with a report of what the file cannot hold",
  ],
  commands: {
    import: { options: ["actor", "kind", "again"], args: 1, writes: true, run: importCommand },
    export: { options: ["kind", "out", "batch", "policy"], run: exportCommand },
  },
};
