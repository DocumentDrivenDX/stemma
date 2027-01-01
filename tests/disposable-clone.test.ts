import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uncommittedResults } from "@stemma/core";
import { treeState } from "@stemma/workspace";
import { copyTree, temporary } from "./helpers.ts";
import { AUTHOR, Book, bundleCli, reefPdf, run } from "./sources-book.ts";

bundleCli();

const LONG = 120_000;

function git(root: string, ...args: string[]): string {
  const done = Bun.spawnSync(["git", "-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
  expect(done.exitCode, done.stderr.toString()).toBe(0);
  return done.stdout.toString().trim();
}

function commit(root: string, message: string): string {
  git(root, "add", "-A", "--", ".");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

const PAGE = "<!doctype html><html><head><title>Reef</title></head><body><main><h1>Reef</h1><p>The reef grows slowly in warm water.</p></main></body></html>\n";

function results(project: string): { check: string; outcome: string; reason_code?: string }[] {
  const done = run(["check", "--project", project, "--format", "json"]);
  expect([0, 1]).toContain(done.code);
  return JSON.parse(done.out).body.results;
}

function outcomes(project: string): Record<string, number> {
  const counted: Record<string, number> = {};
  for (const r of results(project)) {
    const key = `${r.check} ${r.outcome}${r.reason_code ? ` ${r.reason_code}` : ""}`;
    counted[key] = (counted[key] ?? 0) + 1;
  }
  return counted;
}

const catalogOnly = (counted: Record<string, number>) => Object.fromEntries(Object.entries(counted).filter(([k]) => /^(catalog|record\.clash)/.test(k)));
const withoutCatalog = (counted: Record<string, number>) => Object.fromEntries(Object.entries(counted).filter(([k]) => !/^(catalog|record\.clash)/.test(k)));

function capture(project: string, words: string) {
  const found = run(["passage", "find", "--source", "reef2026", words, "--project", project, "--format", "json"]);
  expect(found.code).toBe(0);
  const address = JSON.parse(found.out).found[0].address as string;
  const made = run(["passage", "capture", "--address", address, "--actor", "model:test", "--project", project, "--format", "json"]);
  expect(made.code, made.err).toBe(0);
  return JSON.parse(made.out).passage as string;
}

function repository() {
  const book = new Book();
  const root = book.project;
  git(root, "init", "-q", "-b", "main");
  const source = book.add("source", { citation_key: "reef2026", type: "webpage" });
  book.convert(book.file("reef.html", PAGE), source, "--origin", "https://example.org/reef");
  const first = commit(root, "a web page");
  capture(root, "grows slowly");
  expect(existsSync(join(root, "catalog"))).toBe(true);
  const base = commit(root, "converted, and a passage");
  const second = book.add("source", { citation_key: "lagoon2026", type: "webpage" });
  const head = commit(root, "a second source");
  return { book, root, second, commits: [first, base, head] };
}

const clone = (from: string, ...args: string[]) => {
  const to = join(temporary(), "clone");
  const done = Bun.spawnSync(["git", "clone", "-q", ...args, `file://${from}`, to]);
  expect(done.exitCode, done.stderr.toString()).toBe(0);
  return to;
};

const snapshot = (from: string) => {
  const to = copyTree(from, join(temporary(), "snapshot"), [".git", ".stemma"]);
  git(to, "init", "-q", "-b", "work");
  commit(to, "snapshot");
  return to;
};

describe("a disposable clone (FR-112)", () => {
  test("a full clone, detached at a base commit, with a proposal committed locally, checks as the repository does", () => {
    const { root, commits } = repository();
    const at = clone(root);
    git(at, "checkout", "-q", "--detach", commits[1]!);
    git(at, "remote", "remove", "origin");
    git(root, "checkout", "-q", "--detach", commits[1]!);
    expect(results(at)).toEqual(results(root));

    capture(at, "warm water");
    const local = commit(at, "the proposal");
    const state = treeState(at);
    expect(state).toEqual({ available: true, commit: local, changed: [] });
    expect(uncommittedResults(state)[0]).toMatchObject({ outcome: "pass", evidence: [{ name: "commit", value: local }] });
    git(root, "fetch", "-q", at, "HEAD");
    git(root, "checkout", "-q", "--detach", local);
    expect(results(at)).toEqual(results(root));
  }, LONG);

  test("files under review written into the clone and not committed are not read and fail, while Stemma's own uncommitted saves are read and pass", () => {
    const { book, root, commits } = repository();
    const proposer = clone(root);
    git(proposer, "checkout", "-q", "--detach", commits[1]!);
    const passage = capture(proposer, "warm water");
    const cited = book.file("cited.json", JSON.stringify({ citation_key: "atoll2026", type: "webpage" }));
    expect(run(["record", "add", "source", "--input", cited, ...AUTHOR, "--project", proposer]).code).toBeLessThan(2);
    mkdirSync(join(proposer, "manuscript"));
    writeFileSync(join(proposer, "manuscript", "chp-000000000001.md"), "# Reef\n\nThe reef grows slowly [@atoll2026].\n");
    const shown = (project: string) => run(["record", "show", passage, "--project", project]).code;
    const cites = (project: string) => Object.keys(outcomes(project)).filter((k) => k.startsWith("cite.key"));
    expect(shown(proposer)).toBe(0);
    expect(catalogOnly(outcomes(proposer))).toEqual({ "catalog.incomplete pass": 1, "record.clash pass": 4 });
    const added = readdirSync(join(proposer, "catalog")).map((f) => `catalog/${f}`).filter((f) => git(proposer, "status", "--porcelain", "--", f) !== "");
    expect(added).toHaveLength(2);

    const fresh = clone(root);
    git(fresh, "checkout", "-q", "--detach", commits[1]!);
    const proposed = [...added.sort(), "manuscript/chp-000000000001.md"];
    for (const path of proposed) copyTree(join(proposer, path), join(fresh, path));
    expect(catalogOnly(outcomes(fresh))).toEqual({ "catalog.incomplete fail missing_or_invalid": 2 });
    expect(shown(fresh)).toBe(5);
    expect(cites(fresh)).toEqual(["cite.key fail key_unknown"]);
    const state = treeState(fresh);
    expect(state.changed).toEqual(proposed);
    expect(uncommittedResults(state)[0]!.reason_code).toBe("uncommitted_changes");
    commit(fresh, "the proposal");
    expect(catalogOnly(outcomes(fresh))).toEqual({ "catalog.incomplete pass": 1, "record.clash pass": 4 });
    expect(shown(fresh)).toBe(0);
    expect(cites(fresh)).toEqual(["cite.key pass"]);
  }, LONG);

  test("a source.original failure found through an original held in the repository is not reported in a full clone, which holds no original and says so as coverage", () => {
    const { book, root } = repository();
    const source = book.source("author1850");
    const plan = { captures: [{ source, file: book.file("reef.pdf", reefPdf()), url: "https://library.invalid/reef.pdf", retrieved_at: "2026-01-05T09:00:00Z" }] };
    expect(book.run("ingest", "--plan", book.file("plan.json", JSON.stringify(plan)), ...AUTHOR).code).toBeLessThan(2);
    const text = "sources/author1850/text.md";
    book.write(text, book.read(text).replace("37 islets", "38 islets"));
    const manifest = JSON.parse(book.read("sources/author1850/source.md").split("---\n")[1]!);
    expect(book.run("source", "seal", manifest.id, ...AUTHOR).code).toBe(0);
    commit(root, "the text edited");
    const original = (project: string) => Object.keys(outcomes(project)).filter((k) => k.startsWith("source.original"));
    expect(original(root)).toEqual(["source.original fail conversion_differs"]);
    const at = clone(root);
    const done = run(["check", "--project", at, "--format", "json"]);
    expect(done.code, done.err).toBe(0);
    const body = JSON.parse(done.out).body as {
      label: string;
      summary: { pass: number; open: number; unverifiable: number };
      results: { check: string; outcome: string; reason_code?: string; open: boolean; coverage_only?: boolean; evidence: { name: string; value: string }[]; suggestions: string[] }[];
    };
    expect(body.label).toBe("checked_clean");
    expect(body.summary.open).toBe(0);
    const shown = body.results.filter((r) => r.check === "source.original");
    expect(shown.map((r) => `${r.outcome}${r.reason_code ? ` ${r.reason_code}` : ""}`)).toEqual(["unverifiable original_not_held"]);
    expect(shown[0]!.open).toBe(false);
    expect(shown[0]!.coverage_only).toBe(true);
    expect(shown[0]!.evidence.some((e) => e.name === "coverage" && e.value.includes("not compared with its original"))).toBe(true);
    expect(shown[0]!.suggestions.join(" ")).toContain("ingest --fetch --actor <kind>:<name>");
    expect(shown[0]!.suggestions.join(" ")).toContain("source verify <text id> --original <file> --actor <kind>:<name>");
    expect(shown[0]!.suggestions.join(" ")).not.toContain("originals add");

    for (const view of [[], ["--only", "source.original"]]) {
      const text = run(["check", "--project", at, ...view]);
      expect(text.code, text.err).toBe(0);
      expect(text.out).toContain("1 source file is not compared with its original");
      expect(text.out).toContain("ingest --fetch --actor <kind>:<name>");
      expect(text.out).toContain("source verify <text id> --original <file> --actor <kind>:<name>");
      expect(text.out).not.toContain("originals add");
      expect(text.out).not.toContain("`ingest --originals");
    }
  }, LONG);

  test("a shallow clone and a copy with no git say the catalog history is unverifiable, still report a clash, and check the rest as the repository does", () => {
    const { book, root, second } = repository();
    git(root, "checkout", "-q", "-b", "other");
    for (const branch of ["other", "main"]) {
      git(root, "checkout", "-q", branch);
      const input = book.file("edit.json", JSON.stringify({ set: { title: { value: `The Lagoon, on ${branch}` } } }));
      expect(book.run("record", "edit", second, "--input", input, ...AUTHOR).code).toBe(0);
      commit(root, `an edit on ${branch}`);
    }
    git(root, "merge", "-q", "--no-edit", "other");
    const full = outcomes(root);
    expect(catalogOnly(full)).toEqual({ "catalog.incomplete pass": 1, "record.clash pass": 2, "record.clash fail multiple_heads": 1 });
    const unverifiable = { "record.clash fail multiple_heads": 1, "catalog.incomplete unverifiable history_unavailable": 1, "catalog.revert_resurrected unverifiable history_unavailable": 1 };

    const shallow = clone(root, "--depth", "1");
    expect(git(shallow, "rev-parse", "--is-shallow-repository")).toBe("true");
    expect(catalogOnly(outcomes(shallow))).toEqual(unverifiable);
    expect(withoutCatalog(outcomes(shallow))).toEqual(withoutCatalog(full));

    const bare = copyTree(root, join(temporary(), "copy"), [".git", ".stemma"]);
    expect(catalogOnly(outcomes(bare))).toEqual(unverifiable);
    expect(withoutCatalog(outcomes(bare))).toEqual(withoutCatalog(full));
    expect(uncommittedResults(treeState(bare))[0]!.reason_code).toBe("no_commit");
  }, LONG);

  test("a new one-commit repository of the files passes the catalog checks on its own history only, so a loss before it is not found", () => {
    const { root } = repository();
    const lost = readdirSync(join(root, "catalog")).find((f) => git(root, "log", "--format=%s", "--", `catalog/${f}`) === "a second source")!;
    git(root, "rm", "-q", "--", `catalog/${lost}`);
    commit(root, "a line lost");
    expect(catalogOnly(outcomes(root))).toEqual({ "catalog.incomplete fail missing_or_invalid": 1 });
    expect(catalogOnly(outcomes(clone(root)))).toEqual(catalogOnly(outcomes(root)));

    expect(catalogOnly(outcomes(snapshot(root)))).toEqual({ "catalog.incomplete pass": 1, "record.clash pass": 2 });
  }, LONG);

  test("a blobless clone finds a loss while its remote serves the earlier blobs, and says unverifiable once the remote is gone", () => {
    const { root } = repository();
    const lost = readdirSync(join(root, "catalog")).find((f) => git(root, "log", "--format=%s", "--", `catalog/${f}`) === "a second source")!;
    git(root, "rm", "-q", "--", `catalog/${lost}`);
    commit(root, "a line lost");
    const served = () => {
      const at = copyTree(join(root, ".git"), join(temporary(), "served.git"));
      git(at, "config", "core.bare", "true");
      git(at, "config", "uploadpack.allowFilter", "true");
      git(at, "config", "uploadpack.allowAnySHA1InWant", "true");
      return at;
    };
    const reachable = clone(served(), "--filter=blob:none");
    expect(git(reachable, "config", "remote.origin.promisor")).toBe("true");
    expect(outcomes(reachable)["catalog.incomplete fail missing_or_invalid"]).toBe(1);

    const cut = clone(served(), "--filter=blob:none");
    git(cut, "remote", "set-url", "origin", `file://${join(temporary(), "gone.git")}`);
    expect(catalogOnly(outcomes(cut))).toEqual({
      "catalog.incomplete unverifiable history_unavailable": 1, "catalog.revert_resurrected unverifiable history_unavailable": 1,
    });
  }, LONG);

  test("Stemma's own local files stay out of the files a clone hands back", () => {
    const { root, commits } = repository();
    const at = clone(root);
    git(at, "checkout", "-q", "--detach", commits[1]!);
    capture(at, "warm water");
    expect(existsSync(join(at, ".stemma", "pending-catalog.json"))).toBe(true);
    const changed = git(at, "status", "--porcelain", "--untracked-files=all").split("\n").map((l) => l.slice(3));
    expect(changed.filter((p) => p.startsWith(".stemma/"))).toEqual([]);
    expect(changed.length).toBeGreaterThan(0);
    writeFileSync(join(at, ".stemma", "scratch"), "local\n");
    expect(git(at, "status", "--porcelain", "--untracked-files=all", "--", ".stemma")).toBe("");
  }, LONG);
});
