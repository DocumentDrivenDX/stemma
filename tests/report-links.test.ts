// Where `build report` writes: every file it writes stays inside the project, even
// when the report folder is a symbolic link to a folder outside it.
import { beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary, WINDOWS } from "./helpers.ts";
import { smallProject } from "./small-project.ts";

let cli = "";
let copy = "";
const run = (...args: string[]) => Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", copy],
  { cwd: dirname(cli), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });

beforeAll(async () => {
  const work = temporary();
  cli = await builtCli(join(work, "plugin/dist"));
  copy = smallProject(join(work, "small"));
}, 120_000);

describe("where the report goes", () => {
  test.skipIf(WINDOWS)("refuses a report folder that is a link out of the project, and writes nothing there", () => {
    const outside = join(temporary(), "away");
    mkdirSync(outside, { recursive: true });
    cpSync(join(copy, "report"), outside, { recursive: true });
    rmSync(join(copy, "report"), { recursive: true });
    symlinkSync(outside, join(copy, "report"));

    const done = run("build", "report", "report");
    expect(done.stderr.toString()).toContain("leaves the project");
    expect(done.exitCode).toBe(5);
    // Nothing new reached the folder the link points at: only the two files copied in.
    expect(readdirSync(outside).sort()).toEqual(["report.json", "report.src"]);
  }, 120_000);
});