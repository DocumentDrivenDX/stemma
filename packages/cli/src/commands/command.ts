// What each file in this folder gives main.ts: its group's options, help lines,
// and commands. Adding a group is a new file and one line in main.ts's list.
import type { Options } from "../context.ts";

export const STRING = { type: "string" } as const;
export const FLAG = { type: "boolean" } as const;
export const LIST = { type: "string", multiple: true } as const;

export interface Command {
  /** The options it takes beyond --project and --format. */
  options: (keyof Options)[];
  /** The most arguments it takes. Left out where it takes any number, or says so itself. */
  args?: number;
  /**
   * Set on a command that writes the project: main.ts then holds the project's
   * write lock from before it reads anything until it ends, so what it decided
   * on is still so when it writes. A function says so where only some options
   * write. Writing records or source files without it fails (assertWriteLock).
   * "after_input" says that the command takes the lock itself, once it has read
   * what --input names, and reads the project only under it.
   */
  writes?: boolean | "after_input" | ((options: Options) => boolean);
  run: (options: Options, rest: string[]) => number | Promise<number>;
}

export interface CommandGroup {
  name: string;
  /** How each option of these commands is parsed. Groups that share an option declare it alike. */
  options: Partial<Record<keyof Options | "help", typeof STRING | typeof FLAG | typeof LIST>>;
  /** Its lines of the --help text, in order. */
  usage: string[];
  /** Keyed by the command as typed: one word, or two. */
  commands: Record<string, Command>;
  /** Commands CONTRACT-002 B names that this version does not have yet: a first word with all that follows it, or two words. */
  notYet?: string[];
}
