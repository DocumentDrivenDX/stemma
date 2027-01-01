import { beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary, WINDOWS } from "./helpers.ts";
import { smallProject } from "./small-project.ts";
import { VOLUME } from "./source-view-fixture.ts";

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
  const buildWith = (manuscript: string, extra: (copy: string, work: string) => void = () => {}, ...options: string[]) => {
    const work = temporary();
    const copy = smallProject(join(work, "small"));
    extra(copy, work);
    const spec = JSON.parse(readFileSync(join(copy, "report/report.json"), "utf8")) as Record<string, unknown>;
    spec.manuscript = manuscript;
    writeFileSync(join(copy, "report/report.json"), JSON.stringify(spec));
    return { done: run(copy, "build", "report", "report", ...options), copy };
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

  test("refuses a manuscript that is one of the files the build writes, and leaves it as it was", () => {
    for (const name of ["report.md", "report.typ", "verification.md", "evidence.json", "report.pdf", "build/notes.json"]) {
      const { done, copy } = buildWith(name, (made) => {
        mkdirSync(join(made, "report/build"));
        renameSync(join(made, "report/report.src"), join(made, "report", name));
      });
      expect(done.stderr.toString(), name).toContain("has the same name as a file the build writes");
      expect(done.exitCode, name).toBe(5);
      expect(readFileSync(join(copy, "report", name), "utf8"), name).toContain("{{bibliography}}");
      expect(readdirSync(join(copy, "report")).sort(), name).toEqual([...new Set(["build", "report.json", name.split("/")[0]!])].sort());
    }
  }, 120_000);

  test.skipIf(WINDOWS)("refuses an input that leads to one of them, whatever else is wrong with it", () => {
    const code = (name: string, extra: (made: string) => void) => {
      const { done } = buildWith(name, extra, "--format", "json");
      expect(done.exitCode, name).toBe(5);
      return `${done.stdout.toString()}${done.stderr.toString()}`;
    };
    const taken = (made: string) => renameSync(join(made, "report/report.src"), join(made, "report/report.md"));
    const normalized = code("./report.md", taken);
    expect(normalized).toContain('"invalid_input"');
    expect(normalized).toContain("would overwrite it");
    expect(code("linked.src", (made) => {
      taken(made);
      symlinkSync("report.md", join(made, "report/linked.src"));
    })).toContain('"invalid_input"');

    const copy = smallProject(join(temporary(), "small"));
    renameSync(join(copy, "report/report.src"), join(copy, "report/report.md"));
    rmSync(join(copy, "report/report.json"));
    symlinkSync("report.md", join(copy, "report/report.json"));
    const done = run(copy, "build", "report", "report", "--format", "json");
    expect(`${done.stdout.toString()}${done.stderr.toString()}`).toContain('"report_input"');
    expect(done.exitCode).toBe(5);
  }, 120_000);

  test.skipIf(WINDOWS)("refuses a report.json that is a link to one of them", () => {
    const { done, copy } = buildWith("report.src", (made) => {
      renameSync(join(made, "report/report.json"), join(made, "report/evidence.json"));
      symlinkSync("evidence.json", join(made, "report/report.json"));
    });
    expect(done.stderr.toString()).toContain("report/evidence.json, which the build writes");
    expect(done.exitCode).toBe(5);
    expect(existsSync(join(copy, "report/report.md"))).toBe(false);
  }, 120_000);
});

describe("what --check exits with", () => {
  test("0 where the files are current, with the build's warnings still printed, and 1 where one is stale", () => {
    const copy = smallProject(join(temporary(), "small"));
    const source = join(copy, "records/sources", `${VOLUME}.json`);
    writeFileSync(source, readFileSync(source, "utf8").replace("The volume1850 book", "The volume1850 book \ue010"));
    const passage = join(copy, "records/passages/psg-onepage00001.json");
    writeFileSync(passage, JSON.stringify({ ...JSON.parse(readFileSync(passage, "utf8")), layout: [{ role: "preformatted", start: 0, end: 21 }] }));
    const pages = join(copy, "sources/volume1850");
    for (const file of readdirSync(pages)) if (file !== "source.md") rmSync(join(pages, file), { recursive: true });
    const listed = join(copy, "report/report.json");
    writeFileSync(listed, readFileSync(listed, "utf8").replace('"id":"one"', '"id":"one","italic":["known"]'));
    const warnings = [
      "cite.format: note 1: the record of volume1850 holds characters the formatter reserves",
      "quotation layout: the quotation one: italics are not set within preformatted text or a table",
    ];
    const built = run(copy, "build", "report", "report");
    expect(built.stderr.toString()).toBe("");
    for (const warning of warnings) expect(built.stdout.toString()).toContain(warning);
    expect(built.exitCode).toBe(1);

    const current = run(copy, "build", "report", "report", "--check");
    expect(current.stdout.toString()).toContain("are current: 3 notes");
    for (const warning of warnings) expect(current.stdout.toString()).toContain(warning);
    expect(current.exitCode).toBe(0);

    writeFileSync(join(copy, "report/report.md"), "changed\n");
    const stale = run(copy, "build", "report", "report", "--check");
    expect(stale.stdout.toString()).toContain("Out of date: report/report.md.");
    expect(stale.exitCode).toBe(1);
  }, 120_000);
});
