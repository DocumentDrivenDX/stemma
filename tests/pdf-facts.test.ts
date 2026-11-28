// The page facts of a PDF manuscript and the process that reads them
// (CONTRACT-003 I, "Pages" and "Limits and damage"). Every PDF is invented.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { pdfFactsPort } from "../packages/cli/src/pdf-reading.ts";
import { PdfFactsRefused, readPdfFacts } from "../packages/extract/src/pdf-facts.ts";
import { makePdf, type PdfImage, type PdfOptions } from "./pdf.ts";

const read = (options: PdfOptions, limits: Partial<typeof PDF_MANUSCRIPT_LIMITS> = {}) =>
  readPdfFacts(makePdf(options), { ...PDF_MANUSCRIPT_LIMITS, ...limits });

/** A grey dot, as a raw image of one pixel. */
const image = (page: number): PdfImage => ({ page, x: 10, y: 10, width: 1, height: 1, filter: "FlateDecode", entries: "/ColorSpace /DeviceGray /BitsPerComponent 8", data: deflateSync(new Uint8Array([128])) });

describe("each page has one state", () => {
  test("converted, blank, painted with no text, and text drawn invisibly", async () => {
    const facts = await read({
      pages: [
        ["An invented tide table."],
        [],
        [],
        [],
        [{ segments: [{ text: "Recognized words" }], mode: 3 }],
        ["Typed words.", { segments: [{ text: "one hidden" }], mode: 3, y: 600 }],
        [{ segments: [{ text: "Only clipped" }], mode: 7 }],
        ["Typed words after a page of hidden ones."],
      ],
      images: [image(2), image(4)],
      paint: [{ page: 3, operators: "0 0 100 100 re f" }],
    });
    expect(facts.pages.map((p) => [p.state, p.images, p.invisible, p.lines.length > 0])).toEqual([
      ["converted", 0, 0, true], ["blank", 0, 0, false], ["no_text", 1, 0, false], ["no_text", 0, 0, false],
      ["invisible_text", 1, 15, false], ["invisible_text", 0, 9, false], ["invisible_text", 0, 11, false], ["converted", 0, 0, true],
    ]);
    expect(facts.tool.name).toBe("pdfjs-dist");
  });

  test("a page's lines keep their places, ligatures stay as mapped, and turned text is marked", async () => {
    const facts = await read({ pages: [["One line.", { segments: [{ text: "Turned" }], turned: true, x: 300, y: 300 }]] });
    expect(facts.pages[0]!.lines.map((l) => [l.text, l.items[0]!.x, l.items[0]!.y, l.items[0]!.turned ?? false])).toEqual([
      ["One line.", 40, 760, false], ["Turned", 300, 300, true],
    ]);
    expect(facts.pages[0]!.returned).toBe("Oneline.Turned".length);
  });
});

describe("what a PDF holds besides page text", () => {
  test("a file that runs scripts and links out is reported and left alone", async () => {
    const asked: string[] = [];
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (asked.push(request.url), new Response("")) });
    try {
      const facts = await read({ pages: [["An invented page."]], hostile: { address: `http://127.0.0.1:${server.port}` } });
      // Addresses are listed as the file states them, one that would launch a program too.
      expect(facts.links.map((l) => l.address).filter(Boolean)).toEqual([`http://127.0.0.1:${server.port}/link`, "calc"]);
      expect(facts.links.length).toBe(3);
      expect(facts.forms.map((f) => f.value)).toEqual(["FORM-VALUE"]);
      expect(facts.attachments.map((a) => a.name)).toEqual(["attached.html", "attached.html"]);
      expect(JSON.stringify(facts)).not.toContain("ATTACHED-SECRET");
      expect(asked).toEqual([]);
    } finally {
      await server.stop(true);
    }
  });
});

describe("limits and damage (US-117-AC11)", () => {
  const refused = async (bytes: Uint8Array, limits: Partial<typeof PDF_MANUSCRIPT_LIMITS> = {}) => {
    try {
      await readPdfFacts(bytes, { ...PDF_MANUSCRIPT_LIMITS, ...limits });
    } catch (error) {
      return error instanceof PdfFactsRefused ? error.problem : String(error);
    }
    return "read";
  };
  const two = { pages: [["First page."], ["Second page."]], notes: [{ page: 0, subtype: "Text", contents: "One" }, { page: 1, subtype: "Text", contents: "Two" }] };

  test("the limits are the contract's", () => {
    expect(PDF_MANUSCRIPT_LIMITS).toEqual({
      file_bytes: 200 * 1048576, pages: 2000, text_bytes: 20 * 1048576, pieces: 2_000_000, annotations: 10_000,
      milliseconds: 300_000, memory_bytes: 4 * 1073741824,
    });
  });

  test("each is met with its own problem", async () => {
    const bytes = makePdf(two);
    expect([
      await refused(makePdf({ pages: [["x"]], encrypted: true })), await refused(bytes.slice(0, 200)), await refused(bytes, { pages: 1 }),
      await refused(bytes, { text_bytes: 5 }), await refused(bytes, { pieces: 1 }), await refused(bytes, { annotations: 1 }),
      await refused(bytes, { milliseconds: -1 }),
    ]).toEqual(["encrypted", "damaged", "too_many_pages", "too_much_text", "too_many_pieces", "too_many_annotations", "too_slow"]);
  });
});

describe("the port, which reads in a process of its own", () => {
  const worker = [process.execPath, ...ISOLATION_FLAGS, join(import.meta.dir, "../packages/cli/src/highlight-worker.ts")];

  test("gives the same facts as a reading in this process", async () => {
    const options = { pages: [["An invented tide table."], []] };
    expect(await pdfFactsPort(worker)(makePdf(options))).toEqual(await read(options));
  });

  test("refuses a file over its size before reading it, and names a reading stopped for memory or damage", async () => {
    const bytes = makePdf({ pages: [["An invented tide table."]] });
    await expect(pdfFactsPort(worker, { ...PDF_MANUSCRIPT_LIMITS, file_bytes: 10 })(bytes)).rejects.toMatchObject({ code: "input_limit" });
    // A bound no reading fits in: the process ends itself.
    await expect(pdfFactsPort(worker, { ...PDF_MANUSCRIPT_LIMITS, memory_bytes: 1048576 })(bytes)).rejects.toMatchObject({
      code: "input_limit", message: expect.stringContaining("memory"),
    });
    await expect(pdfFactsPort(worker)(bytes.slice(0, 200))).rejects.toMatchObject({ code: "pdf_unreadable" });
  });
});
