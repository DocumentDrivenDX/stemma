import { describe, expect, test } from "bun:test";
import { partDigest, renderReport } from "@stemma/core";
import { canonical, loadCorpus, sha256 } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { makePdf } from "./pdf.ts";
import { ACQUIRED, AUTHOR, Book, bundleCli, evidence, of, reef, verdicts } from "./sources-book.ts";

bundleCli();

describe("comparisons and reviews (FR-85, FR-88, FR-89)", () => {
  test("a fresh conversion of the original agrees; a committed difference fails; another file is refused", () => {
    const { book, text, original, directory } = reef();
    expect(verdicts(book.check(), "source.original")).toEqual([]);
    const done = book.json("source", "verify", text, "--original", original, ...AUTHOR);
    expect([done.code, done.json.parts, done.json.differing]).toEqual([0, 5, []]);
    expect(verdicts(book.check(), "source.original")).toEqual(["pass"]);
    expect(book.run("source", "verify", text, "--original", book.file("not.pdf", makePdf({ pages: [["x"]] })), ...AUTHOR).err).toContain("not the original");
    const path = `${directory}/pages/p0002.md`;
    book.write(path, book.read(path).replace("37 islets", "73 islets"));
    expect(book.run("source", "seal", text, ...AUTHOR).code).toBe(0);
    expect(verdicts(book.check(), "source.original")).toEqual(["unverifiable comparison_stale"]);
    const differs = book.run("source", "verify", text, "--original", original, ...AUTHOR);
    expect([differs.code, differs.out.includes('committed "73" / fresh "37"')]).toEqual([1, true]);
    expect(verdicts(book.check(), "source.original")).toEqual(["fail conversion_differs"]);
    book.write(path, book.read(path).replace("73 islets", '<!--stemma:corrected was="37" by="person:author" basis="page-image"-->73<!--/stemma:corrected--> islets'));
    book.run("source", "seal", text, ...AUTHOR);
    book.run("source", "verify", text, "--original", original, ...AUTHOR);
    expect(verdicts(book.check(), "source.original")).toEqual(["pass"]);
  });

  test("an original is converted again as the kind of file its source file records, whatever the copy is named", () => {
    const { book, source } = reef();
    const page = "<title>Reefs</title><p>The reef grows slowly.</p>\n";
    const made = book.json("source", "convert", book.file("reefs.txt", page), "--source", source, ...AUTHOR, ...ACQUIRED);
    const done = book.json("source", "verify", made.json.text, "--original", book.file("reefs.html", page), ...AUTHOR);
    expect([done.code, done.json.differing]).toEqual([0, []]);
  });

  test("a second text records per-page agreement with both readings, shown and never a finding", () => {
    const { book, text } = reef();
    const other = book.file("other.txt", "THE INVENTED REEF\nby A. N. Author\nLondon, 1850\f\fWe counted 87 islets on the rim.\n\f");
    const before = book.check().body.summary.open;
    const done = book.json("source", "compare", text, "--with", other, "--against", "a second invented export", "--independent", ...AUTHOR);
    expect(done.code).toBe(0);
    const shown = book.run("coverage", text).out;
    expect(shown).toContain('there "87"');
    expect(shown).toContain('here "37"');
    const report = book.check();
    expect(report.body.summary.open).toBe(before);
    expect(report.body.verification[0]!.runs[0]).toMatchObject({ method: "supplied_text", independent: true, current: true });
  });

  test("US-111 a person's review is current until what it covered changes; a model's flag never counts as one", () => {
    const { book, text, directory } = reef();
    const review = (...more: string[]) => book.run("review", "add", text, "--against", "the printed page", ...more);
    expect(review("--scope", "whole_page", "--pages", "2", "--outcome", "agrees", "--actor", "model:some-model").err).toContain("--outcome flagged");
    expect(review("--scope", "whole_page", "--outcome", "flagged", "--flag", "2|37|87|may be misread", "--actor", "model:some-model").code).toBe(0);
    expect(book.check().body.verification[0]).toMatchObject({ reviewed_by_person: 0, flags: 1 });
    expect(review("--scope", "whole_page", "--pages", "2,3", "--outcome", "agrees", ...AUTHOR).code).toBe(0);
    expect(book.check().body.verification[0]).toMatchObject({ reviewed_by_person: 2, stale_reviews: 0 });
    const path = `${directory}/pages/p0003.md`;
    book.write(path, book.read(path).replace('"columns": "undetermined"', '"columns": "1"'));
    book.run("source", "seal", text, ...AUTHOR);
    expect(book.check().body.verification[0]).toMatchObject({ reviewed_by_person: 2 });
    book.write(path, book.read(path).replace("shallow", "narrow"));
    const sealed = book.run("source", "seal", text, ...AUTHOR);
    expect(sealed.out).toContain("Reviews now stale");
    expect(book.run("review", "list").out).toContain("STALE");
    expect(book.check().body.verification[0]!.stale_reviews).toBeGreaterThan(0);
  });
});

describe("ADR-014 a comparison stores its part set once, and only the parts that differ", () => {
  const runs = (book: Book) => book.files().filter((f) => f.includes("comparison-runs/"));
  const stored = (book: Book, path: string) => JSON.parse(book.read(path)) as Record<string, unknown> & { pages: Record<string, unknown>[] };
  const digests = (book: Book, text: string) => loadCorpus(readProject(book.project)).texts.get(text)!.parts.map((p) => ({ index: p.index, digest: partDigest("reconversion", p) }));

  test("a clean verify stores one short run; a second verify of the unchanged source writes nothing; a difference lists only its part", () => {
    const { book, text, original, directory } = reef();
    const first = book.json("source", "verify", text, "--original", original, ...AUTHOR);
    expect([first.code, first.json.recorded, first.json.parts]).toEqual([0, true, 5]);
    const [path] = runs(book);
    const run = stored(book, path!);
    const parts = digests(book, text);
    expect(run.scope).toEqual([{ from: parts[0]!.index, through: parts.at(-1)!.index }]);
    expect(run.part_set_sha256).toBe(sha256(parts.map((p) => `${p.index}:${p.digest}\n`).join("")));
    expect(run.pages).toEqual([]);
    expect([Number(run.words) > 0, run.agreed_words]).toEqual([true, run.words]);
    const files = book.files().map((f) => [f, book.read(f)]);
    const second = book.json("source", "verify", text, "--original", original, ...AUTHOR);
    expect([second.code, second.json.recorded, second.json.run]).toEqual([0, false, first.json.run]);
    expect(book.files().map((f) => [f, book.read(f)])).toEqual(files);
    expect(book.run("source", "verify", text, "--original", original, ...AUTHOR).out).toContain("nothing was written");
    expect(verdicts(book.check(), "source.original")).toEqual(["pass"]);
    expect(book.run("coverage", text).out).toContain("fresh conversion: 5 of 5 parts agree");

    const page = `${directory}/pages/p0002.md`;
    book.write(page, book.read(page).replace("37 islets", "73 islets"));
    book.run("source", "seal", text, ...AUTHOR);
    expect(book.run("source", "verify", text, "--original", original, ...AUTHOR).code).toBe(1);
    const differs = stored(book, runs(book).find((f) => f !== path)!);
    const changed = digests(book, text).filter((p, i) => p.digest !== parts[i]!.digest).map((p) => p.index);
    expect(changed).toHaveLength(1);
    expect(differs.pages.map((p) => [p.index, Number(p.differing_words) > 0])).toEqual([[changed[0], true]]);
    expect(Number(differs.words) - Number(differs.agreed_words)).toBe(Number(differs.pages[0]!.differing_words));
    expect(differs.scope).toEqual(run.scope);
    expect(verdicts(book.check(), "source.original")).toEqual(["fail conversion_differs"]);
    expect(verdicts(book.check(), "record.valid").filter((v) => v !== "pass")).toEqual([]);
  });

  test("a legacy run that lists every part is read without rewriting, judged as before, and stands for source.original over a newer short run that covers less", () => {
    const { book, text, original, directory } = reef();
    book.json("source", "verify", text, "--original", original, ...AUTHOR);
    const [path] = runs(book);
    const { scope: _scope, part_set_sha256: _set, words: _words, agreed_words: _agreed, ...rest } = stored(book, path!);
    const rows = digests(book, text).map((p) => ({ index: p.index, sha256: p.digest, agreement_permille: 1000, words: 7, differing_words: 0, differences: [] }));
    const legacy = canonical({ ...rest, run: { ...(rest.run as object), at: "2026-01-01T00:00:00.000Z" }, pages: rows });
    book.write(path!, legacy);
    expect(verdicts(book.check(), "record.valid").filter((v) => v !== "pass")).toEqual([]);
    const passed = of(book.check(), "source.original")[0]!;
    expect([passed.outcome, evidence(passed, "comparison_file")]).toEqual(["pass", [path!]]);
    expect(book.check().body.verification[0]!.runs[0]).toMatchObject({ current: true, parts: 5, differing_parts: 0, agreement_permille: 1000 });

    const files = book.files().map((f) => [f, book.read(f)]);
    expect(book.json("source", "verify", text, "--original", original, ...AUTHOR).json.recorded).toBe(false);
    expect(book.files().map((f) => [f, book.read(f)])).toEqual(files);

    const parts = digests(book, text).slice(0, 4);
    const partial = {
      ...rest, id: "run-partialscope01", scope: [{ from: parts[0]!.index, through: parts.at(-1)!.index }],
      part_set_sha256: sha256(parts.map((p) => `${p.index}:${p.digest}\n`).join("")), words: 28, agreed_words: 28, pages: [],
    };
    const newer = path!.replace(String(rest.id), partial.id);
    book.write(newer, canonical(partial));
    expect(book.check().body.verification[0]!.runs.find((r) => r.run === partial.id)).toMatchObject({ current: true, parts: 4 });
    const chosen = of(book.check(), "source.original")[0]!;
    expect([chosen.outcome, evidence(chosen, "comparison_file")]).toEqual(["pass", [path!]]);

    const page = `${directory}/pages/p0002.md`;
    book.write(page, book.read(page).replace("37 islets", "73 islets"));
    book.run("source", "seal", text, ...AUTHOR);
    expect(verdicts(book.check(), "source.original")).toEqual(["unverifiable comparison_stale"]);
    expect(book.read(path!)).toBe(legacy);
  });
});

describe("annotations (CONTRACT-001 G)", () => {
  function wrongYear() {
    const made = reef({ issued: { edtf: "1851" } });
    const finding = () => of(made.book.check(), "meta.source")[0]!;
    const annotate = (effect: string, actor: string, key = finding().finding_key) =>
      made.book.run("annotate", "--finding", key, "--effect", effect, "--reason", "the page shows 1851 in a later impression", "--actor", actor);
    return { ...made, finding, annotate };
  }

  test("an explanation is shown with its finding and leaves it open", () => {
    const { book, finding, annotate } = wrongYear();
    expect(annotate("explain", "model:some-model").code).toBe(0);
    const found = finding();
    expect([found.outcome, found.open, found.annotations.map((a) => [a.effect, a.by])]).toEqual(["fail", true, [["explain", "model some-model"]]]);
    const printed = renderReport(book.check().body);
    expect(printed).toContain("explained by model some-model (ann-");
    expect(printed).toContain("the page shows 1851 in a later impression");
  });

  test("only a person dismisses; the finding stays listed, and a change ends the dismissal", () => {
    const { book, source, finding, annotate } = wrongYear();
    for (const actor of ["model:some-model", "software:script"]) {
      const refused = annotate("dismiss", actor);
      expect([refused.code, refused.err.includes("Only a person")]).toEqual([5, true]);
    }
    expect(annotate("dismiss", "person:author", "0".repeat(64)).code).toBe(5);
    annotate("dismiss", "person:author");
    const found = finding();
    expect([found.outcome, found.open]).toEqual(["fail", false]);
    expect(book.check().body.summary.dismissed).toBe(1);
    expect(renderReport(book.check().body)).toContain("a person dismissed these findings");
    const path = book.files().find((f) => f.startsWith("records/annotations/"))!;
    const note = JSON.parse(book.read(path));
    book.write(path, canonical({ ...note, written: { ...note.written, by: { kind: "model", name: "some-model" } } }));
    expect(finding().open).toBe(true);
    book.write(path, canonical(note));
    expect(finding().open).toBe(false);
    const record = `records/sources/${source}.json`;
    book.write(record, canonical({ ...JSON.parse(book.read(record)), issued: { edtf: "1852" } }));
    expect([finding().open, finding().annotations]).toEqual([true, []]);
  });

  test("a missing source file cannot be dismissed, and a note is not typed in by hand", () => {
    const book = new Book();
    book.source("a1999");
    book.add("citation", { key: "a1999", sentence: { text: "It is so." } });
    const held = of(book.check(), "source.held")[0]!;
    const refused = book.run("annotate", "--finding", held.finding_key, "--effect", "dismiss", "--reason", "on paper", ...AUTHOR);
    expect([refused.code, refused.err.includes("not dismissed")]).toEqual([5, true]);
    expect(book.run("record", "add", "annotation", "--input", book.file("n.json", "{}"), ...AUTHOR).err).toContain("annotate");
  });
});
