// `unreviewed list` and `reviewed`.
import { reviewed, unreviewedList } from "../reviewed.ts";
import { type CommandGroup, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "reviewed",
  options: { actor: STRING },
  usage: [
    "  unreviewed list",
    "             records whose review mark does not apply, with their passages; writes nothing",
    "  reviewed <id@sha256>... --actor person:<name>",
    "             record that the author said they reviewed these, as listed; a mark is not proof",
  ],
  commands: {
    "unreviewed list": { options: [], args: 0, run: unreviewedList },
    reviewed: { options: ["actor"], writes: true, run: reviewed },
  },
};
