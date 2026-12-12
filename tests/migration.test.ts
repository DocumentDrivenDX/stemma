import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { canonical, fileDigest, loadCorpus, splitFrontMatter, serializeManifest } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { smallProject, SMALL_CITATION } from "./small-project.ts";

const executable = builtCli(join(temporary(), "dist"));
const json = "--format=json";
function git(root: string, ...args: string[]): string {
  const run = Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  return run.stdout.toString().trim();
}

function commit(root: string, message: string): void {
  git(root, "add", "--", ".");
  git(root, "commit", "-m", message);
}

function project(setup?: (root: string) => void): string {
  const root = smallProject();
  writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\n");
  setup?.(root);
  git(root, "init", "-b", "main");
  commit(root, "Legacy project");
  return root;
}

async function run(root: string, ...args: string[]) {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, await executable, ...args, "--project", root]);
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

interface Plan {
  digest: string;
  add: string[];
  replace: string[];
  remove: string[];
  left: { path: string; reason: string }[];
}

async function list(root: string): Promise<Plan> {
  const result = await run(root, "migrate", "--list", json);
  expect(result.code, result.out + result.err).toBe(0);
  return JSON.parse(result.out) as Plan;
}

async function apply(root: string, plan: Plan) {
  const result = await run(root, "migrate", "--apply", plan.digest, json);
  expect(result.code, result.out + result.err).toBe(0);
  return JSON.parse(result.out) as { written: string[]; removed: string[] };
}

describe("catalog migration", () => {
  test.each([false, true])("a Git reset restores legacy reads and saves (committed: %s)", async (committed) => {
    const root = project();
    const legacy = git(root, "rev-parse", "HEAD");
    await apply(root, await list(root));
    if (committed) commit(root, "Convert");
    git(root, "reset", "--hard", legacy);
    git(root, "clean", "-fd");
    const patch = join(temporary(), "edit.json");
    writeFileSync(patch, JSON.stringify({ set: { x: { exemplar: "Legacy edit" } } }));
    const shown = await run(root, "record", "show", SMALL_CITATION);
    expect(shown.code, shown.out + shown.err).toBe(0);
    expect((await list(root)).add.some((path) => path.startsWith("catalog/"))).toBe(true);
    const edited = await run(root, "record", "edit", SMALL_CITATION, "--input", patch, "--actor", "person:Fixture");
    expect(edited.code, edited.out + edited.err).toBe(0);
    expect(loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x).toEqual({ exemplar: "Legacy edit" });
    expect(existsSync(join(root, ".stemma/pending-catalog.json"))).toBe(false);
  });

  test("Git ignore rules block migration output and flag even committed segments", async () => {
    const root = project();
    const plan = await list(root);
    const ignore = join(root, ".git", "info", "exclude");
    mkdirSync(join(root, ".git", "info"), { recursive: true });
    const segment = plan.add.find((path) => path.startsWith("catalog/"))!;
    writeFileSync(ignore, "catalog/\n**/text.md\n.gitattributes\n");
    for (const args of [["--list"], ["--apply", plan.digest]]) {
      const refused = await run(root, "migrate", ...args, json);
      expect(refused.code).toBe(5);
      for (const path of plan.add) expect(refused.out).toContain(path);
      expect(refused.out).toContain("info/exclude");
      expect(git(root, "status", "--porcelain")).toBe("");
    }
    writeFileSync(ignore, "");
    await apply(root, plan);
    commit(root, "Convert");
    writeFileSync(ignore, "catalog/\n");
    const check = await run(root, "check", "--all", json);
    expect(check.out).toContain("ignored_segment");
    expect(check.out).toContain(segment);
    expect(check.out).toContain("info/exclude");
  });

  test("recovery checks for a new Git ignore rule before publishing or removing files", async () => {
    const root = project();
    const plan = await list(root);
    await interrupt(root, plan, "journal");
    mkdirSync(join(root, ".git", "info"), { recursive: true });
    const ignore = join(root, ".git", "info", "exclude");
    writeFileSync(ignore, "catalog/\n");
    const refused = await run(root, "migrate", "--apply", plan.digest, json);
    expect(refused.code).toBe(5);
    expect(refused.out).toContain("info/exclude");
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(true);
    expect(plan.add.every((path) => !existsSync(join(root, path)))).toBe(true);
    expect(plan.remove.every((path) => existsSync(join(root, path)))).toBe(true);
    writeFileSync(ignore, "");
    await apply(root, plan);
  });

  test("lists the exact changed paths, keeps part and record contents, and can be applied only once", async () => {
    const root = project((root) => {
      mkdirSync(join(root, "catalog"));
      writeFileSync(join(root, "catalog", "photo.png"), Buffer.from([0, 13, 10, 0xff]));
      const record = readProject(root).records[0]!;
      mkdirSync(join(root, "records", "old exports"));
      renameSync(join(root, record.path), join(root, "records", "old exports", "unusual name.json"));
      const source = readProject(root).sources.find((file) => file.path.endsWith("pages/p0000.md"))!;
      const path = join(root, source.path);
      const text = readFileSync(path, "utf8").replace(/(\S+) (\S+)\n$/, "$1\r$2\n");
      writeFileSync(path, text);
      const manifest = join(root, source.path.split("/").slice(0, 2).join("/"), "source.md");
      const split = splitFrontMatter(readFileSync(manifest, "utf8"));
      if ("problem" in split) throw new Error(split.problem);
      const pages = split.front.pages as { index: number; file: string; sha256: string }[];
      pages.find((page) => page.index === 0)!.sha256 = fileDigest(text);
      writeFileSync(manifest, serializeManifest({ ...split.front, pages }, split.body));
    });
    const before = loadCorpus(readProject(root));
    const plan = await list(root);
    expect(git(root, "status", "--porcelain")).toBe("");
    expect(existsSync(join(root, ".stemma"))).toBe(false);
    const done = await apply(root, plan);
    expect(done.written.sort()).toEqual([...plan.add, ...plan.replace].sort());
    expect(done.removed.sort()).toEqual(plan.remove.toSorted());
    expect((await apply(root, plan)).written).toEqual([]);
    const after = loadCorpus(readProject(root));
    expect([...after.byId.keys()].sort()).toEqual([...before.byId.keys()].sort());
    expect(after.byId.get(SMALL_CITATION)?.data).toEqual(before.byId.get(SMALL_CITATION)?.data);
    for (const [id, source] of before.texts) {
      expect(after.texts.get(id)?.parts.map((part) => [part.front, part.blocks])).toEqual(source.parts.map((part) => [part.front, part.blocks]));
    }
    expect(readFileSync(join(root, "catalog/photo.png"))).toEqual(Buffer.from([0, 13, 10, 0xff]));
    expect((await run(root, "record", "show", SMALL_CITATION)).code).toBe(0);
  });

  test("leaves damaged and unheld text, and rejects dirty or stale plans", async () => {
    let missing: { path: string; bytes: Uint8Array } | undefined;
    const root = project((root) => {
      const parts = readProject(root).sources.filter((file) => /\/(pages|sections)\//.test(file.path));
      missing = { path: parts[0]!.path, bytes: parts[0]!.bytes! };
      rmSync(join(root, parts[0]!.path));
    });
    const planned = await list(root);
    expect(planned.left.length).toBeGreaterThan(0);
    writeFileSync(join(root, "uncommitted.txt"), "Uncommitted work");
    expect((await run(root, "migrate", "--apply", planned.digest, json)).out).toContain("migration_refused");
    expect(readProject(root).catalog).toBeUndefined();
    commit(root, "Keep the new file");
    expect((await run(root, "migrate", "--apply", planned.digest, json)).out).toContain("stale_input");
    const fresh = await list(root);
    await apply(root, fresh);
    expect(readProject(root).sources.some((file) => /\/(pages|sections)\//.test(file.path))).toBe(true);
    commit(root, "Convert what is held");
    writeFileSync(join(root, missing!.path), missing!.bytes);
    commit(root, "Restore the recorded part");
    const restored = await list(root);
    expect(restored.remove).toContain(missing!.path);
    await apply(root, restored);
    expect(readProject(root).sources.some((file) => /\/(pages|sections)\//.test(file.path))).toBe(false);
  });

  test("leaves private source text and stray files in place and still reports strays", async () => {
    let part: string;
    let directory: string;
    const stray = "records/citations/notes.txt";
    const root = project((root) => {
      part = readProject(root).sources.find((file) => /\/(pages|sections)\//.test(file.path))!.path;
      directory = part.split("/").slice(0, 2).join("/");
      writeFileSync(join(root, ".gitignore"), `.stemma/\nbuild/\n${part}\n`);
      writeFileSync(join(root, stray), "private notes");
    });
    const bytes = readFileSync(join(root, part!));
    const plan = await list(root);
    expect(plan.left).toContainEqual({ path: directory!, reason: "Some source text files are kept out of Git." });
    expect(plan.left.some(({ path }) => path === stray)).toBe(true);
    expect(plan.remove.some((path) => path.startsWith(directory! + "/"))).toBe(false);
    await apply(root, plan);
    expect(readFileSync(join(root, part!))).toEqual(bytes);
    expect(existsSync(join(root, directory!, "text.md"))).toBe(false);
    const checked = await run(root, "check", "--all", json);
    expect(checked.out).toContain("record_misplaced");
    expect(checked.out).toContain(stray);
    commit(root, "Convert what can be shared");
    expect((await list(root)).left.some(({ path }) => path === stray)).toBe(true);
  });

  test.skipIf(process.platform === "win32")("a list names all invalid records and tells the author how to fix unusual names", async () => {
    const names = ["broken.json", "missing-kind.json", "line\nbreak.json", "cafe\u0301.json"];
    const root = project((root) => {
      const other = readProject(root).records[0]!.bytes!;
      writeFileSync(join(root, "records", names[0]!), "{missing");
      writeFileSync(join(root, "records", names[1]!), canonical({ id: "clm-missing00001" }));
      for (const path of names.slice(2)) writeFileSync(join(root, "records", path), other);
    });
    const refused = await run(root, "migrate", "--list", json);
    expect(refused.code).toBe(5);
    const { message } = JSON.parse(refused.out).error;
    for (const path of names) expect(message).toContain(JSON.stringify(`records/${path}`));
    expect(message).toContain("line break or other control character");
    expect(message).toContain("decomposed Unicode");
    expect(existsSync(join(root, ".stemma"))).toBe(false);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test.each([{ kind: "claim", id: "" }, { id: "clm-malformed" }])("rejects a malformed legacy record %j before staging", async (body) => {
    const root = project((root) => {
      writeFileSync(join(root, "records/citations/invalid.json"), canonical(body));
    });
    const result = await run(root, "migrate", "--list", json);
    expect(result.code).toBe(5);
    expect(result.out).toContain("kind and a nonempty ID");
    expect(existsSync(join(root, ".stemma"))).toBe(false);
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test("refuses an ignored record that Git cannot recover", async () => {
    const root = project((root) => {
      const existing = readProject(root).records[0]!;
      writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\nrecords/ignored.json\n");
      const body = JSON.parse(readFileSync(join(root, existing.path), "utf8"));
      writeFileSync(join(root, "records/ignored.json"), canonical({ ...body, id: `${String(body.id).split("-")[0]}-ignored00001` }));
    });
    const result = await run(root, "migrate", "--list", json);
    expect(result.code).toBe(5);
    expect(result.out).toContain("does not match a committed file");
    expect(readProject(root).catalog).toBeUndefined();
  });

  test.skipIf(process.platform === "win32")("refuses a linked legacy record before writing", async () => {
    const root = project((root) => {
      const record = readProject(root).records[0]!;
      symlinkSync(basename(record.path), join(root, record.path, "..", "linked.json"));
    });
    const result = await run(root, "migrate", "--list", json);
    expect(result.out).toContain("cannot be read as a regular file");
    expect(git(root, "status", "--porcelain")).toBe("");
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("refuses a committed record it cannot open", async () => {
    const root = project();
    const record = readProject(root).records[0]!;
    const path = join(root, record.path);
    chmodSync(path, 0);
    try {
      const result = await run(root, "migrate", "--list", json);
      expect(result.code).toBe(5);
      expect(result.out).toContain("cannot be read as a regular file");
      expect(existsSync(path)).toBe(true);
    } finally {
      chmodSync(path, 0o644);
    }
  });

  test.each([false, true])("restored conversions are readable and editable (squash merge: %s)", async (squash) => {
    const root = project();
    if (squash) git(root, "switch", "-c", "conversion-topic");
    await apply(root, await list(root));
    commit(root, "Conversion");
    if (squash) {
      git(root, "switch", "main");
      git(root, "merge", "--squash", "conversion-topic");
      commit(root, "Squash conversion");
    }
    git(root, "revert", "--no-edit", "HEAD");
    expect((await run(root, "record", "show", SMALL_CITATION)).code).toBe(0);
    if (squash) git(root, "merge", "--no-edit", "conversion-topic");
    else git(root, "revert", "--no-edit", "HEAD");
    const shown = await run(root, "record", "show", SMALL_CITATION);
    expect(shown.code, shown.out + shown.err).toBe(0);
    const patch = join(temporary(), "edit.json");
    writeFileSync(patch, JSON.stringify({ set: { x: { exemplar: "Edit after restoring conversion" } } }));
    const edited = await run(root, "record", "edit", SMALL_CITATION, "--input", patch, "--actor", "person:Fixture");
    expect(edited.code, edited.out + edited.err).toBe(0);
    expect(loadCorpus(readProject(root)).byId.get(SMALL_CITATION)?.data?.x).toEqual({ exemplar: "Edit after restoring conversion" });
    expect((await run(root, "check", "--all", json)).out).not.toContain("reverted_line");
  });

  test("a revert that restores different legacy content still reverts the catalog lines", async () => {
    const root = project();
    const record = loadCorpus(readProject(root)).byId.get(SMALL_CITATION)!;
    await apply(root, await list(root));
    commit(root, "Conversion");
    const conversion = git(root, "rev-parse", "HEAD");
    git(root, "revert", "--no-commit", conversion);
    writeFileSync(join(root, record.path), canonical({ ...record.data, x: { exemplar: "Different legacy text" } }));
    commit(root, `This reverts commit ${conversion}.`);
    git(root, "revert", "--no-edit", "HEAD");
    expect((await run(root, "check", "--all", json)).out).toContain("reverted_line");
  });

  test("third conversion acknowledges both earlier reverted versions", async () => {
    const root = project();
    const previous: string[] = [];
    for (let i = 0; i < 3; i++) {
      await apply(root, await list(root));
      const head = loadCorpus(readProject(root)).catalog!.heads.find((entry) => entry.id === SMALL_CITATION)!;
      expect(head.after).toEqual(previous.toSorted());
      previous.push(head.digest);
      commit(root, `Conversion ${i + 1}`);
      if (i < 2) git(root, "revert", "--no-edit", "HEAD");
    }
    expect((await run(root, "check", "--all", json)).out).not.toContain("reverted_line");
  });

  test("repeat conversion repairs a whole revert after a rebase", async () => {
    const root = project();
    const legacy = git(root, "rev-parse", "HEAD");
    await apply(root, await list(root));
    commit(root, "Conversion");
    const converted = git(root, "rev-parse", "HEAD");
    git(root, "revert", "--no-edit", converted);
    git(root, "switch", "--detach", legacy);
    git(root, "commit", "--allow-empty", "-m", "Another base for replay");
    const alternate = git(root, "rev-parse", "HEAD");
    git(root, "switch", "main");
    git(root, "rebase", "--onto", alternate, legacy);
    const check = await run(root, "check", "--all", json);
    expect(check.out).toContain(SMALL_CITATION);
    expect(check.out).toContain("Committed history lost the exact line");
    expect(check.out).toContain("removed_by");
    git(root, "switch", "-c", "undo-rebased-revert");
    git(root, "revert", "--no-edit", "HEAD");
    expect((await run(root, "record", "show", SMALL_CITATION)).code).toBe(0);
    git(root, "switch", "main");
    await apply(root, await list(root));
    expect((await run(root, "record", "show", SMALL_CITATION)).code).toBe(0);
    commit(root, "Restore catalog and convert again");
    expect((await run(root, "check", "--all", json)).out).not.toContain("Committed history lost the exact line");
  });

  test("a rebased revert with newer history tells the author to restore the catalog layout first", async () => {
    const root = project();
    const legacy = git(root, "rev-parse", "HEAD");
    await apply(root, await list(root));
    commit(root, "Convert");
    const conversion = git(root, "rev-parse", "HEAD");
    const input = join(temporary(), "added.json");
    writeFileSync(input, JSON.stringify({ citation_key: "new1850" }));
    const added = await run(root, "record", "add", "source", "--input", input, "--actor", "person:Fixture");
    expect(added.code, added.out + added.err).toBe(0);
    commit(root, "Add one record");
    git(root, "revert", "--no-edit", "HEAD");
    git(root, "revert", "--no-edit", conversion);
    git(root, "switch", "--detach", legacy);
    git(root, "commit", "--allow-empty", "-m", "Another base");
    const alternate = git(root, "rev-parse", "HEAD");
    git(root, "switch", "main");
    git(root, "rebase", "--onto", alternate, legacy);
    const refused = await run(root, "migrate", "--list", json);
    expect(refused.code).toBe(5);
    expect(refused.out).toContain("undo that revert first, then restore the missing segment");
  });

  test("undoing a dependent conversion revert restores the newer record", async () => {
    const root = project();
    await apply(root, await list(root));
    commit(root, "Convert");
    const conversion = git(root, "rev-parse", "HEAD");
    const patch = join(temporary(), "edit.json");
    writeFileSync(patch, JSON.stringify({ set: { x: { exemplar: "Newer version" } } }));
    const edited = await run(root, "record", "edit", SMALL_CITATION, "--input", patch, "--actor", "person:Fixture");
    expect(edited.code, edited.out + edited.err).toBe(0);
    commit(root, "Edit after conversion");
    git(root, "revert", "--no-edit", conversion);
    const undo = git(root, "rev-parse", "HEAD");
    expect((await run(root, "check", "--all", json)).out).toContain("Committed history lost the exact line");
    git(root, "revert", "--no-edit", undo);
    const latest = loadCorpus(readProject(root)).catalog!.heads.find((head) => head.id === SMALL_CITATION);
    expect(latest?.body.x).toEqual({ exemplar: "Newer version" });
  });

  test("an old topic's edited part can be replayed and sealed on the migrated branch", async () => {
    const root = project();
    const base = git(root, "rev-parse", "HEAD");
    const corpus = loadCorpus(readProject(root));
    const [id, source] = [...corpus.texts][0]!;
    const page = source.parts[0]!.path;
    const original = readFileSync(join(root, page), "utf8");
    const edited = original.replace(/\n([^\n]+)\n$/, "\n$1 Added by the author.\n");
    expect(edited !== original).toBe(true);
    git(root, "switch", "-c", "old-topic");
    writeFileSync(join(root, page), edited);
    commit(root, "Edit a legacy source part on the topic");
    git(root, "switch", "main");
    await apply(root, await list(root));
    commit(root, "Convert the main tree");
    const migrated = git(root, "rev-parse", "HEAD");
    git(root, "switch", "old-topic");
    git(root, "merge", "--no-edit", base);
    const changedPart = readFileSync(join(root, page), "utf8");
    git(root, "switch", "-c", "replay", migrated);
    const marked = join(root, source.directory, "text.md");
    const before = readFileSync(marked, "utf8");
    expect(before).toContain(original);
    writeFileSync(marked, before.replace(original, changedPart));
    const sealed = await run(root, "source", "seal", id, "--actor", "person:Fixture");
    expect(sealed.code, sealed.out + sealed.err).toBe(0);
    const replayed = loadCorpus(readProject(root)).texts.get(id)!;
    expect(replayed.usable).toBe(true);
    const digests = (info: typeof source) => (info.manifest.data!.pages as { sha256: string }[]).map((part) => part.sha256);
    expect(digests(replayed)[0]).toBe(fileDigest(changedPart));
    expect(digests(replayed).slice(1)).toEqual(digests(source).slice(1));
  });
});

async function observeMigration(source: string): Promise<string> {
  const directory = temporary();
  writeFileSync(join(directory, "observe.mjs"), source);
  const watched = join(directory, "stemma.js");
  const cli = readFileSync(await executable, "utf8");
  const instrumented = cli.replace(/\bfrom\s*["'](?:node:)?fs["']/g, 'from "./observe.mjs"');
  expect(instrumented !== cli).toBe(true);
  writeFileSync(watched, instrumented);
  return watched;
}

async function interrupt(root: string, plan: Plan, stage: string): Promise<void> {
  // Pause the real command at a durable boundary so the parent can kill it.
  const watched = await observeMigration(`
    import fs from "node:fs";
    export * from "node:fs";
    export default fs;
    const stage = ${JSON.stringify(stage)};
    function pause() {
      process.stderr.write("AT MIGRATION STAGE\\n");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
    }
    const name = (value) => String(value).replaceAll("\\\\", "/");
    export function writeFileSync(...args) {
      fs.writeFileSync(...args);
      if (stage === "staging" && name(args[0]).includes("/.stemma/staging/")) pause();
    }
    export function renameSync(...args) {
      fs.renameSync(...args);
      const to = name(args[1]);
      if (stage === "journal" && to.endsWith("/.stemma/journal.json")) pause();
      if (stage === "publishing" && to.includes("/catalog/seg-") && name(args[0]).includes("/.stemma/staging/")) pause();
    }
    export function rmSync(...args) {
      fs.rmSync(...args);
      if (stage === "removing" && name(args[0]).includes("/records/")) pause();
    }
  `);
  const child = Bun.spawn([process.execPath, ...ISOLATION_FLAGS, watched,
    "migrate", "--apply", plan.digest, "--project", root], { stdout: "ignore", stderr: "pipe" });
  const stream = child.stderr.getReader();
  const timer = setTimeout(() => child.kill(), 10000);
  let read = "";
  try {
    while (!read.includes("AT MIGRATION STAGE")) {
      const next = await stream.read();
      if (next.done) break;
      read += new TextDecoder().decode(next.value);
    }
    expect(read).toContain("AT MIGRATION STAGE");
    child.kill("SIGKILL");
    await child.exited;
  } finally {
    clearTimeout(timer);
    stream.releaseLock();
    child.kill();
  }
}

describe("migration storage faults", () => {
  test("a full disk during publication leaves the journal recoverable", async () => {
    const root = project();
    const plan = await list(root);
    const watched = await observeMigration(`
      import fs from "node:fs";
      export * from "node:fs";
      export default fs;
      export function renameSync(from, to) {
        if (String(to).replaceAll("\\\\", "/").includes("catalog/seg-")) throw Object.assign(new Error("test disk is full"), { code: "ENOSPC" });
        return fs.renameSync(from, to);
      }
    `);
    const result = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, watched,
      "migrate", "--apply", plan.digest, "--project", root, json]);
    expect(result.exitCode).toBe(5);
    expect(result.stdout.toString()).toContain("Free some space and run the same command again");
    expect(result.stdout.toString()).toContain("No records or source text were lost");
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(true);
    expect(plan.remove.every((path) => existsSync(join(root, path)))).toBe(true);
    await apply(root, plan);
    expect(loadCorpus(readProject(root)).byId.has(SMALL_CITATION)).toBe(true);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a read-only folder gives plain advice before acquiring the lock", async () => {
    const root = project();
    const plan = await list(root);
    const working = join(root, ".stemma");
    mkdirSync(working, { mode: 0o555 });
    try {
      const refused = await run(root, "migrate", "--apply", plan.digest, json);
      expect(refused.code).toBe(5);
      expect(refused.out).toContain("Make the folder writable and run the same command again");
      expect(git(root, "status", "--porcelain")).toBe("");
    } finally {
      chmodSync(working, 0o755);
    }
    await apply(root, plan);
    expect(loadCorpus(readProject(root)).byId.has(SMALL_CITATION)).toBe(true);
  });
});

describe("interrupted migration", () => {
  test.each(["staging", "journal", "publishing", "removing"])("an interrupted %s resumes safely", async (stage) => {
    const root = project();
    const plan = await list(root);
    await interrupt(root, plan, stage);
    await apply(root, plan);
    expect(loadCorpus(readProject(root)).byId.has(SMALL_CITATION)).toBe(true);
    expect(git(root, "status", "--porcelain")).toContain("catalog/");
  }, 20000);

  test("a Git reset after interrupted publication leaves the restored legacy files in place", async () => {
    const root = project();
    const plan = await list(root);
    const legacy = plan.remove[0]!;
    const before = readFileSync(join(root, legacy));
    await interrupt(root, plan, "publishing");
    git(root, "reset", "--hard", "HEAD");
    git(root, "clean", "-fd");
    const interrupted = await run(root, "migrate", "--apply", plan.digest, json);
    expect(interrupted.out).toContain("stale_input");
    expect(readFileSync(join(root, legacy))).toEqual(before);
    await apply(root, await list(root));
  }, 20000);

  test("a hand edit after interruption survives recovery", async () => {
    const root = project();
    const plan = await list(root);
    const legacy = plan.remove.find((path) => path.startsWith("records/"))!;
    await interrupt(root, plan, "publishing");
    const edited = `${readFileSync(join(root, legacy), "utf8")}\n`;
    writeFileSync(join(root, legacy), edited);
    expect((await run(root, "migrate", "--apply", plan.digest, json)).out).toContain("stale_input");
    expect(readFileSync(join(root, legacy), "utf8")).toBe(edited);
    expect(existsSync(join(root, ".stemma/journal.json"))).toBe(false);
  }, 20000);
});
