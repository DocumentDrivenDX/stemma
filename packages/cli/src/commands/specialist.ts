// `specialist export` and `specialist import` (CONTRACT-002 B18).
import { specialistExport, specialistImport } from "../specialist.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "specialist",
  options: {
    specialist: STRING,
    chapter: STRING,
    "from-sheet": STRING,
    out: STRING,
    sheet: STRING,
  },
  usage: [
    "  specialist export --specialist <name> [--chapter <id[,id...]>] [--from-sheet <file>] [--out <dir>] [--sheet <file>]",
    "  specialist import <file> [--specialist <name>]",
  ],
  commands: {
    "specialist export": { options: ["specialist", "chapter", "from-sheet", "out", "sheet"], args: 0, run: specialistExport },
    "specialist import": { options: ["specialist"], args: 1, writes: true, run: (options, rest) => specialistImport(options, rest[0]) },
  },
};
