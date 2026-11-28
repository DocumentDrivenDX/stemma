// `import` and `export` as run (CONTRACT-002 B; US-015). The libraries are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { information } from "./legacy-compare.ts";
import { builtCli, temporary } from "./helpers.ts";

let cli = "";
beforeAll(async () => {
  cli = await builtCli(join(temporary(), "dist"));
});

/** One run of the built command line. */
async function stemma(...args: string[]) {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args], { cwd: dirname(dirname(cli)) });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

const LIBRARY = `% Invented library.
@book{adair2001, author = {Adair, John}, title = {Weirs}, date = {2001}, x-shelf = {R4}, file = {/Users/someone/a.pdf}}
@book{brel2003, title = {Fords}}
`;

async function project() {
  const root = temporary();
  expect((await stemma("init", "--project", root)).code).toBe(0);
  writeFileSync(join(root, "library.bib"), LIBRARY);
  const run = (...args: string[]) => stemma(...args, "--project", root);
  const records = (folder: string) => (existsSync(join(root, "records", folder)) ? readdirSync(join(root, "records", folder)) : []);
  return { root, run, records };
}

describe("import", () => {
  test("writes a batch and candidate sources that record.valid accepts, and only reads the file", async () => {
    const { root, run, records } = await project();
    const done = await run("import", "library.bib", "--kind", "biblatex");
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("2 entries");
    expect(done.out).toContain("untested");
    expect(done.out).not.toContain("/Users/someone");
    expect([records("sources").length, records("imports").length]).toEqual([2, 1]);
    expect(readFileSync(join(root, "library.bib"), "utf8")).toBe(LIBRARY);
    expect(existsSync(join(root, ".stemma/reports", `import-${records("imports")[0]!.replace(".json", "")}.json`))).toBe(true);
    const checked = await run("validate");
    expect([checked.code, checked.out]).toEqual([0, expect.stringContaining("No record problems")]);

    const again = await run("import", "library.bib", "--kind", "biblatex");
    expect([again.code, again.out]).toEqual([0, expect.stringContaining("already imported")]);
    expect(records("sources")).toHaveLength(2);
    // A second import is asked for, and the keys are then in use.
    const second = await run("import", "library.bib", "--kind", "biblatex", "--again");
    expect([second.code, second.out]).toEqual([1, expect.stringContaining("adair2001")]);
    expect(records("sources")).toHaveLength(4);
  });

  test("a fault names its line and writes nothing", async () => {
    const { root, run, records } = await project();
    writeFileSync(join(root, "bad.bib"), "@book{a, title = {One}}\n@book{b, title {Two}}\n");
    const failed = await run("import", "bad.bib", "--kind", "biblatex", "--format", "json");
    expect(failed.code).toBe(5);
    expect(JSON.parse(failed.out)).toMatchObject({ error: { code: "import_parse_error" }, faults: [{ line: 2, entry: "b" }] });
    expect([records("sources"), records("imports")]).toEqual([[], []]);
    expect((await run("import", "library.bib")).code).toBe(2);
    expect((await run("import", "library.bib", "--kind", "bibtex")).code).toBe(2);
  });
});

describe("export", () => {
  test("writes a new file and its loss report, and never over a file or into the records", async () => {
    const { root, run, records } = await project();
    await run("import", "library.bib", "--kind", "biblatex");
    const batch = records("imports")[0]!.replace(".json", "");
    const done = await run("export", "--kind", "biblatex", "--batch", batch, "--out", "out/again.bib");
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(information("biblatex", readFileSync(join(root, "out/again.bib"), "utf8"))).toEqual(information("biblatex", LIBRARY));
    expect(JSON.parse(readFileSync(join(root, ".stemma/reports/export-biblatex.json"), "utf8"))).toEqual({ records: [], schema: "stemma.loss-report/0", target: "biblatex" });

    for (const out of ["library.bib", "records/sources/x.bib", "Manuscript/x.bib", "stemma.json"]) {
      const refused = await run("export", "--kind", "biblatex", "--out", out);
      expect([out, refused.code, refused.err]).toEqual([out, 5, expect.stringContaining("was not written")]);
    }
    expect(readFileSync(join(root, "library.bib"), "utf8")).toBe(LIBRARY);
    expect((await run("export", "--kind", "biblatex", "--batch", "imp-nothing", "--out", "n.bib")).code).toBe(5);
    expect((await run("export", "--kind", "biblatex")).code).toBe(2);
    expect((await run("export", "--kind", "biblatex", "--out", "n.bib", "--policy", "loose")).code).toBe(2);
  });

  test.skipIf(process.platform === "win32")("a link into the project's files is refused as that, and a refused export leaves the last report", async () => {
    const { root, run } = await project();
    await run("import", "library.bib", "--kind", "biblatex");
    mkdirSync(join(root, "records/sources"), { recursive: true });
    // A link to a directory, to a file not yet there, and to a directory not yet there, all among the records.
    symlinkSync(join(root, "records/sources"), join(root, "dirlink"));
    symlinkSync("records/sources/x.bib", join(root, "filelink.bib"));
    symlinkSync("records/nowhere", join(root, "dangling"));
    symlinkSync("round.bib", join(root, "round.bib"));
    writeFileSync(join(root, "plain"), "a file");
    expect((await run("export", "--kind", "biblatex", "--out", "first.bib")).code).toBe(0);
    const report = join(root, ".stemma/reports/export-biblatex.json");
    writeFileSync(report, "the last report");
    for (const [out, said] of [
      ["dirlink", "among the files"], ["dirlink/x.bib", "among the files"], ["filelink.bib", "among the files"], ["dangling/x.bib", "among the files"],
      [".stemma/reports/export-biblatex.json", "among the files"], ["first.bib", "already there"], ["round.bib", "cannot be written"], ["plain/x.bib", "cannot be written"],
    ]) {
      for (const policy of ["report", "strict"]) {
        const refused = await run("export", "--kind", "biblatex", "--out", out!, "--policy", policy);
        expect([out, refused.code, refused.err]).toEqual([out, 5, expect.stringContaining(said!)]);
      }
    }
    expect(readFileSync(report, "utf8")).toBe("the last report");
    expect(readdirSync(join(root, "records/sources")).filter((f) => f.endsWith(".bib"))).toEqual([]);
    expect(existsSync(join(root, "records/nowhere"))).toBe(false);
  });

  test("another format exits 1 with the loss, and strict writes only the report", async () => {
    const { root, run } = await project();
    await run("import", "library.bib", "--kind", "biblatex");
    const strict = await run("export", "--kind", "ris", "--out", "all.ris", "--policy", "strict", "--format", "json");
    expect(strict.code).toBe(5);
    expect(JSON.parse(strict.out)).toMatchObject({ error: { code: "strict_loss" }, loss: { target: "ris" } });
    expect(existsSync(join(root, "all.ris"))).toBe(false);
    expect(readFileSync(join(root, ".stemma/reports/export-ris.json"), "utf8")).toContain("legacy/biblatex/x-shelf");

    const reported = await run("export", "--kind", "ris", "--out", "all.ris");
    expect(reported.code).toBe(1);
    expect(reported.out).toContain("legacy/biblatex/x-shelf");
    expect(reported.out).not.toContain("/Users/someone");
    expect(readFileSync(join(root, "all.ris"), "utf8")).toContain("TI  - Weirs");
  });
});
