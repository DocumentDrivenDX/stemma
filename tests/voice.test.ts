// Voice and style profiles (FR-69, FR-70; CONTRACT-002 B7; SD-014). All
// projects, passages and preferences are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareRestyle, latestProfiles, parseShippedProfile, planRetire, planVoiceRecord, quotedIn, resolveVoice, runChecks, type ShippedProfile } from "@stemma/core";
import { loadCorpus } from "@stemma/records";
import { initProject, readProject, withWriteLock, writeProjectFile } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { SHIPPED_VOICES } from "../packages/cli/src/voices.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";

type Value = Record<string, any>;
const person = { kind: "person", name: "An Author" } as const;
const NOW = new Date("2026-01-05T09:00:00Z");

describe("the shipped profiles", () => {
  test("a neutral academic one, history, literary studies and technical writing, each usable as it is", () => {
    expect(latestProfiles(SHIPPED_VOICES).map((p) => p.id)).toEqual(["academic", "history", "literary-studies", "technical"]);
    for (const p of SHIPPED_VOICES) expect([p.id, p.title.length > 0, p.summary.length > 0, p.entries.length >= 5]).toEqual([p.id, true, true, true]);
  });

  test("every file under voices/ is built in, and a released version is never edited", () => {
    const folder = join(ROOT, "skills/stemma/voices");
    const files = (readdirSync(folder, { recursive: true }) as string[]).filter((f) => f.endsWith(".md")).map((f) => f.replaceAll("\\", "/")).sort();
    expect(files).toEqual(SHIPPED_VOICES.map((p) => `${p.id}/${p.version}.md`).sort());
    // A change to a profile is a new version: add its line, and leave these as they are.
    expect(Object.fromEntries(SHIPPED_VOICES.map((p) => [`${p.id}/${p.version}`, p.sha256]))).toEqual({
      "academic/1": "fdce5b89b3f7031c7f5da4c211fa72c97c4b1d15c8a160da4dc405495b124c31",
      "history/1": "5e8a4856979b1b2dc4f5b47e1027c112ba4d1fd223e721c08a0dbd07572b7004",
      "literary-studies/1": "6257de209d50e3ee7ec33a28fe307615c1f4077c17fb3954a50cd6ab487309ae",
      "technical/1": "d03330c4cb1cff8fc3d2e6b672408b29cfe46f645e51ed2555d79c5b987c6bba",
    });
  });

  test("a profile holds no citation style setting", () => {
    for (const p of SHIPPED_VOICES) expect(Object.keys(p).sort()).toEqual(["entries", "id", "sha256", "summary", "title", "version"]);
  });
});

const invented = (version: number, entries: [string, string][]): ShippedProfile =>
  parseShippedProfile("plain", version, `# Plain\n\nInvented.\n\n${entries.map(([lid, text]) => `## ${lid}\n\n${text}\n`).join("\n")}`);
const first = invented(1, [["person", "Use the first person."], ["length", "Keep sentences short."]]);

let counter = 0;
const project = () => {
  const root = temporary();
  initProject(root);
  return root;
};
const corpusOf = (root: string) => loadCorpus(readProject(root));
const write = (root: string, files: { path: string; text: string }[]) => withWriteLock(root, () => { for (const f of files) writeProjectFile(root, f.path, f.text); });
const change = (root: string, input: Value, shipped: ShippedProfile[] = [first], actor: { kind: "person" | "model"; name: string } = person) => {
  const plan = planVoiceRecord({ corpus: corpusOf(root), shipped, input: JSON.stringify(input), actor, now: NOW, token: () => `voicetest${String(counter++).padStart(4, "0")}` });
  write(root, plan.files);
  return plan;
};
const retire = (root: string, id: string) => write(root, planRetire(corpusOf(root), { ids: [id], reason: "not wanted", actor: person, now: NOW }));
const effective = (root: string, shipped: ShippedProfile[] = [first]) => resolveVoice(corpusOf(root), shipped);
const guidance = (root: string, shipped?: ShippedProfile[]) => effective(root, shipped).entries.map((e) => [e.lid, e.text]);

describe("a project's profile", () => {
  test("with none chosen, none is in effect", () => {
    expect(effective(project())).toEqual({ entries: [], left_out: [], notices: [], records: [] });
  });

  test("an extension applies at once, unreviewed, and retiring a change takes out that change alone", () => {
    const root = project();
    const chosen = change(root, { base: "plain" });
    const one = change(root, { entries: [{ lid: "semicolons", text: "Use no semicolons." }] });
    const two = change(root, { entries: [{ lid: "person", overrides: "person", text: "Do not use the first person." }] });
    expect(guidance(root)).toEqual([["person", "Do not use the first person."], ["length", "Keep sentences short."], ["semicolons", "Use no semicolons."]]);
    expect(two.changes).toEqual([{ entry: "person", action: "replaced", replaces: "person", was: "Use the first person.", text: "Do not use the first person." }]);
    expect(effective(root).records.map((r) => [r.record, r.mark])).toEqual([chosen.record!, one.record!, two.record!].map((id) => [id, "unreviewed"]));

    retire(root, one.record!);
    expect(guidance(root)).toEqual([["person", "Do not use the first person."], ["length", "Keep sentences short."]]);
    retire(root, two.record!);
    expect(guidance(root)).toEqual([["person", "Use the first person."], ["length", "Keep sentences short."]]);
    expect(effective(root).notices.join(" ")).toContain("retired or not applied");
  });

  test("retiring the choice of another profile brings back the one before, with its changes", () => {
    const root = project();
    const other = { ...invented(1, [["tense", "Use the past tense."]]), id: "other" };
    const both = [first, other];
    change(root, { base: "plain", entries: [{ lid: "semicolons", text: "Use no semicolons." }] }, both);
    const switched = change(root, { base: "other" }, both);
    expect([switched.was_base, guidance(root, both)]).toEqual(["plain", [["tense", "Use the past tense."]]]);
    retire(root, switched.record!);
    expect(effective(root, both).profile!.base).toBe("plain");
    expect(guidance(root, both).map((e) => e[0])).toEqual(["person", "length", "semicolons"]);
  });

  test("when the shipped profile changes, the author is told, no file of theirs changes, and an entry that no longer applies is left out", () => {
    const root = project();
    change(root, { base: "plain", entries: [{ lid: "shorter", overrides: "length", text: "Keep sentences very short." }] });
    const files = () => (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(json|md)$/.test(f)).sort().map((f) => [f, readFileSync(join(root, f), "utf8")]);
    const before = files();
    const updated = [first, invented(2, [["person", "Use the first person."], ["verbs", "Prefer plain verbs."]])];
    const now = effective(root, updated);
    expect(now.entries.map((e) => e.lid)).toEqual(["person", "verbs"]);
    expect(now.notices.join(" ")).toContain("has changed since the project's profile was recorded (against version 1)");
    expect(now.left_out.map((l) => l.entry)).toEqual(["shorter"]);
    expect(files()).toEqual(before);
    // Recording the choice again says the author has the new text.
    change(root, { base: "plain" }, updated);
    expect(effective(root, updated).notices).toEqual([]);
    expect(change(root, { base: "plain" }, updated).files).toEqual([]);
  });

  test("examples are saved with the change, their quoted words are named, and citation style and checks are untouched", () => {
    const root = project();
    writeFileSync(join(root, "stemma.json"), readFileSync(join(root, "stemma.json"), "utf8").replace('"format": 0', '"citation_style": {\n    "id": "chicago-notes-bibliography",\n    "locale": "en-US",\n    "sha256": "' + "0".repeat(64) + '"\n  },\n  "format": 0'));
    const style = corpusOf(root).settings.data!.citation_style;
    const example = 'The ledger says little. The clerk wrote "nothing received" beside the entry.\n\n> A quoted line.';
    const plan = change(root, { base: "plain", entries: [{ lid: "plain-verbs", text: "Prefer plain verbs." }], examples: [example], provided_by: "An Author" }, [first], { kind: "model", name: "A Model" });
    const corpus = corpusOf(root);
    const saved = plan.examples.map((id) => corpus.byId.get(id)!.data!);
    expect(saved.map((e) => [e.text, e.profile, (e.provided as Value).by])).toEqual([[example, plan.record, person]]);
    expect(corpus.byId.get(plan.record!)!.data).toMatchObject({ model: "A Model", review: { state: "unreviewed" } });
    expect(plan.quoted_in_examples.map((q) => q.words)).toEqual(["A quoted line.", "nothing received"]);
    expect(corpus.settings.data!.citation_style).toEqual(style!);
    const { body } = runChecks(corpus, {});
    expect(body.results.filter((r) => r.open)).toEqual([]);
    expect(body.not_run).toEqual([]);
  });

  test("a request that cannot be applied is refused whole", () => {
    const root = project();
    for (const input of [
      {}, { base: "nobody" }, { base: "plain", examples: ["An example with no change."] },
      { base: "plain", entries: [{ lid: "length", text: "Again." }] }, { base: "plain", entries: [{ lid: "x", overrides: "nothing", text: "x" }] },
      { base: "plain", entries: [{ lid: "Not An Id", text: "x" }] }, { base: "plain", citation_style: "x" },
    ]) {
      expect(() => change(root, input)).toThrow();
    }
    expect(effective(root).records).toEqual([]);
  });

  test("quoted words are found between double quotation marks and in block quotes only", () => {
    expect(quotedIn("He called it “a fair price” and 'dear'.")).toEqual(["a fair price"]);
  });
});

describe("comparing a restyle", () => {
  const before = 'The clerk was careful. [The charter may indicate trade]{.claim ids="clm-aaaaaaaaaaaa"} [@adair page="4"]. He wrote "nothing received by me" that year [@brel page="9"].\n';

  test("a rewording outside the claim, quotations and citations differs in nothing", () => {
    const made = compareRestyle(before, before.replace("The clerk was careful.", "Careful, the clerk was."));
    expect([made.differs, made.claims, made.compared]).toEqual([false, [], { quotations: [1, 1], citations: [2, 2], claim_anchors: [1, 1] }]);
  });

  test("an altered quotation, an altered locator and a strengthened claim sentence are each listed", () => {
    const after = before.replace("nothing received by me", "nothing was received by me").replace('page="9"', 'page="10"').replace("may indicate", "shows");
    const made = compareRestyle(before, after);
    expect(made.differs).toBe(true);
    expect(made.quotations.removed[0]).toContain("nothing received by me");
    expect(made.quotations.added[0]).toContain("nothing was received by me");
    expect([made.citations.removed.length, made.citations.added.length]).toEqual([1, 1]);
    expect(made.claims.map((c) => [c.claims, c.change, c.before, c.after])).toEqual([[["clm-aaaaaaaaaaaa"], "changed", ["The charter may indicate trade ."], ["The charter shows trade ."]]]);
    expect(compareRestyle(before, before.replace(/\[The charter may indicate trade\]\{[^}]*\}/, "The charter may indicate trade")).claims.map((c) => c.change)).toEqual(["gone"]);
  });

  test("a quotation mark with no partner is reported as not compared, and text that cannot be read compares nothing", () => {
    expect(compareRestyle('A mark " here.\n', 'A mark " here.\n')).toMatchObject({ differs: true, unpaired_quote_marks: [1, 1] });
    expect(() => compareRestyle("Fine.\n", "![](x.png)\n")).toThrow("nothing was compared");
  });
});

describe("the command line", () => {
  let cli = "";
  beforeAll(async () => {
    cli = await builtCli();
  });
  const run = (root: string, args: string[], input?: unknown) => {
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, ...(input === undefined ? [] : ["--input", "-"]), "--project", root], {
      ...(input === undefined ? {} : { stdin: new TextEncoder().encode(JSON.stringify(input)) }),
    });
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };

  test("show, record, retire and compare", () => {
    const root = project();
    const empty = run(root, ["voice", "show"]);
    expect([empty.code, empty.out]).toEqual([0, expect.stringContaining("No voice profile is in use")]);
    expect(empty.out).toContain("literary-studies (version 1)");
    expect(run(root, ["voice", "show", "technical"]).out).toContain("answer-first:");

    const made = run(root, ["voice", "record", "--actor", "model:A Model", "--format", "json"], { base: "history", entries: [{ lid: "semicolons", text: "Use no semicolons." }], examples: ["A short passage of the author's."] });
    expect([made.code, made.err]).toEqual([0, ""]);
    const { record } = JSON.parse(made.out) as { record: string };
    expect(run(root, ["voice", "show"]).out).toContain(`semicolons [the project's, ${record}]: Use no semicolons.`);
    expect(run(root, ["retire", record, "--reason", "no", "--actor", "person:A"]).code).toBe(0);
    expect(run(root, ["voice", "show"]).out).toContain("No voice profile is in use");
    expect([0, 1]).toContain(run(root, ["check"]).code);

    writeFileSync(join(root, ".stemma-before.md"), 'It says "just so".\n');
    writeFileSync(join(root, ".stemma-after.md"), 'It says "exactly so".\n');
    const differs = run(root, ["voice", "compare", ".stemma-before.md", ".stemma-after.md"]);
    expect([differs.code, differs.out]).toEqual([1, expect.stringContaining("QUOTATIONS DIFFER")]);
    expect(run(root, ["voice", "compare", ".stemma-before.md", ".stemma-before.md"]).code).toBe(0);
  });
});
