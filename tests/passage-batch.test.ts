import { describe, expect, test } from "bun:test";
import { readBatch } from "@stemma/core";
import { Book, bundleCli, of, AUTHOR, ACQUIRED } from "./sources-book.ts";

bundleCli();

const SURVEY = `<!doctype html><html><head><title>An Invented Survey</title></head><body><main>
<h1>An Invented Survey</h1>
<p>Respondents named the databases they use.</p>
<h2>Databases</h2>
<table><caption>Databases in use</caption><thead><tr><th>Database</th><th>Respondents</th><th>Share</th></tr></thead>
<tbody><tr><th>Invented SQL</th><td>1,204</td><td>48.2%</td></tr><tr><td>Toy Store</td><td>310</td><td>12.4%</td></tr></tbody></table>
<h2>Wanted</h2>
<p>Respondents also named the databases they want.</p>
<table><caption>Databases wanted</caption><tr><th>Database</th><th>Share</th></tr><tr><td>Invented SQL</td><td>30.1%</td></tr></table>
</main></body></html>`;

function project(page = SURVEY) {
  const book = new Book();
  const source = book.source("survey");
  const file = book.file("survey.html", page);
  expect(book.run("source", "capture", file, "--source", source, ...AUTHOR, ...ACQUIRED).code).toBeLessThan(2);
  expect(book.convert(file, source).code).toBeLessThan(2);
  return { book, source };
}

const passages = (book: Book) => book.files().filter((f) => f.startsWith("records/passages/"));

describe("a table row by its label", () => {
  test("is captured whole with its table's header rows, only where one row fits", () => {
    const { book, source } = project();
    const found = book.json("passage", "find", "--source", source, "Toy Store 310 12.4%").json.found[0];
    expect(found.columns).toBe("| Database | Respondents | Share |\n| --- | --- | --- |");
    expect(book.run("passage", "find", "--source", source, "Toy Store 310 12.4%").out).toContain("its table's header rows (not quoted): | Database | Respondents | Share |\n");

    const both = book.run("passage", "capture", "--source", "survey", "--row", "invented  SQL", ...AUTHOR);
    expect(both.code).toBe(5);
    expect(both.err).toContain("2 rows have that label");
    expect(both.err).toContain("table “Databases in use” under “Databases”): Invented SQL | 1,204 | 48.2%");
    expect(both.err).toContain("table “Databases wanted” under “Wanted”): Invented SQL | 30.1%");
    expect(book.run("passage", "capture", "--source", source, "--row", "Nothing Here", ...AUTHOR).code).toBe(5);
    expect(passages(book)).toEqual([]);

    const made = book.json("passage", "capture", "--source", source, "--row", "Invented SQL", "--table", "in use", ...AUTHOR);
    expect(made.code).toBe(0);
    expect(made.json.exact).toBe("Invented SQL 1,204 48.2%");
    expect(made.json.columns).toBe("| Database | Respondents | Share |\n| --- | --- | --- |");
    const record = JSON.parse(book.read(`records/passages/${made.json.passage}.json`));
    expect(record.layout).toEqual([{ role: "table", start: 0, end: 24, table: "| Invented SQL | 1,204 | 48.2% |", columns: "| Database | Respondents | Share |\n| --- | --- | --- |" }]);
    expect(book.run("passage", "capture", "--source", source, "--row", "Invented SQL", "--table", "wanted", ...AUTHOR).out).toContain("| Database | Share |");

    const path = `records/passages/${made.json.passage}.json`;
    book.add("citation", { passage: made.json.passage, sentence: { text: "Invented SQL led." } });
    const failed = () => of(book.check(), "quote.present").filter((r) => r.outcome !== "pass")
      .map((r) => r.evidence.find((e) => e.name === "problem")?.value);
    expect(failed()).toEqual([]);
    const { columns: _, ...piece } = record.layout[0];
    book.write(path, JSON.stringify({ ...record, layout: [piece] }));
    book.run("fmt");
    expect(failed()).toEqual([]);
    book.write(path, JSON.stringify({ ...record, layout: [{ ...piece, columns: "| Not | The | Header |" }] }));
    book.run("fmt");
    expect(failed()).toEqual(["the preformatted text and tables the record says the passage holds are not those at its address"]);
  }, 60_000);
});

describe("words that are cells of one table row", () => {
  test("are answered with the row form to use", () => {
    const { book, source } = project();
    const row = "--row 'Toy Store' --table 'Databases in use'";
    const apart = book.run("passage", "find", "--source", source, "Toy Store 12.4%");
    expect(apart.code).toBe(1);
    expect(apart.out).toContain(row);
    expect(book.run("passage", "find", "--source", source, "310").out).toContain(`in one cell of a table row. To capture the whole row: ${row}`);
    expect(book.run("passage", "find", "--source", source, "Toy Store 310 12.4%").out).not.toContain("--row");
    expect(book.run("passage", "find", "--source", source, "Respondents named").out).not.toContain("--row");
    expect(apart.out).toContain("These words are of a table row.");
    const wrong = book.run("passage", "find", "--source", source, "Toy Store 99.9%").out;
    expect(wrong).toContain(`The first words are the label of a table row; not all of the other words are in it. To capture the whole row: ${row}`);

    const input = book.file("cells.jsonl", [JSON.stringify({ source: "survey", words: "Toy Store 12.4%" }), JSON.stringify({ source, words: "310" })].join("\n"));
    const lines = book.json("passage", "capture", "--input", input).json.lines;
    expect(lines.map((l: { outcome: string }) => l.outcome)).toEqual(["none", "would_capture"]);
    expect(lines[0].hint).toContain('{"source":"survey","row":"Toy Store","table":"Databases in use"}');
    expect(lines[1].hint).toContain(row);
  }, 60_000);

  test("are answered with a form a shell passes as written", () => {
    const { book, source } = project(SURVEY.replace("Toy Store", "Bob's $HOME `plan`").replace(">Invented SQL<", ">-5 dB pad<"));
    expect(book.run("passage", "find", "--source", source, "Bob's 12.4%").out).toContain("--row 'Bob'\\''s $HOME `plan`' --table 'Databases in use'");
    expect(book.run("passage", "find", "--source", source, "pad 48.2%").out).toContain("--row='-5 dB pad' --table 'Databases in use'");
  }, 60_000);

  test("are matched with quotation marks folded, and give an address where the label cannot be typed", () => {
    const { book, source } = project(SURVEY.replace("Toy Store", "A \u201cboxed\u201d store").replace(">Invented SQL<", ">zero\u200bwidth<"));
    expect(book.run("passage", "find", "--source", source, 'A "boxed" store 12.4%').out).toContain("--row 'A \u201cboxed\u201d store'");
    const hidden = book.run("passage", "find", "--source", source, "48.2%").out;
    expect(hidden).not.toContain("--row");
    const address = /--address (\S+) \(its label/.exec(hidden)![1]!;
    expect(book.run("passage", "capture", "--address", address, ...AUTHOR).code).toBe(0);
  }, 60_000);
});

describe("many passages in one run", () => {
  test("reads JSON lines and says which lines it cannot read", () => {
    expect(readBatch('# a comment\n\n{"source":"survey","words":"x"}\n{"source":"survey","row":"r","table":"t"}\nnot json\n{"source":"s"}\n{"source":"s","words":"w","row":"r"}\n{"source":"s","words":"w","extra":1}'))
      .toEqual([
        { line: 3, entry: { source: "survey", words: "x" } },
        { line: 4, entry: { source: "survey", row: "r", table: "t" } },
        { line: 5, reason: "it is not one JSON object" },
        { line: 6, reason: "it needs \"words\" to find, or \"row\" to name a table row, and not both" },
        { line: 7, reason: "it needs \"words\" to find, or \"row\" to name a table row, and not both" },
        { line: 8, reason: "it has a field this version does not read: extra" },
      ]);
  });

  test("captures what stands in one place, lists the rest, and writes only with --save", () => {
    const { book, source } = project();
    const input = book.file("passages.jsonl", [
      JSON.stringify({ source, words: "named the databases they use" }),
      JSON.stringify({ source: "survey", words: "Respondents" }),
      JSON.stringify({ source, words: "respondents ALSO named" }),
      JSON.stringify({ source, words: "nothing like this" }),
      JSON.stringify({ source, row: "Toy Store" }),
      JSON.stringify({ source, row: "Invented SQL" }),
      JSON.stringify({ source: "survey", words: "named the databases they use" }),
      JSON.stringify({ source: "nobody", words: "x" }),
      "{",
    ].join("\n"));

    const dry = book.json("passage", "capture", "--input", input);
    expect(dry.code).toBe(1);
    expect(passages(book)).toEqual([]);
    expect(dry.json.lines.map((l: { line: number; outcome: string }) => [l.line, l.outcome])).toEqual([
      [1, "would_capture"], [2, "several"], [3, "none"], [4, "none"], [5, "would_capture"], [6, "several"], [7, "repeated"], [8, "refused"], [9, "unreadable"],
    ]);
    expect(dry.json.lines[2].candidates[0]).toContain("loose match");
    expect(dry.json.lines[4].columns).toBe("| Database | Respondents | Share |\n| --- | --- | --- |");
    const text = book.run("passage", "capture", "--input", input).out;
    expect(text).toContain("Would capture 2 passage(s). Nothing was written");
    expect(text).toContain("line 2: not captured, “Respondents” in survey: the words stand in more than one place");

    expect(book.run("passage", "capture", "--input", input, "--save").code).toBe(2);
    const saved = book.json("passage", "capture", "--input", input, "--save", ...AUTHOR);
    expect(saved.code).toBe(1);
    expect(passages(book).length).toBe(2);
    expect(saved.json.lines.filter((l: { outcome: string }) => l.outcome === "captured").map((l: { passage: string }) => l.passage).sort())
      .toEqual(passages(book).map((p) => p.replace(/^.*\/|\.json$/g, "")).sort());

    const again = book.json("passage", "capture", "--input", input, "--save", ...AUTHOR);
    expect(again.json.lines.slice(0, 1).concat(again.json.lines[4]).map((l: { outcome: string }) => l.outcome)).toEqual(["already", "already"]);
    expect(passages(book).length).toBe(2);
  }, 60_000);
});
