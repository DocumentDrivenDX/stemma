// `record add` with a JSON array: every record or none, from one reading of the project.
import { beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";

let cli = "";
function run(args: string[]) {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args], { cwd: dirname(dirname(cli)) });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

let project: string;
beforeAll(async () => {
  cli = await builtCli(join(temporary(), "dist"));
  project = temporary();
  expect(run(["init", "--project", project]).code).toBe(0);
});

const citations = () => {
  try {
    return readdirSync(join(project, "records/citations")).length;
  } catch {
    return 0;
  }
};
const add = (entries: unknown, name = "list.json") => {
  writeFileSync(join(project, name), JSON.stringify(entries));
  return run(["record", "add", "citation", "--input", name, "--actor", "software:importer", "--project", project, "--format", "json"]);
};
const entry = (n: number) => ({ key: "doe-1990", document_position: `chapter-one:${n}:1`, sentence: { text: `Invented sentence ${n}.` } });

describe("record add with a list", () => {
  test("one refused entry means nothing is written, and each refusal names its entry", async () => {
    const done = await add([entry(1), "not an object", { ...entry(3), kind: "claim" }]);
    expect(done.code).not.toBe(0);
    expect(`${done.out}${done.err}`).toContain("2 of 3 entries");
    expect(`${done.out}${done.err}`).toContain("entry 2:");
    expect(`${done.out}${done.err}`).toContain("entry 3:");
    expect(citations()).toBe(0);
  });

  test("two entries with one id are refused", async () => {
    const same = { ...entry(1), id: "cit-aaaaaaaaaaaa" };
    const done = await add([same, same]);
    expect(done.code).not.toBe(0);
    expect(citations()).toBe(0);
  });

  test("a good list is written whole and reported once", async () => {
    const done = await add(Array.from({ length: 300 }, (_, n) => entry(n + 1)));
    const said = JSON.parse(done.out) as { added: { id: string; path: string }[] };
    expect(said.added).toHaveLength(300);
    expect(citations()).toBe(300);
  });

  test("an empty list writes nothing", async () => {
    expect((await add([])).code).not.toBe(0);
    expect(citations()).toBe(300);
  });
});
