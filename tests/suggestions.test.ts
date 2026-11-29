// `suggestion record` (FR-82; CONTRACT-002 B10) over an invented Word chapter
// taken over in this process: what is recorded, from which passages, what is
// refused, and that a suggestion stays a model's unreviewed proposal.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InvalidInput, planBundle, planEdit, planRetire, planSuggestions, type SuggestionPlan, unreviewedListing } from "@stemma/core";
import { randomToken, withWriteLock, writeProjectFile, writeStaged } from "@stemma/workspace";
import { SHIPPED_VOICES } from "../packages/cli/src/voices.ts";
import { corpusOf, docx, newProject, type Project, references, resultsOf, takeOver, text } from "./rounds-fixture.ts";

const MODEL = { kind: "model" as const, name: "invented-model" };
const AUTHOR = { kind: "person" as const, name: "An Author" };
const FIRST = "I call this the patient reef.";
const SECOND = "Each case is read against the next one (Ellery 1901).";
const AGAIN = "The patient reef waits.";

function taken(): { held: Project; chapter: string } {
  const held = newProject();
  takeOver(held, "chapter.docx", docx(text(`${FIRST} It grows upward.`) + text(SECOND) + text(AGAIN) + references("Ellery, A. 1901. An invented book.")));
  return { held, chapter: String(corpusOf(held).records.find((f) => f.data?.kind === "chapter")!.data!.id) };
}

function suggest(held: Project, input: unknown, actor: { kind: "person" | "model" | "software"; name: string } = MODEL): SuggestionPlan {
  return withWriteLock(held.root, () => {
    const plan = planSuggestions({ corpus: corpusOf(held), input: JSON.stringify(input), actor, now: new Date("2026-03-01T10:00:00Z"), token: randomToken });
    if (plan.files.length > 0) writeStaged(held.root, plan.files, new Map());
    return plan;
  });
}
const put = (held: Project, writes: { path: string; text: string }[]) =>
  withWriteLock(held.root, () => writes.forEach((w) => writeProjectFile(held.root, w.path, w.text)));
const recordAt = (held: Project, path: string) => JSON.parse(readFileSync(join(held.root, path), "utf8"));

const both = (chapter: string) => ({
  constructs: [{ label: "patient reef", definition: "An invented definition.", passages: [{ chapter, text: "call this the patient reef" }] }],
  method: { statement: "Reading each case against the next.", passages: [{ chapter, text: "Each case is read against the next one" }] },
});

describe("suggestion record", () => {
  test("each suggestion is the model's, unreviewed and in effect, with the chapter's own sentences behind it", () => {
    const { held, chapter } = taken();
    const before = readFileSync(join(held.root, `manuscript/${chapter}.md`), "utf8");
    const plan = suggest(held, both(chapter));
    expect(plan.suggestions.map((s) => [s.kind, s.state])).toEqual([["construct", "recorded"], ["method", "recorded"]]);
    const [construct, method] = plan.files.map((f) => recordAt(held, f.path));
    const batch = corpusOf(held).records.find((f) => f.data?.kind === "import_batch")!.data!.id;
    // The whole sentence is copied from the chapter, not the words the input gave.
    expect(construct.origins).toEqual([{ import: batch, document_position: expect.stringContaining(`manuscript/${chapter}.md, line `), text: FIRST }]);
    expect(construct).toMatchObject({ created: { by: MODEL }, review: { state: "unreviewed" }, chapters: [chapter] });
    expect(method.origins[0].text).toContain("Each case is read against the next one");
    expect(method.review).toEqual({ state: "unreviewed" });
    // Nothing of the author's is changed: no chapter text, and no claim is linked to a suggestion.
    expect(readFileSync(join(held.root, `manuscript/${chapter}.md`), "utf8")).toBe(before);
    expect(corpusOf(held).records.some((f) => f.data?.kind === "claim" && (f.data.constructs !== undefined || f.data.methods !== undefined))).toBe(false);
    expect(resultsOf(corpusOf(held)).filter((r) => r.check === "record.valid" && r.open)).toEqual([]);

    // The register, drafting and a check have it, and each shows it as unreviewed.
    const listed = unreviewedListing(corpusOf(held)).items.find((i) => i.record === construct.id)!;
    expect(listed.origins).toEqual([expect.objectContaining({ type: "manuscript", text: FIRST })]);
    const bundle = planBundle({ corpus: corpusOf(held), shipped: SHIPPED_VOICES, chapter });
    expect([bundle.constructs[0]!.review, bundle.methods[0]!.review]).toEqual(["unreviewed", "unreviewed"]);
    const [complete] = resultsOf(corpusOf(held)).filter((r) => r.check === "construct.complete");
    expect(complete!.evidence.find((e) => e.name === "review_mark")!.value).toContain("unreviewed");
    // Whose it is, only the author says, so the suggestion is incomplete until they do.
    expect([complete!.outcome, complete!.evidence.find((e) => e.name === "missing")!.value]).toEqual(["fail", "ownership"]);
    expect(complete!.suggestions.join(" ")).toContain("only the author can say");
    // No originator was recorded, so no credit result rests on the suggestion.
    expect(resultsOf(corpusOf(held)).filter((r) => r.check === "construct.credit" && (r.outcome === "pass" || r.open))).toEqual([]);
  });

  test("a suggestion with no passage in the chapter is not recorded, and the others are", () => {
    const { held, chapter } = taken();
    const plan = suggest(held, {
      constructs: [
        { label: "invented tide", passages: [{ chapter, text: "words the chapter never says" }] },
        { label: "bare idea" },
        // Words that stand in two places name neither of them.
        { label: "reef", passages: [{ chapter, text: "patient reef" }, { chapter, text: "It grows upward." }] },
      ],
    });
    expect(plan.suggestions.map((s) => [s.state, s.why, s.passages.length, s.passages_not_found.length]))
      .toEqual([["not_recorded", "no_passage_found", 0, 1], ["not_recorded", "no_passage_found", 0, 0], ["recorded", undefined, 1, 1]]);
    expect(plan.suggestions[2]!.passages_not_found[0]!.why).toContain("2 places");
    expect(plan.files.length).toBe(1);
  });

  test("only a model suggests, and it records no originator, source or passage text of its own", () => {
    const { held, chapter } = taken();
    expect(() => suggest(held, both(chapter), AUTHOR)).toThrow("never recorded as a person's");
    for (const field of ["originators", "origin_source", "origins", "review"]) {
      expect(() => suggest(held, { constructs: [{ label: "x", [field]: [], passages: [{ chapter, text: FIRST }] }] })).toThrow("The input is");
    }
    // Whose a concept is, only the author says, so a suggestion is incomplete until they do.
    expect(() => suggest(held, { constructs: [{ label: "x", ownership: "author", passages: [{ chapter, text: FIRST }] }] })).toThrow("leave `ownership` out");
    // A model's own words save no path on anyone's computer.
    expect(() => suggest(held, { constructs: [{ label: "x", definition: "From /Users/someone/notes.txt.", passages: [{ chapter, text: FIRST }] }] })).toThrow("path on a computer");
    expect(() => suggest(held, { method: { statement: "m", applies_to: "file:///Users/someone/x", passages: [{ chapter, text: FIRST }] } })).toThrow(InvalidInput);
    expect(() => suggest(newProject(), both(chapter))).toThrow("No chapter in this project was taken over");
  });

  test("the author revises or retires a suggestion, and what is held or was dropped is not suggested over", () => {
    const { held, chapter } = taken();
    const [construct, method] = suggest(held, both(chapter)).suggestions.map((s) => s.record!);
    const again = suggest(held, { ...both(chapter), method: { statement: "Another invented method.", passages: [{ chapter, text: SECOND.slice(0, 20) }] } });
    expect(again.suggestions.map((s) => [s.why, s.held])).toEqual([["label_in_register", construct], ["method_recorded", method]]);
    expect(again.files).toEqual([]);
    expect(() => planEdit({ corpus: corpusOf(held), id: construct!, input: '{"set":{"origins":[]}}', actor: MODEL, now: new Date() })).toThrow("copied from a chapter");
    put(held, [planEdit({ corpus: corpusOf(held), id: construct!, input: '{"set":{"definition":"The author\'s own words."}}', actor: AUTHOR, now: new Date() }).record!]);
    expect(recordAt(held, `records/constructs/${construct}.json`).review.state).toBe("unreviewed");
    put(held, planRetire(corpusOf(held), { ids: [construct!, method!], reason: "not mine", actor: AUTHOR, now: new Date() }));
    expect(resultsOf(corpusOf(held)).filter((r) => r.check === "construct.complete")).toEqual([]);
    expect(suggest(held, both(chapter)).suggestions.map((s) => s.why)).toEqual(["label_retired", "method_retired"]);
  });
});
