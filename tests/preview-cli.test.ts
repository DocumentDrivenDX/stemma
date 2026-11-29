// Previews typeset by the pinned Typst through the real worker (CONTRACT-005 M,
// "Preview"; FR-65, PRV-02 to PRV-06): citations formatted before layout, the
// new text after an edit, what is said to differ from print, no image converter
// run, and nothing written in the project. All text and pictures are invented.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PagesAnswer, ReadyPages } from "@stemma/core";
import { assetDirectory, readPdf } from "@stemma/extract";
import { dataIdentity } from "@stemma/graph";
import { obtainTypst, WATERMARK } from "@stemma/publish";
import { loadCorpus } from "@stemma/records";
import { createPreviewer, type Previewer } from "@stemma/server";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { ROOT, temporary } from "./helpers.ts";
import { AGE, CHAPTER, FIRST, typesetFiles } from "./typeset-fixture.ts";

const DATA = join(ROOT, ".tools");
beforeAll(async () => {
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

const open: Previewer[] = [];
afterAll(async () => Promise.all(open.map((one) => one.close())));

function project(chapter = CHAPTER): string {
  const root = join(temporary(), "book");
  for (const file of typesetFiles(chapter)) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes);
  }
  return root;
}
const identityOf = (root: string) => dataIdentity(loadCorpus(readProject(root))).data_identity;
const everything = (root: string) => (readdirSync(root, { recursive: true, withFileTypes: true }) as import("node:fs").Dirent[])
  .filter((e) => e.isFile()).map((e) => `${join(e.parentPath, e.name)} ${readFileSync(join(e.parentPath, e.name)).toString("base64")}`).sort();

async function typeset(previewer: Previewer, identity: string): Promise<{ made: ReadyPages; text: string }> {
  let made: PagesAnswer = previewer.pages(identity);
  for (const end = Date.now() + 90_000; made.state === "compiling" && Date.now() < end; made = previewer.pages(identity)) await Bun.sleep(50);
  if (made.state !== "ready") throw new Error(JSON.stringify(made));
  const bytes = previewer.pdf(identity, made.pdf_sha256)!;
  const text = (await readPdf(new Uint8Array(bytes), { pages: 100, text_bytes: 1_000_000, milliseconds: 60_000 }, assetDirectory())).pages.join("\n");
  return { made, text: text.replace(/\s+/g, " ") };
}
const previewerOf = (root: string): Previewer => {
  const made = createPreviewer([process.execPath, ...ISOLATION_FLAGS, join(ROOT, "packages/cli/src/preview-worker.ts")], { root, data: DATA });
  open.push(made);
  return made;
};

describe("a preview", () => {
  test("is a watermarked draft with citations formatted before layout, says it cannot tell whether print matches, and writes nothing in the project", async () => {
    const root = project();
    const before = everything(root);
    const previewer = previewerOf(root);
    const { made, text } = await typeset(previewer, identityOf(root));
    expect(made.preview!.parity).toEqual({ state: "cannot_tell", reasons: [] });
    expect(made.comparison.state).toBe("same_lines");
    expect(Object.values(made.regions).filter((r) => r.length === 0)).toEqual([]);
    // The note holds what the style makes of the record, its title recased, and not the chapter's mark.
    expect(text).toContain("The Volume1850 Book (n.d.), 2.");
    expect(text).not.toContain("[@volume1850");
    expect(text.replace(/\s+/g, "")).toContain(WATERMARK.replace(/\s+/g, ""));
    expect(everything(root)).toEqual(before);

    // After an edit to the locator and a sentence, the preview of the new files shows them; the old one is gone.
    writeFileSync(join(root, `manuscript/${FIRST}.md`), CHAPTER.replace('page="2"', 'page="45"').replace("Another says so.", "Another one says so now."));
    const identity = identityOf(root);
    const after = await typeset(previewer, identity);
    expect(after.text).toContain("Another one says so now.");
    expect(after.text).toContain("The Volume1850 Book (n.d.), 45.");
    expect(previewer.pdf(identity, made.pdf_sha256)).toBeUndefined();
    expect(JSON.stringify(after.made)).not.toContain(AGE);
  }, 150_000);

  test("a figure that needs a converter makes it differ from a print build that names one; no converter is run", async () => {
    const tiff = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 3, 0, 0, 1, 3, 0, 1, 0, 0, 0, 4, 0, 0, 0, 1, 1, 3, 0, 1, 0, 0, 0, 4, 0, 0, 0, 6, 1, 3, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    const digest = new Bun.CryptoHasher("sha256").update(tiff).digest("hex");
    const root = project(`${CHAPTER}\n::: figure {#fig-scan sha256="${digest}" media="image/tiff" alt="An invented scan"}\nAn invented scan.\n:::\n`);
    mkdirSync(join(root, "art"), { recursive: true });
    writeFileSync(join(root, "art/scan.tif"), tiff);
    mkdirSync(join(root, "records/image"), { recursive: true });
    writeFileSync(join(root, "records/image/img-scan00000001.json"), `${JSON.stringify({
      schema: "stemma.record/0", id: "img-scan00000001", kind: "image", created: { at: "2026-01-05T09:00:00Z", by: { kind: "person", name: "Author" } },
      figure_id: "fig-scan", file_sha256: digest, file_path: "art/scan.tif",
    }, null, 2)}\n`);
    const { made } = await typeset(previewerOf(root), identityOf(root));
    expect(made.preview!.parity.state).toBe("differs");
    expect(made.preview!.parity.reasons.join(" ")).toContain("fig-scan need a converter, which a preview never runs");
  }, 120_000);

  test("a chapter that cannot be read gives no pages and says where", async () => {
    const root = project("# A\n\n<b>raw</b>\n");
    const previewer = previewerOf(root);
    const identity = identityOf(root);
    let made = previewer.pages(identity);
    while (made.state === "compiling") {
      await Bun.sleep(50);
      made = previewer.pages(identity);
    }
    expect(made).toMatchObject({ state: "unavailable", reason: "manuscript_unreadable" });
    expect((made as { why: string }).why).toContain(`manuscript/${FIRST}.md, line 3`);
  }, 60_000);
});
