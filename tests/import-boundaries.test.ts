import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../packages/core/src");
const imports = async (file: string): Promise<string[]> => {
  const source = await readFile(join(root, file), "utf8");
  return [...source.matchAll(/from ["'](\.[^"']+)["']/g)].map((m) => join(dirname(file), m[1]!.replace(/\.ts$/, "").replace(/^\.\//, "") + ".ts"));
};
async function reaches(start: string, goal: string, visited = new Set<string>()): Promise<boolean> {
  if (start === goal) return true;
  if (visited.has(start)) return false;
  visited.add(start);
  for (const next of await imports(start)) if (await reaches(next, goal, visited)) return true;
  return false;
}

describe("core low-level import boundaries", () => {
  test("allusion and line helpers cannot reach run.ts through their dependencies", async () => {
    expect(await reaches("allusion.ts", "run.ts")).toBe(false);
    expect(await reaches("lines.ts", "run.ts")).toBe(false);
  });
});
