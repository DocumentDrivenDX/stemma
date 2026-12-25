import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetDirectory, openPdf } from "@stemma/extract";
import { obtainTypst, typstParagraph, typstPath, typstText } from "@stemma/publish";
import { ROOT } from "./helpers.ts";

const DATA = join(ROOT, ".tools");
const paragraph = (para: string) => typstParagraph(para, typstText);

beforeAll(async () => {
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

describe("report.typ's Markdown compiles with the pinned Typst (issue 33)", () => {
  test("lists, nesting, numbering from 3, a table, bold, italic and code spans compile, and the numbers read 3 and 4", async () => {
    const work = mkdtempSync(join(tmpdir(), "stemma-typst-markup-"));
    const body = [
      paragraph("- **Price:** $3,999\n- **Memory:** 128 GB\n  - nested *item*"),
      paragraph("Some **bold**, ***both***, *run `ls`*, a `code span` and https://example.org/a."),
      paragraph("| a | b |\n|---|--:|\n| **x** | `y` |"),
      paragraph("3. three\n4. four"),
    ].join("\n\n");
    writeFileSync(join(work, "markup.typ"), `${body}\n`);
    const done = Bun.spawnSync([typstPath(DATA), "compile", "--root", work, "--ignore-system-fonts", "--creation-timestamp", "0", join(work, "markup.typ"), join(work, "markup.pdf")]);
    expect([done.exitCode, done.stderr.toString()]).toEqual([0, ""]);
    const { task } = await openPdf(new Uint8Array(readFileSync(join(work, "markup.pdf"))), assetDirectory(), true);
    const page = await (await task.promise).getPage(1);
    const words = (await page.getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ");
    expect(words).toMatch(/3\.\s*three\s*4\.\s*four/);
  });
});
