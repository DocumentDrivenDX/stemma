// `record edit`, `source admit` and `reject`, `key rename`, and the CSL and
// decision record rules (FR-12, FR-17, FR-23; CONTRACT-001 C and G; CONTRACT-002
// B3). All records are invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { InvalidInput, isReviewed, planAdmission, planEdit, planEnrich, planKeyRename, PROBLEMS, prepareRecord, type Result, runChecks } from "@stemma/core";
import { exportGraph } from "@stemma/graph";
import { canonical, type Corpus, digest, loadCorpus, type ProjectContent, recordPath } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { importLibrary } from "../packages/intake/src/legacy-import.ts";
import { builtCli, ROOT, temporary } from "./helpers.ts";

type Value = Record<string, unknown>;
const AT = "2026-01-05T09:00:00Z";
const NOW = new Date("2026-02-01T10:00:00.250Z");
const person = { kind: "person", name: "An Author" } as const;
const model = { kind: "model", name: "a-model" } as const;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
let tokens = 0;
const token = () => `recordchange${String(++tokens).padStart(8, "0")}`;

const base = (id: string, kind: string): Value => ({ schema: "stemma.record/0", id, kind, created: { at: AT, by: model } });
const source = (id: string, key: string, more: Value = {}): Value =>
  ({ ...base(id, "source"), citation_key: key, type: "book", intake: "raw", admission: "candidate", title: { value: "An invented book" }, ...more });
/** CONTRACT-001 E: a mark on the record as it is now. */
const reviewed = (record: Value): Value => {
  const { review: _r, created: _c, ...content } = record;
  return { ...record, review: { state: "reviewed", content_sha256: digest(content), decided: { at: AT, by: person } } };
};
const claim = (id: string, more: Value = {}): Value => ({ ...base(id, "claim"), text: "A claim", role: "claim", confidence: "low", reason: "Because.", review: { state: "unreviewed" }, ...more });
const citation = (id: string, more: Value = {}): Value => ({ ...base(id, "citation"), key: "adair", intake: "parsed", sentence: { text: "A sentence.", sha256: new Bun.CryptoHasher("sha256").update("A sentence.").digest("hex") }, ...more });

const BOOK = "src-aaaaaaaa";
const project = (records: Value[], more: Partial<ProjectContent> = {}): ProjectContent => ({
  settings: { path: "stemma.json", bytes: bytes(canonical({ schema: "stemma.project/0", project_id: "recordchanges", format: 0 })) },
  records: records.map((r) => ({ path: recordPath(String(r.kind), String(r.id)), bytes: bytes(canonical(r)) })),
  sources: [], manuscript: [], research: [], ...more,
});
const load = (records: Value[], more: Partial<ProjectContent> = {}): Corpus => loadCorpus(project(records, more));
/** The records with these files written over or added. */
const after = (records: Value[], files: { path: string; text: string }[]): Corpus => {
  const content = project(records);
  for (const file of files) {
    content.records = [...content.records.filter((f) => f.path !== file.path), { path: file.path, bytes: bytes(file.text) }];
  }
  return loadCorpus(content);
};
const run = (corpus: Corpus) => runChecks(corpus, {}).body;
const found = (corpus: Corpus, check: string, subject?: string): Result[] =>
  run(corpus).results.filter((r) => r.check === check && (subject === undefined || r.subject === subject));
const value = (result: Result, name: string) => result.evidence.find((e) => e.name === name)?.value;

describe("record edit and review marks (FR-23)", () => {
  const records = [source(BOOK, "adair"), reviewed(claim("clm-reviewed0"))];
  const edit = (all: Value[], id: string, input: object, actor: { kind: "person" | "model" | "software"; name: string } = person) =>
    planEdit({ corpus: load(all), id, input: JSON.stringify(input), actor, now: NOW });

  test("a person's edit keeps a reviewed record reviewed, and says who changed it", () => {
    const made = edit(records, "clm-reviewed0", { set: { text: "A narrower claim" } });
    expect([made.review, made.fields]).toEqual(["kept", ["text"]]);
    const now = after(records, [made.record!]).byId.get("clm-reviewed0")!;
    expect(isReviewed(now)).toBe(true);
    expect(now.data).toMatchObject({ text: "A narrower claim", changed: { by: person, at: "2026-02-01T10:00:00Z" }, review: { decided: { by: person } } });
    expect(now.problems).toEqual([]);
  });

  test("an edit by a model or software ends the mark", () => {
    for (const kind of ["model", "software"] as const) {
      const made = edit(records, "clm-reviewed0", { set: { confidence: "high" } }, { kind, name: "x" });
      expect(made.review).toBe("ended");
      const now = after(records, [made.record!]).byId.get("clm-reviewed0")!;
      expect([isReviewed(now), (now.data!.review as Value).state]).toEqual([false, "unreviewed"]);
    }
  });

  test("a person's edit reviews nothing that was not reviewed, a mark gone stale included", () => {
    for (const record of [claim("clm-notmarked"), { ...reviewed(claim("clm-stalemark")), text: "Edited by hand" }]) {
      const made = edit([record], String(record.id), { set: { reason: "Another reason." } });
      expect(made.review).toBe("not_reviewed");
      expect(isReviewed(after([record], [made.record!]).byId.get(String(record.id))!)).toBe(false);
    }
  });

  test("an edit that changes nothing writes nothing, so it cannot end a mark", () => {
    const made = edit(records, "clm-reviewed0", { set: { text: "A claim" }, unset: ["origins"] }, model);
    expect([made.record, made.fields, made.review]).toEqual([undefined, [], "kept"]);
  });

  test("bookkeeping, another command's fields, computed kinds and null are refused", () => {
    const decision = { ...base("dec-aaaaaaaa", "decision"), source: BOOK, outcome: "admitted", decided: { at: AT, by: person } };
    const all = [...records, { ...decision }];
    for (const [id, input, said] of [
      ["clm-reviewed0", { set: { review: { state: "reviewed" } } }, "reviewed"],
      ["clm-reviewed0", { unset: ["retired"] }, "retire"],
      ["clm-reviewed0", { set: { created: {} } }, "who made"],
      [BOOK, { set: { admission: "admitted" } }, "source admit"],
      [BOOK, { set: { citation_key: "other" } }, "key rename"],
      // Dropping an alias would orphan citations, and adding one could take another source's key.
      [BOOK, { set: { key_aliases: ["jones2002"] } }, "key rename"],
      [BOOK, { unset: ["key_aliases"] }, "key rename"],
      ["dec-aaaaaaaa", { set: { reason: "later" } }, "history"],
      ["clm-reviewed0", { set: { text: null } }, "unset"],
      ["clm-reviewed0", { text: "A claim" }, "The input is"],
      ["clm-reviewed0", { set: { text: "x" }, unset: ["text"] }, "both"],
      ["clm-missing00", { set: { text: "x" } }, "No readable record"],
    ] as const) {
      let message = "";
      try {
        edit(all, id, input);
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidInput);
        message = (error as Error).message;
      }
      expect([id, said, message.includes(said)]).toEqual([id, said, true]);
    }
  });

  test("an edit that breaks a rule is written, and record.valid reports it", () => {
    const made = edit(records, "clm-reviewed0", { set: { confidence: "certain" } });
    expect(found(after(records, [made.record!]), "record.valid", "clm-reviewed0").map((r) => r.reason_code)).toEqual(["record_invalid"]);
  });

  test("a changed source detail is logged as replaced, so it is never read as a mere addition", () => {
    const made = edit(records, BOOK, { set: { bib: [{ name: "publisher", value: { value: "An Invented Press" } }] }, unset: ["title"] }, model);
    expect(made.review).toBe("none");
    const changes = JSON.parse(made.record!.text).changes as Value[];
    expect(changes.map((c) => [c.field, c.action, (c.by as Value).name])).toEqual([["bib", "replaced", "a-model"], ["title", "removed", "a-model"]]);
    expect(after(records, [made.record!]).byId.get(BOOK)!.problems).toEqual([]);
  });

  test("a citation a chapter file names keeps what was found, and a quotation beside a passage is never typed", () => {
    const chapter = "chp-aaaaaaaa";
    const named = [source(BOOK, "adair"), citation("cit-aaaaaaaa")];
    const written = load(named, { manuscript: [{ path: `manuscript/${chapter}.md`, bytes: bytes(`# A chapter\n\nOne.[@adair id="cit-aaaaaaaa"]\n`) }] });
    const change = (corpus: Corpus, set: object) => () => planEdit({ corpus, id: "cit-aaaaaaaa", input: JSON.stringify({ set }), actor: person, now: NOW });
    expect(change(written, { key: "other" })).toThrow("chapter file");
    // With no chapter naming it, the record is what is cited.
    expect(change(load(named), { key: "other" })().fields).toEqual(["key"]);
    const sentence = change(load(named), { sentence: { text: "  Another   sentence. " } })();
    expect(after(named, [sentence.record!]).byId.get("cit-aaaaaaaa")!.problems).toEqual([]);
    expect(change(load([source(BOOK, "adair"), citation("cit-aaaaaaaa", { passage: "psg-aaaaaaaa" })]), { quotation: "typed" })).toThrow("never typed");
  });
});

describe("source admit and reject, and the decision rules (FR-17)", () => {
  const records = [source(BOOK, "adair"), citation("cit-aaaaaaaa")];
  const decide = (corpus: Corpus, outcome: "admitted" | "rejected", at: Date, reason?: string) =>
    planAdmission(corpus, { source: "adair", outcome, actor: person, now: at, token, ...(reason ? { reason } : {}) });

  test("each decision is a record of its own, and the latest sets the source's admission", () => {
    const first = decide(load(records), "admitted", NOW, "It is the standard account.");
    const once = after(records, first.files);
    expect(once.byId.get(BOOK)!.data!.admission).toBe("admitted");
    expect(once.byId.get(first.decision)!.data).toMatchObject({ source: BOOK, outcome: "admitted", reason: "It is the standard account.", decided: { by: person } });
    expect(found(once, "record.valid").filter((r) => r.outcome !== "pass")).toEqual([]);
    expect(run(once).not_run.map((n) => n.check)).not.toContain("record.valid");
    expect(run(once).unreviewed.map((u) => u.reason)).not.toContain("not_admitted");
    // A quarter of a second later the author changes their mind, and the history keeps both.
    const held = [...records, JSON.parse(first.files[0]!.text) as Value, JSON.parse(first.files[1]!.text) as Value].filter((r) => r !== records[0]);
    const second = decide(load(held), "rejected", new Date(NOW.getTime() + 250));
    expect(second.previous).toBe("admitted");
    const twice = after(held, second.files);
    expect(twice.byId.get(BOOK)!.problems).toEqual([]);
    expect(twice.records.filter((f) => f.data?.kind === "decision")).toHaveLength(2);
    expect(run(twice).unreviewed.map((u) => u.reason)).toContain("not_admitted");
  });

  test("record add takes a source only as a candidate, whoever the actor is", () => {
    const add = (fields: object, actor: typeof person | typeof model) =>
      () => prepareRecord({ kind: "source", input: JSON.stringify({ citation_key: "new", intake: "raw", ...fields }), actor, now: NOW, token, corpus: load([]) });
    for (const actor of [model, person]) {
      for (const admission of ["admitted", "rejected", "maybe"]) expect(add({ admission }, actor)).toThrow("source admit");
    }
    expect(JSON.parse(add({}, model)().text).admission).toBe("candidate");
    expect(JSON.parse(add({ admission: "candidate" }, model)().text).admission).toBe("candidate");
  });

  test("only a person decides, and no other command makes a decision record", () => {
    expect(() => planAdmission(load(records), { source: "adair", outcome: "admitted", actor: model, now: NOW, token })).toThrow("author's decision");
    expect(() => prepareRecord({ kind: "decision", input: "{}", actor: person, now: NOW, token, corpus: load(records) })).toThrow("source admit");
    const typed = { ...base("dec-aaaaaaaa", "decision"), source: BOOK, outcome: "admitted", decided: { at: AT, by: model } };
    const [problem] = found(load([...records, typed]), "record.valid", "dec-aaaaaaaa");
    expect([problem!.reason_code, value(problem!, "problem")]).toEqual(["record_invalid", PROBLEMS.decision_not_by_person]);
  });

  test("an admission that differs from the latest decision is reported, and the source still takes part", () => {
    const decision = { ...base("dec-aaaaaaaa", "decision"), source: BOOK, outcome: "rejected", decided: { at: AT, by: person } };
    const corpus = load([...records, decision]);
    const [problem] = found(corpus, "record.valid", BOOK);
    expect([problem!.reason_code, problem!.open, value(problem!, "points_at")]).toEqual(["admission_disagrees", true, "records/decisions/dec-aaaaaaaa.json"]);
    expect(exportGraph(corpus, { version: "0" }).projection.entities.map((e) => e.key)).toContain(BOOK);
    expect(found(corpus, "cite.key").map((r) => r.outcome)).toEqual(["pass"]);
    // With no decision record, what the source says stands.
    expect(load([source(BOOK, "adair", { admission: "admitted" })]).byId.get(BOOK)!.problems).toEqual([]);
  });
});

describe("key rename (CONTRACT-001 C)", () => {
  const records = [
    source(BOOK, "adair", { key_aliases: ["adair-old"] }), source("src-bbbbbbbb", "brel"),
    source("src-cccccccc", "gone", { retired: { stamp: { at: AT, by: person }, reason: "a duplicate" } }), citation("cit-aaaaaaaa"),
  ];
  const rename = (key: string, name = "adair") => planKeyRename(load(records), { source: name, key, actor: person, now: NOW });

  test("the old key is kept as an alias, so what cites it still names the source", () => {
    const made = rename("adair2017");
    expect([made.previous, made.key, made.aliases]).toEqual(["adair", "adair2017", ["adair-old", "adair"]]);
    const corpus = after(records, [made.record!]);
    expect(corpus.byId.get(BOOK)!.problems).toEqual([]);
    expect(corpus.byId.get(BOOK)!.data!.changes).toEqual([{ at: "2026-02-01T10:00:00Z", by: person, action: "replaced", field: "citation_key", value: "adair2017", previous: "adair" }]);
    expect(found(corpus, "cite.key").map((r) => [r.outcome, r.source])).toEqual([["pass", BOOK]]);
  });

  test("renaming back to an alias takes it off the aliases; the same key writes nothing", () => {
    expect(rename("adair-old").aliases).toEqual(["adair"]);
    expect(rename("adair").record).toBeUndefined();
  });

  test("a key another source holds, a retired one's included, a case variant and a malformed key are refused", () => {
    expect(() => rename("BREL")).toThrow("held by src-bbbbbbbb");
    expect(() => rename("gone")).toThrow("retired");
    expect(() => rename("Adair")).toThrow("letter case");
    expect(() => rename("Adair-Old")).toThrow("letter case");
    expect(() => rename("not a key")).toThrow("citation key");
  });

  test("while a source file cannot be read, no key it might hold is taken; one's own alias can be taken back", () => {
    for (const broken of ["<<<<<<< ours\n", `{"schema": "stemma.record/9"}`, "[]"]) {
      const corpus = after(records, [{ path: "records/sources/src-dddddddd.json", text: broken }]);
      const plan = (key: string) => () => planKeyRename(corpus, { source: "adair", key, actor: person, now: NOW });
      expect(plan("adair2017")).toThrow("records/sources/src-dddddddd.json");
      expect(plan("adair-old")().aliases).toEqual(["adair"]);
    }
    // A file of another kind that cannot be read holds no source's key.
    const elsewhere = after(records, [{ path: "records/notes/nte-aaaaaaaa.json", text: "{" }]);
    expect(planKeyRename(elsewhere, { source: "adair", key: "adair2017", actor: person, now: NOW }).key).toBe("adair2017");
  });

  const enrich = (key: string, replace: boolean, corpus: Corpus = load(records), name = "adair") =>
    planEnrich(corpus, { source: name, identifiers: [], details: [{ field: "citation_key", value: key }], authors: [], replace, from: "the author", actor: person, now: NOW });

  test("`source enrich --replace` changes a key as `key rename` does: the old one stays an alias", () => {
    const made = enrich("adair2017", true);
    expect(made.replaced).toEqual([{ field: "citation_key", value: "adair2017", previous: "adair" }]);
    const corpus = after(records, [made.record!]);
    expect(corpus.byId.get(BOOK)!.data).toMatchObject({ citation_key: "adair2017", key_aliases: ["adair-old", "adair"] });
    expect(found(corpus, "cite.key").map((r) => [r.outcome, r.source])).toEqual([["pass", BOOK]]);
    expect(JSON.parse(enrich("adair-old", true).record!.text).key_aliases).toEqual(["adair"]);
  });

  test("and refuses the keys `key rename` refuses, whether it replaces a key or adds a first one", () => {
    for (const [key, why] of [["BREL", "held by src-bbbbbbbb"], ["gone", "retired"], ["Adair", "letter case"], ["not a key", "citation key"]] as const) {
      expect(() => enrich(key, true)).toThrow(why);
    }
    const broken = after(records, [{ path: "records/sources/src-dddddddd.json", text: "{" }]);
    expect(() => enrich("adair2017", true, broken)).toThrow("src-dddddddd");
    const { citation_key: _key, ...keyless } = source("src-eeeeeeee", "unused") as Record<string, unknown>;
    const withKeyless = load([...records, keyless]);
    expect(() => enrich("Gone", false, withKeyless, "src-eeeeeeee")).toThrow("retired");
    expect(JSON.parse(enrich("new2020", false, withKeyless, "src-eeeeeeee").record!.text).citation_key).toBe("new2020");
  });

  test("without --replace a different key is only listed as a disagreement, and nothing changes", () => {
    const made = enrich("adair2017", false);
    expect([made.record, made.disagreements]).toEqual([undefined, [{ field: "citation_key", recorded: "adair", offered: "adair2017" }]]);
    expect(enrich("adair", true).record).toBeUndefined();
  });
});

describe("CSL names (FR-12)", () => {
  const wrong = source(BOOK, "adair", {
    type: "web-page", bib: [{ name: "publisher_place", value: { value: "Leeds" } }, { name: "container-title", value: { value: "A Journal" } }],
    dates: [{ variable: "retrieved", date: { edtf: "2026" } }, { variable: "accessed", date: { edtf: "2026" } }],
    extents: [{ label: "pages", first: "1", last: "9" }], locator_label: "para",
  });
  const cites = citation("cit-aaaaaaaa", { locator: { label: "pg", value: "4" } });

  test("a type, variable or locator term CSL does not have is reported by name of field", () => {
    const corpus = load([wrong, cites]);
    const problems = found(corpus, "record.valid").filter((r) => r.outcome !== "pass");
    expect(problems.map((r) => [r.reason_code, r.open, value(r, "field")]).sort((a, b) => (String(a[2]) < String(b[2]) ? -1 : 1))).toEqual([
      ["csl_term", true, "/bib/0/name"], ["csl_term", true, "/dates/0/variable"], ["csl_term", true, "/extents/0/label"],
      ["csl_term", true, "/locator/label"], ["csl_term", true, "/locator_label"], ["csl_term", true, "/type"],
    ]);
    for (const problem of problems) expect(problem.suggestions.join(" ")).toContain("record edit");
    // Nothing is left out of what is made from the records.
    expect(exportGraph(corpus, { version: "0" }).projection.entities.map((e) => e.key).sort()).toEqual(["cit-aaaaaaaa", BOOK]);
  });

  test("record add reports them in what it wrote", () => {
    const made = prepareRecord({ kind: "source", input: JSON.stringify({ citation_key: "new", type: "blog", intake: "raw" }), actor: person, now: NOW, token, corpus: load([]) });
    expect(found(after([], [made]), "record.valid", made.id).map((r) => r.reason_code)).toEqual(["csl_term"]);
  });

  test("a type a library import kept as given is not reported", () => {
    const imported = source(BOOK, "adair", { type: "xdata", legacy: [{ import: "imp-aaaaaaaa", ordinal: 0, native_type: "XData", fields: [] }] });
    const batch = { ...base("imp-aaaaaaaa", "import_batch"), format: "biblatex" };
    expect(load([imported, batch]).byId.get(BOOK)!.problems.filter((p) => p.reason === "csl_term")).toEqual([]);
    // An import explains only the type it kept: another one is reported.
    expect(load([{ ...imported, type: "web-page" }, batch]).byId.get(BOOK)!.problems.map((p) => p.code)).toContain("unknown_csl_type");
  });

  test("what a library import writes is not reported, the types it keeps as given included", () => {
    const libraries = {
      biblatex: "@XData{shared, location = {Leeds}}\n@InventedKind{odd, title = {An odd one}, pages = {1--4}, urldate = {2026-01-05}}\n",
      ris: "TY  - XYZZY\nTI  - Another\nSP  - 4\nN1  - A note\nER  - \n",
      csl_json: JSON.stringify([{ id: "third", type: "Invented-Type", title: "A third", "event-date": { "date-parts": [[2001]] }, "publisher-place": "Leeds", DOI: "10.5555/x" }]),
    } as const;
    for (const [format, text] of Object.entries(libraries)) {
      const made = importLibrary(bytes(text), {
        format: format as keyof typeof libraries, fileName: "library", at: AT, actor: person, newId: (prefix) => `${prefix}${token()}`,
      });
      if (made.status !== "imported") throw new Error(`${format}: ${JSON.stringify(made)}`);
      expect([format, made.report.unrecognized_types.length > 0]).toEqual([format, true]);
      const corpus = load([made.batch, ...made.sources]);
      const reported = corpus.records.flatMap((f) => f.problems);
      expect([format, reported]).toEqual([format, []]);
    }
  });

  test("neither worked example has such a name or an admission that differs", () => {
    for (const name of ["coral-reefs", "postgres-web-apps"]) {
      const corpus = loadCorpus(readProject(join(ROOT, "examples", name)));
      const problems = corpus.records.flatMap((f) => f.problems.filter((p) => p.reason === "csl_term" || p.reason === "admission_disagrees"
        || p.code === "decision_not_by_person").map((p) => `${f.path} ${p.code} ${p.field}`));
      expect([name, problems]).toEqual([name, []]);
    }
  });
});

describe("the command line", () => {
  let cli = "";
  let root = "";
  const command = (...args: string[]) => {
    const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root]);
    return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
  };
  const input = (value: object) => {
    const path = join(temporary(), "input.json");
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  beforeAll(async () => {
    cli = await builtCli();
    root = temporary();
    for (const record of [source(BOOK, "adair"), citation("cit-aaaaaaaa", { key: "nobody" })]) {
      const path = join(root, recordPath(String(record.kind), String(record.id)));
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, canonical(record));
    }
    writeFileSync(join(root, "stemma.json"), project([]).settings.bytes!);
  });
  const stored = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8")) as Value;

  test("record edit, source admit and key rename write their records", () => {
    const edited = command("record", "edit", BOOK, "--input", input({ set: { title: { value: "A better title" } } }), "--actor", "person:A");
    expect([edited.code, edited.err]).toEqual([0, ""]);
    expect(edited.out).toContain(`Changed ${BOOK} (source): title`);
    // A kept mark rests on the actor as given, so the output names it.
    const added = command("record", "add", "claim", "--input", input({ id: "clm-reviewed0", text: "A claim", role: "claim", review: { state: "reviewed" } }), "--actor", "person:A");
    expect(added.err).toBe("");
    const kept = command("record", "edit", "clm-reviewed0", "--input", input({ set: { text: "A narrower claim" } }), "--actor", "person:Someone Else");
    expect(kept.out).toContain("recorded as made by person:Someone Else, a person. That is the actor the command was given");
    const admitted = command("source", "admit", "adair", "--actor", "person:A", "--reason", "It is what the book argues with.");
    expect([admitted.code, admitted.out.includes("is admitted")]).toEqual([0, true]);
    expect(command("source", "reject", "adair", "--actor", "model:m").code).toBe(5);
    const renamed = command("key", "rename", "adair", "adair2017", "--actor", "person:A", "--format", "json");
    expect([renamed.code, JSON.parse(renamed.out).aliases]).toEqual([0, ["adair"]]);
    expect(stored(`records/sources/${BOOK}.json`)).toMatchObject({ citation_key: "adair2017", key_aliases: ["adair"], admission: "admitted", title: { value: "A better title" } });
  });

  test("two renames to one key at once cannot both succeed", async () => {
    const other = "src-bbbbbbbb";
    writeFileSync(join(root, recordPath("source", other)), canonical(source(other, "brel")));
    const rename = async (name: string, key: string) => {
      const child = Bun.spawn([process.execPath, ...ISOLATION_FLAGS, cli, "key", "rename", name, key, "--actor", "person:A", "--project", root], { stdout: "ignore", stderr: "ignore" });
      return child.exited;
    };
    for (const key of ["shared1", "shared2"]) {
      // Each is refused as busy (3) or as a held key (5) unless it was first.
      const codes = await Promise.all([rename(BOOK, key), rename(other, key)]);
      expect(codes.filter((code) => code === 0).length).toBeLessThanOrEqual(1);
      const holders = [BOOK, other].map((id) => stored(recordPath("source", id))).filter((s) => [s.citation_key, ...((s.key_aliases as string[]) ?? [])].includes(key));
      expect(holders.length).toBeLessThanOrEqual(1);
    }
    // While another running command holds the lock, a rename reads and writes nothing.
    mkdirSync(join(root, ".stemma"), { recursive: true });
    writeFileSync(join(root, ".stemma/write.lock"), `${process.pid}\n`);
    expect(command("key", "rename", other, "brel2003", "--actor", "person:A").code).toBe(3);
    rmSync(join(root, ".stemma/write.lock"));
  });
});
