// `cite format`.
import { citeFormat } from "../publish.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "cite",
  options: { input: STRING },
  usage: [
    "  cite format --input <file|->",
  ],
  commands: {
    "cite format": { options: ["input"], args: 0, run: citeFormat },
  },
};
