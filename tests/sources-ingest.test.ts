import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type CheckReport } from "@stemma/core";
import { fetchBytes, FetchRefused } from "@stemma/workspace";
import { catalogFixture } from "./small-project.ts";
import { AUTHOR, Book, bundleCli, evidence, of, reefPdf, run, verdicts } from "./sources-book.ts";

bundleCli();

describe("ingest (FR-86)", () => {
  const plan = (source: string) => ({
    captures: [{ source, file: "reef.pdf", url: "https://library.invalid/reef.pdf", retrieved_at: "2026-01-05T09:00:00Z" }],
  });

  test("US-110 one command captures, converts, compares with the original, and checks; running it again adds nothing, and a clean comparison leaves no file", () => {
    const book = new Book();
    const source = book.source("author1850", { issued: { edtf: "1850" } });
    const original = book.file("reef.pdf", reefPdf());
    const planFile = book.file("plan.json", JSON.stringify(plan(source)));
    const first = book.run("ingest", "--plan", planFile, ...AUTHOR);
    expect(first.code).toBe(0);
    for (const line of ["5 pages written to sources/author1850/ (text_layer, 4 labelled)", "converted again; 5 of 5 parts agree", "== 4. Check", "CHECKED CLEAN", "not compared with a catalogue"]) {
      expect(first.out).toContain(line);
    }
    expect(first.out).not.toContain("NOT CHECKED");
    expect(first.out).toContain("nothing differs, so no comparison was recorded");
    expect(existsSync(join(book.project, "records/comparison-runs"))).toBe(false);
    const files = book.files();
    const second = book.run("ingest", "--plan", planFile, ...AUTHOR);
    expect(second.out).toContain("1 source file(s) converted again, 0 already had a current comparison");
    expect(book.files()).toEqual(files);
    const third = book.run("ingest", "--reconvert", ...AUTHOR);
    expect(third.out).toContain("1 source file(s) converted again, 0 already had a current comparison");
    expect(book.files()).toEqual(files);
    const report = book.check();
    expect(verdicts(report, "source.original")).toEqual(["pass"]);

    const clone = join(book.base, "clone");
    cpSync(book.project, clone, { recursive: true });
    rmSync(join(clone, ".stemma"), { recursive: true });
    const checked = run(["check", "--project", clone, "--format", "json"]);
    expect(checked.code, checked.err).toBe(0);
    const again = JSON.parse(checked.out) as CheckReport;
    const withoutOriginal = (r: CheckReport) => r.body.results
      .filter((x) => x.check !== "source.original")
      .map((x) => ({ ...x, evidence: x.evidence.filter((e) => e.name !== "fresh_conversion") }));
    expect(withoutOriginal(again)).toEqual(withoutOriginal(report));
    expect(verdicts(again, "source.original")).toEqual(["unverifiable original_not_held"]);
    expect(again.body.label).toBe("checked_clean");
    expect(again.body.summary.pass).toBe(report.body.summary.pass - 1);
    expect(again.body.inputs).toEqual(report.body.inputs);

    const guidance = [
      "ingest --fetch --actor <kind>:<name>",
      "source verify <text id> --original <file> --actor <kind>:<name>",
      "Without either, obtain the original first; no other command makes `check` compare it.",
    ];
    for (const view of [[], ["--only", "source.original"]]) {
      const shown = run(["check", "--project", clone, ...view]);
      expect(shown.code, shown.err).toBe(0);
      expect(shown.out).toContain("1 source file is not compared with its original");
      for (const line of guidance) expect(shown.out).toContain(line);
      expect(shown.out).not.toContain("originals add");
      expect(shown.out).not.toContain("`ingest --originals");
      expect(shown.out).not.toContain("`ingest` with");
    }

    const given = run(["ingest", "--originals", book.base, ...AUTHOR, "--project", clone]);
    expect([0, 1], given.out + given.err).toContain(given.code);
    const still = JSON.parse(run(["check", "--project", clone, "--format", "json"]).out) as CheckReport;
    expect(verdicts(still, "source.original")).toEqual(["unverifiable original_not_held"]);

    const textId = JSON.parse(book.read("sources/author1850/source.md").split("---\n")[1]!).id;
    const verified = run(["source", "verify", textId, "--original", original, ...AUTHOR, "--project", clone]);
    expect(verified.code, verified.out + verified.err).toBe(0);
    const after = JSON.parse(run(["check", "--project", clone, "--format", "json"]).out) as CheckReport;
    expect(verdicts(after, "source.original")).toEqual(["pass"]);
    expect(after.body.label).toBe("checked_clean");
    const afterText = run(["check", "--project", clone, "--only", "source.original"]);
    expect(afterText.code, afterText.err).toBe(0);
    expect(afterText.out).not.toContain("is not compared with its original");
  });

  test("a converted source restores exact marked bytes, labels all pages and seals a longer edited slice", () => {
    const book = new Book();
    const source = book.source("author1850");
    catalogFixture(book.project);
    book.file("reef.pdf", reefPdf());
    const first = book.run("ingest", "--plan", book.file("plan.json", JSON.stringify(plan(source))), ...AUTHOR);
    expect([0, 1], first.out + first.err).toContain(first.code);
    const path = "sources/author1850/text.md";
    const original = book.read(path);
    expect(book.files().filter((file) => file.startsWith("sources/author1850/"))).toEqual([
      "sources/author1850/source.md", path,
    ]);
    rmSync(join(book.project, path));
    const restored = book.run("ingest", "--reconvert", ...AUTHOR);
    expect([0, 1], restored.out + restored.err).toContain(restored.code);
    expect(book.read(path)).toBe(original);
    const manifest = JSON.parse(book.read("sources/author1850/source.md").split("---\n")[1]!);
    const map = book.file("map.json", JSON.stringify([{ first_index: 0, last_index: 4, style: "arabic", first_label: "21", evidence: "author_statement" }]));
    const labelled = book.json("source", "label", manifest.id, "--page-map", map, ...AUTHOR);
    expect(labelled.code, labelled.out + labelled.err).toBe(0);
    expect(labelled.json.changed).toBe(5);
    expect(book.read(path)).toContain("Nothing else is known.");
    expect(verdicts(book.check(), "source.pages")).toEqual(["pass"]);
    book.write(path, book.read(path).replace("the water deep", "the surrounding water was remarkably deep").replace(/\n/g, "\r\n"));
    const sealed = book.run("source", "seal", manifest.id, ...AUTHOR);
    expect(sealed.code, sealed.out + sealed.err).toBe(0);
    expect(verdicts(book.check(), "source.pages")).toEqual(["pass"]);
  });

  test("FEAT-002 PIP-03 one line per source and a summary; --full prints each step. A plan names a source by its key, and one it does not hold is refused", () => {
    const book = new Book();
    const source = book.source("author1850");
    book.file("reef.pdf", reefPdf());
    const byKey = { captures: [{ ...plan(source).captures[0], source: "author1850" }] };
    const first = book.run("ingest", "--plan", book.file("plan.json", JSON.stringify(byKey)), ...AUTHOR);
    expect(first.code).toBe(0);
    const before = first.out.slice(0, first.out.indexOf("== 4. Check"));
    expect(before.split("\n").filter((l) => l.startsWith("  author1850:"))).toEqual([
      "  author1850: 5 pages written to sources/author1850/ (text_layer, 4 labelled); converted again; 5 of 5 parts agree; nothing differs, so no comparison was recorded",
    ]);
    expect(before).toContain("== Summary\n  1 source file(s) converted again, 0 already had a current comparison.\n  0 lookup(s) made, 0 already saved.\n");
    expect(before).not.toContain("== 1. Capture");
    const again = book.run("ingest", "--full", ...AUTHOR);
    expect(again.out).toContain("== 1. Capture\n== 2. Reverify against originals\n  author1850: converted again; 5 of 5 parts agree; nothing differs, so no comparison was recorded\n  1 source file(s) converted again, 0 already had a current comparison.\n== 3. Catalogue lookups\n");
    expect(again.out).not.toContain("== Summary");

    const files = book.files();
    const wrong = book.run("ingest", "--plan", book.file("wrong.json", JSON.stringify({ captures: [{ ...byKey.captures[0], source: "author1805" }] })), ...AUTHOR);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain("Plan entry 1: No readable source record has the ID or citation key author1805.");
    expect(book.files()).toEqual(files);
  });

  test("check converts a held original again and compares it with the text; nothing is committed", () => {
    const book = new Book();
    const source = book.source("author1850");
    const pdf = reefPdf();
    book.file("reef.pdf", pdf);
    book.run("ingest", "--plan", book.file("plan.json", JSON.stringify(plan(source))), ...AUTHOR);
    const before = book.files().filter((f) => !f.startsWith(".stemma/"));
    const fresh = (report: ReturnType<Book["check"]>) => of(report, "source.original").flatMap((r) => evidence(r, "fresh_conversion"));
    const agreed = fresh(book.check())[0];
    expect(agreed).toContain("all 5 parts agree with a conversion of the original made on this computer");
    rmSync(join(book.project, ".stemma/reconverted.json"));
    expect(fresh(book.check())[0]).toBe(agreed);
    expect(book.files().filter((f) => !f.startsWith(".stemma/"))).toEqual(before);
    const page = before.find((f) => /^sources\/author1850\/pages\/.*\.md$/.test(f) && book.read(f).includes("islets"))!;
    const changed = book.read(page).replace("37 islets", "38 islets");
    const manifestPath = "sources/author1850/source.md";
    const was = createHash("sha256").update(book.read(page).replace(/\r\n/g, "\n")).digest("hex");
    const now = createHash("sha256").update(changed.replace(/\r\n/g, "\n")).digest("hex");
    book.write(page, changed);
    book.write(manifestPath, book.read(manifestPath).replace(was, now));
    const differs = book.check();
    expect(verdicts(differs, "source.original")).toEqual(["fail conversion_differs"]);
  });

  test("without --fetch nothing is fetched; originals can be given by directory and are matched by digest", () => {
    const book = new Book();
    const source = book.source("author1850");
    book.file("reef.pdf", reefPdf());
    book.run("ingest", "--plan", book.file("plan.json", JSON.stringify(plan(source))), ...AUTHOR);
    rmSync(join(book.project, ".stemma"), { recursive: true });
    renameSync(join(book.base, "reef.pdf"), join(book.base, "renamed.bin"));
    const without = book.run("ingest", ...AUTHOR);
    expect(without.out).toContain("No original was available for: author1850");
    const given = book.run("ingest", "--originals", book.base, ...AUTHOR);
    expect(given.out).toContain("converted again; 5 of 5 parts agree");
  });

  test("SEC-013 only https to public addresses is fetched", async () => {
    for (const address of ["http://example.org/a", "file:///etc/passwd", "https://127.0.0.1/a", "https://[::1]/a", "https://10.0.0.8/a", "https://192.168.1.1/", "https://169.254.169.254/latest", "https://user:pw@example.org/", "not an address"]) {
      await expect(fetchBytes(address, "stemma/test")).rejects.toThrow(FetchRefused);
    }
  });
});
