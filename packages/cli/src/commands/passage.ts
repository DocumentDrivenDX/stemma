// `passage find`, `passage capture` and `passage link`.
import { passageLink } from "../passage-link.ts";
import { passageCapture, passageFind } from "../sources.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "passage",
  options: { source: STRING, actor: STRING, address: STRING, to: STRING },
  usage: [
    "  passage find --source <id|key> <words>",
    "  passage capture --address <address> [--to <last address>] --actor <kind>:<name>   an address as passage find prints it, or",
    "             <text id>/lines:<first>-<last> for whole lines of a file from a code repository",
    "  passage link [--actor <kind>:<name>]   find the words each chapter citation quotes in its source's text, copy them",
    "             into a passage and name it in the citation record, so the manuscript browser highlights them.",
    "             Only where the words stand in one place that fits the cited page; every other citation is listed",
  ],
  commands: {
    "passage find": { options: ["source"], args: 1, run: (options, rest) => passageFind(options, rest[0]) },
    "passage capture": { options: ["actor", "address", "to"], args: 0, writes: true, run: passageCapture },
    "passage link": { options: ["actor"], args: 0, writes: true, run: passageLink },
  },
};
