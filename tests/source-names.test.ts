// A source named by its citation key wherever a command names one (FEAT-002
// ITR-05), and a title copied from a source's capture into a record that has
// none (ITR-06), run through the built command line. Every source is invented.
import { describe, expect, test } from "bun:test";
import { AUTHOR, Book, bundleCli } from "./sources-book.ts";

bundleCli();

const page = (head: string, body: string) => `<!doctype html><html><head>${head}</head><body><main>${body}</main></body></html>\n`;
const REEF = page('<title>Reef notes | Invented Site</title><meta property="og:title" content="Reef notes">', "<h1>On the reef</h1><p>The reef grows slowly in warm water.</p>");

/** A web page recorded with no title, and its text. */
function webpage(book: Book, key: string, html = REEF) {
  const source = book.add("source", { citation_key: key, type: "webpage" });
  book.convert(book.file(`${key}.html`, html), source, "--origin", `https://example.org/${key}`);
  return source;
}

const record = (book: Book, id: string) => JSON.parse(book.read(`records/sources/${id}.json`));

describe("a source named by its citation key (FEAT-002 ITR-05)", () => {
  test("passage find, excerpt and resolve take a key; a name that matches no source is refused and named", () => {
    const book = new Book();
    webpage(book, "reef2026");
    const byKey = book.run("passage", "find", "--source", "reef2026", "grows slowly");
    expect(byKey.code).toBe(0);
    expect(byKey.out).toContain("quoted data: grows slowly");

    for (const args of [["passage", "find", "--source", "reef2062", "grows slowly"], ["excerpt", "--source", "reef2062", "--pages", "1"], ["resolve", "reef2062", ...AUTHOR]]) {
      const done = book.run(...args);
      expect(done.code).toBe(5);
      expect(done.err).toContain("No readable source record has the ID or citation key reef2062.");
      expect(done.out).not.toContain("not found");
    }
    // A script reading JSON gets the refusal as one error document, and nothing is written.
    const before = book.files().map((f) => [f, book.read(f)]);
    const asJson = book.json("passage", "find", "--source", "reef2062", "grows slowly");
    expect(asJson.code).toBe(5);
    expect(asJson.json).toEqual({ error: { code: "invalid_input", message: "No readable source record has the ID or citation key reef2062. Nothing was written.", paths: [] } });
    expect(book.files().map((f) => [f, book.read(f)])).toEqual(before);
    // A key that is found reaches the command: the page has no printed pages, and resolve has nothing to look up.
    expect(book.run("excerpt", "--source", "reef2026", "--pages", "1").err).toContain("No source file labels printed page 1");
    expect(book.run("resolve", "reef2026", ...AUTHOR).out).toContain("no lookup is listed");
  });
});

describe("a title from the capture (FEAT-002 ITR-06)", () => {
  test("copied only where the record has none, logged as derived by script, and never over a recorded title", () => {
    const book = new Book();
    const reef = webpage(book, "reef2026");
    // No title and no metadata: the first level-one heading is taken.
    const bare = webpage(book, "bare2026", page("", "<h1>A bare page</h1><p>Words.</p>"));
    // A title a person entered is kept, whatever the page says.
    const kept = book.add("source", { citation_key: "kept2026", type: "webpage", title: { value: "My own title" } });
    book.convert(book.file("kept.html", REEF), kept, "--origin", "https://example.org/kept");
    const untitled = book.add("source", { citation_key: "none2026", type: "webpage" });

    expect(book.run("source", "title", ...AUTHOR).code).toBe(2);
    const named = book.run("source", "title", "kept2026", "none2026", ...AUTHOR);
    expect(named.code).toBe(0);
    expect(named.out).toContain('kept2026: kept its recorded title "My own title"; its capture gives "Reef notes"');
    expect(named.out).toContain("none2026: no source file of it states a title, so nothing was written");
    expect(record(book, kept).title).toEqual({ value: "My own title" });
    expect(record(book, untitled).title).toBeUndefined();

    const all = book.run("source", "title", "--all", ...AUTHOR);
    expect(all.code).toBe(0);
    expect(all.out).toContain('reef2026: title copied: "Reef notes"');
    expect(all.out).toContain('bare2026: title copied: "A bare page"');
    expect(all.out).not.toContain("kept2026");
    const copied = record(book, reef);
    expect(copied.title).toEqual({ value: "Reef notes" });
    expect(copied.changes).toEqual([expect.objectContaining({ action: "added", field: "title", value: "Reef notes", by: { kind: "software", name: "stemma" } })]);
    expect(copied.changes[0].from).toMatch(/^derived by script from sources\/reef2026\/ \(txt-[0-9a-z]+\), the title its conversion recorded from the document's title and meta elements; run by person:author$/);
    expect(record(book, bare).changes[0].from).toContain("its first level-one heading");

    // Run again, nothing changes.
    const files = book.files().map((f) => [f, f.startsWith("records/") ? book.read(f) : ""]);
    expect(book.run("source", "title", "--all", ...AUTHOR).out).toContain("none2026: no source file of it states a title");
    expect(book.files().map((f) => [f, f.startsWith("records/") ? book.read(f) : ""])).toEqual(files);
  });
});
