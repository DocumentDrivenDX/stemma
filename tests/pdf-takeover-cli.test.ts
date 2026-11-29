// US-117 through many runs of the command: files that are not read, which file
// this is across Word and PDF, libraries, and repeat runs. Every PDF is built
// here from invented text.
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { PDF_MANUSCRIPT_LIMITS } from "@stemma/core";
import { zip } from "./helpers.ts";
import { heading, spaced } from "./pdf-layout-pages.ts";
import { CHAPTER, command, pdf, project, tree } from "./pdf-takeover-fixture.ts";

describe("takeover of PDF files through the command", () => {
  test("US-117-AC10 and AC11: a file that cannot be read writes nothing; a partial import says so first", () => {
    const { root, file } = project();
    const empty = tree(root);
    const refused = (name: string, bytes: Uint8Array, exit: number, code: string) => {
      const done = command(root, "takeover", file(name, bytes), "--format", "json");
      expect([name, done.code, JSON.parse(done.out).error.code]).toEqual([name, exit, code]);
      expect(tree(root)).toEqual(empty);
    };
    refused("scan.pdf", pdf([[], [{ text: "Recognized words over a scan.", mode: 3 }]]), 3, "pdf_no_text");
    refused("locked.pdf", pdf(CHAPTER, { encrypted: true }), 3, "pdf_unreadable");
    refused("cut.pdf", pdf(CHAPTER).slice(0, 120), 3, "pdf_unreadable");
    refused("long.pdf", pdf(Array.from({ length: PDF_MANUSCRIPT_LIMITS.pages + 1 }, () => [])), 5, "input_limit");
    refused("not.pdf", new TextEncoder().encode("only words"), 3, "pdf_unreadable");

    const partial = command(root, "takeover", file("partial.pdf", pdf([CHAPTER[0]!, [{ text: "Words over a scan.", mode: 3 }], CHAPTER[1]!])));
    expect(partial.code).toBe(1);
    expect(partial.out).toStartWith("PARTIAL IMPORT: 1 page(s) of 3 were not read: page 2.");
    expect(partial.out).toContain("citation_list_incomplete");
    expect(partial.out).toContain("Citations that a reference list serves which is not whole");
    expect(partial.out).toContain("[unread_page]");
    expect(Object.values(tree(root)).join("\n")).not.toContain("Words over a scan");
    expect(Object.values(tree(root)).join("\n")).not.toContain("[@adair2017");
  });

  test("US-117-AC13 and AC15: one file is compared with the files of either format", () => {
    const prose = "The lower reach had three locks, each with its own keeper and a toll book of its own, as the surveys of that year show.";
    // Broken after a word, as a program breaks a line.
    const typed = (text: string) => pdf([[heading("Locks"), spaced(text.slice(0, text.indexOf(" and a toll"))), text.slice(text.indexOf(" and a toll") + 1)]]);
    const word = zip({
      "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${prose}</w:t></w:r></w:p></w:body></w:document>`,
    });
    for (const [first, second] of [["locks.docx", "locks.pdf"], ["locks.pdf", "locks.docx"]] as const) {
      const { root, file, records } = project();
      const made = (name: string) => file(name, name.endsWith("pdf") ? typed(prose) : word);
      expect(command(root, "takeover", made(first)).code).toBeLessThan(2);
      const held = tree(root);
      const refused = command(root, "takeover", made(second));
      expect([refused.code, refused.err.includes(first)]).toEqual([5, true]);
      expect(refused.err).toContain("--separate");
      expect(tree(root)).toEqual(held);
      expect(command(root, "takeover", made(second), "--separate").code).toBeLessThan(2);
      expect(records("imports").map((b) => [b.format, b.separate ?? false]).sort()).toEqual(
        [[first.split(".")[1]!, false], [second.split(".")[1]!, true]].sort());
    }

    const { root, file, records } = project();
    const original = file("locks.pdf", typed(prose));
    expect(command(root, "takeover", original).code).toBeLessThan(2);
    const held = tree(root);
    const revised = typed(prose.replace("three locks", "four locks"));
    writeFileSync(original, revised);
    for (const flags of [[], ["--again"]]) expect(command(root, "takeover", original, ...flags).code).toBeLessThan(2);
    expect(Object.keys(tree(root)).filter((path) => !(path in held))).toHaveLength(1);
    expect(records("intake-items").map((i) => i.reason)).toContain("original_changed");
    for (const [path, text] of Object.entries(held)) expect(tree(root)[path]).toBe(text);
    const renamed = command(root, "takeover", file("renamed.pdf", revised));
    expect([renamed.code, renamed.err.includes("does not apply revisions")]).toEqual([5, true]);
    expect(command(root, "takeover", original, "--separate").code).toBeLessThan(2);
    expect(records("chapters")).toHaveLength(2);
  });

  test("--library at the first run and with --again works for a PDF as it does for Word", () => {
    const { root, file, records } = project();
    const path = file("weirs.pdf", pdf(CHAPTER));
    expect(command(root, "takeover", path).code).toBe(1);
    const held = tree(root);
    const library = file("lib.bib", "@book{brel-weirs, author = {Brel, K.}, title = {Weirs}, date = {2001}}\n");
    const again = command(root, "takeover", path, "--again", "--library", library);
    expect([again.code, again.err]).toEqual([1, ""]);
    expect(again.out).toContain("No chapter file, citation, claim, source, setting, or earlier item was changed");
    for (const [name, text] of Object.entries(held)) expect(tree(root)[name]).toBe(text);
    // The entry is the work its own source already stands for, so no second record is made.
    expect(records("intake-items").filter((i) => i.reason === "library_entry_in_project")).toHaveLength(1);
    const count = Object.keys(tree(root)).length;
    expect(command(root, "takeover", path, "--again", "--library", library).code).toBe(0);
    expect(Object.keys(tree(root))).toHaveLength(count);

    const fresh = project();
    const first = command(fresh.root, "takeover", fresh.file("weirs.pdf", pdf(CHAPTER)), "--library", fresh.file("lib.bib", readFileSync(library, "utf8")));
    expect(first.code).toBe(1);
    expect(fresh.records("imports").map((b) => b.format).sort()).toEqual(["biblatex", "pdf"]);
    expect(fresh.chapter()).toContain("[@brel-weirs ");
  });

  test("US-117-AC14: two runs of one file give the same text, links, and items", () => {
    const made = [project(), project()].map(({ root, file, items, chapter }) => {
      expect(command(root, "takeover", file("weirs.pdf", pdf(CHAPTER))).code).toBe(1);
      return {
        chapter: chapter().replace(/(cit|clm|int)-[a-z0-9]+/g, "$1"),
        items: items().map((i) => i.join(" | ").replace(/(src|cit)-[a-z0-9]+/g, "$1")).sort(),
      };
    });
    expect(made[0]).toEqual(made[1]!);
  });
});
