import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogPut, type JsonObject, loadCorpus, sha256 } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { builtCli, temporary } from "./helpers.ts";
import { smallProject } from "./small-project.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";

const cli = builtCli(join(temporary(), "dist"));

async function run(args: string[]) {
  const path = await cli;
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, path, ...args]);
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

function putSegment(root: string, text: string): string {
  const path = `catalog/seg-${sha256(text)}.jsonl`;
  mkdirSync(join(root, "catalog"), { recursive: true });
  writeFileSync(join(root, path), text);
  return path;
}

/** Build the accepted catalog layout directly; this fixture never invokes migration. */
function convertedProject(root = smallProject()): { root: string; firstId: string; firstBody: JsonObject } {
  const { records } = readProject(root);
  const bodies = records.map((file) => JSON.parse(new TextDecoder().decode(file.bytes!)) as JsonObject);
  const firstBody = bodies.find((body) => body.kind === "citation")!;
  putSegment(root, bodies.map((body) => catalogPut(body)).join(""));
  for (const file of records) rmSync(join(root, file.path));
  return { root, firstId: String(firstBody.id), firstBody };
}

function git(root: string, ...args: string[]): string {
  const done = Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "core.hooksPath=/dev/null", ...args]);
  expect(done.exitCode, done.stderr.toString()).toBe(0);
  return done.stdout.toString().trim();
}

describe("catalog reader and record commands", () => {
  test("a catalog segment is required to select the converted layout", async () => {
    const root = smallProject();
    mkdirSync(join(root, "catalog"), { recursive: true });
    writeFileSync(join(root, "catalog", "cards.txt"), "project-owned catalog data\n");
    const before = loadCorpus(readProject(root));
    expect(before.byId.size).toBeGreaterThan(0);
    expect(before.catalog).toBeUndefined();
  });

  test("read and add through the CLI on a converted project without Git", async () => {
    const { root, firstId, firstBody } = convertedProject();
    const shown = await run(["record", "show", firstId, "--project", root, "--format", "json"]);
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain(firstId);

    writeFileSync(join(root, "duplicate.json"), JSON.stringify(firstBody));
    const duplicate = await run(["record", "add", String(firstBody.kind), "--input", "duplicate.json", "--project", root]);
    expect(duplicate.code).not.toBe(0);
    expect(duplicate.out + duplicate.err).toContain("already exists");
    const files = readdirSync(join(root, "catalog"));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^seg-[0-9a-f]{64}\.jsonl$/);
    const added = { ...firstBody, id: "cit-another00001" };
    writeFileSync(join(root, "another.json"), JSON.stringify({ ...added, quotation: undefined, locator: undefined }));
    const result = await run(["record", "add", "citation", "--input", "another.json", "--project", root]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(readdirSync(join(root, "catalog"))).toHaveLength(2);
    expect((await run(["record", "show", added.id, "--project", root])).code).toBe(0);
  });

  test("one malformed row is reported and an unrelated record is still readable", async () => {
    const { root, firstId } = convertedProject();
    const name = readdirSync(join(root, "catalog"))[0]!;
    const file = join(root, "catalog", name);
    const valid = readFileSync(file, "utf8");
    rmSync(file);
    const segment = putSegment(root, `{"id":"clm-malformed1"}\n${valid}`);
    const check = await run(["check", "--all", "--project", root, "--format", "json"]);
    expect(check.code, check.err).toBe(1);
    expect(check.out).toContain("catalog.incomplete");
    expect(check.out).toContain(`${segment}:1`);
    expect((await run(["record", "show", firstId, "--project", root])).code).toBe(0);
  });

  test("a pending save in a Git subfolder belongs to its original branch", async () => {
    const repository = temporary();
    const { root, firstId, firstBody } = convertedProject(smallProject(join(repository, "nested project")));
    git(repository, "init", "-b", "main");
    git(repository, "add", ".");
    git(repository, "commit", "-m", "Catalog");
    git(repository, "switch", "-c", "topic");
    const added = { ...firstBody, id: "cit-pending00001" };
    writeFileSync(join(root, "add.json"), JSON.stringify({ ...added, quotation: undefined, locator: undefined }));
    const result = await run(["record", "add", "citation", "--input", "add.json", "--project", root]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(readFileSync(join(root, ".gitattributes"), "utf8")).toContain("catalog/** text eol=lf");
    expect((await run(["record", "show", added.id, "--project", root])).code).toBe(0);
    git(repository, "switch", "main");
    expect((await run(["record", "show", firstId, "--project", root])).code).toBe(0);
    expect((await run(["record", "show", added.id, "--project", root])).code).toBe(5);
    git(repository, "switch", "topic");
    git(repository, "add", "nested project/catalog", "nested project/.gitattributes");
    git(repository, "commit", "-m", "Topic save");
    git(repository, "switch", "main");
    expect((await run(["record", "show", firstId, "--project", root])).code).toBe(0);
    git(repository, "switch", "topic");
    git(repository, "config", "core.autocrlf", "true");
    for (const segment of readdirSync(join(root, "catalog"))) rmSync(join(root, "catalog", segment));
    git(repository, "restore", "nested project/catalog");
    expect((await run(["record", "show", added.id, "--project", root])).code).toBe(0);
  });

  test("committed removal remains visible after another commit and clears after exact recovery", async () => {
    const { root } = convertedProject();
    git(root, "init", "-b", "main");
    git(root, "add", ".");
    git(root, "commit", "-m", "Catalog");
    const initial = git(root, "rev-parse", "HEAD");
    git(root, "rm", "-r", "catalog");
    git(root, "commit", "-m", "Accidentally removed the catalog");
    git(root, "commit", "--allow-empty", "-m", "Unrelated follow-up");
    const args = ["check", "--all", "--project", root, "--format", "json"];
    expect((await run(args)).out).toContain("Committed history lost the exact line");
    git(root, "restore", "--source", initial, "--worktree", "--staged", "catalog");
    git(root, "commit", "-m", "Recovered exact catalog");
    expect((await run(args)).out).not.toContain("Committed history lost the exact line");
  });

  test("migrate apply reports that conversion is not built and writes nothing", async () => {
    const root = smallProject();
    const before = readdirSync(join(root, "records", "citations"));
    const result = await run(["migrate", "--apply", "0".repeat(64), "--project", root, "--format", "json"]);
    expect(result.code).toBe(2);
    expect(result.out + result.err).toContain("not_built");
    expect(readdirSync(join(root, "records", "citations"))).toEqual(before);
    expect(readdirSync(root)).not.toContain("catalog");
  });
});
