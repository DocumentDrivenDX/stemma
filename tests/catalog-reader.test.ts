import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogPut, type JsonObject, loadCorpus } from "@stemma/records";
import { inputsChanged, readProject, scanInputs } from "@stemma/workspace";
import { builtCli, temporary } from "./helpers.ts";
import { catalogFixture, putSegment, smallProject } from "./small-project.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";

const cli = builtCli(join(temporary(), "dist"));

async function run(args: string[]) {
  const path = await cli;
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, path, ...args]);
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

function convertedProject(root = smallProject()): { root: string; firstId: string; firstBody: JsonObject } {
  const firstBody = catalogFixture(root).find((body) => body.kind === "citation")!;
  return { root, firstId: String(firstBody.id), firstBody };
}

function git(root: string, ...args: string[]): string {
  const done = Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "core.hooksPath=/dev/null", ...args]);
  expect(done.exitCode, done.stderr.toString()).toBe(0);
  return done.stdout.toString().trim();
}

describe("catalog reader and record commands", () => {
  test("init leaves a project's catalog binary bytes unchanged when committed", async () => {
    const root = temporary();
    const path = "catalog/photo.png";
    mkdirSync(join(root, "catalog"));
    writeFileSync(join(root, path), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 13, 10, 0xff]));
    git(root, "init", "-b", "main");
    git(root, "config", "core.autocrlf", "true");
    expect((await run(["init", "--project", root])).code).toBe(0);
    git(root, "add", ".gitattributes", path);
    git(root, "commit", "-m", "Keep the original binary");
    expect(git(root, "rev-parse", `HEAD:${path}`)).toBe(git(root, "hash-object", "--no-filters", path));
  });

  test("a catalog segment is required to select the converted layout", async () => {
    const root = smallProject();
    mkdirSync(join(root, "catalog"), { recursive: true });
    writeFileSync(join(root, "catalog", "cards.txt"), "project-owned catalog data\n");
    const before = loadCorpus(readProject(root));
    expect(before.byId.size).toBeGreaterThan(0);
    expect(before.catalog).toBeUndefined();
    const exported = await run(["export", "--kind", "ris", "--out", "catalog/x.ris", "--project", root]);
    expect(exported.code, exported.out + exported.err).toBe(1);
    expect(readFileSync(join(root, "catalog/x.ris"), "utf8")).toContain("TY  -");
    const reserved = await run(["export", "--kind", "ris", "--out", `catalog/seg-${"a".repeat(64)}.jsonl`, "--project", root]);
    expect(reserved.code).toBe(5);

    catalogFixture(root);
    const converted = readProject(root);
    expect(converted.catalog).toHaveLength(1);
    expect(loadCorpus(converted).catalog?.problems).toEqual([]);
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
    const scan = await scanInputs(root);
    const added = { ...firstBody, id: "cit-pending00001" };
    writeFileSync(join(root, "add.json"), JSON.stringify({ ...added, quotation: undefined, locator: undefined }));
    const result = await run(["record", "add", "citation", "--input", "add.json", "--project", root]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(readFileSync(join(root, ".gitattributes"), "utf8")).toContain("catalog/seg-*.jsonl text eol=lf");
    expect((await run(["record", "show", added.id, "--project", root])).code).toBe(0);
    expect(await inputsChanged(root, scan)).toBe(true);
    const topicScan = await scanInputs(root);
    git(repository, "switch", "main");
    expect(await inputsChanged(root, topicScan)).toBe(true);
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
    const combined = readdirSync(join(root, "catalog")).map((name) => readFileSync(join(root, "catalog", name), "utf8")).join("");
    git(repository, "rm", "-r", "nested project/catalog");
    putSegment(root, combined);
    git(repository, "add", "nested project/catalog");
    git(repository, "commit", "-m", "Combine the committed segments");
    const second = { ...added, id: "cit-pending00002" };
    writeFileSync(join(root, "add.json"), JSON.stringify({ ...second, quotation: undefined, locator: undefined }));
    expect((await run(["record", "add", "citation", "--input", "add.json", "--project", root])).code).toBe(0);
    const pending = JSON.parse(readFileSync(join(root, ".stemma/pending-catalog.json"), "utf8"));
    expect(pending.saves).toHaveLength(1);
    expect(git(repository, "status", "--short", "--", "nested project/catalog")).toContain(pending.saves[0].add[0]);
  });

  test("committed removal remains visible after another commit and clears after exact recovery", async () => {
    const { root } = convertedProject();
    git(root, "init", "-b", "main");
    git(root, "add", ".");
    git(root, "commit", "-m", "Catalog");
    const initial = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, "notes.txt"), "Unrelated change");
    git(root, "add", "notes.txt");
    git(root, "commit", "-m", "Rebased notes revert", "-m", `This reverts commit ${"f".repeat(initial.length)}.`);
    git(root, "rm", "-r", "catalog");
    git(root, "commit", "-m", "Accidentally removed the catalog");
    git(root, "commit", "--allow-empty", "-m", "Unrelated follow-up");
    mkdirSync(join(root, ".stemma"), { recursive: true });
    const oldCache = join(root, ".stemma", "catalog-history.json");
    const cached = JSON.stringify({ version: 5, commits: { [git(root, "rev-parse", "HEAD")]: { excused: [], voided: [], reverted: [] } } });
    writeFileSync(oldCache, cached);
    const args = ["check", "--all", "--project", root, "--format", "json"];
    expect((await run(args)).out).toContain("Committed history lost the exact line");
    expect(readFileSync(oldCache, "utf8")).toBe(cached);
    writeFileSync(join(root, "source.json"), JSON.stringify({ title: { value: "A new source" } }));
    const refused = await run(["record", "add", "source", "--input", "source.json", "--actor", "person:Fixture", "--project", root, "--format", "json"]);
    expect(refused.code).toBe(5);
    expect(refused.out + refused.err).toContain("catalog_problem");
    expect(refused.out + refused.err).toContain("Run `check`");
    expect(readProject(root).records).toEqual([]);
    git(root, "restore", "--source", initial, "--worktree", "--staged", "catalog");
    git(root, "commit", "-m", "Recovered exact catalog");
    expect((await run(args)).out).not.toContain("Committed history lost the exact line");
  });

  test("a later merge does not authorize an earlier revert of an unreachable save", async () => {
    const { root, firstBody } = convertedProject();
    git(root, "init", "-b", "main");
    git(root, "add", ".");
    git(root, "commit", "-m", "Catalog");
    git(root, "switch", "-c", "topic");
    const line = catalogPut({ ...firstBody, id: "cit-branch000001" });
    const segment = putSegment(root, line);
    git(root, "add", segment);
    git(root, "commit", "-m", "Topic save");
    const topic = git(root, "rev-parse", "HEAD");
    git(root, "switch", "main");
    putSegment(root, line);
    git(root, "add", segment);
    git(root, "commit", "-m", "Main save");
    git(root, "rm", segment);
    git(root, "commit", "-m", "Remove the main save", "-m", `This reverts commit ${topic}.`);
    git(root, "merge", "--no-ff", "-s", "ours", "topic", "-m", "Join topic history");
    const args = ["check", "--all", "--project", root, "--format", "json"];
    expect((await run(args)).out).toContain("Committed history lost the exact line");
    git(root, "restore", "--source", topic, "--worktree", "--staged", segment);
    git(root, "commit", "-m", "Restore the lost segment");
    expect((await run(args)).out).not.toContain("Committed history lost the exact line");
  });

  test("repairing a segment with a blank row and a torn tail clears the finding", async () => {
    const { root } = convertedProject();
    git(root, "init", "-b", "main");
    git(root, "add", ".");
    git(root, "commit", "-m", "Catalog");
    const initial = git(root, "rev-parse", "HEAD");
    const segment = `catalog/${readdirSync(join(root, "catalog"))[0]!}`;
    const [first, second] = readFileSync(join(root, segment), "utf8").split("\n");
    writeFileSync(join(root, segment), `${first}\n\n${second!.slice(0, 10)}`);
    git(root, "add", segment);
    git(root, "commit", "-m", "Damage the catalog segment");
    const args = ["check", "--all", "--project", root, "--format", "json"];
    expect((await run(args)).out).toContain("Committed history lost the exact line");
    git(root, "restore", "--source", initial, "--worktree", "--staged", segment);
    git(root, "commit", "-m", "Restore the exact catalog bytes");
    const repaired = await run(args);
    expect(repaired.out).not.toContain("Committed history lost the exact line");
    expect(repaired.out).not.toContain("history_unavailable");
  });

  test("keep resolves a clash by explicitly superseding both heads", async () => {
    const { root, firstId, firstBody } = convertedProject();
    const initial = loadCorpus(readProject(root)).catalog!.heads.find((head) => head.id === firstId)!;
    const line = catalogPut({ ...firstBody, x: { variant: "topic" } }, []);
    const topic = JSON.parse(line).digest as string;
    putSegment(root, line);
    const check = await run(["check", "--all", "--project", root, "--format", "json"]);
    expect(check.out).toContain("record.clash");
    expect(check.out).toContain(topic);
    expect(check.out).toContain(initial.digest);
    const kept = await run(["record", "edit", firstId, "--keep", topic, "--actor", "person:Fixture", "--project", root, "--format", "json"]);
    expect(kept.code, kept.out + kept.err).toBe(0);
    const heads = loadCorpus(readProject(root)).catalog!.heads.filter((head) => head.id === firstId);
    expect(heads).toHaveLength(1);
    expect(heads[0]!.prev).toEqual([initial.digest, topic].sort());
    expect(kept.out).toContain(heads[0]!.digest);
    expect(heads[0]!.body.x).toEqual({ variant: "topic" });
  });

  test("keep can select a reverted version from reachable history and acknowledge a returned line", async () => {
    const { root, firstId, firstBody } = convertedProject();
    git(root, "init", "-b", "main");
    git(root, "add", ".");
    git(root, "commit", "-m", "Catalog");
    const initial = loadCorpus(readProject(root)).catalog!.heads.find((head) => head.id === firstId)!;
    const line = catalogPut({ ...firstBody, x: { variant: "future" } }, [initial.digest]);
    const edit = JSON.parse(line).digest as string;
    const segment = putSegment(root, line);
    git(root, "add", segment);
    git(root, "commit", "-m", "Original save");
    const original = git(root, "rev-parse", "HEAD");
    git(root, "revert", "--no-edit", original);
    const keep = ["record", "edit", firstId, "--keep", edit, "--actor", "person:Fixture", "--project", root, "--format", "json"];
    const kept = await run(keep);
    expect(kept.code, kept.out + kept.err).toBe(0);
    // Put the exact reverted line back on the branch and commit only that segment.
    putSegment(root, line);
    git(root, "add", segment);
    git(root, "commit", "-m", "Returned original line");
    expect((await run(["check", "--all", "--project", root, "--format", "json"])).out).toContain("catalog.revert_resurrected");
    expect((await run([...keep, "--after-revert", initial.digest])).code).toBe(5);
    const fixed = await run([...keep, "--after-revert", edit]);
    expect(fixed.code, fixed.out + fixed.err).toBe(0);
    const head = loadCorpus(readProject(root)).catalog!.heads.find((item) => item.id === firstId)!;
    expect(head.after).toEqual([edit]);
    expect((await run(["record", "show", firstId, "--project", root])).code).toBe(0);
    git(root, "add", "catalog", ".gitattributes");
    git(root, "commit", "-m", "Acknowledge reverted version");
    expect((await run(["check", "--all", "--project", root, "--format", "json"])).out).not.toContain("catalog.revert_resurrected");
  });

  test("plan and report commands publish their logical records to catalog segments", async () => {
    const { root } = convertedProject();
    const args = ["--project", root, "--format", "json"];
    writeFileSync(join(root, "outline.json"), JSON.stringify({
      plan_type: "outline", body: "An invented outline.", chapters: [{ title: "The invented reef" }],
    }));
    const plan = await run(["plan", "record", "--input", "outline.json", "--actor", "person:Fixture", ...args]);
    expect(plan.code, plan.out + plan.err).toBe(0);
    const bundle = await run(["plan", "bundle", ...args]);
    expect(bundle.code, bundle.out + bundle.err).toBe(0);
    expect(bundle.out).toContain("An invented outline.");
    writeFileSync(join(root, "report-records.json"), JSON.stringify({
      claims: [{ ref: "reef", text: "The reef was deeper.", role: "claim" }],
      sentences: [{ text: "The reef was deeper.", cites: ["psg-onepage00001"], claims: ["reef"] }],
    }));
    const records = await run(["report", "record", "--input", "report-records.json", "--actor", "person:Fixture", ...args]);
    expect(records.code, records.out + records.err).toBe(0);
    expect(JSON.parse(records.out).written).toHaveLength(2);
    const built = await run(["build", "report", "report", ...args]);
    expect(built.code, built.out + built.err).toBeLessThan(2);
    expect(readProject(root).records).toEqual([]);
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
