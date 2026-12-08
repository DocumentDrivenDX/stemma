// Deterministic spot-check working PDF (`spot-check`; CONTRACT-002 B;
// CONTRACT-005 M, "Highlighting on originals"; SEC-010).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { noHighlight } from "@stemma/core";
import { spotCheckTypst } from "@stemma/publish";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT } from "./helpers.ts";
import { CITATION, folderOf, originalPdf, PASSAGES, pdfTie, writeOriginalsProject } from "./originals-fixture.ts";

let bundle: Promise<string> | undefined;
async function runCli(args: string[], env: Record<string, string> = {}): Promise<{ exit: number; stdout: string; stderr: string }> {
  const path = await (bundle ??= builtCli());
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, path, ...args], {
    env: { PATH: process.env.PATH ?? "", STEMMA_DATA: join(ROOT, ".tools"), ...env },
  });
  return { exit: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

describe("spot-check Typst generation (SEC-010)", () => {
  test("escapes hostile Typst characters and renders exact highlights, scan estimates, and missing-original fallbacks", () => {
    const hostile = '#panic("nope") $[1 + 1]$ \\ "quoted"';
    const typ = spotCheckTypst([
      {
        id: "cit-00000001",
        kind: "citation",
        work: hostile,
        locator: "page 2",
        sentence: hostile,
        quotation: hostile,
        view_state: "highlighted",
        view_why: "ok",
        pages: [
          {
            index: 1,
            label: "2",
            asset: { file: "orig-0.pdf", kind: "pdf", page: 2 },
            original_state: "pdf",
            highlight: { state: "boxes", sha256: "a".repeat(64), page: 2, page_count: 3, boxes: [{ left: 0.1, top: 0.2, width: 0.5, height: 0.04 }] },
          },
          {
            index: 2,
            label: "3",
            asset: { file: "orig-0.pdf", kind: "pdf", page: 3 },
            original_state: "pdf",
            highlight: { state: "estimate", method: "ocr_layer_offsets", sha256: "a".repeat(64), page: 3, page_count: 3, boxes: [{ left: 0.1, top: 0.3, width: 0.4, height: 0.03 }] },
          },
          {
            index: 3,
            label: "4",
            original_state: "not_held",
            original_why: "Original PDF not held.",
            highlight: noHighlight("not_held"),
            before: "before ",
            quoted: hostile,
            after: " after",
          },
        ],
      },
    ], { note: hostile, stemmaVersion: "0.0.28" });

    expect(typ).toContain("AUTHOR WORKING PACKET");
    expect(typ).toContain("Exact highlight");
    expect(typ).toContain("ESTIMATE ON A SCAN");
    expect(typ).toContain('dash: "dashed"');
    expect(typ).toContain("Original page not embedded");
    expect(typ).not.toContain('#panic("nope")');
  });
});

describe("spot-check CLI with pinned Typst (CONTRACT-002 B)", () => {
  test("compiles a valid PDF with embedded original page and handles missing originals and refusals", async () => {
    const pdfBytes = originalPdf();
    const root = writeOriginalsProject(pdfTie(pdfBytes));
    const pdfFolder = folderOf({ "book.pdf": pdfBytes });

    // With --originals: embeds the SHA-256-verified PDF page into the spot-check PDF with exact highlight boxes.
    const outFile = "build/spot-check/check.pdf";
    const ok = await runCli(["spot-check", PASSAGES.islets.id, CITATION, "--originals", pdfFolder, "--out", outFile, "--note", "Confirm phrasing on p. 3", "--project", root, "--format", "json"]);
    expect([ok.exit, ok.stderr]).toEqual([0, ""]);
    const data = JSON.parse(ok.stdout);
    expect(data.pdf).toBe(outFile);
    expect(data.items).toHaveLength(2);
    expect(data.items[0].id).toBe(PASSAGES.islets.id);
    expect(data.items[0].pages[0].original_state).toBe("pdf");
    expect(data.items[0].pages[0].highlight_state).toBe("boxes");
    expect(data.items[0].pages[0].boxes).toBeGreaterThan(0);
    expect(data.items[1].id).toBe(CITATION);
    expect(data.items[1].pages[0].original_state).toBe("pdf");
    const pdfOut = join(root, outFile);
    expect(existsSync(pdfOut)).toBe(true);
    expect(readFileSync(pdfOut).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Without --originals: still compiles a valid PDF using converted text fallback and reports not_held.
    const fallbackOut = "build/spot-check/fallback.pdf";
    const missing = await runCli(["spot-check", PASSAGES.islets.id, "--out", fallbackOut, "--project", root, "--format", "json"]);
    expect(missing.exit).toBe(0);
    const missingData = JSON.parse(missing.stdout);
    expect(missingData.items[0].pages[0].original_state).toBe("not_held");
    expect(existsSync(join(root, fallbackOut))).toBe(true);
    expect(readFileSync(join(root, fallbackOut)).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Refuses unknown ID and reserved output paths with exit 5.
    expect((await runCli(["spot-check", "cit-doesnotexist", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "records/out.pdf", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "../escape.pdf", "--project", root])).exit).toBe(5);
  }, 60_000);
});
