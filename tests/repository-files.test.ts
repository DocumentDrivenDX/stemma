// Files from a code repository (FR-100; CONTRACT-001 G, "Repository files";
// CONTRACT-007 H and I). Every file and repository is invented, and nothing is
// run from one. Nothing uses the network: where a request would be made, `fetch`
// is replaced and the address is written as numbers so that no name is looked up.
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { formatCitations } from "@stemma/cite";
import { convertLines } from "@stemma/extract";
import { gitBlobId, loadCorpus, rawAddressProblem, validatePart, validateRecord } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ingest } from "../packages/cli/src/ingest.ts";
import { type Options, underWriteLock } from "../packages/cli/src/context.ts";
import { ACQUIRED, AUTHOR, Book, bundleCli, evidence, of, verdicts } from "./sources-book.ts";

bundleCli();

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NEWER = "89abcdef0123456789abcdef0123456789abcdef";
const REPOSITORY = "https://203.0.113.1/invented/reef";
const PATH = "src/count.py";
const RAW = `https://203.0.113.1/invented/reef/-/raw/${COMMIT}/${PATH}`;
const NAMED = ["--repository", REPOSITORY, "--commit", COMMIT, "--path", PATH];
const FILE = { repository: REPOSITORY, commit: COMMIT, path: PATH };

/** Two blank lines, then code whose layout counts, a line that looks like markup, and blank lines at the end. */
const CODE = "\n\n#!/usr/bin/env python3\n# Counts <b>islets</b> &amp; reefs.\ndef count(rim):\n\ttotal = 0\n\n    # [^1] **not** a note\n    return   total\n\n\n";
const KEPT = "#!/usr/bin/env python3\n# Counts <b>islets</b> &amp; reefs.\ndef count(rim):\n\ttotal = 0\n\n    # [^1] **not** a note\n    return   total";

const sha = (content: string) => createHash("sha256").update(content).digest("hex");
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fakeFetch(answers: Record<string, { body?: string; to?: string }>): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const address = String(input);
    asked.push(address);
    const answer = answers[address];
    if (!answer) throw new Error("connection refused");
    return answer.to ? new Response("", { status: 302, headers: { location: answer.to } }) : new Response(answer.body ?? "");
  }) as unknown as typeof fetch;
  return asked;
}

async function runIngest(book: Book, captures: object[] | undefined, more: Partial<Options> = {}) {
  const options: Options = {
    // With --full, which prints each step that these tests read.
    project: book.project, format: "text", actor: "person:author", full: true, ...(captures ? { plan: book.file("plan.json", JSON.stringify({ captures })) } : {}), ...more,
  };
  const write = process.stdout.write;
  let out = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    return { code: await underWriteLock(options, () => ingest(options, () => 0)), out };
  } finally {
    process.stdout.write = write;
  }
}

const records = (book: Book, folder: string): any[] => {
  try {
    return readdirSync(join(book.project, "records", folder)).sort().map((f) => JSON.parse(book.read(`records/${folder}/${f}`)));
  } catch {
    return [];
  }
};
const manifest = (book: Book, directory: string) => JSON.parse(book.read(`${directory}/source.md`).split("---\n")[1]!);

/** The invented file converted for a source with the key `reefcode`. */
function captured(content = CODE) {
  const book = new Book();
  const source = book.source("reefcode", { type: "software", title: { value: "Invented Reef Counter" } });
  const file = book.file("count.py", content);
  const made = book.convert(file, source, ...NAMED);
  expect(made.code).toBe(0);
  return { book, source, file, text: made.text, directory: made.directory };
}

describe("a file from a code repository (FR-100)", () => {
  test("the blob id is git's: the SHA-1 of blob, the length, a null byte and the bytes", () => {
    expect(gitBlobId(new TextEncoder().encode("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    expect(gitBlobId(new Uint8Array())).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
  });

  test("every line, its spacing and its number are kept, and the record names repository, commit, path and hashes", () => {
    const { book, source, directory } = captured();
    const held = manifest(book, directory).original;
    const named = { ...FILE, blob: gitBlobId(new TextEncoder().encode(CODE)) };
    expect(held.repository_file).toEqual(named);
    expect(held.files).toEqual([{ sha256: sha(CODE), size: CODE.length, media_type: "text/plain" }]);
    expect([held.version, held.version_basis]).toEqual([COMMIT, "author"]);
    const part = book.read(`${directory}/sections/s0000.md`);
    expect(JSON.parse(part.split("---\n")[1]!).first_line).toBe(3);
    const found = book.json("passage", "find", "--source", source, "def count(rim):").json.found[0];
    expect(found.locator).toEqual({ label: "line", value: "5" });
    expect(book.run("validate").code).toBe(0);
    expect(book.run("fmt").out).toContain("Rewrote 0 file(s)");
  });

  test("a passage addressed by lines holds the exact lines and a line locator, and a citation copies it", () => {
    const { book, source, text } = captured();
    const made = book.json("passage", "capture", "--address", `${text}/lines:5-9`, ...AUTHOR).json;
    expect(made.exact).toBe("def count(rim):\n\ttotal = 0\n\n    # [^1] **not** a note\n    return   total");
    expect(made.locator).toEqual({ label: "line", value: "5-9" });
    const record = JSON.parse(book.read(`records/passages/${made.passage}.json`));
    expect(record.quote.exact).toBe(made.exact);
    expect(book.json("passage", "capture", "--address", `${text}/lines:3`, ...AUTHOR).json.exact).toBe("#!/usr/bin/env python3");
    // Blank lines at the edges of a range hold nothing to copy.
    expect(book.json("passage", "capture", "--address", `${text}/lines:7-8`, ...AUTHOR).json.locator).toEqual({ label: "line", value: "8" });
    for (const wrong of ["lines:1-4", "lines:9-12", "lines:6-5", "lines:7"]) {
      expect(book.run("passage", "capture", "--address", `${text}/${wrong}`, ...AUTHOR).code).toBe(5);
    }
    const citation = book.add("citation", { passage: made.passage, sentence: { text: "The counter returns its total." } });
    expect(JSON.parse(book.read(`records/citations/${citation}.json`)).locator).toEqual({ label: "line", value: "5-9" });
    const report = book.check();
    expect(verdicts(report, "locator.extent")).toEqual(["pass"]);
    expect(verdicts(report, "quote.page")).toEqual(["pass"]);
    expect(of(report, "quote.present").map((r) => r.outcome)).not.toContain("fail");
    const noted = formatCitations(loadCorpus(readProject(book.project)), [{ note: 1, items: [{ key: "reefcode", label: "line", locator: "5-9" }] }]);
    expect(noted.problems).toEqual([]);
    expect(noted.citations[0]).toMatch(/5[-–]9/);
    expect(source).toStartWith("src-");
  });

  test("a line locator outside the file, or away from the quoted words, is reported and blocks nothing", () => {
    const { book } = captured();
    book.add("citation", { key: "reefcode", quotation: "def count(rim):", locator: { label: "line", value: "8" }, sentence: { text: "It counts." } });
    book.add("citation", { key: "reefcode", quotation: "def count(rim):", locator: { label: "line", value: "40" }, sentence: { text: "It counts again." } });
    const report = book.check();
    expect(verdicts(report, "quote.page")).toEqual(["fail wrong_page", "fail wrong_page"]);
    expect(verdicts(report, "locator.extent")).toEqual(["fail outside_page_map", "pass"]);
    expect(evidence(of(report, "locator.extent").find((r) => r.outcome === "fail")!, "extent")).toEqual(["lines 3-9 (in your source files)"]);
  });

  test("a line locator on a source with no repository file is judged as before: no quote.page result", () => {
    const book = new Book();
    const source = book.source("poem", { title: { value: "An Invented Poem" } });
    const made = book.convert(book.file("poem.txt", "The reef was old.\n"), source);
    book.add("citation", { key: "poem", quotation: "The reef was old.", locator: { label: "line", value: "1" }, sentence: { text: "It was old." } });
    const report = book.check();
    expect(verdicts(report, "quote.page")).toEqual([]);
    expect(verdicts(report, "locator.extent")).toEqual(["unverifiable no_extent"]);
    expect(book.run("passage", "capture", "--address", `${made.text}/lines:1`, ...AUTHOR).code).toBe(5);
  });

  test("Markdown, HTML and control characters are lines like any other, and what is not kept is said", () => {
    const markdown = "# Title\r\n\r\n- **item** <!-- note -->\r\n";
    const made = convertLines(new TextEncoder().encode(markdown));
    expect(made.parts[0]!.blocks.map((b) => [b.role, b.content])).toEqual([["preformatted", "# Title\n\n- **item** &lt;!-- note -->"]]);
    expect(made.notes.join(" ")).toContain("CRLF line endings are written as LF");
    const odd = convertLines(new TextEncoder().encode("﻿a\u001b[0m\rb\nc\f\n"));
    expect(odd.parts[0]!.blocks[0]!.content).toBe("a [0m b\nc\f");
    expect(odd.parts[0]!.first_line).toBe(1);
    expect(odd.notes.join(" ")).toContain("control characters other than tabs and form feeds are written as spaces");
    expect(odd.notes.join(" ")).toContain("1 carriage return(s) with no line feed after them. Each is written as a space and ends no line");
    expect(odd.notes.join(" ")).not.toContain("classic Mac");
    expect(made.notes.join(" ")).not.toContain("carriage return(s)");
    const old = convertLines(new TextEncoder().encode("first\rsecond\rthird\r"));
    expect(old.parts[0]!.blocks[0]!.content).toBe("first second third ");
    expect(old.notes.join(" ")).toContain("3 carriage return(s)");
    expect(old.notes.join(" ")).toContain("here the whole file, as in a classic Mac file, is one line here");
    expect(old.notes[0]).toContain("It has 1 line(s)");
    for (const wrong of [new Uint8Array([0xff, 0xfe]), new TextEncoder().encode("a\0b"), new TextEncoder().encode(" \n\n")]) {
      expect(() => convertLines(wrong)).toThrow();
    }
  });

  test("source capture first, then convert: the repository is carried, and the same bytes at another commit add nothing", () => {
    const book = new Book();
    const source = book.source("reefcode", { type: "software", title: { value: "Invented Reef Counter" } });
    // An escape character would stop an ordinary file from being read as text.
    const file = book.file("count.py", "print('\u001b[1mreef')\n");
    const capture = (...more: string[]) => book.run("source", "capture", file, "--source", source, ...ACQUIRED, ...AUTHOR, ...more);
    expect(capture("--repository", REPOSITORY).code).toBe(2);
    expect(capture(...NAMED, "--origin", `https://github.com/invented/reef/blob/${COMMIT}/${PATH}`).code).toBe(5);
    expect(records(book, "upstreams")).toEqual([]);
    const done = capture(...NAMED, "--origin", RAW);
    expect(done.out).toContain(`repository file: ${PATH} at commit ${COMMIT} of ${REPOSITORY}`);
    expect(done.out).toContain("did not check that this one holds these bytes at that commit and path");
    expect(records(book, "upstreams")[0].repository_file.blob).toBe(gitBlobId(new TextEncoder().encode("print('\u001b[1mreef')\n")));
    const other = ["--repository", REPOSITORY, "--commit", NEWER, "--path", PATH];
    expect(capture(...other).out).toContain("A file that is the same at two commits is one original.");
    expect(book.run("source", "convert", file, "--source", source, ...AUTHOR, ...other).code).toBe(5);
    const made = book.run("source", "convert", file, "--source", source, ...AUTHOR);
    expect(made.code).toBe(0);
    expect(made.out).toContain("cited by line");
    expect(manifest(book, "sources/reefcode").original.repository_file.commit).toBe(COMMIT);
    expect(book.run("source", "verify", manifest(book, "sources/reefcode").id, "--original", file, ...AUTHOR).out).toContain("1 of 1 parts agree");
  });

  test("a name that could be a local path, a branch or a short commit is refused and nothing is written", () => {
    const book = new Book();
    const source = book.source("reefcode");
    const file = book.file("count.py", CODE);
    for (const [repository, commit, path] of [
      ["/srv/git/reef", COMMIT, PATH], ["file:///srv/git/reef", COMMIT, PATH], ["https://me:secret@git.example.org/reef", COMMIT, PATH],
      ["https://git.example.org/reef?token=a", COMMIT, PATH], [REPOSITORY, "main", PATH], [REPOSITORY, "0123456", PATH],
      [REPOSITORY, COMMIT, "/srv/count.py"], [REPOSITORY, COMMIT, "../count.py"], [REPOSITORY, COMMIT, "src\\count.py"],
    ] as const) {
      const done = book.run("source", "convert", file, "--source", source, ...ACQUIRED, ...AUTHOR, "--repository", repository, "--commit", commit, "--path", path);
      expect(done.code).toBe(5);
    }
    expect(book.files().filter((f) => f.startsWith("sources/") || f.startsWith("records/upstreams/"))).toEqual([]);
  });

  test("only the raw address at the full commit counts", () => {
    expect(rawAddressProblem(RAW, FILE)).toBeUndefined();
    expect(rawAddressProblem(`https://203.0.113.1/cgit/reef/plain/${PATH}?id=${COMMIT}`, FILE)).toBeUndefined();
    expect(rawAddressProblem(`https://203.0.113.1/r/-/raw/${COMMIT}/a%20b.py`, { ...FILE, path: "a b.py" })).toBeUndefined();
    for (const wrong of [
      `http://203.0.113.1/invented/reef/-/raw/${COMMIT}/${PATH}`, `https://203.0.113.1/invented/reef/-/raw/main/${PATH}`,
      `https://203.0.113.1/invented/reef/-/raw/${COMMIT}/other.py`, "nothing",
    ]) expect(rawAddressProblem(wrong, FILE)).toBeString();
  });

  test("the address is on the repository's own host, or on a raw host listed for it", () => {
    const at = (repository: string, address: string) => rawAddressProblem(address, { ...FILE, repository });
    const github = "https://github.com/invented/reef";
    const raw = `https://raw.githubusercontent.com/invented/reef/${COMMIT}/${PATH}`;
    expect(at(github, raw)).toBeUndefined();
    expect(at("https://www.github.com/invented/reef", raw)).toBeUndefined();
    expect(at(github, `https://github.com/invented/reef/raw/${COMMIT}/${PATH}`)).toBeUndefined();
    expect(at(github, `https://github.com/invented/reef/blob/${COMMIT}/${PATH}`)).toContain("web page about the file");
    expect(at("https://gist.github.com/invented/abc", `https://gist.githubusercontent.com/invented/abc/raw/${COMMIT}/${PATH}`)).toBeUndefined();
    // A raw host serves the one site it is listed for, and no host is taken for being named like another.
    for (const [repository, address] of [
      [REPOSITORY, raw], ["https://gist.github.com/invented/abc", raw], [github, `https://mirror.example.net/invented/reef/${COMMIT}/${PATH}`],
      [github, `https://raw.githubusercontent.com.example.net/invented/reef/${COMMIT}/${PATH}`],
      [github, `https://sub.github.com/invented/reef/raw/${COMMIT}/${PATH}`],
    ] as const) expect(at(repository, address)).toContain("not on the recorded repository's host");
  });

  test("a commit in a query counts only in cgit's plain address, and never on a host that names it in the path", () => {
    for (const wrong of [
      `https://203.0.113.1/invented/reef/-/raw/main/${PATH}?id=${COMMIT}`, `https://203.0.113.1/invented/reef/plain/${PATH}?ref=${COMMIT}`,
      `https://203.0.113.1/invented/reef/plain/${PATH}?id=main&at=${COMMIT}`, `https://203.0.113.1/invented/reef/plain/${PATH}?id=${COMMIT}&id=main`,
    ]) expect(rawAddressProblem(wrong, FILE)).toContain("as a step of its path");
    expect(rawAddressProblem(`https://raw.githubusercontent.com/invented/reef/plain/${PATH}?id=${COMMIT}`, { ...FILE, repository: "https://github.com/invented/reef" }))
      .toContain("as a step of its path");
  });

  test("a fetch led to another host, or to an address that only queries the commit, captures nothing", async () => {
    const book = new Book();
    const source = book.source("reefcode", { type: "software", title: { value: "Invented Reef Counter" } });
    const capture = [{ source, url: RAW, repository_file: FILE }];
    // The same path and commit on another party's host.
    const elsewhere = `https://198.51.100.7/invented/reef/-/raw/${COMMIT}/${PATH}`;
    const queried = `https://203.0.113.1/invented/reef/-/raw/main/${PATH}?id=${COMMIT}`;
    for (const [to, why] of [[elsewhere, "not on the recorded repository's host"], [queried, "as a step of its path"]] as const) {
      const led = fakeFetch({ [RAW]: { to }, [to]: { body: CODE } });
      const done = await runIngest(book, capture, { fetch: true });
      expect(led).toEqual([RAW, to]);
      expect(done.out).toContain("The address led to");
      expect(done.out).toContain(why);
    }
    // Asked for in the plan itself, such an address is not even requested.
    const quiet = fakeFetch({ [elsewhere]: { body: CODE } });
    const done = await runIngest(book, [{ source, url: elsewhere, repository_file: FILE }], { fetch: true });
    expect(done.out).toContain("Nothing was asked and nothing was captured.");
    expect(quiet).toEqual([]);
    expect(records(book, "upstreams")).toEqual([]);
  });

  test("a record whose repository file breaks a rule is reported", () => {
    const { book, directory } = captured();
    const data = manifest(book, directory);
    const bad = { ...data.original.repository_file, repository: "/srv/reef", commit: "main", path: "../x", blob: "0" };
    expect(validateRecord({ ...data, original: { ...data.original, repository_file: bad } }, `${directory}/source.md`).problems.map((p) => p.field).sort())
      .toEqual(["/original/repository_file/blob", "/original/repository_file/commit", "/original/repository_file/path", "/original/repository_file/repository"]);
    const front = JSON.parse(book.read(`${directory}/sections/s0000.md`).split("---\n")[1]!);
    expect(validatePart(front, false)).toEqual([]);
    expect(validatePart({ ...front, first_line: 0 }, false).map((p) => p.field)).toEqual(["/first_line"]);
  });

  test("ingest takes a supplied file from a plan, and a newer commit is another original", async () => {
    const book = new Book();
    const source = book.source("reefcode", { type: "software", title: { value: "Invented Reef Counter" } });
    const entry = (name: string, content: string, commit: string, more: object = {}) =>
      ({ source, file: book.file(name, content), retrieved_at: "2026-01-05T09:00:00Z", repository_file: { ...FILE, commit }, ...more });
    const one = await runIngest(book, [entry("one.py", CODE, COMMIT)]);
    expect(one.out).toContain(`reefcode: version ${COMMIT} (stated in the capture plan)`);
    const first = book.read("sources/reefcode/sections/s0000.md");
    const found = book.json("passage", "find", "--source", source, "total = 0").json.found[0];
    const passage = book.json("passage", "capture", "--address", found.address, ...AUTHOR).json;
    expect(passage.locator).toEqual({ label: "line", value: "6" });
    const record = book.read(`records/passages/${passage.passage}.json`);

    // Unchanged bytes at another commit are said, not added.
    expect((await runIngest(book, [entry("same.py", CODE, NEWER)])).out).toContain("A file that is the same at two commits is one original. Nothing was added.");
    await runIngest(book, [entry("two.py", CODE.replace("total = 0", "total = 1"), NEWER, { version: "2.0" })]);
    expect(records(book, "upstreams").map((u) => [u.repository_file.commit, u.version]).sort()).toEqual([[COMMIT, COMMIT], [NEWER, "2.0"]]);
    expect(book.read("sources/reefcode/sections/s0000.md")).toBe(first);
    expect(book.read(`records/passages/${passage.passage}.json`)).toBe(record);
    expect(book.run("validate").code).toBe(0);
  });

  test("fetched only when asked, only from the raw address, and restored from it byte for byte", async () => {
    const book = new Book();
    const source = book.source("reefcode", { type: "software", title: { value: "Invented Reef Counter" } });
    const capture = [{ source, url: RAW, repository_file: FILE }];
    const quiet = fakeFetch({ [RAW]: { body: CODE } });
    expect((await runIngest(book, capture)).out).toContain("fetching was not asked for");
    expect(quiet).toEqual([]);

    const branch = `https://203.0.113.1/invented/reef/-/raw/main/${PATH}`;
    const refused = await runIngest(book, [{ source, url: branch, repository_file: FILE }], { fetch: true });
    expect(refused.out).toContain("does not name the full commit");
    expect(quiet).toEqual([]);

    // Led to a branch, or given a web page about the file: neither is taken for the file.
    const led = fakeFetch({ [RAW]: { to: branch }, [branch]: { body: CODE } });
    expect((await runIngest(book, capture, { fetch: true })).out).toContain("The address led to");
    expect(led).toEqual([RAW, branch]);
    fakeFetch({ [RAW]: { body: "<!doctype html><html><body>About this file</body></html>" } });
    expect((await runIngest(book, capture, { fetch: true })).out).toContain("The address gave a web page");
    expect(records(book, "upstreams")).toEqual([]);

    const asked = fakeFetch({ [RAW]: { body: CODE } });
    const done = await runIngest(book, capture, { fetch: true });
    expect(asked).toEqual([RAW]);
    expect(done.out).toContain("Stemma read no repository");
    expect(records(book, "upstreams")[0]).toMatchObject({ url: RAW, sha256: sha(CODE), media_type: "text/plain", version: COMMIT, version_basis: "plan" });
    const part = book.read("sources/reefcode/sections/s0000.md");
    expect(part).toContain("\ttotal = 0");

    rmSync(join(book.project, "sources/reefcode/sections"), { recursive: true });
    rmSync(join(book.project, ".stemma"), { recursive: true, force: true });
    const restored = await runIngest(book, undefined, { fetch: true });
    expect(restored.out).toContain("restored 1 section file(s) of sources/reefcode/");
    expect(restored.out).toContain("nothing differs, so no comparison was recorded");
    expect((await runIngest(book, undefined, { reconvert: true })).out).toContain("1 of 1 parts agree");
    expect(book.read("sources/reefcode/sections/s0000.md")).toBe(part);
  });

  test("the kept text is the file's own, from its first line with text to its last", () => {
    const made = convertLines(new TextEncoder().encode(CODE));
    expect(made.parts[0]!.first_line).toBe(3);
    expect(made.notes[0]).toBe("A file from a code repository, kept line for line. It has 11 line(s), and the text holds lines 3 to 9: the lines before and after them are blank.");
    expect(made.parts[0]!.blocks[0]!.content.replaceAll("&lt;", "<").replaceAll("&amp;", "&")).toBe(KEPT);
  });
});
