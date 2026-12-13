// Machine-local saved originals places (`originals add|remove|list`, `browse`,
// and MCP `open`; CONTRACT-002 B; CONTRACT-005 M & N, "Originals"; SEC-038, SEC-041).
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { join } from "node:path";
import {
  inspectSavedOriginals, mergeOriginalPlaces, OriginalsStoreError, readSavedOriginals, savedOriginalsPath, withSavedOriginalsLock, writeSavedOriginals,
} from "@stemma/server";
import { mcpTools } from "../packages/cli/src/mcp.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { newNonce, requestMac, responseProof } from "./browse-http.ts";
import { Browsing, codeIn, endRuns, redeem, shipped } from "./browse-run.ts";
import { temporary, WINDOWS } from "./helpers.ts";
import { folderOf, originalPdf, pdfTie, sha, writeOriginalsProject } from "./originals-fixture.ts";

afterAll(endRuns);

async function runCli(args: string[], env: Record<string, string> = {}): Promise<{ exit: number; stdout: string; stderr: string }> {
  const bundle = await shipped();
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, bundle, ...args], {
    env: { PATH: process.env.PATH ?? "", ...env },
  });
  return { exit: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

async function fetchOriginal(address: string, sha256: string, secret: string): Promise<{ status: number; bytes: Uint8Array; proved: boolean }> {
  const origin = address.replace(/\/$/, "");
  const path = "/original";
  const text = JSON.stringify({ sha256 });
  const nonce = newNonce();
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", "x-stemma-request": "1", "x-stemma-nonce": nonce, "x-stemma-mac": requestMac(secret, path, text, nonce) },
    body: text,
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const proved = response.headers.get("x-stemma-proof") === responseProof(secret, path, response.status, bytes, nonce);
  return { status: response.status, bytes, proved };
}

const linkable = platform() !== "win32";

function makeProject(): { root: string; data: string; pdfBytes: Uint8Array; pdfFolder: string } {
  const base = temporary();
  const root = join(base, "project");
  const data = join(base, "data");
  mkdirSync(data, { recursive: true });
  const pdfBytes = originalPdf();
  const pdfFolder = folderOf({ "book.pdf": pdfBytes }, join(base, "external-pdfs"));
  writeOriginalsProject(pdfTie(pdfBytes), {}, root);
  return { root, data, pdfBytes, pdfFolder };
}

describe("machine-local originals store (CONTRACT-005 M)", () => {
  test("saves outside the project, reads back, deduplicates, and deletes the file when empty", () => {
    const { root, data, pdfFolder } = makeProject();
    expect(readSavedOriginals(data, root)).toEqual([]);
    const savedPath = savedOriginalsPath(data, root);
    expect(savedPath.startsWith(data)).toBe(true);
    expect(savedPath.startsWith(root)).toBe(false);

    writeSavedOriginals(data, root, [pdfFolder, pdfFolder]);
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder]);
    if (!WINDOWS) expect(statSync(savedPath).mode & 0o777).toBe(0o600);

    // An older store can be keyed by another spelling of this same project
    // (notably an 8.3 path on Windows). Its recorded project identifies it.
    const alias = `${root}/.`;
    const legacyPath = join(data, "originals", `${createHash("sha256").update(alias).digest("hex")}.json`);
    const legacyBody = JSON.stringify({ schema: "stemma.originals/0", project: alias, places: [pdfFolder] });
    rmSync(savedPath);
    writeFileSync(legacyPath, legacyBody);
    expect(readSavedOriginals(data, realpathSync.native(root))).toEqual([pdfFolder]);
    expect(savedOriginalsPath(data, root)).toBe(savedPath);

    // A planted file inside the project is ignored.
    mkdirSync(join(root, ".stemma"), { recursive: true });
    writeFileSync(join(root, ".stemma/originals.json"), JSON.stringify({ schema: "stemma.originals/0", places: ["/etc"] }));
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder]);

    writeSavedOriginals(data, root, []);
    expect(existsSync(legacyPath)).toBe(false);
    expect(readSavedOriginals(data, root)).toEqual([]);
  });

  test("merges two keyed stores for one project, migrates on write, and waits on an older lock", async () => {
    const { root, data, pdfFolder } = makeProject();
    const nativePath = savedOriginalsPath(data, root);
    const alias = `${root}/.`;
    const legacyPath = join(data, "originals", `${createHash("sha256").update(alias).digest("hex")}.json`);
    const folderB = folderOf({ "other.pdf": originalPdf() }, join(temporary(), "external-b"));
    const folderC = folderOf({ "third.pdf": originalPdf() }, join(temporary(), "external-c"));

    mkdirSync(join(data, "originals"), { recursive: true });
    writeFileSync(nativePath, JSON.stringify({ schema: "stemma.originals/0", project: realpathSync.native(root), places: [pdfFolder] }));
    writeFileSync(legacyPath, JSON.stringify({ schema: "stemma.originals/0", project: alias, places: [folderB] }));
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder, folderB]);

    writeSavedOriginals(data, root, [pdfFolder, folderB, folderC]);
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder, folderB, folderC]);
    expect(existsSync(legacyPath)).toBe(false);

    writeSavedOriginals(data, root, [pdfFolder, folderC]);
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder, folderC]);

    writeSavedOriginals(data, root, []);
    expect(readSavedOriginals(data, root)).toEqual([]);
    expect(existsSync(nativePath)).toBe(false);

    mkdirSync(join(data, "originals"), { recursive: true });
    writeFileSync(legacyPath, JSON.stringify({ schema: "stemma.originals/0", project: alias, places: [pdfFolder] }));
    const legacyLock = `${legacyPath}.lock`;
    const holder = Bun.spawn(["sleep", "30"]);
    writeFileSync(legacyLock, `${holder.pid}\n`, { flag: "wx" });
    try {
      await expect(withSavedOriginalsLock(data, root, () => 1)).rejects.toThrow(OriginalsStoreError);
    } finally {
      holder.kill();
      rmSync(legacyLock, { force: true });
    }
  }, 10_000);

  test("ignores a symlinked or unreadable store file and refuses oversized or unknown-schema writes", () => {
    const { root, data, pdfFolder } = makeProject();
    const savedPath = savedOriginalsPath(data, root);
    mkdirSync(join(data, "originals"), { recursive: true });

    // Unknown schema & damaged JSON are distinguished from absent
    writeFileSync(savedPath, JSON.stringify({ schema: "stemma.originals/1", places: [pdfFolder] }));
    expect(inspectSavedOriginals(data, root).state).toBe("unusable");
    expect(readSavedOriginals(data, root)).toEqual([]);

    writeFileSync(savedPath, "{not-json");
    expect(inspectSavedOriginals(data, root).state).toBe("unusable");

    // Relative path in store is unusable
    writeFileSync(savedPath, JSON.stringify({ schema: "stemma.originals/0", places: ["relative/dir"] }));
    expect(inspectSavedOriginals(data, root).state).toBe("unusable");

    // Oversized write is refused before writing
    rmSync(savedPath, { force: true });
    const huge = Array.from({ length: 400 }, (_, i) => `/tmp/very-long-directory-name-for-originals-store-size-limit-test-${String(i).padStart(4, "0")}-${"x".repeat(160)}`);
    expect(() => writeSavedOriginals(data, root, huge)).toThrow(OriginalsStoreError);
    expect(existsSync(savedPath)).toBe(false);

    // mergeOriginalPlaces preserves order and deduplicates
    expect(mergeOriginalPlaces(["/a", "/b"], ["/b", "/c"])).toEqual(["/a", "/b", "/c"]);

    if (linkable) {
      const target = join(temporary(), "elsewhere.json");
      writeFileSync(target, JSON.stringify({ schema: "stemma.originals/0", places: [pdfFolder] }));
      symlinkSync(target, savedPath);
      expect(inspectSavedOriginals(data, root).state).toBe("unusable");
      expect(readSavedOriginals(data, root)).toEqual([]);
    }
  });
});

describe("originals CLI (CONTRACT-002 B)", () => {
  test("add, list, and remove manage saved places without touching the project directory", async () => {
    const { root, data, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };
    const realFolder = realpathSync.native(pdfFolder);

    const listedEmpty = await runCli(["originals", "list", "--project", root, "--format", "json"], env);
    expect(listedEmpty.exit).toBe(0);
    expect(JSON.parse(listedEmpty.stdout)).toEqual({ places: [], valid: [], warnings: [] });

    const added = await runCli(["originals", "add", pdfFolder, "--project", root, "--format", "json"], env);
    expect(added.exit).toBe(0);
    expect(JSON.parse(added.stdout)).toEqual({ places: [realFolder], added: [realFolder], already_saved: [] });
    const aliasList = await runCli(["originals", "list", "--project", realpathSync.native(root), "--format", "json"], env);
    expect(JSON.parse(aliasList.stdout)).toEqual({ places: [realFolder], valid: [realFolder], warnings: [] });
    // Nothing written inside the project.
    expect(existsSync(join(root, ".stemma/originals.json"))).toBe(false);

    // Adding the same folder again is idempotent.
    const again = await runCli(["originals", "add", pdfFolder, "--project", root, "--format", "json"], env);
    expect(again.exit).toBe(0);
    expect(JSON.parse(again.stdout)).toEqual({ places: [realFolder], added: [], already_saved: [realFolder] });

    // Listing reports valid places, and warns if the folder later disappears without deleting the entry.
    const listed = await runCli(["originals", "list", "--project", root, "--format", "json"], env);
    expect(listed.exit).toBe(0);
    expect(JSON.parse(listed.stdout)).toEqual({ places: [realFolder], valid: [realFolder], warnings: [] });

    rmSync(pdfFolder, { recursive: true, force: true });
    const afterDelete = await runCli(["originals", "list", "--project", root, "--format", "json"], env);
    expect(afterDelete.exit).toBe(0);
    const afterData = JSON.parse(afterDelete.stdout);
    expect(afterData.places).toEqual([realFolder]);
    expect(afterData.valid).toEqual([]);
    expect(afterData.warnings).toHaveLength(1);

    // Removing a deleted folder still works, and unknown paths are reported in not_listed.
    const removed = await runCli(["originals", "remove", pdfFolder, "/no/such/place", "--project", root, "--format", "json"], env);
    expect(removed.exit).toBe(0);
    expect(JSON.parse(removed.stdout)).toEqual({ places: [], removed: [realFolder], not_listed: ["/no/such/place"] });
    expect(existsSync(savedOriginalsPath(data, root))).toBe(false);
  });

  test("add refuses a missing path or symbolic link with exit 5 and writes nothing", async () => {
    const { root, data, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };

    const missing = await runCli(["originals", "add", join(root, "nope"), "--project", root], env);
    expect(missing.exit).toBe(5);
    expect(readSavedOriginals(data, root)).toEqual([]);

    if (linkable) {
      const link = join(temporary(), "link-to-pdfs");
      symlinkSync(pdfFolder, link);
      const linked = await runCli(["originals", "add", link, "--project", root], env);
      expect(linked.exit).toBe(5);
      expect(readSavedOriginals(data, root)).toEqual([]);
    }

    // One good path and one bad path saves nothing
    const mixed = await runCli(["originals", "add", pdfFolder, join(root, "nope"), "--project", root], env);
    expect(mixed.exit).toBe(5);
    expect(readSavedOriginals(data, root)).toEqual([]);
  });

  test("serializes simultaneous adds, protects unusable stores, handles STEMMA_DATA unset, case variants, and deleted linked ancestors", async () => {
    const { root, data, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };
    const snap = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort();
    const beforeFiles = snap(root);

    // STEMMA_DATA unset exits 4
    const noData = await runCli(["originals", "list", "--project", root], {});
    expect(noData.exit).toBe(4);

    // 8 simultaneous adds all succeed without losing any entry
    const base = temporary();
    const folders = Array.from({ length: 8 }, (_, i) => {
      const dir = join(base, `lib-${i}`);
      mkdirSync(dir);
      return dir;
    });
    const bundle = await shipped();
    const children = folders.map((dir) =>
      Bun.spawn([process.execPath, ...ISOLATION_FLAGS, bundle, "originals", "add", dir, "--project", root], {
        env: { PATH: process.env.PATH ?? "", ...env },
        stdout: "pipe",
        stderr: "pipe",
      }));
    const exits = await Promise.all(children.map((c) => c.exited));
    expect(exits).toEqual(Array(8).fill(0));
    expect(readSavedOriginals(data, root)).toHaveLength(8);

    // Case variants on macOS/Windows deduplicate to one saved place
    if (platform() === "darwin" || platform() === "win32") {
      const upper = join(base, "CaseDir");
      mkdirSync(upper);
      const lower = join(base, "casedir");
      const added = await runCli(["originals", "add", upper, lower, "--project", root, "--format", "json"], env);
      expect(added.exit).toBe(0);
      const parsed = JSON.parse(added.stdout);
      expect(parsed.added).toHaveLength(1);
      expect(parsed.already_saved).toHaveLength(1);
    }

    // Remove through a symlinked ancestor whose intermediate folder was later deleted
    if (linkable) {
      const realParent = join(base, "real-parent");
      const realLeaf = join(realParent, "nested", "leaf");
      mkdirSync(realLeaf, { recursive: true });
      const linkParent = join(base, "link-parent");
      symlinkSync(realParent, linkParent);
      expect((await runCli(["originals", "add", join(linkParent, "nested", "leaf"), "--project", root], env)).exit).toBe(0);
      rmSync(join(realParent, "nested"), { recursive: true, force: true });
      const removed = await runCli(["originals", "remove", join(linkParent, "nested", "leaf"), "--project", root, "--format", "json"], env);
      expect(removed.exit).toBe(0);
      expect(JSON.parse(removed.stdout).removed).toHaveLength(1);
    }

    // Unknown schema file: list warns, add/remove refuse with exit 5 and leave file intact
    const savedPath = savedOriginalsPath(data, root);
    const foreign = JSON.stringify({ schema: "stemma.originals/99", places: [pdfFolder] });
    writeFileSync(savedPath, foreign);
    const listedBad = await runCli(["originals", "list", "--project", root, "--format", "json"], env);
    expect(listedBad.exit).toBe(0);
    expect(JSON.parse(listedBad.stdout).warnings).toHaveLength(1);
    const addBad = await runCli(["originals", "add", pdfFolder, "--project", root], env);
    expect(addBad.exit).toBe(5);
    expect(readFileSync(savedPath, "utf8")).toBe(foreign);
    const removeBad = await runCli(["originals", "remove", pdfFolder, "--project", root], env);
    expect(removeBad.exit).toBe(5);
    expect(readFileSync(savedPath, "utf8")).toBe(foreign);

    // Unwritable data directory gives clean exit 5 (not 70)
    if (!WINDOWS) {
      const roData = join(temporary(), "ro-data");
      mkdirSync(roData, { mode: 0o500 });
      try {
        const roRes = await runCli(["originals", "add", pdfFolder, "--project", root], { STEMMA_DATA: roData });
        expect(roRes.exit).toBe(5);
      } finally {
        chmodSync(roData, 0o700);
      }
    }

    // Project directory completely untouched
    expect(snap(root)).toEqual(beforeFiles);
  });
});

describe("browse and MCP open use saved originals places (CONTRACT-005 M & N)", () => {
  test("browse serves an original from a saved folder without --originals", async () => {
    const { root, data, pdfBytes, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };
    expect((await runCli(["originals", "add", pdfFolder, "--project", root], env)).exit).toBe(0);

    const one = await Browsing.start(root, [], env);
    try {
      expect((one.info as unknown as { originals: string[] }).originals).toEqual([realpathSync.native(pdfFolder)]);
      const got = await fetchOriginal(one.info.address, sha(pdfBytes), one.secret);
      expect([got.status, got.proved]).toEqual([200, true]);
      expect(Buffer.compare(Buffer.from(got.bytes), Buffer.from(pdfBytes))).toBe(0);
    } finally {
      await one.stop();
    }
  });

  test("MCP open serves an original from a saved folder while keeping the saved path out of tool outputs", async () => {
    const { root, data, pdfBytes, pdfFolder } = makeProject();
    writeSavedOriginals(data, root, [realpathSync(pdfFolder)]);

    let launchPath = "";
    const tools = mcpTools({
      project: root,
      dataDirectory: data,
      open: async (path) => {
        launchPath = path;
        return true;
      },
      bounds: { openedMs: 50 },
    });
    try {
      const statusBefore = await tools.call("status", {});
      expect(statusBefore.isError).toBeUndefined();
      expect(statusBefore.text).not.toContain("external-pdfs");

      const opened = await tools.call("open", {});
      expect(opened.isError).toBeUndefined();
      expect(opened.text).not.toContain("external-pdfs");
      expect(launchPath).not.toBe("");

      const html = readFileSync(launchPath, "utf8");
      const address = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(html)![1]!;
      const redeemed = await redeem({ address }, codeIn(launchPath));
      expect(redeemed.status).toBe(200);
      const got = await fetchOriginal(address, sha(pdfBytes), redeemed.json.secret as string);
      expect([got.status, got.proved]).toEqual([200, true]);
      expect(Buffer.compare(Buffer.from(got.bytes), Buffer.from(pdfBytes))).toBe(0);
    } finally {
      await tools.close();
    }
  });

  test("MCP open reports unavailable saved places by count only without revealing paths", async () => {
    const { root, data, pdfFolder } = makeProject();
    const gone = realpathSync(pdfFolder);
    writeSavedOriginals(data, root, [gone]);
    rmSync(pdfFolder, { recursive: true, force: true });

    const tools = mcpTools({
      project: root,
      dataDirectory: data,
      open: async () => true,
      bounds: { openedMs: 50 },
    });
    try {
      const opened = await tools.call("open", {});
      expect(opened.isError).toBeUndefined();
      expect(opened.text).toContain("saved_originals_unavailable");
      expect(opened.text).toContain("originals list");
      expect(opened.text).not.toContain("external-pdfs");
    } finally {
      await tools.close();
    }
  });
});
