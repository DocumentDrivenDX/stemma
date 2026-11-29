// PDF code, tagged tables and endnote sections (CONTRACT-007 I, rules version
// 3; FR-102, FR-96). Text recorded under an earlier version is made again byte
// for byte, and what cannot be recovered with certainty stays text and is said.
// Every page here is invented.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type HighlightTarget, partPageText, partTexts, SourceTexts, targetRanges } from "@stemma/core";
import { type Converted, convertPdf, PDFJS_VERSION, readPdf } from "@stemma/extract";
import { type Block, type LoadedText, noteMarks, streamsOf } from "@stemma/records";
import { holdWriteLock } from "@stemma/workspace";
import { restoreText } from "../packages/cli/src/restore.ts";
import { footnoteResults } from "../packages/core/src/checks/structure.ts";
import { locateOnPage } from "../packages/extract/src/pdf-highlight.ts";
import { temporary } from "./helpers.ts";
import { makePdf, type PdfLineSpec, type PdfOptions } from "./pdf.ts";
import {
  BROKEN_NOTES, code, CODE_PAGE, CODE_TEXT, ENDNOTE_PAGES, EVERYTHING, opening, prose, TABLE_PAGE, TABLE_TAGS, TABLE_TEXT,
} from "./pdf-code-pages.ts";

const limits = { pages: 20, text_bytes: 1e6, milliseconds: 20_000 };
const convert = async (options: PdfOptions, version?: string, recognized = false): Promise<Converted> =>
  convertPdf(await readPdf(makePdf(options), limits), { recognized, labels: new Map(), ...(version ? { version } : {}) });
const blocks = (made: Converted): Block[] => made.parts.flatMap((p) => p.blocks);
const of = (made: Converted, role: string) => blocks(made).filter((b) => b.role === role).map((b) => b.content);
const said = (made: Converted) => made.notes.join("\n");
const page = (...lines: PdfLineSpec[]): PdfOptions => ({ pages: [[...opening("cellar"), ...lines]] });

/** The part digests the converter gave for `EVERYTHING` before it had rules for code, tables or endnotes. */
const BEFORE = [
  "294ad16e59c54dd5b2e1faf81481db7e6eebfcaeef66472e8973203bdaa6311d",
  "5860c99bc9a8748a0006a2acc5a40416bbc117a169f7c46ebf25fc72ff65d04d",
  "5b7131785b375742c8c52f4b06b579e7044ba8f3bc41a1325060c3ab4a1705c4",
  "833cae68e5af16a7a83f74c430ea98353487d01248c55bd8af5785dad16cf320",
  "3265bcecee1f391458180427ef22053017fd7d64b76bcb8de42710b4de0910b9",
];

describe("PDF text recorded under an earlier version", () => {
  test("is made again byte for byte under versions 1 and 2: no code, table or endnote", async () => {
    for (const version of ["1", "2"]) {
      const made = await convert(EVERYTHING, version);
      expect(partTexts(made).map((p) => p.sha256)).toEqual(BEFORE);
      expect(made.tools.at(-1)).toEqual({ name: "stemma-convert", version: "2" });
      expect(blocks(made).map((b) => b.role)).not.toContain("preformatted");
      expect(said(made)).not.toMatch(/fixed-width|notes section|rows and cells/);
    }
  });

  test("is restored through the command's own path with the recorded rules, and not with others", async () => {
    const pdf = makePdf(EVERYTHING);
    const sha = createHash("sha256").update(pdf).digest("hex");
    const original = { bytes: pdf, media_type: "application/pdf", sha256: sha, size: pdf.length, name: "invented.pdf" };
    const restore = async (recorded: string, heldUnder: string) => {
      const root = temporary();
      mkdirSync(join(root, "sources/book/pages"), { recursive: true });
      const parts = partTexts(await convert(EVERYTHING, heldUnder));
      const data = {
        paged: true, original: { files: [{ sha256: sha }] },
        conversion: { method: "text_layer", tools: [{ name: "stemma-convert", version: recorded }, { name: "pdfjs-dist", version: PDFJS_VERSION }] },
        pages: parts.map((p) => ({ index: p.index, file: p.file, sha256: p.sha256 })),
      };
      const text = { directory: "sources/book", manifest: { data }, parts: [] } as unknown as LoadedText;
      return (await holdWriteLock(root, () => restoreText(root, text, original, undefined, root))).restored;
    };
    expect([await restore("1", "2"), await restore("2", "2"), await restore("3", "3")]).toEqual([true, true, true]);
    expect([await restore("2", "3"), await restore("3", "2")]).toEqual([false, false]);
  });

  test("new text, and a version this build does not know, get the current rules, the same each time", async () => {
    const made = await convert(EVERYTHING);
    for (const version of ["3", "99"]) expect(partTexts(await convert(EVERYTHING, version))).toEqual(partTexts(made));
    expect(made.tools.at(-1)).toEqual({ name: "stemma-convert", version: "3" });
    expect(partTexts(made).map((p) => p.sha256)).not.toEqual(BEFORE);
  });
});

describe("code in a fixed-width font", () => {
  test("keeps indents, spaces and blank lines, counted from the block's leftmost line", async () => {
    const made = await convert({ pages: [CODE_PAGE] });
    expect(of(made, "preformatted")).toEqual([CODE_TEXT.replace("<", "&lt;")]);
    expect(blocks(made).find((b) => b.role === "preformatted")!.basis).toBe("fixed-pitch");
    expect(streamsOf(blocks(made)).main).toContain(CODE_TEXT);
    expect(said(made)).toContain("1 block(s) of fixed-width text on file page 1 are kept line for line");
    expect(said(made)).toContain("a tab cannot be told from spaces");
  });

  const left = async (lines: PdfLineSpec[], why: RegExp) => {
    const made = await convert(page(...lines));
    expect(of(made, "preformatted")).toEqual([]);
    // Left as it was read before: nothing is lost.
    expect(streamsOf(blocks(made)).main).toBe(streamsOf(blocks(await convert(page(...lines), "2"))).main);
    expect(said(made)).toMatch(why);
  };

  test("a line standing alone stays text", async () => {
    await left([code("harbour --moor", 600)], /left as ordinary text because a line stands alone/);
  });

  test("a spacing that cannot show blank lines stays text", async () => {
    await left([code("first = 1", 640), code("second = 2", 610)], /does not show where blank lines are/);
  });

  test("a piece off the character grid, or only figures, stays text", async () => {
    await left([code("first = 1", 640), code("second = 2", 628, { x: 93 })], /do not stand on one grid/);
    await left([code("12 40", 640), code("13 51", 628)], /only figures and signs/);
  });

  test("a line with any other font ends the block", async () => {
    const mixed: PdfLineSpec = { segments: [{ text: "call(", mono: true }, { text: "the value" }], x: 90, y: 616 };
    const made = await convert(page(code("one = 1", 640), code("two = 2", 628), mixed, code("six = 6", 604), code("ten = 10", 592)));
    expect(of(made, "preformatted")).toEqual(["one = 1\ntwo = 2", "six = 6\nten = 10"]);
  });

  test("a space that is no whole number of lines parts two blocks", async () => {
    const made = await convert(page(code("one = 1", 640), code("two = 2", 628), code("six = 6", 610), code("ten = 10", 598)));
    expect(of(made, "preformatted")).toEqual(["one = 1\ntwo = 2", "six = 6\nten = 10"]);
  });

  test("a file set mostly in a fixed-width font marks no code, and says why", async () => {
    const typed = Array.from({ length: 12 }, (_, i) => code(`An invented typescript line number ${"abcdefghijkl"[i]} of the keeper.`, 700 - i * 12));
    const made = await convert({ pages: [typed] });
    expect(of(made, "preformatted")).toEqual([]);
    expect(said(made)).toContain("the font does not tell code from other text");
  });

  test("recognized text marks none", async () => {
    const made = await convert(EVERYTHING, undefined, true);
    expect(blocks(made).map((b) => b.basis).filter(Boolean)).toEqual([]);
    expect(said(made)).toContain("made by character recognition, so no code, table or endnote is marked");
  });
});

describe("tables the file's tags state", () => {
  const tagged: PdfOptions = { pages: [TABLE_PAGE], tags: [{ page: 0, tree: TABLE_TAGS }] };

  test("keep rows, cells and header cells", async () => {
    const made = await convert(tagged);
    expect(of(made, "table")).toEqual([TABLE_TEXT]);
    expect(blocks(made).find((b) => b.role === "table")!.basis).toBe("structure-tree");
    expect(streamsOf(blocks(made)).main).toContain("Setting Value\nberths 12\ntide | ebb low");
    expect(said(made)).toContain("1 table(s) on file page 1 are kept as rows and cells, as the file's tags state them");
  });

  test("a merged cell is said", async () => {
    const spanning = { role: "Table", kids: [{ role: "TR", kids: [{ role: "TH", kids: [0, 1], entries: "/A << /O /Table /ColSpan 2 >>" }] }, ...TABLE_TAGS.kids.slice(1)] };
    const made = await convert({ pages: [TABLE_PAGE], tags: [{ page: 0, tree: spanning }] });
    expect(of(made, "table")[0]).toStartWith("| Setting Value |\n| --- |\n| berths | 12 |");
    expect(said(made)).toContain("a cell that spans several rows or columns appears once");
  });

  test("tags that leave out text of the table's lines make none, and say why", async () => {
    // The second cell of the first row is tagged by nothing, so its line holds text no cell does.
    const short = { role: "Table", kids: [{ role: "TR", kids: [{ role: "TH", kids: [0] }] }, ...TABLE_TAGS.kids.slice(1)] };
    const made = await convert({ pages: [TABLE_PAGE], tags: [{ page: 0, tree: short }] });
    expect(of(made, "table")).toEqual([]);
    expect(streamsOf(blocks(made)).main).toContain("Setting Value\nberths 12");
    expect(said(made)).toContain("was left as text because its cells do not account for exactly the text");
  });

  test("a table with no tags is not worked out from the page, and its page is named", async () => {
    const made = await convert({ pages: [TABLE_PAGE] });
    expect(of(made, "table")).toEqual([]);
    expect(said(made)).toContain("Lines on file page 1 have wide gaps");
    expect(said(made)).toContain("Their rows and cells are not recovered");
  });
});

describe("endnotes of a numbered notes section", () => {
  test("a headed section's notes are notes, its raised numbers markers, and the check pairs them across pages", async () => {
    const made = await convert({ pages: ENDNOTE_PAGES });
    const notes = blocks(made).filter((b) => b.role === "footnote");
    expect(notes.map((b) => [b.label, b.basis])).toEqual([["1", "notes-section"], ["2", "notes-section"]]);
    expect(notes[0]!.content).toBe("1 See the invented Toll Book, page nine, for the first claim.\nIt is a made-up volume.");
    expect(noteMarks(blocks(made)).markers).toEqual(["1", "2"]);
    const streams = streamsOf(blocks(made));
    expect(streams.main).not.toContain("Toll Book");
    expect(streams.notes).toContain("Toll Book");
    expect(streams.main).toContain("The first claim is invented.\n");
    expect(said(made)).toContain("2 note(s) in 1 numbered notes section(s) are marked as notes");
  });

  test("the note check pairs them, and still reports an endnote that nothing refers to", async () => {
    const checked = async (pages: PdfLineSpec[][]) => {
      const made = await convert({ pages });
      const manifest = { path: "source.md", data: { id: "t", kind: "source_text", source: "s", paged: true } };
      const text = { manifest, parts: made.parts.map((p) => ({ index: p.index, blocks: p.blocks, path: `p${p.index}` })) };
      return footnoteResults({ texts: new Map([["t", text]]) } as never).map((r) => [r.outcome, r.reason_code ?? ""]);
    };
    expect(await checked(ENDNOTE_PAGES)).toEqual([["pass", ""]]);
    // The second raised number is gone: its note is still a note, and the check says nothing refers to it.
    expect(await checked([ENDNOTE_PAGES[0]!, opening("quarry"), ENDNOTE_PAGES[2]!])).toEqual([["fail", "note_without_marker"]]);
  });

  test("a note carried over a page is marked as continued", async () => {
    const over: PdfLineSpec[] = [{ segments: [{ text: "It goes on over the page.", size: 8 }], x: 82, y: 700, size: 8 }];
    const first = ENDNOTE_PAGES[2]!.slice(0, 3);
    const made = await convert({ pages: [ENDNOTE_PAGES[0]!, ENDNOTE_PAGES[1]!, [...first, ENDNOTE_PAGES[2]![3]!], over] });
    expect(made.parts[3]!.blocks.map((b) => [b.role, b.label, b.continued])).toEqual([["footnote", "2", "yes"]]);
  });

  test("a section that breaks the rule stays in the main text, and the conversion says so", async () => {
    const made = await convert({ pages: BROKEN_NOTES });
    expect(blocks(made).filter((b) => b.role === "footnote")).toEqual([]);
    expect(streamsOf(blocks(made)).main).toContain("A third note with no second.");
    expect(said(made)).toContain("No such notes section was found.");
    expect(said(made)).toContain("any other endnotes stay in the main text");
    expect(said(made)).toContain("file page 3 were not read as endnotes because its numbers do not run from 1");
  });

  test("numbered lines nothing refers to are no notes", async () => {
    const made = await convert({ pages: [[...opening("cellar"), prose("1. Moor the boat.", 600), prose("2. Pay the toll.", 586)]] });
    expect(blocks(made).filter((b) => b.role === "footnote")).toEqual([]);
  });
});

describe("a mark on the original page", () => {
  const loaded = (made: Converted) => ({
    usable: true, manifest: { data: { source: "s", paged: true, conversion: { method: "text_layer", level: "unassessed" } } },
    parts: made.parts.map((p) => ({ index: p.index, blocks: p.blocks, front: { label_status: "undetermined" }, path: "" })),
  }) as unknown as LoadedText;
  const target = (made: Converted, quoted: string) => {
    const view = new SourceTexts({ texts: new Map([["t", loaded(made)]]) } as never).view("t")!;
    const main = view.part(0)!.streams.main;
    const start = [...main.slice(0, main.indexOf(quoted))].length;
    return targetRanges(view, 0, "main", start, start + [...quoted].length);
  };

  test("is placed on a page of code, whose spacing is the source text's and not the page's", async () => {
    const bytes = makePdf({ pages: [CODE_PAGE] });
    const made = await convert({ pages: [CODE_PAGE] });
    const found = target(made, "return    None");
    if (!("ranges" in found)) throw new Error(found.refused);
    expect(found.unspaced).toBe(true);
    const asked: HighlightTarget = {
      sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, page: 1, page_count: 1,
      text_sha256: found.text_sha256, ranges: found.ranges, unspaced: true,
    };
    const shown = await locateOnPage(bytes, asked);
    expect(shown.state).toBe("boxes");
  });

  test("a page without code is held against the page as before", async () => {
    const made = await convert({ pages: [CODE_PAGE] }, "2");
    expect(target(made, "return None")).not.toHaveProperty("unspaced");
    expect(partPageText(made.parts[0]!.blocks, "main")).toBeDefined();
  });
});
