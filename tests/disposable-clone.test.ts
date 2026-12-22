// Stemma run in a disposable clone (PRD FR-112; CONTRACT-002 A, "A disposable
// clone"): a repository cloned at a base commit, the files under review
// committed locally and never pushed. Each way of making the copy is compared
// with the repository it came from, check by check. Every source is invented.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uncommittedResults } from "@stemma/core";
import { treeState } from "@stemma/workspace";
import { copyTree, temporary } from "./helpers.ts";
import { AUTHOR, Book, bundleCli, run } from "./sources-book.ts";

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

/** Each check's outcomes, as `check outcome reason` with a count. */
function outcomes(project: string): Record<string, number> {
  const done = run(["check", "--project", project, "--format", "json"]);
  expect([0, 1]).toContain(done.code);
  const counted: Record<string, number> = {};
  for (const r of JSON.parse(done.out).body.results as { check: string; outcome: string; reason_code?: string }[]) {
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
  const made = run(["passage", "capture", "--address", address, "--actor", "model:test", "--project", project]);
  expect(made.code, made.err).toBe(0);
}

/**
 * A repository holding one project in the catalog format: a web page converted, the project converted on the next write,
 * a passage captured, and a second source added. Returns the repository and its commits, oldest first.
 */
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
  book.add("source", { citation_key: "lagoon2026", type: "webpage" });
  const head = commit(root, "a second source");
  return { book, root, commits: [first, base, head] };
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
    expect(outcomes(at)).toEqual(outcomes(root));

    capture(at, "warm water");
    const local = commit(at, "the proposal");
    git(root, "checkout", "-q", "main");
    const state = treeState(at);
    expect(state).toEqual({ available: true, commit: local, changed: [] });
    expect(uncommittedResults(state)[0]!.outcome).toBe("pass");
    const counted = outcomes(at);
    expect(counted["catalog.incomplete pass"]).toBe(1);
    expect(Object.keys(counted).filter((k) => / fail/.test(k))).toEqual([]);
  }, LONG);

  test("files under review written into the clone and not committed fail catalog.incomplete and build.uncommitted", () => {
    const { root, commits } = repository();
    const proposer = clone(root);
    git(proposer, "checkout", "-q", "--detach", commits[1]!);
    capture(proposer, "warm water");
    const added = readdirSync(join(proposer, "catalog")).filter((f) => git(proposer, "status", "--porcelain", "--", `catalog/${f}`) !== "");
    expect(added).toHaveLength(1);

    const fresh = clone(root);
    git(fresh, "checkout", "-q", "--detach", commits[1]!);
    copyTree(join(proposer, "catalog", added[0]!), join(fresh, "catalog", added[0]!));
    expect(outcomes(fresh)["catalog.incomplete fail missing_or_invalid"]).toBe(1);
    const state = treeState(fresh);
    expect(state.changed).toEqual([`catalog/${added[0]}`]);
    expect(uncommittedResults(state)[0]!.reason_code).toBe("uncommitted_changes");

    // Committed, the same file passes.
    commit(fresh, "the proposal");
    expect(outcomes(fresh)["catalog.incomplete pass"]).toBe(1);
  }, LONG);

  test("a shallow clone and a copy with no git say the catalog history is unverifiable, and check the rest as the repository does", () => {
    const { root } = repository();
    const full = outcomes(root);
    const unverifiable = { "catalog.incomplete unverifiable history_unavailable": 1, "catalog.revert_resurrected unverifiable history_unavailable": 1 };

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
    expect(outcomes(root)["catalog.incomplete fail missing_or_invalid"]).toBe(1);
    expect(outcomes(clone(root))["catalog.incomplete fail missing_or_invalid"]).toBe(1);

    const copy = snapshot(root);
    expect(outcomes(copy)["catalog.incomplete pass"]).toBe(1);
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

  test("a write in a clean clone of a project in the older format converts the whole project", () => {
    const book = new Book();
    const root = book.project;
    git(root, "init", "-q", "-b", "main");
    const source = book.add("source", { citation_key: "reef2026", type: "webpage" });
    book.convert(book.file("reef.html", PAGE), source, "--origin", "https://example.org/reef");
    commit(root, "a web page in the older format");
    const at = clone(root);
    expect(JSON.parse(book.read("stemma.json")).format).toBe(0);
    const found = run(["passage", "find", "--source", "reef2026", "grows slowly", "--project", at, "--format", "json"]);
    const made = run(["passage", "capture", "--address", JSON.parse(found.out).found[0].address, ...AUTHOR, "--project", at]);
    expect(made.code).toBe(0);
    expect(made.err).toContain("Converted this project to Stemma's new storage format");
    expect(git(at, "status", "--porcelain", "--", "stemma.json")).not.toBe("");
  }, LONG);
});
