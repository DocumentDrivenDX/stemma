import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheOriginal, initProject } from "../packages/workspace/src/index.ts";
import { recordPendingSave } from "../packages/workspace/src/pending-catalog.ts";
import { autoConvertProject } from "../packages/workspace/src/migration.ts";
import { withWriteLock } from "../packages/workspace/src/staged.ts";
import { temporary } from "./helpers.ts";
import { smallProject } from "./small-project.ts";

const digestOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

describe("cache writes refuse planted links", () => {
  test("a cached original never writes through a planted <digest>.tmp link", () => {
    const root = temporary();
    const bytes = Buffer.from("an invented original");
    const digest = digestOf(bytes);
    writeFileSync(join(root, "victim.md"), "precious");
    const planted = join(root, ".stemma/originals", `${digest}.tmp`);
    mkdirSync(join(root, ".stemma/originals"), { recursive: true });
    symlinkSync(join(root, "victim.md"), planted);
    const target = cacheOriginal(root, bytes, digest);
    expect(readFileSync(join(root, "victim.md"), "utf8")).toBe("precious");
    expect(target.endsWith(digest)).toBe(true);
    expect(readFileSync(planted, "utf8")).toContain("precious");
  });

  test("recording a pending save never writes through a pid-named link", () => {
    const root = smallProject();
    writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\n");
    Bun.spawnSync(["git", "-C", root, "init", "-b", "main"]);
    Bun.spawnSync(["git", "-C", root, "add", "--", "."]);
    Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Legacy project"]);
    const victim = join(root, "victim.md");
    writeFileSync(victim, "precious");
    const planted = join(root, `.stemma/pending-catalog.json.${process.pid}.tmp`);
    mkdirSync(join(root, ".stemma"), { recursive: true });
    symlinkSync(victim, planted);
    recordPendingSave(root, { head: "", branch: "main", add: [`catalog/seg-${"a".repeat(64)}.jsonl`] });
    expect(readFileSync(victim, "utf8")).toBe("precious");
    expect(existsSync(join(root, ".stemma/pending-catalog.json"))).toBe(true);
    const pending = JSON.parse(readFileSync(join(root, ".stemma/pending-catalog.json"), "utf8"));
    expect(pending.saves).toHaveLength(1);
  });

  test("the auto-convert notice never writes through a planted link", () => {
    const root = smallProject();
    writeFileSync(join(root, ".gitignore"), ".stemma/\nbuild/\n");
    Bun.spawnSync(["git", "-C", root, "init", "-b", "main"]);
    Bun.spawnSync(["git", "-C", root, "add", "--", "."]);
    Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Legacy project"]);
    writeFileSync(join(root, "notes.txt"), "Uncommitted draft\n");
    const victim = join(root, "victim.md");
    writeFileSync(victim, "precious");
    mkdirSync(join(root, ".stemma"), { recursive: true });
    symlinkSync(victim, join(root, ".stemma/auto-convert-notice.json"));
    const result = withWriteLock(root, () => autoConvertProject(root));
    expect(result.status).toBe("refused");
    expect(readFileSync(victim, "utf8")).toBe("precious");
  });
});

describe("init changes only the project's own files (SEC-005)", () => {
  test("a .gitignore or .gitattributes that is a hard link keeps its bytes under its other name", () => {
    const base = temporary();
    const project = join(base, "project");
    mkdirSync(project);
    const original = Buffer.concat([Buffer.from("caf"), Buffer.from([0xe9]), Buffer.from("/\nnotes/")]);
    for (const name of ["gitignore", "gitattributes"]) {
      writeFileSync(join(base, name), original);
      chmodSync(join(base, name), 0o666);
      linkSync(join(base, name), join(project, `.${name}`));
    }
    expect(initProject(project).written).toEqual(expect.arrayContaining([".gitattributes", ".gitignore"]));
    for (const name of ["gitignore", "gitattributes"]) {
      expect(readFileSync(join(base, name)).equals(original)).toBe(true);
      const written = readFileSync(join(project, `.${name}`));
      expect(written.subarray(0, original.length).equals(original)).toBe(true);
      const lines = written.subarray(original.length).toString("utf8").split("\n");
      expect(lines[0]).toBe("");
      expect(lines).toEqual(expect.arrayContaining(name === "gitignore" ? [".stemma/", "build/"] : ["stemma.json text eol=lf"]));
      if (process.platform !== "win32") expect(statSync(join(project, `.${name}`)).mode & 0o777).toBe(0o666);
    }
    expect(readdirSync(project).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
