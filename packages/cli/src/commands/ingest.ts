// `ingest`.
import { ingest } from "../ingest.ts";
import { check } from "./check.ts";
import { type CommandGroup, FLAG, LIST, STRING } from "./command.ts";

export const group: CommandGroup = {
  name: "ingest",
  options: { actor: STRING, plan: STRING, originals: LIST, fetch: FLAG, reconvert: FLAG, "refresh-lookups": FLAG, full: FLAG },
  usage: [
    "  ingest --actor <kind>:<name> [--plan <file>] [--originals <dir>]... [--fetch] [--reconvert] [--refresh-lookups] [--full]",
    "             one line per source and a summary, then the check; --full prints every step, and the check in full",
  ],
  commands: {
    ingest: { options: ["actor", "plan", "originals", "fetch", "reconvert", "refresh-lookups", "full"], args: 0, writes: true, run: (options) => ingest(options, check) },
  },
};
