import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { obtainTypst, typstParagraph, typstPath, typstText } from "@stemma/publish";
import { ROOT } from "./helpers.ts";

const DATA = join(ROOT, ".tools");
const paragraph = (para: string) => typstParagraph(para, typstText);

beforeAll(async () => {
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

describe("report.typ sets the Markdown that report.md shows (issue 33, CONTRACT-006 I)", () => {
  test("bold, italic and code spans, each kept apart, with their text escaped", () => {
    expect(typstText("**Price:** $3,999 and **Memory:** 128 GB")).toBe("#strong[Price:] \\$3,999 and #strong[Memory:] 128 GB");
    expect(typstText("a *word* and **a #bold** one")).toBe("a _word_ and #strong[a \\#bold] one");
    expect(typstText("run `ls -l \"$HOME\"` here")).toBe('run #raw("ls -l \\"$HOME\\"") here');
    expect(typstText("two `` a ` b `` ticks")).toBe('two #raw("a ` b") ticks');
    expect(typstText("2 * 3 * 4 and a lone ** pair")).toBe("2 \\* 3 \\* 4 and a lone \\*\\* pair");
  });

  test("a bulleted or numbered paragraph becomes a list, and a line without a marker continues its item", () => {
    expect(paragraph("- **Price:** $3,999\n- **Memory:** 128\n  GB")).toBe("- #strong[Price:] \\$3,999\n- #strong[Memory:] 128 GB");
    expect(paragraph("1. first\n2) second")).toBe("+ first\n+ second");
  });

  test("a pipe table becomes a table with a header row, and a short row is filled", () => {
    expect(paragraph("| Part | Price |\n|:---|---:|\n| **GPU** | $1 \\| 2 |\n| CPU |")).toBe([
      "#table(columns: 2, align: left, stroke: 0.4pt,",
      "  table.header([#strong[Part]], [#strong[Price]]),",
      "  [#strong[GPU]], [\\$1 | 2],",
      "  [CPU], [],",
      ")",
    ].join("\n"));
  });

  test("text that only looks like a table or a list stays a paragraph", () => {
    expect(paragraph("a | b\nnot a delimiter row")).toBe("a | b\nnot a delimiter row");
    expect(paragraph("-not a list")).toBe("\\-not a list");
  });

  test("all of it compiles with the pinned Typst", () => {
    const work = mkdtempSync(join(tmpdir(), "stemma-typst-markup-"));
    const body = [
      paragraph("- **Price:** $3,999\n- **Memory:** 128 GB\n- **Power:** 300 W"),
      paragraph("Some **bold**, some *italic*, a `code span` and https://example.org/a."),
      paragraph("| a | b |\n|---|---|\n| **x** | `y` |"),
      paragraph("1. one\n2. two"),
    ].join("\n\n");
    writeFileSync(join(work, "markup.typ"), `${body}\n`);
    const done = Bun.spawnSync([typstPath(DATA), "compile", "--root", work, "--ignore-system-fonts", "--creation-timestamp", "0", join(work, "markup.typ"), join(work, "markup.pdf")]);
    expect([done.exitCode, done.stderr.toString()]).toEqual([0, ""]);
  });
});
