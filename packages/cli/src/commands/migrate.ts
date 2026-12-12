import { CommandError, type Options, usageError } from "../context.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

function migrate(options: Options): never {
  if (options.list === true && options.apply !== undefined) throw usageError("migrate takes --list or --apply, not both.");
  if (options.list !== true && options.apply === undefined) throw usageError("migrate needs --list, or --apply <digest>.");
  const option = options.list ? "--list" : "--apply";
  throw new CommandError(2, "not_built", `migrate ${option} is not built. Nothing was written.`);
}

export const group: CommandGroup = {
  name: "migrate",
  options: { list: FLAG, apply: STRING },
  usage: ["  migrate --list | --apply <digest>               not built"],
  commands: { migrate: { options: ["list", "apply"], run: migrate } },
};
