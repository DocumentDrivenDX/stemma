// `passage find` and `passage capture`.
import { passageCapture, passageFind } from "../sources.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "passage",
  options: { source: STRING, actor: STRING, address: STRING, to: STRING },
  usage: [
    "  passage find --source <id> <words>",
    "  passage capture --address <address> [--to <last address>] --actor <kind>:<name>   an address as passage find prints it, or",
    "             <text id>/lines:<first>-<last> for whole lines of a file from a code repository",
  ],
  commands: {
    "passage find": { options: ["source"], args: 1, run: (options, rest) => passageFind(options, rest[0]) },
    "passage capture": { options: ["actor", "address", "to"], args: 0, writes: true, run: passageCapture },
  },
};
