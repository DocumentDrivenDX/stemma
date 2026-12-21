// A web page whose own content converts to almost no words (a closed posting, a
// removed page, a sign-in wall) is said in the command's output, never refused,
// and never written into the source file. Every page here is invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { convertHtml } from "@stemma/extract";
import { initProject } from "@stemma/workspace";
import { FEW_WORDS, fewWords } from "../packages/cli/src/sources.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { builtCli, temporary } from "./helpers.ts";

const page = (main: string) => "<!doctype html><html><head><title>Invented jobs</title></head><body>"
  + `<nav><a href="/">Home</a> <a href="/jobs">Every open position</a> <a href="/about">About the invented company</a></nav>`
  + `<main>${main}</main>`
  + "<footer>Copyright 2026 Invented Inc. All rights reserved. Privacy policy. Terms of use. Accessibility. Careers. Contact us.</footer></body></html>";
const CLOSED = page("<h1>Senior Analyst</h1><p>This position has been filled.</p>");
const OPEN = page(`<h1>Senior Analyst</h1>${"<p>The analyst studies invented reefs and writes about what the soundings show each season.</p>".repeat(6)}`);

describe("a converted web page with almost no content", () => {
  test("is said, with the number of words of its own content; its menus and footers are not counted", () => {
    const few = fewWords(convertHtml(CLOSED), "text/html")!;
    expect(few.words).toBe(7);
    expect(few.message).toContain("may be empty, removed");
    expect(few.message).toContain("nothing was refused");
  });

  test("a page with content, or a file that is not a web page, says nothing", () => {
    expect(fewWords(convertHtml(OPEN), "text/html")).toBeUndefined();
    expect(fewWords(convertHtml(CLOSED), "text/plain")).toBeUndefined();
    expect(FEW_WORDS).toBe(50);
  });
});

describe("`source convert`", () => {
  let cli = "";
  beforeAll(async () => {
    cli = await builtCli();
  });

  test("writes the page, exits 0, and warns in its text output", () => {
    const root = join(temporary(), "reef");
    mkdirSync(root);
    initProject(root);
    const original = join(temporary(), "closed.html");
    writeFileSync(original, CLOSED);
    const run = (format: string) => Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, "source", "convert", original, "--acquired-at", "2026-12-17T10:00:00Z",
      "--actor", "person:A", "--project", root, "--format", format], { stdin: "ignore" });
    const text = run("text");
    expect(text.exitCode).toBe(0);
    expect(text.stdout.toString()).toContain("  warning: the page's content converted to only 7 word(s)");
    // The warning is not written into the source file, so its text and digests are as any conversion makes them.
    const directory = /to (sources\/[^/\s]+)\//.exec(text.stdout.toString())![1]!;
    expect(readFileSync(join(root, directory, "source.md"), "utf8")).not.toContain("converted to only");
  });

  test("its JSON output names the warning", () => {
    const root = join(temporary(), "reef");
    mkdirSync(root);
    initProject(root);
    const original = join(temporary(), "closed.html");
    writeFileSync(original, CLOSED);
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, "source", "convert", original, "--acquired-at", "2026-12-17T10:00:00Z",
      "--actor", "person:A", "--project", root, "--format", "json"], { stdin: "ignore" });
    expect(done.exitCode).toBe(0);
    expect((JSON.parse(done.stdout.toString()) as { few_words?: { words: number } }).few_words?.words).toBe(7);
  });
});
