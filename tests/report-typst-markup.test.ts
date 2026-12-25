import { describe, expect, test } from "bun:test";
import { typstParagraph, typstText } from "@stemma/publish";

const paragraph = (para: string) => typstParagraph(para, typstText);

describe("report.typ sets the Markdown that report.md shows (issue 33, CONTRACT-006 I)", () => {
  test("bold, italic, both, and code spans, each kept apart, with their text escaped", () => {
    expect(typstText("**Price:** $3,999 and **Memory:** 128 GB")).toBe("#strong[Price:] \\$3,999 and #strong[Memory:] 128 GB");
    expect(typstText("a *word* and **a #bold** one")).toBe("a _word_ and #strong[a \\#bold] one");
    expect(typstText("***both***, and *run `ls`*")).toBe("#strong[#emph[both]], and _run #raw(\"ls\")_");
    expect(typstText("run `ls -l \"$HOME\"` here")).toBe('run #raw("ls -l \\"$HOME\\"") here');
    expect(typstText("two `` a ` b `` ticks")).toBe('two #raw("a ` b") ticks');
    expect(typstText("2 * 3 * 4 and a lone ** pair")).toBe("2 \\* 3 \\* 4 and a lone \\*\\* pair");
  });

  test("a list keeps its first number and its nesting, and a line without a marker continues its item", () => {
    expect(paragraph("- **Price:** $3,999\n- **Memory:** 128\n  GB")).toBe("- #strong[Price:] \\$3,999\n- #strong[Memory:] 128 GB");
    expect(paragraph("1. first\n2) second")).toBe("+ first\n+ second");
    expect(paragraph("3. three\n4. four")).toBe("3. three\n+ four");
    expect(paragraph("- a\n  - b\n    1. c\n- d")).toBe("- a\n  - b\n    + c\n- d");
  });

  test("a pipe table becomes a table with a header row and its columns' alignment, and a short row is filled", () => {
    expect(paragraph("| Part | Price |\n|:---|---:|\n| **GPU** | $1 \\| 2 |\n| CPU |")).toBe([
      "#table(columns: 2, align: (left, right), stroke: 0.4pt,",
      "  table.header([#strong[Part]], [#strong[Price]]),",
      "  [#strong[GPU]], [\\$1 | 2],",
      "  [CPU], [],",
      ")",
    ].join("\n"));
    expect(paragraph("| a | b |\n|---|:-:|\n| 1 | 2 |").split("\n")[0]).toBe("#table(columns: 2, align: (left, center), stroke: 0.4pt,");
    expect(paragraph("| a |\n|---|\n| 1 |").split("\n")[0]).toBe("#table(columns: 1, align: left, stroke: 0.4pt,");
  });

  test("text that only looks like a table or a list stays a paragraph", () => {
    expect(paragraph("a | b\nnot a delimiter row")).toBe("a | b\nnot a delimiter row");
    expect(paragraph("-not a list")).toBe("\\-not a list");
    expect(paragraph("  - indented first line")).toBe("  \\- indented first line");
  });
});
