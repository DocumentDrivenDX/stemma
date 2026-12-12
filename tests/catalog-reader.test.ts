import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogPut, loadCorpus, sha256 } from "@stemma/records";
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

/** Build the accepted catalog layout directly; this fixture never invokes migration. */
function convertedProject(): { root: string; firstId: string; firstBody: Record<string, unknown> } {
  const root = smallProject();
  const content = readProject(root);
  const first = content.records.find((file) => file.bytes)!;
  const body = JSON.parse(readFileSync(join(root, first.path), "utf8")) as Record<string, unknown>;
  const line = catalogPut(body, []);
  const name = `seg-${sha256(line)}.jsonl`;
  mkdirSync(join(root, "catalog"), { recursive: true });
  writeFileSync(join(root, "catalog", name), line);
  for (const file of content.records) rmSync(join(root, file.path), { force: true });
  return { root, firstId: String(body.id), firstBody: body };
}

describe("catalog reader and record commands", () => {
  test("a catalog segment is required to select the converted layout", async () => {
    const root = smallProject();
    mkdirSync(join(root, "catalog"), { recursive: true });
    writeFileSync(join(root, "catalog", "cards.txt"), "project-owned catalog data\n");
    const before = loadCorpus(readProject(root));
    expect(before.byId.size).toBeGreaterThan(0);
    expect(before.records.some((file) => file.unreadable === "catalog_incomplete")).toBe(false);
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
