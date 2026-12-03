// `resolve`.
import { resolveCommand } from "../sources.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "resolve",
  options: { actor: STRING, via: STRING, identifier: STRING },
  usage: [
    "  resolve <source id|key>... --actor <kind>:<name> [--via crossref|internet_archive --identifier <value>]",
  ],
  commands: {
    resolve: { options: ["actor", "via", "identifier"], writes: true, run: resolveCommand },
  },
};
