// `map argument` and `map places` (CONTRACT-002 B13).
import { mapArgument, mapPlaces } from "../maps.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "map",
  options: { audience: STRING, chapter: STRING, branch: STRING },
  usage: [
    "  map argument [--chapter <id> | --branch <claim id>] [--audience author]",
    "  map places [--audience author]",
  ],
  commands: {
    "map argument": { options: ["audience", "chapter", "branch"], args: 0, run: mapArgument },
    "map places": { options: ["audience"], args: 0, run: mapPlaces },
  },
};
