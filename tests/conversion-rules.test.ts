import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { currentRun, partSetDigest, partTexts, SourceTexts } from "@stemma/core";
import { type Converted, convertEpub, convertHtml, convertMarkdown, convertMarkupOrText } from "@stemma/extract";
import { type Block, type JsonObject, type LoadedText, parseBlocks, serializePart, streamsOf } from "@stemma/records";
import { holdWriteLock } from "@stemma/workspace";
import { restoreText } from "../packages/cli/src/restore.ts";
import { temporary, zip } from "./helpers.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const blocksOf = (made: Converted) => made.parts.flatMap((p) => p.blocks);
const shown = (made: Converted) => blocksOf(made).map((b) => [b.role, b.content]);
const written = (made: Converted) => partTexts(made).map((p) => p.text).join("\n");

const HTML = "<html><body><h1>Invented Settings</h1><p>Set the values below.</p>"
  + "<pre><code># pool\nmax_items = 20\n    nested:  &lt;off&gt;\n\ttabbed</code></pre>"
  + "<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>pool</td><td>20</td></tr></tbody></table></body></html>";

const MARKDOWN = "# Invented Settings\n\nRun this.<!-- a remark -->\n\n```sh\n# keep <!-- this --> exactly\n  run --a_b   *x*\n```\n\n"
  + "| Name | Value |\n|---|---|\n| `__init__` | 2 |\n";

describe("text recorded under an earlier version is made again as it was", () => {
  test("HTML under versions 1 and 2: preformatted text is a paragraph and a table has no heading row", () => {
    for (const version of ["1", "2"]) {
      const made = convertHtml(HTML, version);
      expect(shown(made)).toEqual([
        ["heading", "Invented Settings"],
        ["paragraph", "Set the values below."],
        ["paragraph", "# pool max_items = 20 nested: &lt;off> tabbed"],
        ["table", "| Name | Value |\n| pool | 20 |"],
      ]);
      expect(made.tools).toEqual([{ name: "stemma-convert", version: "2" }]);
      expect(made.parts.map((p) => p.undetermined)).toEqual([[]]);
    }
    expect(written(convertHtml(HTML, "1"))).toBe(written(convertHtml(HTML, "2")));
    expect(written(convertHtml(HTML, "2"))).toBe([
      "---", "{", '  "columns": "1",', '  "index": 0,', '  "label_status": "unpaged",', '  "level": "unassessed",',
      '  "method": "markup",', '  "section": "Invented Settings",', '  "undetermined": []', "}", "---", "",
      '<!-- stemma:block role="heading" level="1" basis="markup" -->', "Invented Settings", "",
      '<!-- stemma:block role="paragraph" basis="markup" -->', "Set the values below.", "",
      '<!-- stemma:block role="paragraph" basis="markup" -->', "# pool max_items = 20 nested: &lt;off> tabbed", "",
      '<!-- stemma:block role="table" basis="markup" -->', "| Name | Value |", "| pool | 20 |", "",
    ].join("\n"));
  });

  test("Markdown under versions 1 and 2: its comment and emphasis rules reach into code", () => {
    for (const version of ["1", "2"]) {
      const made = convertMarkdown(MARKDOWN, version);
      expect(shown(made)).toEqual([
        ["heading", "Invented Settings"],
        ["paragraph", "Run this."],
        ["paragraph", "# keep  exactly\n  run --a_b   *x*"],
        ["table", "| Name | Value |\n|---|---|\n| init | 2 |"],
      ]);
      expect(made.tools).toEqual([{ name: "stemma-convert", version: "2" }]);
    }
    expect(written(convertMarkdown(MARKDOWN, "1"))).toBe(written(convertMarkdown(MARKDOWN, "2")));
  });

  test("new text, and a version this build does not know, get the current rules; EPUB reads as before", () => {
    for (const made of [convertHtml(HTML), convertHtml(HTML, "3"), convertHtml(HTML, "99"), convertMarkdown(MARKDOWN)]) {
      expect(made.tools).toEqual([{ name: "stemma-convert", version: "3" }]);
      expect(blocksOf(made).map((b) => b.role)).toContain("preformatted");
    }
    expect(written(convertMarkupOrText(bytes(HTML), "text/html", "2"))).toBe(written(convertHtml(HTML, "2")));
    const epub = zip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
      "book.opf": '<package><metadata/><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>',
      "a.xhtml": "<html><body><h1>One</h1><pre>a\n  b</pre></body></html>",
    });
    expect(shown(convertEpub(epub))).toEqual([["heading", "One"], ["paragraph", "a b"]]);
  });

  test("a restore converts with the rules the manifest records, and writes only text that matches", async () => {
    const page = bytes(HTML);
    const sha = createHash("sha256").update(page).digest("hex");
    const original = { bytes: page, media_type: "text/html", sha256: sha, size: page.length, name: "page.html" };
    const restore = async (recorded: string, heldUnder: string) => {
      const root = temporary();
      mkdirSync(join(root, "sources/page/sections"), { recursive: true });
      const parts = partTexts(convertHtml(HTML, heldUnder));
      const data = {
        paged: false, original: { files: [{ sha256: sha }] },
        conversion: { method: "markup", tools: [{ name: "stemma-convert", version: recorded }] },
        pages: parts.map((p) => ({ index: p.index, file: p.file, sha256: p.sha256 })),
      };
      const text = { directory: "sources/page", manifest: { data }, parts: [] } as unknown as LoadedText;
      const done = await holdWriteLock(root, () => restoreText(root, text, original, undefined, root));
      const path = join(root, "sources/page", parts[0]!.file);
      return { ...done, same: existsSync(path) && readFileSync(path, "utf8") === parts[0]!.text };
    };
    for (const [recorded, heldUnder] of [["1", "2"], ["2", "2"], ["3", "3"]] as const) {
      expect(await restore(recorded, heldUnder)).toMatchObject({ restored: true, same: true });
    }
    const wrong = await restore("3", "2");
    expect([wrong.restored, wrong.same]).toEqual([false, false]);
  });

  test("a comparison stays current while the rules the text was made with are the ones it used", () => {
    const text = (recorded: string) => ({ manifest: { data: { conversion: { tools: [{ name: "stemma-convert", version: recorded }] } } }, parts: [] }) as unknown as LoadedText;
    const run = (used: string): JsonObject => ({ method: "reconversion", pages: [], tools: [{ name: "stemma-convert", version: used }] });
    const now = { "stemma-convert": "3" };
    expect([["1", "2"], ["2", "2"], ["3", "3"]].map(([recorded, used]) => currentRun(run(used!), text(recorded!), now))).toEqual([true, true, true]);
    expect([["1", "1"], ["2", "3"], ["3", "2"]].map(([recorded, used]) => currentRun(run(used!), text(recorded!), now))).toEqual([false, false, false]);
    const held = (recorded: string) => ({ ...text(recorded), parts: [{ index: 0, blocks: [] }] }) as unknown as LoadedText;
    const short = (used: string): JsonObject => ({ ...run(used), scope: [{ from: 0, through: 0 }], part_set_sha256: partSetDigest("reconversion", held(used), [0])! });
    expect([["1", "2"], ["2", "2"], ["3", "3"]].map(([recorded, used]) => currentRun(short(used!), held(recorded!), now))).toEqual([true, true, true]);
    expect([["1", "1"], ["2", "3"], ["3", "2"]].map(([recorded, used]) => currentRun(short(used!), held(recorded!), now))).toEqual([false, false, false]);
    expect(currentRun({ ...short("3"), part_set_sha256: "0".repeat(64) }, held("3"), now)).toBe(false);
    expect(currentRun({ ...short("3"), scope: [{ from: 0, through: 1 }] }, held("3"), now)).toBe(false);
  });
});

describe("rules version 3 keeps code and tables as the source shows them", () => {
  test("preformatted text keeps every line, indent and space, through its part file and into its stream", () => {
    const made = convertHtml(HTML);
    const code = "# pool\nmax_items = 20\n    nested:  &lt;off>\n\ttabbed";
    expect(shown(made).slice(2)).toEqual([["preformatted", code], ["table", "| Name | Value |\n| --- | --- |\n| pool | 20 |"]]);
    const file = partTexts(made)[0]!.text;
    const read = parseBlocks(file.slice(file.indexOf("\n---\n") + 5));
    expect(read.problems).toEqual([]);
    expect(serializePart({}, read.blocks)).toContain(code);
    expect(streamsOf(read.blocks).main).toBe("Invented Settings\nSet the values below.\n# pool\nmax_items = 20\n    nested:  <off>\n\ttabbed\nName Value\npool 20");
    expect(made.notes.join(" ")).not.toContain("Not kept");
  });

  test("indented first lines, line-breaking elements, note markers, and code inside lists and links are kept", () => {
    const made = convertHtml('<html><body><pre>\n    first\r\n  <span>second</span><br>third<a role="doc-noteref" href="#n">1</a></pre>'
      + "<pre><div>one</div>\n<div>  two</div></pre><pre><div>three</div><div>four</div></pre>"
      + "<ul><li>Run:<pre>a\n b</pre></li></ul><a href=\"x\"><pre>c\n  d</pre></a></body></html>");
    expect(blocksOf(made).filter((b) => b.role !== "paragraph").map((b) => [b.role, b.content])).toEqual([
      ["preformatted", '    first\n  second\nthird<!--stemma:fnref label="1"-->1<!--/stemma:fnref-->'],
      ["preformatted", "one\n  two"],
      ["preformatted", "three\nfour"],
      ["list-item", "Run:"],
      ["preformatted", "a\n b"],
      ["preformatted", "c\n  d"],
    ]);
  });

  test("what a page's code or tables lose is reported; a one-row table that lays out code gives the code", () => {
    const made = convertHtml("<html><body><pre>a\u000bb<img src=x alt=Plot></pre>"
      + '<table><tr><th colspan="2">Both</th></tr><tr><th>Row</th><td><p>x</p><p>y</p></td></tr><tr><td>-</td><td>--</td></tr>'
      + "<tr><td><pre>k\n  v</pre></td><td><table><tr><td>in</td></tr></table></td></tr></table>"
      + "<table><tr><td><pre>1\n2</pre></td><td><pre>go\n  on</pre></td></tr></table></body></html>");
    const [first, figure, table, ...code] = blocksOf(made);
    expect([first!.content, figure!.role]).toEqual(["a b", "figure"]);
    expect(table!.content).toBe("| Both |\n| --- |\n| Row | x y |\n| - | -- |\n| k v | in |");
    expect(code.map((b) => [b.role, b.content])).toEqual([["preformatted", "1\n2"], ["preformatted", "go\n  on"]]);
    for (const part of [
      "control characters", "image inside preformatted text", "preformatted text inside a heading, a caption, a note or a table cell",
      "line breaks within a table cell", "table inside a table cell", "spans several rows or columns", "below a table's first rows",
      "only dashes or colons", "one-row table",
    ]) expect(made.notes.join(" ")).toContain(part);
  });

  test("a backslash before a pipe in a table cell is escaped before the pipe is, under version 3 only", () => {
    const cells = ["a\\|b", "c|d", "e\\\\|f", "g\\h"];
    const html = `<html><body><table><tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr></table></body></html>`;
    const docx = zip({ "word/document.xml": `<w:document><w:body><w:tbl><w:tr>${cells.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr></w:tbl></w:body></w:document>` });
    const converters = [(v?: string) => convertHtml(html, v), (v?: string) => convertMarkupOrText(docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", v)];
    for (const convert of converters) {
      const [now] = blocksOf(convert()).filter((b) => b.role === "table");
      expect([now!.content, now!.cells]).toEqual(["| a\\\\\\|b | c\\|d | e\\\\\\\\\\|f | g\\h |", "paired"]);
      const [read] = parseBlocks(serializePart({}, [now!]).split("---\n").at(-1)!).blocks;
      expect(streamsOf([read!]).main).toBe(cells.join(" "));
      for (const version of ["1", "2"]) {
        const [old] = blocksOf(convert(version)).filter((b) => b.role === "table");
        expect([old!.content, old!.cells]).toEqual(["| a\\\\|b | c\\|d | e\\\\\\|f | g\\h |", undefined]);
        expect(streamsOf([old!]).main).toBe(cells.join(" "));
      }
    }
    expect(blocksOf(convertHtml("<html><body><table><tr><td>c|d</td></tr></table></body></html>"))[0]!.cells).toBeUndefined();
  });

  test("Markdown code, fenced or indented, is kept exactly wherever it stands", () => {
    expect(shown(convertMarkdown(MARKDOWN)).slice(1)).toEqual([
      ["paragraph", "Run this."],
      ["preformatted", "# keep &lt;!-- this --> exactly\n  run --a_b   *x*"],
      ["table", "| Name | Value |\n|---|---|\n| __init__ | 2 |"],
    ]);
    const made = convertMarkdown("Text:\n\n    one\n\n      two\n\nAfter `a_*b*` and `<!-- x -->`.\n\n<!--\n```\nhidden\n```\n-->\n\n"
      + "- step\n  ```\n  run  it\n  ```\n\n> Said:\n>\n> ~~~\n>  q\n> ~~~\n> done\n\nName | Value\n--- | ---:\na | 1\n");
    expect(shown(made)).toEqual([
      ["paragraph", "Text:"],
      ["preformatted", "one\n\n  two"],
      ["paragraph", "After a_*b* and &lt;!-- x -->."],
      ["list-item", "step"],
      ["preformatted", "run  it"],
      ["blockquote", "Said:\n"],
      ["preformatted", " q"],
      ["blockquote", "done"],
      ["table", "Name | Value\n--- | ---:\na | 1"],
    ]);
    expect(streamsOf(blocksOf(made)).main.endsWith("Name Value\na 1")).toBe(true);
    expect(made.notes.join(" ")).not.toContain("Not kept");
  });

  test("what Markdown code is not read as code, and why, is reported", () => {
    const made = convertMarkdown("- step\n\n    maybe code\n\n<pre>\nraw\n</pre>\n\n```\nopen\n");
    expect(blocksOf(made).at(-1)).toMatchObject({ role: "preformatted", content: "open" });
    for (const part of ["after a list item or a note", "written as HTML", "never closed"]) expect(made.notes.join(" ")).toContain(part);
  });

  test("a preformatted block counts as a paragraph for a paragraph locator", () => {
    const made = convertHtml("<html><body><p>a</p><pre>b\n c</pre><p>d</p></body></html>");
    const parts = [{ index: 0, path: "s", front: { label_status: "unpaged" }, blocks: blocksOf(made) as Block[] }];
    const corpus = { texts: new Map([["txt-1", { usable: true, parts, manifest: { data: { id: "txt-1", source: "src-1", paged: false, conversion: {} } } }]]) };
    expect(new SourceTexts(corpus as never).view("txt-1")!.parts[0]!.paragraphs).toEqual([{ start: 0, end: 1 }, { start: 2, end: 6 }, { start: 7, end: 8 }]);
  });
});
