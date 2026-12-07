// The two launchers and the hosted workflows, read as text (SD-010; ADR-007).
// Nothing here runs PowerShell or a workflow.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ISOLATION_FLAGS, PINNED_BUN } from "../packages/cli/src/runtime.ts";
import { LAUNCHERS } from "../scripts/build.ts";
import { ROOT } from "./helpers.ts";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("the PowerShell launcher says what the shell launcher says", () => {
  const sh = read("scripts/stemma.sh");
  const ps1 = read("scripts/stemma.ps1");

  test("the same Bun, from the same address, with the same Windows digest", () => {
    expect(ps1).toContain(`$version = '${PINNED_BUN}'`);
    const windows = /platform=(windows-x64-baseline)\n\s+integrity='([^']+)'/.exec(sh)!;
    expect(ps1).toContain(`$platform = '${windows[1]}'`);
    expect(ps1).toContain(`$integrity = '${windows[2]}'`);
    const address = /url="(https:[^"]+)"/.exec(sh)![1]!;
    expect(ps1).toContain(`$url = "${address}"`);
  });

  test("Bun is started with every isolation flag, and the data directory is passed on", () => {
    // The same flags, but for the name of the empty file, which is Windows's own.
    const flags = ISOLATION_FLAGS.map((f) => (f.startsWith("--config=") ? "--config=NUL" : f));
    expect(ps1).toContain(`$isolation = @(${flags.map((f) => `'${f}'`).join(", ")})`);
    expect(ps1).toContain("STEMMA_DATA = $data");
  });

  test("it checks the digest before it unpacks, fetches nothing for `mcp`, and changes no setting of the computer", () => {
    expect(ps1.indexOf("$actual -cne $integrity")).toBeGreaterThan(0);
    expect(ps1.indexOf("$actual -cne $integrity")).toBeLessThan(ps1.indexOf("'-xzf'"));
    expect(ps1.indexOf("$rest[0] -ceq 'mcp') { Stop-Stemma")).toBeLessThan(ps1.indexOf("DownloadFile("));
    for (const never of [/Set-ExecutionPolicy/i, /-ExecutionPolicy/i, /SetEnvironmentVariable/i, /\$env:\w+\s*=[^=]/i, /Set-ItemProperty|HKLM:|HKCU:/i]) {
      expect(ps1).not.toMatch(never);
    }
  });

  test("it is ASCII, which Windows PowerShell reads as written", () => {
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(ps1)).toBe(true);
  });

  test("the plugin ships both, and the skill says when to use each", () => {
    expect([...LAUNCHERS]).toEqual(["scripts/stemma.sh", "scripts/stemma.ps1"]);
    const skill = read("skills/stemma/SKILL.md");
    expect(skill).toContain('powershell -NoProfile -File "${CLAUDE_PLUGIN_ROOT}\\scripts\\stemma.ps1" "${CLAUDE_PLUGIN_DATA}" <command>');
    expect(skill).not.toMatch(/-ExecutionPolicy/i);
  });
});

describe("hosted runs are for release tags only, and advisory (ADR-007)", () => {
  interface Workflow { on: unknown; permissions?: unknown; jobs: Record<string, { needs?: unknown; permissions?: unknown; steps: { run?: string; uses?: string }[] }> }
  const names = readdirSync(join(ROOT, ".github/workflows"));
  const workflow = (name: string) => Bun.YAML.parse(read(`.github/workflows/${name}`)) as Workflow;

  test("a release tag starts every workflow, and only the test run may also be started by hand", () => {
    expect(names.sort()).toEqual(["publish.yml", "rebuild-report.yml", "tests.yml"]);
    for (const name of names) {
      const byHand = name === "tests.yml" ? { workflow_dispatch: null } : {};
      expect([name, workflow(name).on]).toEqual([name, { push: { tags: ["v*"] }, ...byHand }]);
    }
  });

  test("every action is pinned to a commit", () => {
    for (const name of names) {
      for (const step of Object.values(workflow(name).jobs).flatMap((job) => job.steps)) {
        if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  test("publishing depends on no other job and no other workflow", () => {
    const publish = workflow("publish.yml");
    // Only the job that attaches the release file waits, for the release and for the file it attaches.
    expect(Object.entries(publish.jobs).flatMap(([name, job]) => (job.needs === undefined ? [] : [[name, job.needs]])))
      .toEqual([["attach", ["release", "release-file"]]]);
    // What it does, not what its comments say: it runs no test.
    expect(JSON.stringify(publish)).not.toMatch(/workflow_run|tests\.yml|dev\.sh (?:tests|all|check)/);
  });

  // The step runs on Linux; here it is run with a Unix shell and Unix paths.
  test.skipIf(process.platform === "win32")("publishing still succeeds when another plugin was published meanwhile, and stops if stemma was", () => {
    const steps = workflow("publish.yml").jobs.publish!.steps as { name?: string; run?: string }[];
    const script = steps.find((step) => step.name === "Commit and push")!.run!;
    for (const [theirs, accepted] of [["plugins/helix/file", true], ["plugins/stemma/file", false]] as const) {
      const root = mkdtempSync(join(tmpdir(), "stemma-publish-"));
      const env = { PATH: process.env.PATH!, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GITHUB_REF_NAME: "v9.9.9", GITHUB_REPOSITORY: "example/stemma", GITHUB_SHA: "0".repeat(40) };
      const sh = (cwd: string, command: string) => Bun.spawnSync(["bash", "-e", "-c", command], { cwd, env, stdout: "pipe", stderr: "pipe" });
      const commit = (path: string, text: string) =>
        `mkdir -p ${dirname(path)} && echo ${text} > ${path} && git add -A && git -c user.name=a -c user.email=a@example.invalid commit -qm ${text}`;
      expect(sh(root, `git init -q --bare -b main market.git && git clone -q market.git other 2>/dev/null && cd other && git checkout -qb main && ${commit("plugins/stemma/file", "old")} && git push -q origin main`).exitCode).toBe(0);
      // The release's shallow checkout, then someone else's push, then its own change.
      expect(sh(root, `git clone -q --depth 1 file://${root}/market.git release`).exitCode).toBe(0);
      expect(sh(join(root, "other"), `${commit(theirs, "theirs")} && git push -q origin main`).exitCode).toBe(0);
      expect(sh(join(root, "release"), "echo new > plugins/stemma/file").exitCode).toBe(0);
      expect([theirs, sh(join(root, "release"), script).exitCode === 0]).toEqual([theirs, accepted]);
      const published = sh(root, "git -C market.git show main:plugins/stemma/file").stdout.toString().trim();
      expect(published).toBe(accepted ? "new" : "theirs");
      if (accepted) expect(sh(root, `git -C market.git show main:${theirs}`).stdout.toString().trim()).toBe("theirs");
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the test workflow can publish and push nothing, and runs on all three systems", () => {
    const tests = workflow("tests.yml");
    expect(tests.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(tests.jobs)) expect([job.permissions, job.needs]).toEqual([undefined, undefined]);
    const text = read(".github/workflows/tests.yml");
    expect(text).not.toMatch(/secrets\.|github\.token|git push|\bgh |publish-plugin|upload-artifact|create-github-app-token/);
    for (const system of ["ubuntu-24.04", "macos-15", "windows-2025"]) expect(text).toContain(system);
  });
});
