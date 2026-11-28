// The two test tiers (tests/tiers.ts): every test file is in exactly one, so a
// new file cannot be left out of both without a failure.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, temporary } from "./helpers.ts";
import { FAST, FULL_ONLY, leftOut, testFiles, tierProblems } from "./tiers.ts";

test("every test file is in exactly one tier", () => {
  expect(tierProblems(testFiles(ROOT))).toEqual([]);
});

test("a file in neither tier, in both, listed and missing, or outside tests/ is reported", () => {
  const files = ["tests/a.test.ts", "tests/b.test.ts", "tests/new.test.ts", "packages/x/src/x.spec.ts"];
  expect(tierProblems(files, ["tests/a.test.ts", "tests/gone.test.ts"], ["tests/a.test.ts", "tests/b.test.ts"])).toEqual([
    expect.stringContaining("tests/new.test.ts is in neither tier"),
    expect.stringContaining("packages/x/src/x.spec.ts is outside tests/"),
    expect.stringContaining("tests/a.test.ts is listed more than once"),
    expect.stringContaining("tests/gone.test.ts is listed in tests/tiers.ts and is not there"),
  ]);
});

test("a test file not yet committed is found", () => {
  const dir = temporary();
  expect(Bun.spawnSync(["git", "init", "-q"], { cwd: dir }).exitCode).toBe(0);
  for (const name of ["one.test.ts", "two_spec.mjs", "helper.ts"]) writeFileSync(join(dir, name), "");
  expect(testFiles(dir)).toEqual(["one.test.ts", "two_spec.mjs"]);
});

// The full tier is the whole directory, not a list, so that it cannot miss one.
test("the full tier runs everything under tests/, and `all` runs it with every other check", () => {
  const script = readFileSync(join(ROOT, "scripts/dev.sh"), "utf8");
  const full = script.slice(script.indexOf("\n  tests)"), script.indexOf("\n  all)"));
  expect(full).toContain("run test ./tests --preload");
  expect(full).toContain("tsc --project tsconfig.json");
  expect(script).toContain('checks="tests plugin-check docs-check report-check e2e"');
});

test("the quick check names every file it did not run, and the other checks", () => {
  const said = leftOut();
  expect(said).toContain(`It ran ${FAST.length} of ${readdirSync(join(ROOT, "tests"), { recursive: true }).filter((n) => String(n).endsWith(".test.ts")).length} test files`);
  for (const file of Object.keys(FULL_ONLY)) expect(said).toContain(`  ${file.slice("tests/".length)}: `);
  for (const other of ["plugin-check", "docs-check", "e2e", "./scripts/dev.sh all"]) expect(said).toContain(other);
});
