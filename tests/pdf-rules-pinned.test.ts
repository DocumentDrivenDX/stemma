// The part digests of converter rules version 3 for PDF (CONTRACT-007 I and J).
// A source file records version 3, and a later restore converts its original
// again under that version, so the same bytes must give the same parts for as
// long as a build says it has those rules. Every page here is invented.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { partTexts } from "@stemma/core";
import { convertPdf, readPdf } from "@stemma/extract";
import { type Block, streamsOf } from "@stemma/records";
import { makePdf } from "./pdf.ts";
import { EVERYTHING } from "./pdf-code-pages.ts";
import { type PinnedBook, PINNED_BOOKS } from "./pdf-pinned-pages.ts";

const limits = { pages: 20, text_bytes: 1e6, milliseconds: 20_000 };
const BOOKS: PinnedBook[] = [...PINNED_BOOKS, { name: "code, a table and endnotes", options: EVERYTHING }];

const PINNED: Record<string, string[]> = {
  "headed notes sections": [
    "bfa4c5ccfee74fd5776e3cda13f6fe0a75ef096142f1998c0c9deb119e4eec71",
    "8b01962deb047c4af3e18414c1387505def8d7437193e665a47f75feba0e1b45",
    "28ae889a2cc600448362401b3bc3381058ffd822c7ec373457d405fcd64a756d",
    "ab431caef24686e4f09e139b52f6b16e48defdda0dbb0124e28700f6da58e44f",
    "6aa2f82006de47ed2d67bde7110ace4fa33f7b11487034d7806dbd7de7781a19",
  ],
  "headed notes sections with no page labels": [
    "791a8dc6ce9c7c735c492dc1f4282e54065ab2661a22a9f9b702c99be1167c22",
    "ff010504c78ee619520863e7e8546a8c716b6ff9f77fd2919df6b2f853bd0de7",
    "9a5633035b4b945f4a094181498fefa949f42b5e9f818c88c5063cf251de8fe9",
    "2f9d577ecaaec7599fe810399e1a19abcbc0d32c120b2f4baa1f0d047804fb5f",
    "8d2d709f3b4a4e1f7e5e78ad79d24fd6621e3b1d9097835b6f1981a8b3fc05bd",
  ],
  "notes at the end of the file": [
    "93ad747c8b3a9c3260fdf9ad1af94db45038ebb6348dc08338e0491eb6f534a0",
    "55048bc920ef114c069fad3def92242f053f2e9dca5d5b95f2d00f0297d7752c",
    "8cf440052cc8bd5c030bfae8280a7ffbd7385d8c73f6ce2bcf1b2b0b5e0d5fc4",
  ],
  "two columns": [
    "e05aa605bad9d0dda22f491e7fec2320fc8011fa703bfc77a62793c87c860256",
    "48f0a30369be76a40c95e5dbec6ca623eff9fbe541270f0a8ac998ea04c5d398",
  ],
  "Roman numerals": [
    "4546e500b073808e1a44a9349e51188e5431edcecb476336db59ef328da3303b",
    "92837c9642b0a35df7cc780b05de9308569cb35142e1f7861420bc1027ab721a",
  ],
  "code, a table and endnotes": [
    "bcf46b7ce0901970c9777624239dbe0d88ebb3795c2f049fea853a0365811182",
    "cd858b70a128eb9883954c6aef90ccff5c5d407cec116d9a4722d7a28cb97066",
    "d342cf18bfa9a44321bde9b5db7c230a874aa7a33233335b971974e699e858de",
    "f1031607cf0e7cf654e9fda9cd1e85d82f7a81e8cee90b3aa3ac47a0f7542064",
    "a26cd3180a03eac1748bae2f581ab84059c10f24a5b39270cf791cabed508d49",
  ],
};

const BUMP = (name: string) => `Rules version 3 no longer makes the same PDF parts for the invented book "${name}". `
  + "A source file that records version 3 would not restore. Do not update these digests: give the change a new rules "
  + "version (CONVERTER_VERSION in packages/extract/src/model.ts, rulesFor in packages/records, and CONTRACT-007 I), "
  + "and keep version 3 making what it made. Only a changed test page (tests/pdf-pinned-pages.ts or "
  + "tests/pdf-code-pages.ts) is a reason to record them again.";

const convert = async (book: PinnedBook) => convertPdf(await readPdf(makePdf(book.options), limits), { recognized: false, labels: book.labels ?? new Map(), version: "3" });
const named = (name: string) => convert(BOOKS.find((b) => b.name === name)!);

describe("PDF source rules version 3", () => {
  test("gives the pinned parts for every invented book; a change here needs a new rules version", async () => {
    expect(BOOKS.map((b) => b.name)).toEqual(Object.keys(PINNED));
    for (const book of BOOKS) {
      const made = await convert(book);
      expect(made.tools.at(-1)).toEqual({ name: "stemma-convert", version: "3" });
      expect(partTexts(made).map((p) => p.sha256), BUMP(book.name)).toEqual(PINNED[book.name]!);
    }
  });

  test("the books lead the rules through what they are pinned for", async () => {
    const blocks = async (name: string): Promise<Block[]> => (await named(name)).parts.flatMap((p) => p.blocks);
    const noteLabels = (all: Block[]) => all.filter((b) => b.basis === "notes-section" && b.role === "footnote").map((b) => b.label);

    const headed = await blocks("headed notes sections");
    expect(noteLabels(headed)).toEqual(["1", "2", "3", "3", "4", "1", "2"]);
    expect(headed.filter((b) => b.continued === "yes").length).toBe(1);
    expect(new Set(headed.map((b) => b.basis))).toEqual(new Set(["repeated-line", "font-size", "notes-section", "printed-label", undefined]));
    expect((await named("headed notes sections")).notes.join(" ")).toContain("file page 5 were not read as endnotes");
    expect(noteLabels(await blocks("headed notes sections with no page labels"))).toEqual(noteLabels(headed));

    expect(noteLabels(await blocks("notes at the end of the file"))).toEqual(["1", "2", "3"]);
    expect(noteLabels(await blocks("Roman numerals"))).toEqual(["i", "ii"]);

    const columns = await named("two columns");
    expect(columns.parts.map((p) => p.columns)).toEqual(["2", "2"]);
    expect(noteLabels(columns.parts[1]!.blocks)).toEqual(["1", "2", "3"]);
    // The file writes the columns in turn: only the reading order puts the notes after all the text.
    expect(streamsOf(columns.parts[1]!.blocks).main).toEndWith("The left column ends.\nNotes");
  });

  test("the source converter takes no code from the manuscript reader, whose rules change on their own", () => {
    const source = join(import.meta.dir, "../packages/extract/src");
    const reaching = readdirSync(source).filter((file) => /from "[^"]*(?:intake)[^"]*"/.test(readFileSync(join(source, file), "utf8")));
    expect(reaching).toEqual([]);
  });
});
