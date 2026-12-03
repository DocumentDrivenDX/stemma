// The release file (SD-010 BR-1015; FEAT-010 DST-07): the command line as one
// file, run alone with the pinned Bun, its digest, the release step that attaches
// it, and the instructions for other repositories' CI.
import { beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ISOLATION_FLAGS, PINNED_BUN } from "../packages/cli/src/runtime.ts";
import { buildReleaseFile, DIGEST_FILE, licenses, RELEASE_FILE } from "../scripts/release-file.ts";
import { builtCli, copyExample, ROOT, temporary, WINDOWS } from "./helpers.ts";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
/** The start flags as the Linux workflow and the instructions write them. */
const POSIX_FLAGS = "--no-install --no-env-file --config=/dev/null";

describe("the release file", () => {
  let dir = "";
  let digest = "";
  let text = "";
  beforeAll(async () => {
    dir = join(temporary(), "release");
    digest = await buildReleaseFile(dir);
    text = readFileSync(join(dir, RELEASE_FILE), "utf8");
  }, 60_000);

  test("is one file with its SHA-256 beside it, in the format sha256sum reads", () => {
    expect(readdirSync(dir).sort()).toEqual([RELEASE_FILE, DIGEST_FILE]);
    expect(createHash("sha256").update(text).digest("hex")).toBe(digest);
    expect(readFileSync(join(dir, DIGEST_FILE), "utf8")).toBe(`${digest}  ${RELEASE_FILE}\n`);
  });

  test("keeps Bun's first line, and carries the licenses of what is bundled in it", () => {
    expect(text.split("\n")[0]).toBe("// @bun");
    for (const [name, license] of licenses()) {
      expect(text).toContain(`// ==== ${name}`);
      expect(text).toContain(`// ${license.split("\n").find((line) => line.trim())!}`);
    }
    // The PDF reader is inside it, not in a chunk beside it.
    expect(text).not.toMatch(/from ["']\.\/[^"']+\.js["']|import\(["']\.\/[^"']+\.js["']\)/);
  });

  test("is the same file when built again", async () => {
    expect(await buildReleaseFile(join(temporary(), "again"))).toBe(digest);
  }, 60_000);

  // Alone in a folder, started from another empty folder, it gives the report the plugin's bundle gives.
  test("runs check alone with the pinned Bun, with the plugin bundle's report", async () => {
    const alone = join(temporary(), "alone");
    mkdirSync(alone);
    cpSync(join(dir, RELEASE_FILE), join(alone, RELEASE_FILE));
    const empty = temporary();
    const plugin = await builtCli();
    const run = (file: string, project: string) => {
      const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, file, "check", "--project", project, "--format", "json"], { cwd: empty, stdout: "pipe", stderr: "pipe" });
      const report = JSON.parse(done.stdout.toString()) as { body: unknown };
      return { code: done.exitCode, body: report.body };
    };
    const ours = run(join(alone, RELEASE_FILE), copyExample(join(temporary(), "a")));
    const theirs = run(plugin, copyExample(join(temporary(), "b")));
    expect(ours.code).toBe(theirs.code);
    expect(ours.code).toBeLessThanOrEqual(1);
    expect(ours.body).toEqual(theirs.body);
    const version = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, join(alone, RELEASE_FILE), "version"], { cwd: empty, stdout: "pipe" });
    expect(version.stdout.toString()).toContain(`needs Bun ${PINNED_BUN}`);
  }, 120_000);
});

describe("the release-tag run attaches it (ADR-007)", () => {
  interface Step { name?: string; run?: string; uses?: string }
  interface Job { steps: Step[]; needs?: string[]; permissions?: Record<string, string> }
  const workflow = Bun.YAML.parse(read(".github/workflows/publish.yml")) as { permissions: Record<string, string>; jobs: Record<string, Job> };
  const { release, attach } = workflow.jobs as Record<string, Job>;
  const built = workflow.jobs["release-file"]!;

  test("builds it with the release-file script and runs check with it, holding read access only", () => {
    expect(release!.steps.map((step) => step.name ?? step.uses)).toEqual(["Create the tag's release if it has none"]);
    expect([workflow.permissions, built.permissions]).toEqual([{ contents: "read" }, undefined]);
    const build = built.steps.find((step) => step.run?.includes("dev.sh release-file"))!;
    expect(build.run).toContain(`${POSIX_FLAGS} "$out/stemma.js"`);
    expect(build.run).toContain("check --project");
  });

  test("attaches it after the release exists, in a job that runs no code from the repository", () => {
    expect([attach!.needs, attach!.permissions]).toEqual([["release", "release-file"], { contents: "write" }]);
    expect(attach!.steps.some((step) => step.uses?.startsWith("actions/checkout"))).toBe(false);
    expect(attach!.steps.map((step) => step.name ?? step.uses?.split("@")[0])).toEqual([
      "actions/download-artifact", "Attach it to the release, never replacing a different file",
    ]);
  });

  // The step runs on Linux; here it is run with a Unix shell and a stand-in `gh`.
  test.skipIf(WINDOWS)("attaches both files, says so when the same file is there, and never replaces a different one", () => {
    const script = attach!.steps.find((step) => step.name === "Attach it to the release, never replacing a different file")!.run!;
    for (const [attached, code, uploaded] of [[undefined, 0, true], ["same", 0, false], ["other", 1, false]] as const) {
      const root = temporary();
      const bin = join(root, "bin");
      mkdirSync(bin);
      const work = join(root, "release-file");
      mkdirSync(work);
      writeFileSync(join(work, RELEASE_FILE), "code\n");
      writeFileSync(join(work, DIGEST_FILE), `${"a".repeat(64)}  ${RELEASE_FILE}\n`);
      const held = attached === undefined ? "" : attached === "same" ? `${"a".repeat(64)}  ${RELEASE_FILE}` : `${"b".repeat(64)}  ${RELEASE_FILE}`;
      // `gh release download --output <file>` writes the held digest, or fails when there is none; `upload` records its arguments.
      writeFileSync(join(bin, "gh"), `#!/bin/sh
case "$2" in
  download) [ -n "${held}" ] || exit 1; while [ "$1" != --output ]; do shift; done; echo "${held}" > "$2" ;;
  upload) echo "$@" > "${root}/uploaded" ;;
esac
`);
      chmodSync(join(bin, "gh"), 0o755);
      const done = Bun.spawnSync(["bash", "-e", "-c", script], {
        cwd: work, env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_REF_NAME: "v9.9.9", GITHUB_REPOSITORY: "example/stemma" }, stdout: "pipe", stderr: "pipe",
      });
      expect([attached, done.exitCode]).toEqual([attached, code]);
      let sent = "";
      try { sent = readFileSync(join(root, "uploaded"), "utf8"); } catch { /* nothing was uploaded */ }
      expect([attached, sent !== ""]).toEqual([attached, uploaded]);
      if (uploaded) expect(sent.trim()).toBe(`release upload v9.9.9 --repo example/stemma ${RELEASE_FILE} ${DIGEST_FILE}`);
    }
  });
});

describe("the instructions for another repository's CI", () => {
  const doc = read("docs/release-file.md");

  test("give the download address of both files, the pinned Bun and the start flags", () => {
    for (const file of [RELEASE_FILE, DIGEST_FILE]) {
      expect(doc).toContain(`https://github.com/DocumentDrivenDX/stemma/releases/download/v<version>/${file}`);
    }
    expect(doc).toContain(`**Bun ${PINNED_BUN}**`);
    expect(doc).toContain(`bun ${POSIX_FLAGS} stemma.js check`);
    expect(doc).toContain(`BUN_VERSION: "${PINNED_BUN}"`);
  });

  test("pin the Linux Bun archive by the digest the launcher pins", () => {
    const launcher = read("scripts/stemma.sh");
    const pinned = /platform=linux-x64-baseline\n\s*integrity='([^']+)'/.exec(launcher)![1]!;
    expect(doc).toContain(`BUN_SHA512: "${pinned}"`);
    expect(doc).toContain("@oven/bun-linux-x64-baseline/-/bun-linux-x64-baseline-$BUN_VERSION.tgz");
  });

  test("the example step fails only when the check could not run", () => {
    expect(doc).toContain('[ "$code" -le 1 ] || exit "$code"');
    expect(doc).toContain('sha256sum --check --strict');
  });
});
