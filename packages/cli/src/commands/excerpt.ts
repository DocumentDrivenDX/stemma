// `excerpt`.
import { excerpt } from "../excerpt.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "excerpt",
  options: { source: STRING, pages: STRING, passage: STRING, citation: STRING, quotation: STRING },
  usage: [
    "  excerpt --source <id|key> --pages <printed pages> | --passage <id> | --citation <id> | --quotation <id>",
  ],
  commands: {
    excerpt: { options: ["source", "passage", "pages", "citation", "quotation"], args: 0, run: excerpt },
  },
};
