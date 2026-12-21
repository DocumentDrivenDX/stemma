// Writes of ignored state must not follow a planted link: the originals cache
// writes through its own temp name, and pending-catalog saves do too. Invented
// data only; no network, no browser.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheOriginal } from "../packages/workspace/src/index.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";
import { catalogFixture, smallProject } from "./small-project.ts";

const digestOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

describe("cache writes refuse planted links", () => {
  test("a cached original never writes through a planted <digest>.tmp link", () => {
    const root = temporary();
    const bytes = Buffer.from("an invented original");
    const digest = digestOf(bytes);
    writeFileSync(join(root, "victim.md"), "precious");
    // A link planted at the old deterministic `${digest}.tmp` name.
    const planted = join(root, ".stemma/originals", `${digest}.tmp`);
    mkdirSync(join(root, ".stemma/originals"), { recursive: true });
    symlinkSync(join(root, "victim.md"), planted);
    const target = cacheOriginal(root, bytes, digest);
    expect(readFileSync(join(root, "victim.md"), "utf8")).toBe("precious");
    expect(target.endsWith(digest)).toBe(true);
    // The planted link itself stays where it was; only the write ignores it.
    expect(readFileSync(planted, "utf8")).toContain("precious");
  });

  test("recording a pending save never writes through a pid-named link", async () => {
    const root = smallProject();
    const firstBody = catalogFixture(root).find((body) => body.kind === "citation")!;
    writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\n");
    Bun.spawnSync(["git", "-C", root, "init", "-b", "main"]);
    const victim = join(root, "victim.md");
    writeFileSync(victim, "precious");
    const cli = await builtCli(join(temporary(), "dist"));
    // Plant a link at the old pid-named temp file, then let a record add write
    // the pending catalog.
    const planted = join(root, `.stemma/pending-catalog.json.${process.pid}.tmp`);
    mkdirSync(join(root, ".stemma"), { recursive: true });
    symlinkSync(victim, planted);
    const input = join(temporary(), "add.json");
    writeFileSync(input, JSON.stringify({ ...firstBody, id: "cit-pending00001", quotation: undefined, locator: undefined }));
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, "record", "add", String(firstBody.kind), "--input", input, "--actor", "person:Fixture", "--project", root]);
    expect(done.exitCode, done.stdout.toString() + done.stderr.toString()).toBe(0);
    expect(readFileSync(victim, "utf8")).toBe("precious");
    expect(existsSync(join(root, ".stemma/pending-catalog.json"))).toBe(true);
  });
});