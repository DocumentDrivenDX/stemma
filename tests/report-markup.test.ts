import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport, compileTypst, obtainTypst } from "@stemma/publish";
import { pdfText } from "../packages/cli/src/scan.ts";
import { ROOT, temporary } from "./helpers.ts";
import { anchorOf, corpusOf, type Page, passage } from "./source-view-fixture.ts";

const QUOTED = "pass **kwargs** or | `x` and - y";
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

test("a manuscript's tables, lists, bold and code are typeset, and a quotation's words are not read as markup", async () => {
  const report = { manuscript: "report.src", quotations: [{ id: "q", cites: "volume1850", passages: [{ passage: words.id }] }] };
  const built = buildReport(corpusOf({ pages, records: [words] }), report, MANUSCRIPT);
  const typ = built.files["report.typ"]!;
  const quotation = "“pass \\*\\*kwargs\\*\\* or | \\`x\\` and \\- y”";

  expect(typ).toContain('\n- #strong[Price:]; \\$3,999 for #raw("a_b #x");#footnote[');
  expect(typ).toContain('\n- #strong[Memory:]; 128 GB, #strong[shared]; and #emph[slow]; over two lines\n  - nested #raw("\\"c\\" \\\\ d");\n');
  expect(typ).toContain(`\n- ${quotation}\n`);
  expect(typ).toContain("#strong[one];, #strong[#emph[both];]; and #emph[in #strong[two]; parts];, half#emph[way];s, 2 \\* 3 \\* 4, \\*starred\\* and \\#panic");
  expect(typ).toContain("Rates follow.\n#block(");
  expect(typ).toContain(`table.header([Part], [#strong[Rate];], [Note]),\n[A | B], [\\-], [#link("${PAGE}")#footnote[`);
  expect(typ).toContain(`An invented comment with #strong[weight]; and #raw("code");.]],\n[\\-], [\\-], [\\-],\n[\\[C\\]], [${quotation}], [],\n)`);
  expect(typ).toContain("\n1. first #strong[step];\n2. second step\n");
  expect(built.files["report.md"]).toContain(`* “${QUOTED}”\n`);

  const folder = temporary();
  const typst = await obtainTypst(join(ROOT, ".tools"), (line) => process.stderr.write(`${line}\n`));
  writeFileSync(join(folder, "report.typ"), typ);
  compileTypst(typst, folder, join(folder, "report.typ"), join(folder, "report.pdf"));
  const printed = (await pdfText(new Uint8Array(readFileSync(join(folder, "report.pdf"))))).map((page) => page.text).join("\n").replace(/\s+/g, " ");
  for (const shown of ["Prices of two machines", "Price: $3,999 for a_b #x", "A | B", "pass **kwargs** or", "An invented comment with weight and code."]) expect(printed).toContain(shown);
  expect(printed).not.toContain("**Price");
  expect(printed).not.toContain("|--");
}, 120_000);
