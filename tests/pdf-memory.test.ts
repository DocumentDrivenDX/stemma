import { beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LIMITS } from "@stemma/core";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { readInOwnProcess } from "../packages/cli/src/pdf-reading.ts";
import { readPdf } from "../packages/extract/src/index.ts";
import { builtCli, temporary, slashed } from "./helpers.ts";
import { unpacksLarge } from "./highlight-pdf.ts";
import { makePdf } from "./pdf.ts";

const LIMIT_SAID = "needed more than the limit of 0.5 GiB of memory";
const worker = [process.execPath, ...ISOLATION_FLAGS, join(import.meta.dir, "../packages/cli/src/highlight-worker.ts")];
const limits = { pages: LIMITS.parts, text_bytes: LIMITS.text_bytes, milliseconds: 60_000 };

let cli = "";
let tight = "";
let bounded = "";
let sparse = "";
let shippedBound: string[] = [];
beforeAll(async () => {
  cli = await builtCli(join(temporary(), "dist"));
  const bound = /pdf_memory_bytes: [^,\n]+/g;
  shippedBound = readFileSync(cli, "utf8").match(bound) ?? [];
  const rebound = (bytes: number) => {
    const copy = join(temporary(), "dist");
    cpSync(dirname(cli), copy, { recursive: true });
    const path = join(copy, "stemma.js");
    writeFileSync(path, readFileSync(path, "utf8").replace(bound, `pdf_memory_bytes: ${bytes}`));
    return path;
  };
  tight = rebound(32 * 1048576);
  bounded = rebound(512 * 1048576);
  sparse = join(temporary(), "dist");
  cpSync(dirname(cli), sparse, { recursive: true });
  sparse = join(sparse, "stemma.js");
  writeFileSync(sparse, readFileSync(sparse, "utf8").replace(/pdf_pieces: [^,\n]+/g, "pdf_pieces: 5"));
});

function run(bin: string, args: string[]) {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, bin, ...args], { cwd: dirname(dirname(bin)), env: { PATH: process.env.PATH ?? "", HOME: temporary() } });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

const everything = (root: string) => [...new Bun.Glob("**/*").scanSync({ cwd: root, dot: true })].map(slashed).sort()
  .map((path) => `${path} ${Bun.hash(readFileSync(join(root, path)))}`);

function book() {
  const base = temporary();
  const project = join(base, "book");
  expect(run(cli, ["init", "--project", project]).code).toBe(0);
  const record = join(base, "source.json");
  writeFileSync(record, JSON.stringify({ citation_key: "tides1911", title: { value: "An invented tide book" } }));
  const added = run(cli, ["record", "add", "source", "--input", record, "--actor", "person:author", "--project", project, "--format", "json"]);
  const file = join(base, "tides.pdf");
  writeFileSync(file, makePdf({ pages: [["An invented tide table."]] }));
  return { base, project, file, source: JSON.parse(added.out).added.id as string };
}
const AUTHOR = ["--actor", "person:author"];
const CAPTURED = ["--acquired-at", "2026-01-05T09:00:00Z"];

describe("the reading process", () => {
  test("is ended near its bound while a few KB unpack, and says that it was the memory", async () => {
    const bytes = unpacksLarge(1024);
    expect(bytes.length).toBeLessThan(20_000);
    expect(await readInOwnProcess(worker, { bytes, limits, memory: 768 * 1048576 })).toEqual({ problem: "too_much_memory" });
  }, 60_000);

  test("gives what the file holds within the bound, and reads nothing without one", async () => {
    const bytes = makePdf({ pages: [["An invented tide table."], []] });
    const read = await readInOwnProcess(worker, { bytes, limits, memory: LIMITS.pdf_memory_bytes });
    expect("text" in read && read.text.pages).toEqual(["An invented tide table.", ""]);
    expect(await readInOwnProcess(worker, { bytes, limits, memory: 0 })).toEqual({ failed: "no bound" });
  });

  test("sends the pages as it reads them, in order, and gives what a reading in one piece gives", async () => {
    const bytes = makePdf({ pages: Array.from({ length: 120 }, (_, i) => [`An invented tide table, leaf ${i + 1}.`, "kept by the clerk"]) });
    const read = await readInOwnProcess(worker, { bytes, limits, memory: LIMITS.pdf_memory_bytes });
    if (!("text" in read)) throw new Error(JSON.stringify(read));
    const whole = await readPdf(new Uint8Array(bytes), limits);
    expect(read.text).toEqual(whole);
    expect(read.text.pages[119]).toContain("leaf 120.");
  }, 60_000);

  test("refuses a file with more pieces of text than the limit, and is ended once what its caller holds of the reading leaves it no memory", async () => {
    const bytes = makePdf({ pages: Array.from({ length: 3 }, () => ["An invented tide table.", "kept by the clerk"]) });
    const memory = LIMITS.pdf_memory_bytes;
    expect(await readInOwnProcess(worker, { bytes, limits: { ...limits, pieces: 5 }, memory })).toEqual({ problem: "too_many_pieces" });
    expect("text" in await readInOwnProcess(worker, { bytes, limits: { ...limits, pieces: 100 }, memory })).toBe(true);
    expect(await readInOwnProcess(worker, { bytes: makePdf({ pages: Array.from({ length: 400 }, () => ["kept by the clerk"]) }), limits, memory, held_per_piece: memory })).toEqual({ problem: "too_much_memory" });
  }, 60_000);

  test("one that outlasts the time limit within a page is ended", async () => {
    const bytes = unpacksLarge(256);
    expect(await readInOwnProcess(worker, { bytes, limits: { ...limits, milliseconds: -9_900 }, memory: LIMITS.pdf_memory_bytes })).toEqual({ problem: "too_slow" });
  });
});

describe("every command that reads a PDF is bounded, writes nothing, and exits 5", () => {
  test("a file of a few KB, at a bound the build is given; the shipped bound is the contract's 4 GiB", () => {
    expect(LIMITS.pdf_memory_bytes).toBe(4 * 1073741824);
    expect(shippedBound).toEqual(["pdf_memory_bytes: 4 * 1024 * 1024 * 1024"]);
    expect(LIMITS.pdf_pieces).toBe(7_000_000);
    expect(run(cli, ["doctor"]).out).toContain("A command that reads a PDF keeps within 4 GiB of memory, and takes no PDF of more than 7,000,000 pieces of text.");
    const made = book();
    const bomb = join(made.base, "unpacks.pdf");
    writeFileSync(bomb, unpacksLarge(512));
    const before = everything(made.project);
    const done = run(bounded, ["source", "convert", bomb, "--source", made.source, ...AUTHOR, ...CAPTURED, "--project", made.project, "--format", "json"]);
    expect(done.code).toBe(5);
    const { error } = JSON.parse(done.out);
    expect([error.code, error.message]).toEqual(["invalid_input", expect.stringContaining(`Reading the PDF ${bomb} ${LIMIT_SAID}`)]);
    expect(everything(made.project)).toEqual(before);
  }, 120_000);

  test("source pages, source convert, and source convert with a supplied text", () => {
    const made = book();
    const before = everything(made.project);
    const map = join(made.base, "map.json");
    const layer = join(made.base, "layer.txt");
    writeFileSync(layer, "A supplied tide table.\n");
    const convert = ["source", "convert", made.file, "--source", made.source, ...AUTHOR, ...CAPTURED];
    for (const args of [["source", "pages", made.file, "--out", map], convert, [...convert, "--text-layer", layer, "--method", "manual"]]) {
      const done = run(tight, [...args, "--project", made.project]);
      expect([done.code, done.out]).toEqual([5, ""]);
      expect(done.err).toContain(`Reading the PDF ${made.file} needed more than the limit of 0.03125 GiB of memory`);
      expect(done.err).toContain("Nothing was written.");
    }
    expect(existsSync(map)).toBe(false);
    expect(everything(made.project)).toEqual(before);
    expect(run(tight, ["source", "pages", made.file, "--text-layer", layer, "--project", made.project]).code).toBe(0);
  });

  test("a denser file than a command takes is refused with the reason and what to do, and nothing is written", () => {
    const made = book();
    writeFileSync(made.file, makePdf({ pages: Array.from({ length: 4 }, () => ["An invented tide table.", "kept by the clerk"]) }));
    const before = everything(made.project);
    const done = run(sparse, ["source", "convert", made.file, "--source", made.source, ...AUTHOR, ...CAPTURED, "--project", made.project]);
    expect([done.code, done.out]).toEqual([5, ""]);
    expect(done.err).toContain(`${made.file}: This PDF holds more than the limit of`);
    expect(done.err).toContain("would take more than the 4 GiB of memory a command keeps within. Split it into smaller files");
    expect(everything(made.project)).toEqual(before);
  });

  test("source verify and ingest, both when it captures and when it compares again", () => {
    const made = book();
    const plan = join(made.base, "plan.json");
    writeFileSync(plan, JSON.stringify({ captures: [{ source: made.source, file: made.file, retrieved_at: "2026-01-05T09:00:00Z" }] }));
    const ingest = ["ingest", ...AUTHOR, "--project", made.project];
    const unwritten = everything(made.project);
    const capture = run(tight, [...ingest, "--plan", plan]);
    expect(capture.code).toBe(5);
    expect(capture.err).toContain(`Reading the PDF ${made.file} needed more than the limit`);
    expect(capture.err).toContain("what ingest wrote before it stays");
    expect(everything(made.project).filter((f) => !f.startsWith(".stemma/"))).toEqual(unwritten.filter((f) => !f.startsWith(".stemma/")));

    expect(run(cli, [...ingest, "--plan", plan]).code).toBeLessThan(2);
    const [text] = [...new Bun.Glob("sources/*/source.md").scanSync({ cwd: made.project })];
    const id = /^\s*"id": "(txt-[a-z0-9]+)"/m.exec(readFileSync(join(made.project, text!), "utf8"))![1]!;
    const before = everything(made.project);
    for (const args of [["source", "verify", id, "--original", made.file, ...AUTHOR, "--project", made.project], [...ingest, "--reconvert"]]) {
      const done = run(tight, args);
      expect(done.code).toBe(5);
      expect(done.err).toContain("needed more than the limit");
    }
    expect(everything(made.project)).toEqual(before);
  });
});

describe("scan release reads a PDF within the same bounds, and goes on past one it cannot read", () => {
  const POSITION = "-12.34567, 98.76543";
  const scan = (bin: string, files: Record<string, Uint8Array | string>) => {
    const { base, project } = book();
    for (const [name, content] of Object.entries(files)) writeFileSync(join(project, name), content);
    const done = run(bin, ["scan", "release", "--project", project, "--restricted-dir", join(base, "none"), "--format", "json"]);
    const said = JSON.parse(done.out) as { not_read: { file: string; why: string }[]; results: { subject: string; check: string; outcome: string; reason_code?: string; evidence: { name: string; value: string }[] }[] };
    return { code: done.code, notRead: said.not_read, about: (file: string) => said.results.filter((r) => r.subject === file) };
  };

  test("a file of a few KB that passes the memory limit is not read, and the file after it is", () => {
    const found = scan(bounded, { "a-heavy.pdf": unpacksLarge(512), "b-notes.txt": `Seen at ${POSITION}.\n` });
    expect(found.code).toBe(1);
    expect(found.notRead).toEqual([{ file: "a-heavy.pdf", why: expect.stringContaining(LIMIT_SAID) }]);
    expect(found.notRead[0]!.why).toContain("was not looked at");
    expect(found.about("a-heavy.pdf")).toEqual([expect.objectContaining({ check: "coordinate.stray", outcome: "unverifiable", reason_code: "file_unreadable" })]);
    expect(found.about("b-notes.txt")).toEqual([expect.objectContaining({ check: "coordinate.stray", outcome: "fail", reason_code: "coordinate_text" })]);
  }, 120_000);

  test("one with too many pieces or that is damaged or encrypted is named with why, and a readable one gives its page, line and column", () => {
    const pdf = makePdf({ pages: [["An invented tide table."], ["Kept by the clerk.", `Seen at ${POSITION}.`]] });
    const files = { "damaged.pdf": pdf.slice(0, 200), "locked.pdf": makePdf({ pages: [["x"]], encrypted: true }), "tides.pdf": pdf };
    const found = scan(cli, files);
    expect(found.code).toBe(1);
    expect(found.notRead).toEqual(["damaged.pdf", "locked.pdf"].map((file) => ({ file, why: "a PDF whose text could not be extracted" })));
    for (const { file } of found.notRead) expect(found.about(file)).toEqual([expect.objectContaining({ outcome: "unverifiable", reason_code: "file_unreadable" })]);
    expect(found.about("tides.pdf")[0]!.evidence).toContainEqual(expect.objectContaining({ name: "positions", value: "PDF page 2, line 2, column 9" }));
    const dense = scan(sparse, { "tides.pdf": makePdf({ pages: Array.from({ length: 4 }, () => ["An invented tide table.", "kept by the clerk"]) }) });
    expect([dense.code, dense.notRead]).toEqual([1, [{ file: "tides.pdf", why: expect.stringContaining("more than the limit of 5 separate pieces of text") }]]);
  }, 60_000);

  test("a missing part of Stemma is an error of the command", () => {
    const copy = join(temporary(), "dist");
    cpSync(dirname(cli), copy, { recursive: true });
    rmSync(join(copy, "pdfjs/cmaps"), { recursive: true });
    const { project } = book();
    writeFileSync(join(project, "tides.pdf"), makePdf({ pages: [["An invented tide table."]] }));
    expect(run(join(copy, "stemma.js"), ["scan", "release", "--project", project]).code).toBe(70);
    rmSync(join(copy, "highlight-worker.js"));
    expect(run(join(copy, "stemma.js"), ["scan", "release", "--project", project]).err).toContain("lacks one of its parts");
  });
});
