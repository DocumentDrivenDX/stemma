// `key rename`.
import { keyRename } from "../edit.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "key",
  options: { actor: STRING },
  usage: [
    "  key rename <source id|key> <new key> --actor <kind>:<name>",
  ],
  commands: {
    "key rename": { options: ["actor"], args: 2, writes: true, run: (options, rest) => keyRename(options, rest[0], rest[1]) },
  },
};
