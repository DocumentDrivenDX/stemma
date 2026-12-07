// `resolve`.
import { resolveCommand } from "../sources.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "resolve",
  options: { actor: STRING, via: STRING, identifier: STRING, chapters: FLAG },
  usage: [
    "  resolve <source id|key>... --actor <kind>:<name> [--via crossref|internet_archive --identifier <value>] [--chapters]",
  ],
  commands: {
    resolve: { options: ["actor", "via", "identifier", "chapters"], writes: true, run: resolveCommand },
  },
};
