import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport, compileTypst, obtainTypst } from "@stemma/publish";
import { pdfText } from "../packages/cli/src/scan.ts";
import { ROOT, temporary } from "./helpers.ts";
import { anchorOf, corpusOf, type Page, passage } from "./source-view-fixture.ts";

const QUOTED = "pass **kwargs** or *set* | `x` and - y";
const pages: Page[] = [{ label: "1", blocks: [{ role: "paragraph", content: `You may ${QUOTED} here.` }] }];
const words = passage("psg-markup000001", [anchorOf(pages, 0, "main", QUOTED)], QUOTED, { locator: { label: "page", value: "1" } });

const PAGE = "https://example.org/a";
const MANUSCRIPT = `# Prices of **two** machines

## Sizes

- **Price:** $3,999 for \`a_b #x\`[^q]
- **Memory:** 128 GB, **shared** and *slow*
  over two lines
  - nested \`"c" \\ d\`
* {{q:q}}

Three spans, **one**, ***both*** and *in **two** parts*, half*way*s, 2 * 3 * 4, \\*starred\\* and #panic("no").

Rates follow.
| Part | **Rate** | Note |
|:-----|---------:|------|
| A \\| B | - | ${PAGE}[^q|An invented comment with **weight** and \`code\`.] |
| - | - | - |
| [C] | {{q:q}} |
1. first **step**
2. second step

{{bibliography}}
`;

const build = (manuscript: string, italic?: string[]) => buildReport(corpusOf({ pages, records: [words] }),
  { manuscript: "report.src", quotations: [{ id: "q", cites: "volume1850", passages: [{ passage: words.id }], ...(italic ? { italic } : {}) }] }, manuscript).files;

async function printedOf(typ: string): Promise<string> {
  const folder = temporary();
  const typst = await obtainTypst(join(ROOT, ".tools"), (line) => process.stderr.write(`${line}\n`));
  writeFileSync(join(folder, "report.typ"), typ);
  compileTypst(typst, folder, join(folder, "report.typ"), join(folder, "report.pdf"));
  return (await pdfText(new Uint8Array(readFileSync(join(folder, "report.pdf"))))).map((page) => page.text).join("\n").replace(/\s+/g, " ");
}

test("a manuscript's tables, lists, bold and code are typeset, and a quotation's words are not read as markup", async () => {
  const files = build(MANUSCRIPT);
  const typ = files["report.typ"]!;
  const quotation = "“pass \\*\\*kwargs\\*\\* or \\*set\\* | \\`x\\` and \\- y”";

  expect(typ).toContain('\n- #strong[Price:]; \\$3,999 for #raw("a_b #x");#footnote[');
  expect(typ).toContain('\n- #strong[Memory:]; 128 GB, #strong[shared]; and #emph[slow]; over two lines\n  - nested #raw("\\"c\\" \\\\ d");\n');
  expect(typ).toContain(`\n- ${quotation}\n`);
  expect(typ).toContain("#strong[one];, #strong[#emph[both];]; and #emph[in #strong[two]; parts];, half#emph[way];s, 2 \\* 3 \\* 4, \\*starred\\* and \\#panic");
  expect(typ).toContain("Rates follow.\n#block(");
  expect(typ).toContain(`table.header([Part], [#strong[Rate];], [Note]),\n[A | B], [\\-], [#link("${PAGE}")#footnote[`);
  expect(typ).toContain(`An invented comment with #strong[weight]; and #raw("code");.]],\n[\\-], [\\-], [\\-],\n[\\[C\\]], [${quotation}], [],\n)`);
  expect(typ).toContain("\n1. first #strong[step];\n2. second step\n");
  expect(files["report.md"]).toContain(`* “${QUOTED}”\n`);

  const printed = await printedOf(typ);
  for (const shown of ["Prices of two machines", "Price: $3,999 for a_b #x", "A | B", "pass **kwargs** or", "An invented comment with weight and code."]) expect(printed).toContain(shown);
  expect(printed).not.toContain("**Price");
  expect(printed).not.toContain("|--");
}, 120_000);

const CODE = `# Code
A line under the title with \`{{q:q}}\` and \`[^q]\`.

### Head
| a | b |
|---|---|
| 1 | 2 |

Files named *.ts and \`src-*.ts\` here.

Use 5*3 and \`a*b\` now. **\`**kwargs\`** is it. Call **\`src-**\`** now. *See \`a*b\` too*.

A span \`one
two\` wrapped.[^|See \`list[0]\` and \`{{q:q}}\`.]

- one
* * *

Run this.
\`\`\`sh
ls -l
- x {{q:q}}
\`\`\`
Then **stop**.

{{bibliography}}

Text **after** and \`code\`

- last
`;

test("a code span is one unit in the author's text, and its contents are never markup or a marker", async () => {
  const files = build(CODE);
  const typ = files["report.typ"]!;
  for (const set of [
    '#raw("{{q:q}}"); and #raw("[^q]");.\n',
    '#text(weight: "bold")[Head]]\n#block(',
    'Files named \\*.ts and #raw("src-*.ts"); here.\n\nUse 5\\*3 and #raw("a*b"); now. #strong[#raw("**kwargs");]; is it. Call #strong[#raw("src-**");]; now. #emph[See #raw("a*b"); too];.',
    'A span #raw("one two"); wrapped.#footnote[See #raw("list[0]"); and #raw("{{q:q}}");.]',
    "\n- one\n\\* \\* \\*\n",
    "Run this.\n\\`\\`\\`sh\nls \\-l\n\\- x {{q:q}}\n\\`\\`\\`\nThen #strong[stop];.",
    'Text #strong[after]; and #raw("code");\n\n- last\n',
  ]) expect(typ).toContain(set);
  expect(files["report.md"]).toContain("\`{{q:q}}\` and \`[^q]\`");
  expect(await printedOf(typ)).toContain("Files named *.ts and src-*.ts here. Use 5*3 and a*b now. **kwargs is it.");
}, 120_000);

test("only the words a quotation's list names are set in italic, in the body and in a note", async () => {
  const typ = build("It says {{q:q}}.[^q]\n", ["or"])["report.typ"]!;
  expect(typ.split("“pass \\*\\*kwargs\\*\\* _or_ \\*set\\* | \\`x\\` and \\- y")).toHaveLength(3);
  const printed = await printedOf(typ);
  expect(printed.split("pass **kwargs** or *set* |")).toHaveLength(3);
}, 120_000);
