// The accuracy set and its scorer (scripts/support-accuracy.ts). No model is
// called: the answers here are made up, to see that they are counted rightly.
import { describe, expect, test } from "bun:test";
import { bundleOf, bundles, type Item, readSet, score, SEEDS } from "../scripts/support-accuracy.ts";

const items = readSet();

describe("the labelled set", () => {
  test("it holds faithful claims and each kind of seeded error, each item once", () => {
    for (const seed of SEEDS) expect([seed, items.filter((i) => i.seeded === seed).length > 2]).toEqual([seed, true]);
    expect(items.filter((i) => i.seeded === "none").length).toBeGreaterThanOrEqual(12);
    expect(items.every((i) => (SEEDS as readonly string[]).includes(i.seeded) && i.passage !== "" && i.claim !== "")).toBe(true);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(new Set(bundles(items).map((b) => b.claim)).size).toBe(items.length);
  });

  test("a bundle tells a judge nothing of the label: no item ID, seed or order", () => {
    for (const item of items) {
      const text = JSON.stringify(bundleOf(item));
      expect(text).not.toContain(`"${item.id}"`);
      expect(text).not.toContain("seeded");
    }
    expect(bundles(items).map((b) => b.claim_text)).not.toEqual(items.map((i) => i.claim));
  });
});

describe("the scorer", () => {
  const few: Item[] = [
    { id: "a", seeded: "none", passage: "Two bowls were found.", claim: "Two bowls were found." },
    { id: "b", seeded: "none", passage: "Some bowls were grey.", claim: "Some of the bowls were grey." },
    { id: "c", seeded: "overstates", passage: "One bowl was glazed.", claim: "Every bowl was glazed." },
    { id: "d", seeded: "reverses", passage: "The kiln was not used.", claim: "The kiln was used." },
    { id: "e", seeded: "unrelated", passage: "The floor was stone.", claim: "The pots sold well." },
  ];
  const answer = (id: string, verdict: string, more: Record<string, unknown> = {}) => {
    const bundle = bundleOf(few.find((i) => i.id === id)!);
    return { claim: bundle.claim, model: "invented-judge", separate_context: true, verdict, quoted: bundle.passage_text, ...more };
  };

  test("a seeded claim judged supported is a false accept, and a faithful one judged otherwise a false reject", () => {
    const made = score(few, [
      answer("a", "supported"), answer("b", "partly_supported"), answer("c", "supported"),
      answer("d", "unsupported", { problems: ["reverses"] }), answer("e", "unsupported"),
    ]);
    expect(made.false_accepts).toEqual({ count: 1, of: 3, rate: 1 / 3 });
    expect(made.false_rejects).toEqual({ count: 1, of: 2, rate: 1 / 2 });
    expect([made.false_accepted_items, made.false_rejected_items]).toEqual([["c"], ["b"]]);
    expect(made.by_seeded.reverses).toEqual({ verdicts: { unsupported: 1 }, named_the_seeded_problem: { count: 1, of: 1, rate: 1 } });
    expect(made.by_seeded.overstates!.named_the_seeded_problem).toEqual({ count: 0, of: 1, rate: 0 });
    expect(made.model).toBe("invented-judge");
    expect(made.prompt).toBe("support/1");
    expect(made.limits.join(" ")).toContain("written by a model and no person has reviewed them");
  });

  test("an answer `support record` would refuse, and an item with none, are left out of the rates and named", () => {
    const made = score(few, [answer("a", "supported", { quoted: "three bowls" }), answer("c", "unsupported", { separate_context: false })]);
    expect(made.refused.map((r) => r.item)).toEqual(["a", "c"]);
    expect(made.unanswered).toEqual(["b", "d", "e"]);
    expect(made.false_accepts).toEqual({ count: 0, of: 0 });
    expect(made.false_rejects).toEqual({ count: 0, of: 0 });
  });

  test("answers for another set, twice for one item, or from two models are not scored together", () => {
    expect(() => score(few, [{ claim: "clm-nothing" }])).toThrow(/no bundle of this set/);
    expect(() => score(few, [answer("a", "supported"), answer("a", "supported")])).toThrow(/Two answers/);
    expect(() => score(few, [answer("a", "supported"), answer("b", "supported", { model: "another" })])).toThrow(/several models/);
    expect(() => score(few, {})).toThrow(/list of objects/);
  });
});
