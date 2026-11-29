// `graph export`, `graph status` and `graph neighbors`.
import { graphExport, graphStatus } from "../graph.ts";
import { graphNeighbors } from "../inspect.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "graph",
  options: { audience: STRING, page: FLAG, out: STRING, chapter: STRING, depth: STRING, limit: STRING },
  usage: [
    "  graph export --audience author|reviewer [--chapter <chapter id>] [--page] [--out <dir>]",
    "             --chapter cuts a reviewer export to one chapter",
    "  graph status [--audience author|reviewer] [--out <dir>]",
    "  graph neighbors <record id> [--depth <n>] [--limit <n>]",
  ],
  commands: {
    "graph export": { options: ["audience", "page", "out", "chapter"], args: 0, run: graphExport },
    "graph status": { options: ["audience", "out"], args: 0, run: graphStatus },
    "graph neighbors": { options: ["depth", "limit"], args: 1, run: (options, rest) => graphNeighbors(options, rest[0]) },
  },
};
