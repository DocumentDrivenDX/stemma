// `graph export` and `graph status`.
import { graphExport, graphStatus } from "../graph.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "graph",
  options: { audience: STRING, page: FLAG, out: STRING, chapter: STRING },
  usage: [
    "  graph export --audience author [--page] [--out <dir>]",
    "  graph status [--out <dir>]",
  ],
  commands: {
    "graph export": { options: ["audience", "page", "out", "chapter"], args: 0, run: graphExport },
    "graph status": { options: ["audience", "out"], args: 0, run: graphStatus },
  },
};
