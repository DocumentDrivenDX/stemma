// `rounds status` and `rounds choose`.
import { choose, status } from "../rounds.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "rounds",
  options: {
    action: STRING, item: STRING, citation: STRING, finding: STRING, source: STRING, locator: STRING, prefix: STRING, suffix: STRING,
    occurrence: STRING, repeats: FLAG, unlinked: FLAG, actor: STRING, limit: STRING, offset: STRING,
  },
  usage: [
    "  rounds status [--unlinked] [--limit <causes>] [--offset <causes>]",
    "             the failing references and open intake items, each cause once, with the choices that fit;",
    "             and the claims a removal has left with no citation. Nothing waits for any of them",
    "  rounds choose --action <remove|repoint|replace|bind|close|restore_text> --actor person:<name>",
    "                [--citation <id>] [--item <intake item id>] [--finding <key>] [--source <id|key>]",
    "                [--locator <term>=<value>|none] [--prefix <text>] [--suffix <text>] [--occurrence <n>] [--repeats]",
    "             apply the author's one choice to the records and the Stemma copy, recheck, and save it",
  ],
  commands: {
    "rounds status": { options: ["unlinked", "limit", "offset"], args: 0, run: status },
    "rounds choose": {
      options: ["action", "item", "citation", "finding", "source", "locator", "prefix", "suffix", "occurrence", "repeats", "actor"],
      args: 0, writes: true, run: choose,
    },
  },
};
