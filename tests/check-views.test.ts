// The text forms of a check report: in full, by check, and one check alone.
import { describe, expect, test } from "bun:test";
import { renderReport, type Result, runChecks } from "@stemma/core";
import { loadCorpus } from "@stemma/records";
import { citation, content, project, standard } from "./source-view-fixture.ts";

/** Many citations of works the project does not hold, so that each work is a cause of its own. */
function body() {
  const { one } = standard();
  const records = Array.from({ length: 40 }, (_, n) => citation(`cit-unknownwork${String(n).padStart(3, "0")}`, one, { key: `invented-${n}` }));
  return runChecks(loadCorpus(content(project({ records: [one, ...records] }))), {}).body;
}

describe("a long report", () => {
  test("the summary counts each check once, with an example's words, and is far shorter", () => {
    const made = body();
    const full = renderReport(made);
    const short = renderReport(made, { summary: true });
    expect(short).toContain("[cite.key] 40 open");
    expect(short).toContain("Why it matters:");
    expect(short).toContain("and 35 more");
    expect(short).toContain("check --full");
    expect(short.split("\n").length * 4).toBeLessThan(full.split("\n").length);
    expect(short.split("\n")[0]).toBe(full.split("\n")[0]!);
  });

  test("the summary keeps apart advice that differs, as the full report does", () => {
    const made = body();
    const uncited = (subject: string, advice: string): Result => ({
      ...made.results.find((r) => r.open)!, check: "bib.uncited", reason_code: "not_cited", subject, suggestions: [advice], evidence: [],
    });
    const short = renderReport({ ...made, results: [uncited("src-plain", "Cite it or remove it."), uncited("src-left", "Do not remove these yet.")] }, { summary: true });
    expect(short).toContain("Cite it or remove it.");
    expect(short).toContain("Do not remove these yet.");
  });

  test("one check alone shows each of its findings", () => {
    const shown = renderReport(body(), { only: "cite.key" });
    expect(shown).toContain("invented-39");
    expect(shown.match(/^\d+\. .*\[(?!cite\.key)/m)).toBeNull();
  });

  test("a name no check has is said to be unknown, not clear", () => {
    const shown = renderReport(body(), { only: "cite.keys" });
    expect(shown).toContain("NO CHECK NAMED cite.keys");
    expect(shown).not.toContain("Nothing is open under this check");
  });
});
