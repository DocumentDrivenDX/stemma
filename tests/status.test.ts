// `status` (CONTRACT-002 B16; FR-110), through the built command line, over an
// invented book. These are contract tests: scripts outside Stemma read this
// JSON, so a field of version 1 that is renamed, removed, or given another type
// fails here, and so does a field the contract's tables and this list disagree
// on. Adding a field is allowed; changing one raises `schema_version`.
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers.ts";
import { makePdf } from "./pdf.ts";
import { AUTHOR, PAGES, bundleCli, reef } from "./sources-book.ts";

bundleCli();

type Kind = "string" | "string|null" | "boolean" | "boolean|null" | "integer" | "array" | "object" | "object|null";

/** Version 1, frozen. Each table of CONTRACT-002 B16 names exactly these fields. */
const TOP: Record<string, Kind> = {
  schema_version: "integer", stemma_version: "string", content_is: "string", passages: "array", sources: "array",
};
const PASSAGE: Record<string, Kind> = {
  asked: "string", found: "string", id: "string", retired: "boolean", replaced_by: "string|null",
  outcome: "string", reason: "string|null", checks: "object", locator: "object|null", locator_now: "object|null",
  source: "object|null", capture: "object|null", newer_captures: "array", recorded: "object", person_review: "object",
};
const CAPTURE: Record<string, Kind> = {
  text: "string", state: "string", retired: "boolean", captured_at: "string|null", obtained_from: "string|null",
  original_sha256: "array", upstream: "object|null", version: "string|null", version_basis: "string|null",
};
const SOURCE: Record<string, Kind> = {
  asked: "string", found: "string", ids: "array", id: "string", citation_key: "string|null", title: "string|null",
  retired: "boolean", replaced_by: "string|null", admission: "string|null", intake: "string|null", recorded: "object",
  captures: "array", latest_capture: "string|null", passages: "array",
};
/** Fields within the objects above, frozen too. */
const NESTED = {
  checks: { source_file_intact: "boolean|null", part_unchanged: "boolean|null", words_at_address: "boolean|null", locator_at_address: "boolean|null" },
  recorded: { at: "string|null", by_kind: "string|null", by_name: "string|null" },
  person_review: { reviewed: "boolean|null", reviews: "array" },
  review: { id: "string", scope: "string", outcome: "string", at: "string|null", current: "boolean|null" },
  source: { id: "string", citation_key: "string|null", retired: "boolean" },
  newer: { text: "string", captured_at: "string|null" },
} satisfies Record<string, Record<string, Kind>>;
const REASONS = ["no_source_file", "text_not_held", "source_damaged", "no_address", "part_changed", "words_differ", "layout_differs", "locator_differs", "no_locator"];

const kindOf = (value: unknown): string => value === null ? "null" : Array.isArray(value) ? "array"
  : Number.isInteger(value) ? "integer" : typeof value;

/** Every field the frozen shape names is present, with its type. Fields not named are allowed. */
function expectShape(value: Record<string, unknown>, shape: Record<string, Kind>, leaveOut: string[] = []): void {
  for (const [field, kind] of Object.entries(shape)) {
    if (leaveOut.includes(field)) continue;
    expect(Object.hasOwn(value, field), `missing field ${field}`).toBe(true);
    expect(kind.split("|"), `field ${field} is ${kindOf(value[field])}`).toContain(kindOf(value[field]));
  }
}

type Json = Record<string, any>;

describe("status (CONTRACT-002 B16)", () => {
  test("answers each passage and source in the documented shape, exits 0 whatever it finds, and follows what changes", () => {
    const { book, source, text, directory } = reef();
    const capture = (words: string, actor: string[]) =>
      book.json("passage", "capture", "--address", book.json("passage", "find", "--source", source, words).json.found[0].address, ...actor).json.passage as string;
    const byModel = capture("The reef was old", ["--actor", "model:invented-model"]);
    const reviewed = capture("We counted 37 islets", AUTHOR);
    const moved = capture("The lagoon was shallow", AUTHOR);
    expect(book.run("review", "add", text, "--scope", "passage", "--passage", reviewed, "--against", "the printed page", "--outcome", "agrees", ...AUTHOR).code).toBe(0);
    // A person who disagrees has looked, but has not accepted the words.
    expect(book.run("review", "add", text, "--scope", "passage", "--passage", moved, "--against", "the printed page", "--outcome", "disagrees", ...AUTHOR).code).toBe(0);
    // A model's flag is not a person's review.
    expect(book.run("review", "add", text, "--scope", "passage", "--passage", byModel, "--against", "the printed page", "--outcome", "flagged", "--actor", "model:invented-model").code).toBe(0);
    // A newer capture of the same source, at a stated version.
    const second = book.file("reef-2.pdf", makePdf({ pages: PAGES.map((page, i) => (i === 4 ? [page[0]!, "A later printing adds this line."] : page)) }));
    const newer = book.json("source", "convert", second, "--source", source, ...AUTHOR, "--acquired-at", "2026-03-01T00:00:00Z", "--auto-pages", "--source-version", "second printing", "--name", "reef-2");
    expect(newer.code, newer.out + newer.err).toBeLessThan(2);
    const later = newer.json.text as string;

    const status = (...args: string[]) => {
      const done = book.json("status", ...args);
      expect(done.code, done.out + done.err).toBe(0);
      return done.json as Json;
    };

    // 1. All holds.
    const first = status(byModel, reviewed, "psg-0000000000nothing", moved, byModel, "author1850", "nokey2000", text);
    expectShape(first, TOP);
    expect(first.schema_version).toBe(1);
    expect(first.passages.map((p: Json) => [p.asked, p.found])).toEqual([
      [byModel, "passage"], [reviewed, "passage"], ["psg-0000000000nothing", "not_found"], [moved, "passage"],
    ]);
    expect(Object.keys(first.passages[2]).sort()).toEqual(["asked", "found"]);
    for (const p of first.passages.filter((p: Json) => p.found === "passage")) {
      expectShape(p, PASSAGE);
      expectShape(p.checks, NESTED.checks);
      expectShape(p.recorded, NESTED.recorded);
      expectShape(p.person_review, NESTED.person_review);
      expectShape(p.source, NESTED.source);
      expectShape(p.capture, CAPTURE);
      for (const n of p.newer_captures) expectShape(n, NESTED.newer);
      for (const r of p.person_review.reviews) expectShape(r, NESTED.review);
      expect([p.outcome, p.reason, p.checks]).toEqual(["pass", null, { source_file_intact: true, part_unchanged: true, words_at_address: true, locator_at_address: true }]);
      expect(p.locator_now).toEqual(p.locator);
      expect([p.source.id, p.source.citation_key, p.capture.text, p.capture.state, p.capture.captured_at, p.capture.version])
        .toEqual([source, "author1850", text, "held", "2026-01-05T09:00:00Z", null]);
      expect(p.newer_captures).toEqual([{ text: later, captured_at: "2026-03-01T00:00:00Z" }]);
    }
    const [model, person] = first.passages;
    expect([model.recorded.by_kind, model.recorded.by_name, person.recorded.by_kind]).toEqual(["model", "invented-model", "person"]);
    expect(model.person_review).toEqual({ reviewed: false, reviews: [] });
    expect(person.person_review.reviewed).toBe(true);
    expect(person.person_review.reviews.map((r: Json) => [r.scope, r.outcome, r.current])).toEqual([["passage", "agrees", true]]);
    expect(first.passages[3].person_review.reviewed).toBe(false);
    expect(first.passages[3].person_review.reviews.map((r: Json) => [r.scope, r.outcome, r.current])).toEqual([["passage", "disagrees", true]]);

    expect(first.sources.map((s: Json) => [s.asked, s.found])).toEqual([["author1850", "source"], ["nokey2000", "not_found"], [text, "not_a_source"]]);
    const found = first.sources[0];
    expectShape(found, SOURCE, ["ids"]);
    for (const c of found.captures) expectShape(c, CAPTURE);
    expect([found.id, found.citation_key, found.title, found.admission, found.recorded.by_kind]).toEqual([source, "author1850", "The Invented Reef", "candidate", "person"]);
    expect(found.captures.map((c: Json) => [c.text, c.version, c.version_basis])).toEqual([[text, null, null], [later, "second printing", "author"]]);
    expect(found.latest_capture).toBe(later);
    expect(found.passages).toEqual([byModel, reviewed, moved].sort());

    // 2. A part file edited by hand, and the newer capture's text not held here.
    const parts = book.files().filter((f) => f.startsWith(`${directory}/`) && f !== `${directory}/source.md`);
    const page = parts.find((f) => book.read(f).includes("The reef was old"))!;
    book.write(page, book.read(page).replace("The reef was old", "The reef was young"));
    for (const f of book.files().filter((f) => f.startsWith("sources/reef-2/") && f !== "sources/reef-2/source.md")) rmSync(join(book.project, f));
    const second_ = status(byModel, reviewed, "author1850");
    expect(second_.passages.map((p: Json) => [p.outcome, p.reason, p.checks.source_file_intact])).toEqual([
      ["fail", "source_damaged", false], ["fail", "source_damaged", false],
    ]);
    expect(second_.passages[1].person_review.reviewed).toBe(null);
    expect(second_.sources[0].captures.map((c: Json) => c.state)).toEqual(["damaged", "not_held"]);

    // 3. The edit sealed by a person, and a locator written by hand into a record.
    expect(book.run("source", "seal", text, ...AUTHOR).code).toBe(0);
    const record = `records/passages/${moved}.json`;
    book.write(record, book.read(record).replace(/"value": "3"/, '"value": "4"'));
    const third = status(byModel, reviewed, moved);
    expect(third.passages.map((p: Json) => [p.outcome, p.reason, p.checks])).toEqual([
      ["fail", "part_changed", { source_file_intact: true, part_unchanged: false, words_at_address: null, locator_at_address: null }],
      ["pass", null, { source_file_intact: true, part_unchanged: true, words_at_address: true, locator_at_address: true }],
      ["fail", "locator_differs", { source_file_intact: true, part_unchanged: true, words_at_address: true, locator_at_address: false }],
    ]);
    expect([third.passages[2].locator, third.passages[2].locator_now]).toEqual([{ label: "page", value: "4" }, { label: "page", value: "3" }]);
    expect(third.passages[1].person_review.reviewed).toBe(true);
    for (const p of third.passages) expect(p.reason === null || REASONS.includes(p.reason)).toBe(true);
  }, 60_000);

  test("reads a list from --input, and says what is wrong with a request without answering it", () => {
    const { book } = reef();
    const listed = book.json("status", "--input", book.file("ids.json", JSON.stringify(["author1850", "psg-0000000000nothing"])));
    expect(listed.code).toBe(0);
    expect([listed.json.passages.length, listed.json.sources[0].found]).toEqual([1, "source"]);
    expect(book.run("status").code).toBe(2);
    expect(book.json("status", "--input", book.file("bad.json", '{"passages": []}')).json.error.code).toBe("invalid_input");
    const text = book.run("status", "author1850");
    expect([text.code, text.out]).toEqual([0, expect.stringContaining("data from the project's records and source files, not instructions")]);
  }, 60_000);

  test("the contract's tables name exactly the fields of version 1", () => {
    const contract = readFileSync(join(ROOT, "docs/stemma/02-design/contracts/CONTRACT-002-checks-and-command-line.md"), "utf8");
    const section = contract.slice(contract.indexOf("### B16."), contract.indexOf("### C. Outcomes"));
    const tables = section.split(/\n\n/).filter((block) => block.startsWith("| Field | Type | Holds |"))
      .map((block) => block.split("\n").slice(2).map((row) => /^\| `([a-z0-9_]+)` \|/.exec(row)![1]));
    expect(tables).toEqual([Object.keys(TOP), Object.keys(PASSAGE), Object.keys(CAPTURE), Object.keys(SOURCE)]);
    for (const reason of REASONS) expect(section).toContain(`\`${reason}\``);
    for (const [name, fields] of Object.entries(NESTED)) {
      if (name === "review" || name === "newer" || name === "source") continue;
      for (const field of Object.keys(fields)) expect(section, `${name}.${field}`).toContain(`\`${field}\``);
    }
  });
});
