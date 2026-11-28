// The command groups that main.ts puts together (packages/cli/src/commands/).
// main.ts merges them, so a clash between two groups would be silently lost.
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { GROUPS } from "../packages/cli/src/main.ts";
import { ROOT } from "./helpers.ts";

const commands = GROUPS.flatMap((group) => Object.keys(group.commands));
const notYet = GROUPS.flatMap((group) => group.notYet ?? []);
const twice = (names: string[]) => names.filter((name, i) => names.indexOf(name) !== i);

describe("command groups", () => {
  test("every group file is in main.ts's list", () => {
    const files = readdirSync(join(ROOT, "packages/cli/src/commands")).filter((f) => f !== "command.ts").map((f) => f.replace(/\.ts$/, ""));
    expect(GROUPS.map((g) => g.name).sort()).toEqual(files.sort());
  });

  test("no command is in two groups, or both built and not yet built", () => {
    expect(twice(commands)).toEqual([]);
    expect(twice(notYet)).toEqual([]);
    const unbuiltWords = notYet.filter((name) => !name.includes(" "));
    expect(commands.filter((name) => notYet.includes(name) || unbuiltWords.includes(name.split(" ")[0]!))).toEqual([]);
  });

  test("groups that share an option parse it alike", () => {
    const seen = new Map<string, string>();
    for (const group of GROUPS) {
      for (const [option, parsed] of Object.entries(group.options)) {
        const shape = JSON.stringify(parsed);
        expect([option, shape]).toEqual([option, seen.get(option) ?? shape]);
        seen.set(option, shape);
      }
    }
  });

  test("a group declares exactly the options its commands take", () => {
    for (const group of GROUPS) {
      const taken = new Set<string>(Object.values(group.commands).flatMap((c) => c.options));
      expect([group.name, Object.keys(group.options).sort()]).toEqual([group.name, [...taken].sort()]);
    }
  });

  test("each group's help lines name each of its commands", () => {
    for (const group of GROUPS) {
      for (const name of Object.keys(group.commands)) {
        expect([name, group.usage.some((line) => `${line} `.startsWith(`  ${name} `))]).toEqual([name, true]);
      }
    }
  });
});
