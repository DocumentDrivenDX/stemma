// Where `build report` writes and reads: every file it writes stays inside the
// project, even when the report folder is a symbolic link to a folder outside it
// or a report file is hard-linked to one outside it, and the template it reads is
// only ever a plain file inside the report folder, never through a link.
import { beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

describe("where the template comes from", () => {
  /** Names another template in report.json, then builds and says what came of it. */
  const buildWith = (manuscript: string, extra: (copy: string, work: string) => void = () => {}) => {
    const work = temporary();
    const copy = smallProject(join(work, "small"));
    extra(copy, work);
    const spec = JSON.parse(readFileSync(join(copy, "report/report.json"), "utf8")) as Record<string, unknown>;
    spec.manuscript = manuscript;
    writeFileSync(join(copy, "report/report.json"), JSON.stringify(spec));
    return { done: run(copy, "build", "report", "report"), copy };
  };

  test("refuses a template report.json names outside report/, and writes nothing", () => {
    for (const name of ["../../outside.src", "/etc/hostname"]) {
      const { done, copy } = buildWith(name, (_copy, work) => writeFileSync(join(work, "outside.src"), "outside content\n"));
      expect(done.stderr.toString(), name).toContain(`"${name}"`);
      expect(done.stderr.toString(), name).toContain("not a plain file inside");
      expect(done.exitCode, name).toBe(5);
      expect(existsSync(join(copy, "report/report.md")), name).toBe(false);
    }
  }, 120_000);

  test.skipIf(WINDOWS)("refuses a linked template, and does not read through it", () => {
    const { done, copy } = buildWith("linked.src", (_copy, work) => {
      writeFileSync(join(work, "outside.src"), "outside content\n");
      symlinkSync(join(work, "outside.src"), join(_copy, "report/linked.src"));
    });
    expect(done.stderr.toString()).toContain("not a plain file inside");
    expect(done.exitCode).toBe(5);
    expect(existsSync(join(copy, "report/report.md"))).toBe(false);
  }, 120_000);

  test.skipIf(WINDOWS)("refuses --check through a linked parent of the report folder, and reads nothing outside it", () => {
    const work = temporary();
    const copy = smallProject(join(work, "small"));
    // The report moves under a folder that is a link out of the project, holding
    // a template whose bytes must never reach the report.
    const away = join(work, "away");
    mkdirSync(join(away, "docs"), { recursive: true });
    cpSync(join(copy, "report"), join(away, "docs/report"), { recursive: true });
    writeFileSync(join(away, "docs/report/report.src"), "outside template content\n");
    rmSync(join(copy, "report"), { recursive: true });
    symlinkSync(join(away, "docs"), join(copy, "docs"));

    const done = run(copy, "build", "report", "docs/report", "--check");
    expect(done.stderr.toString()).toContain("leaves the project");
    expect(done.exitCode).toBe(5);
    expect(done.stdout.toString()).not.toContain("outside template content");
    expect(readFileSync(join(away, "docs/report/report.src"), "utf8")).toBe("outside template content\n");
  }, 120_000);
});
