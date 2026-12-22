import { describe, expect, test } from "bun:test";
import { outermostNumbers, proposePageMap } from "@stemma/core";
import { readPdf } from "@stemma/extract";
import { makePdf, type PdfLineSpec } from "./pdf.ts";

const at = (text: string, x: number, y: number): PdfLineSpec => ({ segments: [{ text }], x, y });
const column = (name: string, x: number) => Array.from({ length: 6 }, (_, i) => at(`${name} column line ${"abcdef"[i]} of invented words`, x, 700 - i * 20));

const paper = () => makePdf({
  pages: [0, 1, 2, 3].map((i) => {
    const folio = at(String(501 + i), 290, 30);
    if (i > 0) return [...column("Left", 40), ...column("Right", 320), folio];
    const notice = [at("An invented rights notice for the journal", 40, 90), at("kept at the foot of the first column.", 40, 75), at("Invented Proceedings, volume five.", 40, 60)];
    return [...column("Left", 40), ...notice, folio, ...column("Right", 320)];
  }),
});

describe("the foot folio of a paper's first page", () => {
  test("it is found by its place when the file draws it in the middle of the text", async () => {
    const read = await readPdf(paper(), { pages: 10, text_bytes: 1e6, milliseconds: 20_000 });
    expect(proposePageMap(read.pages).runs.map((r) => r.segment)).toMatchObject([{ first_index: 1, last_index: 3, first_label: "502" }]);
    const runs = proposePageMap(read.pages, [], outermostNumbers(read.lines)).runs;
    expect(runs.map((r) => r.segment)).toMatchObject([{ first_index: 0, last_index: 3, first_label: "501" }]);
    expect(runs[0]).toMatchObject({ seen: 4, unseen: [] });
  });

  test("only a number alone, highest or lowest on its page, is taken by its place", () => {
    const line = (text: string, y: number) => ({ text, items: [{ y }] });
    expect(outermostNumbers([[line("A heading", 760), line("41", 400), line("in 1850 the", 40), line("xii", 30)], []])).toEqual([["xii"], []]);
    expect(proposePageMap(["7\nx", "x", "x"], [], [["7"], [], []]).runs).toEqual([]);
  });
});
