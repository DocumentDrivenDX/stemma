import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, copyExample, copyTree, ROOT, temporary } from "./helpers.ts";

const EXAMPLE = join(ROOT, "examples/coral-reefs");
const REPORT = join(EXAMPLE, "report");
let cli = "";
let copy = "";
const run = (...args: string[]) => Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", copy],
  { cwd: dirname(cli), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });

beforeAll(async () => {
  const work = temporary();
  cli = await builtCli(join(work, "plugin/dist"));
  copy = join(work, "coral-reefs");
  copyExample(copy);
}, 120_000);

describe("the worked example's research report", () => {
  test("report.md, report.typ and verification.md are what build report gives now", () => {
    const done = run("build", "report", "report", "--check");
    expect(done.stderr.toString()).toBe("");
    expect(done.stdout.toString()).toContain("are current: 75 notes");
    expect(done.exitCode).toBe(0);
  }, 60_000);

  test("a changed note is found stale, and a rebuild restores the committed bytes", () => {
    const path = join(copy, "report/report.md");
    const committed = readFileSync(path, "utf8");
    writeFileSync(path, committed.replace("[^1]: “", "[^1]: ‘"));
    expect(run("build", "report", "report", "--check").exitCode).toBe(1);
    expect(run("build", "report", "report").exitCode).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(committed);
  }, 120_000);

  test("the publication itself says nothing about the tool", () => {
    const text = readFileSync(join(REPORT, "report.md"), "utf8");
    for (const word of ["Stemma", "passage record", "text layer", "verification", "psg-", "txt-", "pers. comm."]) expect(text, word).not.toContain(word);
  });

  test("every note gives each quotation verbatim from its passage, then its citation", () => {
    const text = readFileSync(join(REPORT, "report.md"), "utf8");
    const notes = text.split("\n").filter((l) => /^\[\^\d+\]: /.test(l));
    expect(notes.length).toBe(75);
    for (const note of notes) expect(note, note.slice(0, 40)).toMatch(/^\[\^\d+\]: “/);
  });
});

describe("build report --check with warnings", () => {
  test("files that are current pass, and the warnings are still printed (#31)", () => {
    const project = copyTree(join(ROOT, "examples/postgres-web-apps"), join(temporary(), "postgres-web-apps"), [".stemma", "build", "report/build", "report/report.pdf"]);
    const text = join(project, "sources/pg19notes/source.md");
    writeFileSync(text, readFileSync(text, "utf8").replace('"version": "PostgreSQL 19 documentation"', '"version": "/Users/someone/docs/pg19"'));
    const build = (...args: string[]) => Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, "build", "report", "report", ...args, "--project", project],
      { cwd: dirname(cli), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });
    expect(build().exitCode).toBe(1);
    const done = build("--check");
    const said = done.stdout.toString();
    expect(said).toContain("are current:");
    expect(said).toContain("cite.format: the quotation pg19-repack is of a text whose recorded version looks like a path");
    expect(done.exitCode).toBe(0);
  }, 120_000);
});

describe("a manuscript named like a build output", () => {
  for (const [index, name] of ["report.md", "Report.MD", "BUILD/Notes.JSON", "evidence.jſon"].entries()) {
    for (const check of [false, true]) {
      test(`${name}${check ? " with --check" : ""} is refused and nothing is written`, () => {
        const folder = join(copy, `refused-${index}${check ? "-check" : ""}`);
        mkdirSync(folder, { recursive: true });
        const target = join(folder, name);
        mkdirSync(dirname(target), { recursive: true });
        const body = "# Mine\n\n{{bibliography}}\n";
        writeFileSync(target, body);
        writeFileSync(join(folder, "report.json"), JSON.stringify({ manuscript: name, quotations: [] }));
        const before = readdirSync(folder, { recursive: true }).map(String).sort();
        const done = run("build", "report", basename(folder), ...(check ? ["--check"] : []));
        expect(done.exitCode).toBe(5);
        const said = done.stderr.toString() + done.stdout.toString();
        expect(said).toContain("would overwrite it");
        expect(said.match(/Nothing was written/g)).toHaveLength(1);
        expect(readFileSync(target, "utf8")).toBe(body);
        expect(readdirSync(folder, { recursive: true }).map(String).sort()).toEqual(before);
      }, 60_000);
    }
  }
});
