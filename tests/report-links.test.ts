// Where `build report` writes: every file it writes stays inside the project, even
// when the report folder is a symbolic link to a folder outside it or a report file
// is hard-linked to one outside it.
import { beforeAll, describe, expect, test } from "bun:test";
import { cpSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary, WINDOWS } from "./helpers.ts";
import { smallProject } from "./small-project.ts";

let cli = "";
const run = (project: string, ...args: string[]) => Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", project],
  { cwd: dirname(cli), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });

beforeAll(async () => {
  cli = await builtCli(join(temporary(), "plugin/dist"));
}, 120_000);

describe("where the report goes", () => {
  test.skipIf(WINDOWS)("refuses a report folder that is a link out of the project, and writes nothing there", () => {
    const work = temporary();
    const copy = smallProject(join(work, "small"));
    const outside = join(work, "away");
    mkdirSync(outside, { recursive: true });
    cpSync(join(copy, "report"), outside, { recursive: true });
    rmSync(join(copy, "report"), { recursive: true });
    symlinkSync(outside, join(copy, "report"));

    const done = run(copy, "build", "report", "report");
    expect(done.stderr.toString()).toContain("leaves the project");
    expect(done.exitCode).toBe(5);
    // Nothing new reached the folder the link points at: only the two files copied in.
    expect(readdirSync(outside).sort()).toEqual(["report.json", "report.src"]);
  }, 120_000);

  test("leaves an outside file hard-linked at report/report.md unchanged", () => {
    const work = temporary();
    const copy = smallProject(join(work, "small"));
    const outside = join(work, "outside.md");
    writeFileSync(outside, "untouched outside content\n");
    linkSync(outside, join(copy, "report/report.md"));

    const done = run(copy, "build", "report", "report");
    expect(done.exitCode).toBe(0);
    expect(readFileSync(outside, "utf8")).toBe("untouched outside content\n");
    expect(readFileSync(join(copy, "report/report.md"), "utf8")).toContain("Reef");
  }, 120_000);
});
