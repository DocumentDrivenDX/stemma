// Machine-local saved originals places (`originals add|remove|list`, `browse`,
// and MCP `open`; CONTRACT-002 B; CONTRACT-005 M & N, "Originals"; SEC-038, SEC-041).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { join } from "node:path";
import { readSavedOriginals, savedOriginalsPath, writeSavedOriginals } from "@stemma/server";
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

    // A planted file inside the project is ignored.
    mkdirSync(join(root, ".stemma"), { recursive: true });
    writeFileSync(join(root, ".stemma/originals.json"), JSON.stringify({ schema: "stemma.originals/0", places: ["/etc"] }));
    expect(readSavedOriginals(data, root)).toEqual([pdfFolder]);

    writeSavedOriginals(data, root, []);
    expect(existsSync(savedPath)).toBe(false);
    expect(readSavedOriginals(data, root)).toEqual([]);
  });

  test("ignores a symlinked or unreadable store file", () => {
    if (!linkable) return;
    const { root, data, pdfFolder } = makeProject();
    const target = join(temporary(), "elsewhere.json");
    writeFileSync(target, JSON.stringify({ schema: "stemma.originals/0", places: [pdfFolder] }));
    const savedPath = savedOriginalsPath(data, root);
    mkdirSync(join(data, "originals"), { recursive: true });
    symlinkSync(target, savedPath);
    expect(readSavedOriginals(data, root)).toEqual([]);
  });
});

describe("originals CLI (CONTRACT-002 B)", () => {
  test("add, list, and remove manage saved places without touching the project directory", async () => {
    const { root, data, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };
    const realFolder = realpathSync(pdfFolder);

    const listedEmpty = await runCli(["originals", "list", "--project", root, "--format", "json"], env);
    expect(listedEmpty.exit).toBe(0);
    expect(JSON.parse(listedEmpty.stdout)).toEqual({ places: [], valid: [], warnings: [] });

    const added = await runCli(["originals", "add", pdfFolder, "--project", root, "--format", "json"], env);
    expect(added.exit).toBe(0);
    expect(JSON.parse(added.stdout)).toEqual({ places: [realFolder], added: [realFolder], already_saved: [] });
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
  });
});

describe("browse and MCP open use saved originals places (CONTRACT-005 M & N)", () => {
  test("browse serves an original from a saved folder without --originals", async () => {
    const { root, data, pdfBytes, pdfFolder } = makeProject();
    const env = { STEMMA_DATA: data };
    expect((await runCli(["originals", "add", pdfFolder, "--project", root], env)).exit).toBe(0);

    const one = await Browsing.start(root, [], env);
    try {
      expect((one.info as unknown as { originals: string[] }).originals).toEqual([realpathSync(pdfFolder)]);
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
});
