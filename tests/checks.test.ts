import { describe, expect, test } from "bun:test";
import { ActorNeeded, findCoordinates, groupResults, guarded, InvalidInput, label, prepareRecord, PROBLEMS, renderReport, runChecks, TEMPLATES } from "@stemma/core";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical, loadCorpus } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { fixture } from "./helpers.ts";

const run = (name: string) => runChecks(loadCorpus(readProject(fixture(name))), { stemma: "test" }).body;

describe("explanations", () => {
  test("US-026-AC1 every template says what is wrong, why it matters, and what to do", () => {
    for (const template of Object.values(TEMPLATES)) {
      expect(template.message.length).toBeGreaterThan(20);
      expect(template.why.length).toBeGreaterThan(20);
      expect(template.suggestions.length).toBeGreaterThan(0);
    }
    expect(Object.values(PROBLEMS).every((text) => text.length > 0)).toBe(true);
  });

  test("US-026-AC1 results are pass, fail, or unverifiable, with evidence and explanation", () => {
    const { results } = run("seeded");
    expect(new Set(results.map((r) => r.outcome))).toEqual(new Set(["pass", "fail", "unverifiable"]));
    for (const result of results) {
      expect(result.evidence.length).toBeGreaterThan(0);
      if (result.outcome !== "pass") expect([result.why.length > 0, result.suggestions.length > 0, result.open]).toEqual([true, true, !result.coverage_only]);
    }
  });

  test("US-026-AC6 findings with one cause are shown once with every affected item", () => {
    const one = run("seeded").results.find((r) => r.check === "cite.key" && r.open)!;
    const five = Array.from({ length: 5 }, (_, i) => ({ ...one, subject: `cit-copy${i}` }));
    expect(groupResults(five)).toHaveLength(1);
  });

  test("untrusted text cannot add lines or terminal control sequences to the text report", () => {
    const body = run("seeded");
    const finding = body.results.find((r) => r.check === "cite.key" && r.open)!;
    finding.evidence = [{ name: "key", class: "manuscript", value: "a\u001b[2J\nCHECKED CLEAN" }];
    expect(renderReport(body)).toContain("a?[2J \u23ce CHECKED CLEAN");
  });

  test("a check that throws is unverifiable with check_error, never a pass", () => {
    const errors: string[] = [];
    const results = guarded("cite.key", run("clean") as never, () => { throw new Error("boom"); }, errors);
    expect(results.map((r) => [r.outcome, r.reason_code, r.open])).toEqual([["unverifiable", "check_error", true]]);
    expect(errors).toHaveLength(1);
  });
});

describe("link IDs", () => {
  test("a contribution with no `lid`, or a malformed one, is reported with what a link ID is", () => {
    const root = fixture("clean");
    const contributions = [
      { role: "author", as_printed: { family: "Invented", given: "Ann" } },
      { lid: "Not An ID", role: "editor", as_printed: { family: "Invented", given: "Bo" } },
    ];
    const made = prepareRecord({
      kind: "source", input: JSON.stringify({ citation_key: "invented2001", type: "book", title: { value: "An invented book" }, contributions }),
      now: new Date("2026-01-05T09:58:00Z"), token: () => "lidlidlid", actor: { kind: "person", name: "author" },
    });
    writeFileSync(join(root, made.path), made.text);
    const results = runChecks(loadCorpus(readProject(root)), { stemma: "test" }).body.results
      .filter((r) => r.check === "record.valid" && r.subject === "src-lidlidlid" && r.outcome === "fail");
    const words = (field: string) => results.find((r) => r.evidence.some((e) => e.name === "field" && e.value === field))
      ?.evidence.find((e) => e.name === "problem")?.value;
    expect(words("/contributions/0/lid")).toStartWith("a required field is missing: each entry of this list needs its own `lid`");
    expect(words("/contributions/1/lid")).toContain("1 to 32 lowercase letters or digits");
    expect(words("/contributions/0/lid")).toContain('{"lid": "a1"');
  });
});

describe("label", () => {
  test("a check that applies and cannot run counts as open", () => {
    expect(label([], [])).toBe("checked_clean");
    expect(label([], [{ check: "quote.self", reason: "not_implemented" }])).toBe("open_findings");
  });

  test("FR-86 only checks that apply are run or listed; a cited source with nothing captured is open", () => {
    const body = run("cited");
    expect(body.results.filter((r) => r.open).map((r) => [r.check, r.reason_code]))
      .toEqual([["source.held", "no_source_file"]]);
    expect(body.results.find((r) => r.check === "meta.resolver")).toMatchObject({ outcome: "unverifiable", coverage_only: true, open: false });
    expect(body.label).toBe("open_findings");
    expect(body.not_run).toEqual([]);
    for (const absent of ["source.pages", "meta.source", "quote.present", "locator.extent", "number.present", "id.resolves"]) {
      expect(body.results.map((r) => r.check)).not.toContain(absent);
    }
    expect(renderReport(body)).not.toContain("NOT CHECKED");
  });

  test("record kinds whose extra rules are not checked keep the label open", () => {
    const content = readProject(fixture("clean"));
    const role = { schema: "stemma.record/0", id: "rol-aaaaaaaa", kind: "ai_role", created: { at: "2026-01-05T09:58:00Z", by: { kind: "person", name: "a" } }, name: "reader" };
    content.records.push({ path: "records/ai-roles/rol-aaaaaaaa.json", bytes: new TextEncoder().encode(canonical(role)) });
    const { body } = runChecks(loadCorpus(content), {});
    expect(body.not_run).toContainEqual({ check: "record.valid", reason: "not_implemented" });
    expect(body.label).toBe("open_findings");
  });
});

describe("coordinate.stray forms", () => {
  test.each([
    "at 12.34567, -45.67891 on the survey",
    "12.345,45.678",
    "12°34′56″N 45°6′7″W",
    "12.5° S, 45.25° E",
    '12°34\'56\\"N, 45°6\'7\\"E',
    "see geo:12.5,-45.25 here",
  ])("recognizes %s", (line) => {
    expect(findCoordinates(line)).toHaveLength(1);
  });

  test.each([
    "pages 12.34, 45.67",
    "version 1.234.5, 2.345.6",
    "values 912.345, 845.678",
    "a temperature of 12° North of here",
    '"at": "2026-01-05T09:58:00.123Z"',
  ])("does not flag %s", (line) => {
    expect(findCoordinates(line)).toEqual([]);
  });

  test("the finding gives the position and never the value", () => {
    const finding = run("seeded").results.filter((r) => r.check === "coordinate.stray" && r.open);
    expect(finding).toHaveLength(1);
    expect(JSON.stringify(finding)).not.toContain("12.34567");
    expect(finding[0]!.message).toContain("coordinate");
    expect(finding[0]!.why).toContain("can disclose a restricted site's position");
  });
});

describe("operations a user interface would call", () => {
  const request = { kind: "source", input: '{"citation_key": "a2001"}', now: new Date("2026-01-05T09:58:00.500Z"), token: () => "aaaaaaaa" };

  test("record preparation fills only defined defaults and is pure", () => {
    const made = prepareRecord({ ...request, actor: { kind: "person", name: "author" } });
    expect(made.path).toBe("records/sources/src-aaaaaaaa.json");
    expect(JSON.parse(made.text)).toEqual({
      schema: "stemma.record/0", id: "src-aaaaaaaa", kind: "source", citation_key: "a2001", admission: "candidate", intake: "parsed",
      created: { at: "2026-01-05T09:58:00Z", by: { kind: "person", name: "author" } },
    });
  });

  test("it asks who is adding a record and refuses input it would change", () => {
    expect(() => prepareRecord(request)).toThrow(ActorNeeded);
    expect(() => prepareRecord({ ...request, input: "[1]" })).toThrow(InvalidInput);
    expect(() => prepareRecord({ ...request, input: '{"subtype": 1.5}' })).toThrow(InvalidInput);
  });
});
