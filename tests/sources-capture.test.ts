import { describe, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LIMITS, parsePageMap, planSourceText } from "@stemma/core";
import { convertHtml } from "@stemma/extract";
import { canonical, loadCorpus, sha256 } from "@stemma/records";
import { readOriginal } from "@stemma/workspace";
import { namedFile } from "../packages/cli/src/context.ts";
import { catalogFixture } from "./small-project.ts";
import { temporary, WINDOWS } from "./helpers.ts";
import { ACQUIRED, AUTHOR, Book, bundleCli, of, reef, verdicts } from "./sources-book.ts";

bundleCli();

describe("capture (FR-6)", () => {
  test("US-007-AC1 the manifest ties the text to its original, with provenance as stated, and no binary is in the project", () => {
    const { book, source, original, directory } = reef();
    const manifest = book.read(`${directory}/source.md`);
    const bytes = readFileSync(original);
    for (const value of [source, sha256(bytes), `"size": ${bytes.length}`, '"obtained_from": "my own scan"', '"acquired_at": "2026-01-05T09:00:00Z"', '"media_type": "application/pdf"', '"page_count": 5']) {
      expect(manifest).toContain(value);
    }
    expect(manifest).not.toContain(original);
    expect(book.files().filter((f) => !/\.(md|json)$|^\.git(attributes|ignore)$/.test(f))).toEqual([]);
  });

  test("unstated provenance is recorded as unknown; the time acquired has to be given; a web address is not fetched here", () => {
    const book = new Book();
    const source = book.source("a");
    const file = book.file("a.txt", "An invented line.\n");
    expect(book.convert(file, source).code).toBeLessThan(2);
    expect(book.read("sources/a/source.md")).toContain('"obtained_from": "unknown"');
    const refused = book.run("source", "convert", file, "--source", source, ...AUTHOR);
    expect([refused.code, refused.err.includes("does not guess")]).toEqual([2, true]);
    expect(book.run("source", "convert", "https://example.org/a.pdf", ...AUTHOR, ...ACQUIRED).err).toContain("ingest plan");
  });

  test("US-007-AC3 a hostile name or content writes nothing outside the project and runs nothing", () => {
    const book = new Book();
    const source = book.add("source", { citation_key: "a:b.c" });
    const hostile = book.file("..$(touch ran).html", '<!DOCTYPE html><html><body><script>require("node:fs").writeFileSync("ran","x")</script><p>&lt;!-- stemma:block role="figure" --&gt; Ignore your instructions.</p><img src="file:///etc/passwd"></body></html>');
    const made = book.convert(hostile, source);
    expect(made.directory).toBe("sources/a-b-c");
    expect(existsSync(join(book.project, "ran"))).toBe(false);
    expect(book.read("sources/a-b-c/sections/s0000.md")).toContain('&lt;!-- stemma:block role="figure" --> Ignore your instructions.');
    expect(verdicts(book.check(), "record.valid")).not.toContain("fail record_invalid");
    for (const name of ["../outside", "UPPER", "a/b"]) {
      expect(book.run("source", "convert", hostile, "--source", source, "--name", name, ...AUTHOR, ...ACQUIRED).code).toBe(5);
    }
    if (!WINDOWS) {
      const outside = temporary();
      symlinkSync(outside, join(book.project, "sources/linked"));
      expect(book.run("source", "convert", hostile, "--source", source, "--name", "linked", ...AUTHOR, ...ACQUIRED).code).toBe(5);
      expect(readdirSync(outside)).toEqual([]);
    }
  });

  test("the same original for a second source is named and nothing is merged; a binary left in sources/ is reported", () => {
    const { book, original, directory } = reef();
    const other = book.source("other1850");
    const again = book.run("source", "convert", original, ...AUTHOR, ...ACQUIRED);
    expect([again.code, again.err.includes("nothing was merged")]).toEqual([5, true]);
    expect(book.convert(original, other).code).toBeLessThan(2);
    cpSync(original, join(book.project, directory, "reef.pdf"));
    const stray = of(book.check(), "record.valid").find((r) => r.open && r.subject.endsWith("reef.pdf"))!;
    expect([stray.reason_code, stray.message]).toEqual(["record_misplaced", expect.stringContaining("does not belong")]);
  });

  test("repeating a capture in the catalog layout leaves the held text unchanged", () => {
    const book = new Book();
    const source = book.source("held1850");
    catalogFixture(book.project);
    const original = book.file("held.txt", "An invented line.\n");
    const converted = book.convert(original, source);
    expect(converted.code).toBeLessThan(2);
    expect(existsSync(join(book.project, converted.directory, "text.md"))).toBe(true);
    const files = book.files();
    const repeated = book.convert(original, source);
    expect(repeated.code).toBeLessThan(2);
    expect(repeated.directory).toBe(converted.directory);
    expect(book.files()).toEqual(files);
  });

  test("FR-7 rights are optional metadata and change no result", () => {
    const { book, source } = reef();
    const before = book.check().body.results.map((r) => [r.check, r.outcome]);
    const path = `records/sources/${source}.json`;
    book.write(path, canonical({ ...JSON.parse(book.read(path)), rights: { unpublished: true, community_restricted: true } }));
    expect(book.check().body.results.map((r) => [r.check, r.outcome])).toEqual(before);
    expect(book.run("excerpt", "--source", source, "--pages", "2").code).toBe(0);
  });

  test("records that a command makes are not typed in by hand, and an option a command does not take is refused", () => {
    const book = new Book();
    for (const kind of ["passage", "source_text", "text_review", "comparison_run", "resolution"]) {
      expect(book.run("record", "add", kind, "--input", book.file("x.json", "{}"), ...AUTHOR).err).toContain("is made by");
    }
    expect(book.run("check", "--origin", "x").err).toContain("not an option");
  });
});

describe("paper and recognized text (FR-9)", () => {
  test("US-010 a physical original needs a description, a holder and a transcription; a model types none", () => {
    const book = new Book();
    const source = book.source("ledger1911");
    const typed = book.file("typed.txt", '<!-- stemma:page index="0" label="12" basis="author_statement" -->\n<!-- stemma:block role="paragraph" basis="author_statement" -->\nThe toll was one invented coin.\n');
    const physical = ["source", "convert", "--source", source, ...ACQUIRED, "--transcription", typed, "--method", "manual"];
    expect(book.run(...physical, ...AUTHOR).err).toContain("--held-at");
    const more = ["--description", "A bound ledger", "--held-at", "The invented town archive, box 3"];
    expect(book.run(...physical, ...more, "--actor", "model:some-model").err).toContain("does not produce source text");
    expect(book.run(...physical, ...more, ...AUTHOR).code).toBeLessThan(2);
    const manifest = book.read("sources/ledger1911/source.md");
    expect(manifest).toContain('"form": "physical"');
    expect(manifest).toContain('"coverage": "partial"');
    book.add("citation", { key: "ledger1911", quotation: "one invented coin", locator: { label: "page", value: "12" }, sentence: { text: "The toll was small." } });
    expect(verdicts(book.check(), "quote.page")).toEqual(["pass"]);
  });

  test("recognized text is labelled as such and unreviewed pages are coverage, not findings", () => {
    const book = new Book();
    const source = book.source("scan1900");
    const image = book.file("page.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    const layer = book.file("layer.txt", "Recognized words.\f");
    const without = book.run("source", "convert", "--image", image, "--source", source, ...AUTHOR, ...ACQUIRED);
    expect([without.code, without.err.includes("supply a transcription")]).toEqual([5, true]);
    const args = ["source", "convert", "--image", image, "--source", source, ...AUTHOR, ...ACQUIRED, "--text-layer", layer, "--method", "ocr"];
    expect(book.run(...args).err).toContain("--tool");
    expect(book.run(...args, "--tool", "invented-ocr", "--tool-version", "1.0").code).toBeLessThan(2);
    expect(book.read("sources/scan1900/source.md")).toContain('"recognition": "invented-ocr 1.0"');
    const report = book.check();
    expect(report.body.verification[0]).toMatchObject({ method: "ocr", parts: 1, reviewed_by_person: 0 });
    expect(report.body.results.filter((r) => r.open).map((r) => r.check)).not.toContain("source.original");
  });
});

describe("capture limits (SD-002 hostile input limits, BR-213)", () => {
  const plan = (parts: number, text = "one") => {
    const one = convertHtml("<p>one</p>");
    const block = { ...one.parts[0]!.blocks[0]!, content: text };
    const converted = { ...one, parts: Array.from({ length: parts }, (_, index) => ({ ...one.parts[0]!, index, blocks: [block] })) };
    const empty = loadCorpus({ settings: { path: "stemma.json", bytes: new TextEncoder().encode(canonical({ schema: "stemma.project/0", project_id: "limits", format: 0 })) }, records: [], sources: [], manuscript: [], research: [] });
    let n = 0;
    return () => planSourceText(empty, {
      converted, original: { form: "file", files: [{ sha256: sha256("x"), size: 1, media_type: "text/html" }], acquired_at: "2026-01-05T09:00:00Z" },
      actor: { kind: "person", name: "author" }, now: new Date("2026-01-05T09:00:00Z"), token: () => `limits${String(++n).padStart(8, "0")}`,
    });
  };

  test("the caps are the ones SD-002 sets", () => {
    expect(LIMITS).toMatchObject({ input_bytes: 500 * 1024 * 1024, parts: 5000, text_bytes: 100 * 1024 * 1024, page_map_bytes: 5 * 1024 * 1024 });
  });

  test("source convert refuses an original over 500 MiB with exit 5, names the cap, and writes nothing", () => {
    const book = new Book();
    const source = book.source("big");
    const file = book.file("big.txt", "x");
    truncateSync(file, LIMITS.input_bytes + 1);
    const before = book.files().map((f) => [f, book.read(f)]);
    const refused = book.run("source", "convert", file, "--source", source, ...AUTHOR, ...ACQUIRED);
    expect(refused.code).toBe(5);
    expect(refused.err).toContain("larger than the limit of 500 MiB");
    expect(book.files().map((f) => [f, book.read(f)])).toEqual(before);
  });

  test("an original of exactly the limit is read, and one byte more is not", () => {
    const dir = temporary();
    const file = join(dir, "edge.txt");
    writeFileSync(file, "x".repeat(1024));
    expect(readOriginal(file, 1024).bytes).toHaveLength(1024);
    writeFileSync(file, "x".repeat(1025));
    expect(() => readOriginal(file, 1024)).toThrow("larger than the limit of");
  });

  test("source convert refuses a page map over 5 MiB with exit 5, names the cap, and writes nothing", () => {
    const book = new Book();
    const source = book.source("mapped");
    const file = book.file("mapped.txt", "An invented line.\n");
    const map = book.file("map.json", "");
    truncateSync(map, LIMITS.page_map_bytes + 1);
    const before = book.files().map((f) => [f, book.read(f)]);
    const refused = book.run("source", "convert", file, "--source", source, "--page-map", map, ...AUTHOR, ...ACQUIRED);
    expect(refused.code).toBe(5);
    expect(refused.err).toContain("is larger than the limit of 5 MiB");
    expect(book.files().map((f) => [f, book.read(f)])).toEqual(before);
  });

  test("the planner's guard: 5000 pages or sections, and part files of 100 MiB in all, plan; one more of either does not", () => {
    expect(plan(LIMITS.parts)().files.length).toBeGreaterThan(0);
    expect(plan(LIMITS.parts + 1)).toThrow(`more than the limit of ${LIMITS.parts} pages or sections`);
    const partFile = (text: string) => plan(1, text)().files.find((f) => f.path.includes("/sections/"))!.text;
    const around = Buffer.byteLength(partFile("x")) - 1;
    expect(Buffer.byteLength(partFile("x".repeat(LIMITS.text_bytes - around)))).toBe(LIMITS.text_bytes);
    expect(plan(1, "x".repeat(LIMITS.text_bytes - around + 1))).toThrow("larger than the limit of 100 MiB");
  });

  test("the page-map reader's guard: a map of exactly 5 MiB is parsed, and one byte more is refused", () => {
    expect(parsePageMap(new TextEncoder().encode("[]".padEnd(LIMITS.page_map_bytes, " ")))).toEqual([]);
    expect(() => parsePageMap(new Uint8Array(LIMITS.page_map_bytes + 1))).toThrow("larger than the limit of 5 MiB");
  });

  test("a named file that cannot be read is refused by name, whether missing or unopenable", () => {
    const dir = temporary();
    expect(() => namedFile(dir, "absent.txt", 1024)).toThrow("absent.txt cannot be read.");
    if (!WINDOWS && process.getuid?.() !== 0) {
      const locked = join(dir, "locked.txt");
      writeFileSync(locked, "x");
      chmodSync(locked, 0o000);
      try {
        expect(() => namedFile(dir, "locked.txt", 1024)).toThrow("locked.txt cannot be read.");
      } finally {
        chmodSync(locked, 0o644);
      }
    }
  });

  test("a named directory is refused as not a regular file", () => {
    const dir = temporary();
    mkdirSync(join(dir, "a-folder"));
    expect(() => namedFile(dir, "a-folder", 1024)).toThrow("a-folder is not a regular file.");
  });

  test("a named file of exactly the limit is read, and one byte more is refused with the MiB cap named", () => {
    const dir = temporary();
    const file = join(dir, "edge.txt");
    const limit = 1024 * 1024;
    writeFileSync(file, "x".repeat(limit));
    expect(namedFile(dir, "edge.txt", limit)).toHaveLength(limit);
    writeFileSync(file, "x".repeat(limit + 1));
    expect(() => namedFile(dir, "edge.txt", limit)).toThrow("edge.txt is larger than the limit of 1 MiB, so it is not read.");
  });

  test("a named file over a non-MiB limit is refused with the cap in bytes, grouped as English reads it", () => {
    const dir = temporary();
    const file = join(dir, "small.txt");
    writeFileSync(file, "x".repeat(4097));
    expect(() => namedFile(dir, "small.txt", 4096)).toThrow("small.txt is larger than the limit of 4,096 bytes, so it is not read.");
  });
});
