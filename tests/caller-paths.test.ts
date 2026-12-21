// A relative path the author gives is read from where they ran the command. The
// launchers start the command line in the plugin root, so they pass the author's
// own directory in STEMMA_CALLER_DIR. A path found in the project is still read
// from there, as before. All records are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "@stemma/records";
import { initProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";

let cli = "";
beforeAll(async () => {
  cli = await builtCli();
});

/** As the launcher runs it: in another directory (the plugin root), told where the author is. */
const run = (caller: string | undefined, ...args: string[]) => {
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  delete env.STEMMA_CALLER_DIR;
  if (caller !== undefined) env.STEMMA_CALLER_DIR = caller;
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args], { cwd: temporary(), env, stdin: "ignore" });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};

const setUp = () => {
  const root = join(temporary(), "reef");
  mkdirSync(root);
  initProject(root);
  const caller = temporary();
  writeFileSync(join(caller, "source.json"), canonical({ citation_key: "relative", type: "book", intake: "raw", admission: "candidate", title: { value: "An invented book" } }));
  writeFileSync(join(caller, "report.json"), JSON.stringify({ sentences: [] }));
  writeFileSync(join(caller, "batch.json"), "[]\n");
  writeFileSync(join(caller, "pages.txt"), "Page one.\fPage two.");
  return { root, caller };
};

describe("a relative path is read from where the command was run", () => {
  test("`record add --input` reads a file beside the author", () => {
    const { root, caller } = setUp();
    const done = run(caller, "record", "add", "source", "--input", "source.json", "--actor", "person:A", "--project", root);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("Added src-");
  });

  test("`report record --input` and `passage capture --input` find the file; what they then say is about its contents", () => {
    const { root, caller } = setUp();
    for (const args of [["report", "record", "--input", "report.json", "--actor", "person:A"], ["passage", "capture", "--input", "batch.json"]]) {
      const done = run(caller, ...args, "--project", root);
      expect(done.err).not.toContain("cannot be read");
    }
  });

  test("`source pages` reads the original beside the author", () => {
    const { root, caller } = setUp();
    const done = run(caller, "source", "pages", "pages.txt", "--project", root, "--format", "json");
    expect(done.err).toBe("");
    expect(done.code).toBe(0);
  });

  test("`source convert` reads its file beside the author", () => {
    const { root, caller } = setUp();
    writeFileSync(join(caller, "page.html"), "<!doctype html><html><body><main><h1>Invented</h1><p>An invented page.</p></main></body></html>");
    const done = run(caller, "source", "convert", "page.html", "--acquired-at", "2026-12-17T10:00:00Z", "--actor", "person:A", "--project", root);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("Wrote the source file");
  });

  test("a relative --project is the author's too", () => {
    const { root, caller } = setUp();
    const done = run(join(root, ".."), "record", "add", "source", "--input", join(caller, "source.json"), "--actor", "person:A", "--project", "reef");
    expect([done.code, done.err]).toEqual([0, ""]);
  });

  test("a path in the project is still read from the project, and a missing file names where it was looked for", () => {
    const { root, caller } = setUp();
    writeFileSync(join(root, "in-project.json"), readFileSync(join(caller, "source.json")));
    expect(run(caller, "record", "add", "source", "--input", "in-project.json", "--actor", "person:A", "--project", root).code).toBe(0);
    const missing = run(caller, "record", "add", "source", "--input", "nowhere.json", "--actor", "person:A", "--project", root);
    expect(missing.code).toBe(5);
    expect(missing.err).toContain(join(root, "nowhere.json"));
    expect(missing.err).toContain(join(caller, "nowhere.json"));
  });

  test("both launchers pass the author's directory before they move to the plugin root", () => {
    const sh = readFileSync(join(ROOT, "scripts/stemma.sh"), "utf8");
    expect(sh.indexOf("STEMMA_CALLER_DIR=$(pwd)")).toBeGreaterThan(-1);
    expect(sh.indexOf("STEMMA_CALLER_DIR=$(pwd)")).toBeLessThan(sh.indexOf('cd "$root"\n'));
    expect(readFileSync(join(ROOT, "scripts/stemma.ps1"), "utf8")).toContain("STEMMA_CALLER_DIR = (Get-Location -PSProvider FileSystem).ProviderPath");
  });
});
