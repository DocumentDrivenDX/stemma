// Which version of a changing source was read, and how that was learned (FR-99;
// CONTRACT-001 G, "Versions"). Every source is invented. Nothing uses the
// network: an address with a name in it is only ever read as text, and where a
// request would be made, `fetch` is replaced and the address is written as
// numbers so that no name is looked up.
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { canonical, readVersion, TYPES, untraceableVersion, validateRecord, VERSION_BASIS_WORDS, versionAtPath, versionInAddress } from "@stemma/records";
import { ingest } from "../packages/cli/src/ingest.ts";
import { type Options, underWriteLock } from "../packages/cli/src/context.ts";
import { ACQUIRED, AUTHOR, Book, bundleCli } from "./sources-book.ts";

bundleCli();

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers each address as given and lists what was asked; an address not named fails like a dead one. */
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

async function runIngest(book: Book, plan: string, more: Partial<Options> = {}) {
  // With --full, which prints each step that these tests read.
  const options: Options = { project: book.project, format: "text", actor: "person:author", plan, full: true, ...more };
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

const plan = (book: Book, ...captures: object[]) => book.file("plan.json", JSON.stringify({ captures }));
const upstreams = (book: Book): any[] => readdirSync(join(book.project, "records/upstreams")).sort().map((f) => JSON.parse(book.read(`records/upstreams/${f}`)));
const manifest = (book: Book, directory: string) => JSON.parse(book.read(`${directory}/source.md`).split("---\n")[1]!);
const page = (words: string) => `<!doctype html><html><head><title>Invented Engine</title></head><body><main><h1>Invented Engine</h1><p>${words}</p></main></body></html>\n`;
const held = (tie: any) => [tie.version, tie.version_basis];

describe("rules that read a version from an address (FR-99)", () => {
  test.each([
    ["https://www.postgresql.org/docs/16/mvcc.html", "16", "postgresql_docs_address"],
    ["https://postgresql.org/docs/9.6/index.html", "9.6", "postgresql_docs_address"],
    ["https://arxiv.org/abs/2101.00001v2", "v2", "arxiv_address"],
    ["https://arxiv.org/pdf/2101.00001v11.pdf", "v11", "arxiv_address"],
    ["https://arxiv.org/abs/math/0101001v3", "v3", "arxiv_address"],
    ["https://www.rfc-editor.org/rfc/rfc9110.html", "RFC 9110", "rfc_address"],
    ["https://www.rfc-editor.org/rfc/rfc9110", "RFC 9110", "rfc_address"],
    ["https://datatracker.ietf.org/doc/html/rfc791", "RFC 791", "rfc_address"],
    [`https://github.com/invented/engine/blob/${COMMIT}/src/a.py`, COMMIT, "commit_address"],
    [`https://raw.githubusercontent.com/invented/engine/${COMMIT}/src/a.py`, COMMIT, "commit_address"],
    [`https://git.example.org/group/sub/engine/-/raw/${COMMIT}/a.py`, COMMIT, "commit_address"],
    [`https://git.example.org/invented/engine/src/commit/${COMMIT}/a.py`, COMMIT, "commit_address"],
    [`https://bitbucket.org/invented/engine/src/${COMMIT}/a.py`, COMMIT, "commit_address"],
  ])("%s pins %s", (address, version, version_basis) => {
    expect(versionInAddress(address)).toEqual({ version, version_basis: version_basis as never });
  });

  test.each([
    "https://www.postgresql.org/docs/current/mvcc.html",
    "https://www.postgresql.org/docs/devel/mvcc.html",
    "https://www.postgresql.org/docs/release/16.1/",
    "https://docs.example.org/docs/16/mvcc.html",
    "https://web.archive.org/web/20260105000000id_/https://www.postgresql.org/docs/16/mvcc.html",
    "https://docs.example.org/engine/latest/", "https://docs.example.org/engine/stable/", "https://docs.example.org/engine/2.1.0/",
    "https://arxiv.org/abs/2101.00001",
    "https://www.rfc-editor.org/info/rfc9110",
    "https://www.rfc-editor.org/rfc/inline-errata/rfc9110.html",
    "https://github.com/invented/engine/blob/main/src/a.py",
    "https://github.com/invented/engine/blob/v2.1.0/src/a.py",
    "https://github.com/invented/engine/blob/0123456/src/a.py",
    `https://github.com/invented/engine/issues/${COMMIT}`,
    `https://docs.example.org/files/${COMMIT}/a.py`,
    `file:///srv/blob/${COMMIT}`,
    "not an address",
  ])("%s pins nothing", (address) => {
    expect(versionInAddress(address)).toBeUndefined();
  });

  test("a semantic version counts only at the place a plan names", () => {
    const path = "https://docs.example.org/engine/{version}/";
    expect(versionAtPath("https://docs.example.org/engine/2.1.0/locks.html", path)).toEqual({ version: "2.1.0", version_basis: "plan_path_address" });
    expect(versionAtPath("https://docs.example.org/engine/v3.0.0-rc.1/", path)?.version).toBe("v3.0.0-rc.1");
    for (const address of ["https://docs.example.org/engine/latest/", "https://docs.example.org/engine/2.1/", "https://docs.example.org/engine/stable/",
      "https://docs.example.org/other/2.1.0/", "https://elsewhere.example.org/engine/2.1.0/"]) expect(versionAtPath(address, path)).toBeUndefined();
    for (const wrong of ["https://docs.example.org/engine/", "https://docs.example.org/engine/v{version}/", "https://docs.example.org/{version}/{version}/", "{version}"]) {
      expect(versionAtPath("https://docs.example.org/engine/2.1.0/", wrong)).toBeUndefined();
    }
  });

  test("after a redirect both addresses must give the same version", () => {
    const pinned = "https://www.postgresql.org/docs/16/mvcc.html";
    expect(readVersion([pinned, pinned])?.version).toBe("16");
    expect(readVersion([pinned, "https://www.postgresql.org/docs/current/mvcc.html"])).toBeUndefined();
    expect(readVersion(["https://www.postgresql.org/docs/current/mvcc.html", pinned])).toBeUndefined();
    expect(readVersion([])).toBeUndefined();
  });

  test("the schema allows exactly the bases that have words", () => {
    for (const type of ["Upstream", "Original"]) expect(TYPES[type]!.version_basis!.values).toEqual(Object.keys(VERSION_BASIS_WORDS));
  });

  test("a basis that cannot be traced is reported; a record from before the basis is not", () => {
    const url = "https://www.postgresql.org/docs/16/mvcc.html";
    expect(untraceableVersion("16", undefined, url)).toBe(false);
    expect(untraceableVersion("anything", "author", undefined)).toBe(false);
    expect(untraceableVersion("16", "postgresql_docs_address", url)).toBe(false);
    expect(untraceableVersion("17", "postgresql_docs_address", url)).toBe(true);
    expect(untraceableVersion("16", "rfc_address", url)).toBe(true);
    expect(untraceableVersion("16", "postgresql_docs_address", undefined)).toBe(true);
    expect(untraceableVersion(undefined, "author", url)).toBe(true);
    expect(untraceableVersion("2.1.0", "plan_path_address", "https://docs.example.org/engine/2.1.0/")).toBe(false);
    expect(untraceableVersion("2.1.0", "plan_path_address", "https://docs.example.org/engine/latest/")).toBe(true);
  });
});

describe("what a capture records (FR-99)", () => {
  test("a release's page, a moving page, then a newer release: each as it was read, and nothing replaced", async () => {
    const book = new Book();
    const titled = { title: { value: "Invented Engine" } };
    const manual = book.source("manual", titled);
    const moving = book.source("moving", titled);
    const capture = (source: string, name: string, url: string, words: string) => ({ source, file: book.file(name, page(words)), url, retrieved_at: "2026-01-05T09:00:00Z" });
    const first = plan(book, capture(manual, "16.html", "https://www.postgresql.org/docs/16/locks.html", "A lock is held until the end."),
      capture(moving, "current.html", "https://www.postgresql.org/docs/current/locks.html", "A lock may be released early."));
    const one = await runIngest(book, first);
    expect(one.out).toContain("manual: version 16 (read from the address: postgresql.org documentation for one release, /docs/<number>/)");
    expect(one.out).toContain("moving: no version is recorded");
    const of = (source: string) => upstreams(book).filter((u) => u.source === source);
    expect(of(manual).map(held)).toEqual([["16", "postgresql_docs_address"]]);
    expect(of(moving).map(held)).toEqual([[undefined, undefined]]);
    expect(held(manifest(book, "sources/manual").original)).toEqual(["16", "postgresql_docs_address"]);
    expect(held(manifest(book, "sources/moving").original)).toEqual([undefined, undefined]);

    const found = book.json("passage", "find", "--source", manual, "held until the end").json.found[0];
    const passage = book.json("passage", "capture", "--address", found.address, ...AUTHOR).json.passage;
    const record = book.read(`records/passages/${passage}.json`);
    const kept = book.read("sources/manual/sections/s0000.md");
    const newer = plan(book, capture(manual, "17.html", "https://www.postgresql.org/docs/17/locks.html", "A lock is held until the commit."));
    expect((await runIngest(book, newer)).out).toContain("manual: version 17");
    expect(of(manual).map((u) => u.version).sort()).toEqual(["16", "17"]);
    expect(book.read("sources/manual/sections/s0000.md")).toBe(kept);
    expect(book.read(`records/passages/${passage}.json`)).toBe(record);
    expect(held(manifest(book, "sources/manual-2").original)).toEqual(["17", "postgresql_docs_address"]);

    // A version not recorded is coverage: `coverage` says it, and no finding does.
    const coverage = book.run("coverage").out;
    expect(coverage).toContain("sources/moving: not recorded");
    expect(coverage).toContain("sources/manual-2: 17 (read from the address");
    const report = book.check();
    expect(report.body.results.filter((r) => r.open && r.check !== "bib.uncited")).toEqual([]);
    expect(book.run("validate").code).toBe(0);
  });

  test("a plan's version is recorded as the plan's, and a differing address is said", async () => {
    const book = new Book();
    const source = book.source("manual");
    const done = await runIngest(book, plan(book, {
      source, file: book.file("a.html", page("One.")), url: "https://www.postgresql.org/docs/16/a.html", retrieved_at: "2026-01-05T09:00:00Z", version: "16.4",
    }));
    expect(upstreams(book).map(held)).toEqual([["16.4", "plan"]]);
    expect(held(manifest(book, "sources/manual").original)).toEqual(["16.4", "plan"]);
    expect(done.out).toContain("the address reads as version 16; the plan's 16.4 is what was recorded.");
  });

  test("fetched: the plan's version path pins, and a redirect to a moving address pins nothing", async () => {
    const book = new Book();
    const [kept, moved, committed] = [book.source("kept"), book.source("moved"), book.source("committed")];
    const KEPT = "https://203.0.113.1/engine/2.1.0/a.html";
    const MOVED = "https://203.0.113.1/engine/1.0.0/b.html";
    const RAW = `https://203.0.113.2/invented/engine/-/raw/${COMMIT}/notes.txt`;
    const asked = fakeFetch({
      [KEPT]: { body: page("Kept.") }, [MOVED]: { to: "/engine/latest/b.html" }, "https://203.0.113.1/engine/latest/b.html": { body: page("Moved.") },
      [RAW]: { body: "A note.\n" },
    });
    const version_path = "https://203.0.113.1/engine/{version}/";
    const done = await runIngest(book, plan(book, { source: kept, url: KEPT, version_path }, { source: moved, url: MOVED, version_path }, { source: committed, url: RAW }), { fetch: true });
    expect(asked).toEqual([KEPT, MOVED, "https://203.0.113.1/engine/latest/b.html", RAW]);
    const by = new Map(upstreams(book).map((u) => [u.source, held(u)]));
    expect(by.get(kept)).toEqual(["2.1.0", "plan_path_address"]);
    expect(by.get(moved)).toEqual([undefined, undefined]);
    expect(by.get(committed)).toEqual([COMMIT, "commit_address"]);
    expect(done.out).toContain("moved: no version is recorded: the plan states none, and no rule reads one from the address asked and the address that answered, taken together.");
    expect(book.run("validate").code).toBe(0);
  });

  test("a version path that names no one place is refused before anything is asked", async () => {
    const book = new Book();
    const source = book.source("manual");
    const asked = fakeFetch({});
    await expect(runIngest(book, plan(book, { source, url: "https://203.0.113.1/a", version_path: "https://203.0.113.1/" }), { fetch: true })).rejects.toThrow("version_path");
    expect(asked).toEqual([]);
  });

  test("source capture and source convert: stated, read from the address, or carried from the capture as it was", () => {
    const book = new Book();
    const [stated, rfc, old, bare] = [book.source("stated"), book.source("rfc"), book.source("old"), book.source("bare")];
    const capture = (source: string, file: string, ...more: string[]) => book.run("source", "capture", file, "--source", source, ...ACQUIRED, ...AUTHOR, ...more);
    const a = book.file("a.txt", "Alpha.\n");
    expect(capture(stated, a, "--source-version", "2nd draft").out).toContain("version: 2nd draft (stated by the author)");
    expect(book.convert(a, stated).code).toBe(0);
    expect(held(manifest(book, "sources/stated").original)).toEqual(["2nd draft", "author"]);

    const b = book.file("b.txt", "Beta.\n");
    expect(capture(rfc, b, "--origin", "https://www.rfc-editor.org/rfc/rfc9110.txt").out).toContain("version: RFC 9110");
    book.convert(b, rfc);
    expect(held(manifest(book, "sources/rfc").original)).toEqual(["RFC 9110", "rfc_address"]);

    // A capture recorded before Stemma kept the basis: its version is carried, and no basis is made up.
    const c = book.file("c.txt", "Gamma.\n");
    capture(old, c, "--source-version", "3");
    const upstream = upstreams(book).find((u) => u.source === old);
    const path = `records/upstreams/${upstream.id}.json`;
    const { version_basis: _, ...before } = JSON.parse(book.read(path));
    book.write(path, canonical(before));
    expect(book.run("validate").code).toBe(0);
    book.convert(c, old);
    expect(held(manifest(book, "sources/old").original)).toEqual(["3", undefined]);
    expect(book.run("coverage").out).toContain("sources/old: 3 (how it was learned is not recorded)");

    // With no capture, the address the author names at conversion is read; a moving one says nothing.
    const d = book.file("d.txt", "Delta.\n");
    const made = book.run("source", "convert", d, "--source", bare, ...ACQUIRED, ...AUTHOR, "--origin", "https://arxiv.org/abs/2101.00001");
    expect(made.out).toContain("version: not recorded");
    expect(held(manifest(book, "sources/bare").original)).toEqual([undefined, undefined]);
  });

  test("a Project Gutenberg header is a stated rule over the content", () => {
    const book = new Book();
    const source = book.source("reef");
    const text = "The Project Gutenberg eBook of An Invented Reef\n\nTitle: An Invented Reef\nRelease date: June 1, 2008 [eBook #12]\n\n*** START OF THE PROJECT GUTENBERG EBOOK AN INVENTED REEF ***\n\nThe reef was old.\n\n*** END OF THE PROJECT GUTENBERG EBOOK AN INVENTED REEF ***\n";
    book.convert(book.file("reef.txt", text), source);
    expect(held(manifest(book, "sources/reef").original)).toEqual(["Released June 1, 2008", "gutenberg_header"]);
  });

  test("a record that claims a rule read a version it does not read is reported", () => {
    const book = new Book();
    const source = book.source("manual");
    book.run("source", "capture", book.file("a.txt", "Alpha.\n"), "--source", source, ...ACQUIRED, ...AUTHOR, "--origin", "https://www.postgresql.org/docs/16/a.html");
    const data = upstreams(book)[0];
    const path = `records/upstreams/${data.id}.json`;
    expect(validateRecord(data, path).problems).toEqual([]);
    expect(validateRecord({ ...data, version: "17" }, path).problems.map((p) => `${p.code} ${p.field}`)).toEqual(["untraceable_version /version_basis"]);
  });
});
