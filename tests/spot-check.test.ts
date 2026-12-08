// Deterministic spot-check working PDF (`spot-check`; CONTRACT-002 B;
// CONTRACT-005 M, "Highlighting on originals"; SEC-005, SEC-010, SEC-015).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noHighlight } from "@stemma/core";
import { compileTypst, obtainTypst, spotCheckTypst } from "@stemma/publish";
import { pdfText } from "../packages/cli/src/scan.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, ROOT, temporary, WINDOWS } from "./helpers.ts";
import { CITATION, folderOf, originalPdf, PASSAGES, pdfTie, writeOriginalsProject } from "./originals-fixture.ts";

let bundle: Promise<string> | undefined;
async function runCli(args: string[], env: Record<string, string> = {}): Promise<{ exit: number; stdout: string; stderr: string }> {
  const path = await (bundle ??= builtCli());
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, path, ...args], {
    env: { PATH: process.env.PATH ?? "", STEMMA_DATA: join(ROOT, ".tools"), ...env },
  });
  return { exit: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() };
}

/** Builds a minimal single-page PDF of custom width/height (in points) for layout/aspect-ratio tests. */
function sizedPdf(width: number, height: number): Uint8Array {
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R >> endobj`,
    "4 0 obj << /Length 0 >> stream\n\nendstream endobj",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${obj}\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

describe("spot-check Typst generation & SEC-010 compilation", () => {
  test("compiles hostile Typst payloads and ordinary punctuation as literal plain text with no execution", async () => {
    const hostile = '#panic("nope") $5 *bold* a@b.org C# #eval(`1+1`.text) #read(`spot-check.typ`.text)';
    const multilineNote = "First line\nSecond line with $5 and *stars*";
    const workDir = mkdtempSync(join(tmpdir(), "stemma-spot-typst-"));
    try {
      // Embed letter, landscape, and tall PDFs to verify measured container scaling compiles cleanly with zero cropping.
      writeFileSync(join(workDir, "letter.pdf"), sizedPdf(612, 792));
      writeFileSync(join(workDir, "landscape.pdf"), sizedPdf(792, 400));
      writeFileSync(join(workDir, "tall.pdf"), sizedPdf(400, 1000));

      const typ = spotCheckTypst([
        {
          id: "cit-00000001",
          kind: "citation",
          work: hostile,
          locator: "page 2",
          sentence: hostile,
          quotation: hostile,
          view_state: "citation_differs",
          view_why: "The recorded quotation differs from the passage.",
          missing_pages: ["4", "5"],
          pages: [
            {
              index: 0,
              label: "2",
              source_text: "txt-00000001",
              asset: { file: "letter.pdf", kind: "pdf", page: 1 },
              original_state: "pdf",
              highlight: { state: "boxes", sha256: "a".repeat(64), page: 1, page_count: 1, boxes: [{ left: 0.1, top: 0.2, width: 0.5, height: 0.04 }] },
            },
            {
              index: 1,
              label: "3",
              source_text: "txt-00000001",
              asset: { file: "landscape.pdf", kind: "pdf", page: 1 },
              original_state: "pdf",
              highlight: { state: "estimate", method: "ocr_layer_offsets", sha256: "b".repeat(64), page: 1, page_count: 1, boxes: [{ left: 0.1, top: 0.3, width: 0.4, height: 0.03 }] },
            },
            {
              index: 2,
              label: "4",
              source_text: "txt-00000001",
              asset: { file: "tall.pdf", kind: "pdf", page: 1 },
              original_state: "pdf",
              highlight: { state: "boxes", sha256: "c".repeat(64), page: 1, page_count: 1, boxes: [{ left: 0.1, top: 0.85, width: 0.5, height: 0.05 }] },
            },
            {
              index: 3,
              label: "5",
              source_text: "txt-00000001",
              original_state: "not_held",
              original_why: "Original PDF not held.",
              highlight: noHighlight("not_held"),
              before: "It cost $5. See note * below. ",
              quoted: hostile,
              after: " Contact a@b.org.",
            },
          ],
        },
      ], { note: multilineNote, stemmaVersion: "0.0.28" });

      expect(typ).toContain("AUTHOR WORKING PACKET");
      expect(typ).toContain("Not highlighted");
      expect(typ).toContain("Cited pages not found");
      expect(typ).toContain("fill: none");
      expect(typ).toContain("#layout(avail =>");
      expect(typ).toContain("does not inspect drawn pixels");

      const typPath = join(workDir, "spot-check.typ");
      const pdfPath = join(workDir, "spot-check.pdf");
      writeFileSync(typPath, typ);
      const typst = await obtainTypst(join(ROOT, ".tools"), () => {});
      compileTypst(typst, workDir, typPath, pdfPath);

      const extracted = (await pdfText(new Uint8Array(readFileSync(pdfPath)))).map((p) => p.text).join("\n");
      expect(extracted).toContain('#panic("nope")');
      expect(extracted).toContain("$5");
      expect(extracted).toContain("a@b.org");
      expect(extracted).toContain("First line");
      expect(extracted).toContain("Second line");
      expect(extracted).not.toContain("First linenSecond line");
      expect(extracted).not.toContain("#set page("); // #read(`spot-check.typ`) did NOT execute
      expect(extracted).toContain("citation_differs");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("spot-check CLI with pinned Typst (CONTRACT-002 B)", () => {
  test("compiles a valid PDF with embedded original page, handles missing/corrupt originals, and refuses unsafe --out", async () => {
    const pdfBytes = originalPdf();
    const root = writeOriginalsProject(pdfTie(pdfBytes));
    const pdfFolder = folderOf({ "book.pdf": pdfBytes });

    // With --originals: embeds the SHA-256-verified PDF page into the spot-check PDF with exact highlight boxes.
    const outFile = "build/spot-check/check.pdf";
    const ok = await runCli(["spot-check", PASSAGES.islets.id, CITATION, "--originals", pdfFolder, "--out", outFile, "--note", "Confirm $5 & C# phrasing on p. 3", "--project", root, "--format", "json"]);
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
    expect(data.items[0].view_why).toBeDefined();
    const pdfOut = join(root, outFile);
    expect(existsSync(pdfOut)).toBe(true);
    expect(readFileSync(pdfOut).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Explicit --out refuses to overwrite an existing file (SEC-005).
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", outFile, "--project", root])).exit).toBe(5);

    // Without --originals or saved places: still compiles a valid PDF using converted text fallback and reports not_held.
    const fallbackOut = "build/spot-check/fallback.pdf";
    const missing = await runCli(["spot-check", PASSAGES.islets.id, "--out", fallbackOut, "--project", root, "--format", "json"]);
    expect(missing.exit).toBe(0);
    const missingData = JSON.parse(missing.stdout);
    expect(missingData.items[0].pages[0].original_state).toBe("not_held");
    expect(existsSync(join(root, fallbackOut))).toBe(true);
    expect(readFileSync(join(root, fallbackOut)).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // With a saved originals place (`originals add`), spot-check finds the PDF without --originals.
    const added = await runCli(["originals", "add", pdfFolder, "--project", root]);
    expect([added.exit, added.stderr]).toEqual([0, ""]);
    try {
      const savedOut = "build/spot-check/from-saved.pdf";
      const fromSaved = await runCli(["spot-check", PASSAGES.islets.id, "--out", savedOut, "--project", root, "--format", "json"]);
      expect([fromSaved.exit, fromSaved.stderr]).toEqual([0, ""]);
      const savedData = JSON.parse(fromSaved.stdout);
      expect(savedData.items[0].pages[0].original_state).toBe("pdf");
      expect(savedData.items[0].pages[0].highlight_state).toBe("boxes");
    } finally {
      await runCli(["originals", "remove", pdfFolder, "--project", root]);
    }

    // Refuses unknown IDs (listing all of them), bad extensions, case variants, research/, and symlinked .tmp.
    const badIds = await runCli(["spot-check", "cit-bad1", "cit-bad2", "--project", root]);
    expect(badIds.exit).toBe(5);
    expect(badIds.stderr).toContain("cit-bad1");
    expect(badIds.stderr).toContain("cit-bad2");

    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "build/spot-check/packet.txt", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "records/out.pdf", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "Records/out.pdf", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "research/out.pdf", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "Stemma.JSON", "--project", root])).exit).toBe(5);
    expect((await runCli(["spot-check", PASSAGES.islets.id, "--out", "../escape.pdf", "--project", root])).exit).toBe(5);

    if (!WINDOWS) {
      const outside = join(temporary(), "outside-target.txt");
      writeFileSync(outside, "untouched\n");
      mkdirSync(join(root, "build/spot-check"), { recursive: true });
      symlinkSync(outside, join(root, "build/spot-check/linked-tmp.pdf.tmp"));
      const safeRun = await runCli(["spot-check", PASSAGES.islets.id, "--out", "build/spot-check/linked-tmp.pdf", "--project", root]);
      expect(safeRun.exit).toBe(0);
      expect(readFileSync(outside, "utf8")).toBe("untouched\n");
    }
  }, 60_000);
});
