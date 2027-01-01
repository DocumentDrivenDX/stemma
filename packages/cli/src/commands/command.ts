import type { Options } from "../context.ts";

export const STRING = { type: "string" } as const;
export const FLAG = { type: "boolean" } as const;
export const LIST = { type: "string", multiple: true } as const;

export interface Command {
  options: (keyof Options)[];
  args?: number;
  writes?: boolean | "after_input" | ((options: Options) => boolean);
  run: (options: Options, rest: string[]) => number | Promise<number>;
}

export interface CommandGroup {
  name: string;
  options: Partial<Record<keyof Options | "help", typeof STRING | typeof FLAG | typeof LIST>>;
  usage: string[];
  commands: Record<string, Command>;
  notYet?: string[];
}
