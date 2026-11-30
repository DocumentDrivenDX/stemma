// `rounds status` and `rounds choose` over a taken-over chapter (US-102, US-103,
// US-114; SD-015 BR-1514 to BR-1518, BR-1525 and BR-1526). All text is invented.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ChoiceRequest, planChoice, roundsStatus } from "../packages/core/src/index.ts";
import { readManuscript } from "../packages/manuscript/src/index.ts";
import { canonical, type JsonObject } from "../packages/records/src/index.ts";
import { randomToken, readProject, withWriteLock, writeProjectFile, writeStaged } from "../packages/workspace/src/index.ts";
import { ROOT, temporary } from "./helpers.ts";
import { corpusOf, docx, footnoted, newProject, type Project, references, resultsOf, takeOver, text } from "./rounds-fixture.ts";
import { NO_CONFIG_FLAG } from "../packages/cli/src/runtime.ts";

const CHAPTER = docx([
  text("The Weirs of an Invented River", "H1"),
  text("The toll was paid in salt (Adair 2017, 12)."),
  text("Others doubt it (cf. Brel 2001: 4-5; Corso 1999)."),
  text("Adair (2017) calls the weir a patched wall."),
  text("A missing work is cited here (Dune 2010)."),
  text("A vague one stands (see the survey of 1999)."),
  text("The gate was new then (in 1999)."),
  footnoted("The toll fell again.", 1),
  references("Adair, Mary. 2017. Rivers of salt.", "Brel, K. 2001. Weirs.", "Corso, L. 1999. Locks.", "Eyre, J. 1988. Never cited."),
].join(""), { 1: "Ibid., 9." });

const taken = (): Project => {
  const project = newProject();
  takeOver(project, "weirs.docx", CHAPTER);
  return project;
};

const records = (project: Project, kind: string): JsonObject[] => corpusOf(project).records.flatMap((f) => (f.data?.kind === kind ? [f.data] : []));
const chapterFile = (project: Project) => readProject(project.root).manuscript[0]!;
const copy = (project: Project) => new TextDecoder().decode(chapterFile(project).bytes);
const chapter = (project: Project) => readManuscript(readProject(project.root).manuscript).chapters[0]!;
const source = (project: Project, key: string) => records(project, "source").find((s) => s.citation_key === key)!;
const cites = (project: Project, key: string) => chapter(project).citations.filter((c) => c.key === key);
const item = (project: Project, found: string, reason?: string) =>
  String(records(project, "intake_item").find((i) => String(i.as_found) === found && (reason === undefined || i.reason === reason))!.id);
const open = (project: Project, check: string) => resultsOf(corpusOf(project)).filter((r) => r.check === check && r.open);

let minute = 0;
type Asked = Omit<ChoiceRequest, "actor" | "now" | "token"> & Partial<Pick<ChoiceRequest, "actor">>;
const plan = (project: Project, asked: Asked) => planChoice(readProject(project.root),
  { actor: { kind: "person", name: "A" }, now: new Date(Date.UTC(2026, 0, 6, 9, minute++)), token: randomToken, ...asked }, resultsOf);
const choose = (project: Project, asked: Asked) => withWriteLock(project.root, () => {
  const made = plan(project, asked);
  writeStaged(project.root, made.files, made.replacing);
  return made;
});
/** Every project file, to show that nothing changed. */
const everything = (project: Project) => {
  const content = readProject(project.root);
  return [content.settings, ...content.records, ...content.manuscript].map((f) => `${f.path}\n${new TextDecoder().decode(f.bytes)}`).sort();
};

describe("the worklist (BR-1514)", () => {
  const project = taken();

  test("holds each open reference finding and each unsettled item once, grouped by cause, the largest first", () => {
    const results = resultsOf(corpusOf(project));
    const status = roundsStatus(corpusOf(project), results);
    const findings = status.causes.flatMap((c) => (c.kind === "finding" ? c.entries.map((e) => e.id) : []));
    const referenceChecks = new Set(["cite.key", "bib.uncited", "source.held", "quote.present", "quote.page", "locator.extent", "number.present"]);
    expect(findings.sort()).toEqual(results.filter((r) => r.open && referenceChecks.has(r.check)).map((r) => r.finding_key).sort());
    const items = status.causes.flatMap((c) => (c.kind === "item" ? c.entries.map((e) => e.id) : []));
    const unsettled = records(project, "intake_item").filter((i) => i.category !== "year_parenthesis").map((i) => String(i.id));
    expect(items.sort()).toEqual(unsettled.sort());
    expect(status.causes.map((c) => c.count)).toEqual(status.causes.map((c) => c.count).toSorted((a, b) => b - a));
    // One source that is not held is one cause, with every place it affects.
    expect(status.causes.filter((c) => c.check === "source.held").map((c) => c.count).sort()).toEqual([1, 1, 2]);
    expect(status.causes.every((c) => c.why !== "" && c.suggestions.length > 0)).toBe(true);
  });

  test("counts brackets left as text and lists them only on request", () => {
    const results = resultsOf(corpusOf(project));
    expect(roundsStatus(corpusOf(project), results).unlinked).toEqual({ count: 2 });
    expect(roundsStatus(corpusOf(project), results, { unlinked: true }).unlinked.entries!.map((e) => e.as_found).sort())
      .toEqual(["(in 1999)", "(see the survey of 1999)"]);
  });

  test("is computed, so reading it writes nothing and gives the same again", () => {
    const before = everything(project);
    const once = roundsStatus(corpusOf(project), resultsOf(corpusOf(project)));
    expect(roundsStatus(corpusOf(project), resultsOf(corpusOf(project)))).toEqual(once);
    expect(everything(project)).toEqual(before);
  });
});

describe("choices on a citation (US-102)", () => {
  test("remove takes out only that marker, retires the record, and reports the claim left without a citation (BR-1518)", () => {
    const project = taken();
    const before = copy(project);
    const target = cites(project, "adair2017")[0]!;
    const claim = chapter(project).claims.find((c) => c.citations.some((x) => x.id === target.id))!.ids[0]!;
    const made = choose(project, { action: "remove", citation: target.id! });
    expect(copy(project)).toBe(before.replace(` [@adair2017 id="${target.id}" page="12"]`, ""));
    expect(records(project, "citation").find((c) => c.id === target.id)!.retired).toBeDefined();
    expect(made.left_uncited).toEqual([claim]);
    expect(open(project, "takeover.removal").map((r) => [r.subject, r.reason_code])).toEqual([[claim, "claim_uncited"]]);
    const [choice] = records(project, "round_choice");
    expect(choice).toMatchObject({ action: "remove", citation: target.id!, claims: [claim], previous_source: source(project, "adair2017").id! });
    expect((choice!.recheck as JsonObject[]).some((r) => r.check === "takeover.removal" && r.outcome === "fail")).toBe(true);
    // A round records no annotation, and every rule holds on what it wrote.
    expect(records(project, "annotation")).toEqual([]);
    expect(open(project, "record.valid")).toEqual([]);
    expect(roundsStatus(corpusOf(project), resultsOf(corpusOf(project))).left_uncited.map((u) => u.claim)).toEqual([claim]);

    // Rewording the claim ends the report; nothing says it is then supported.
    withWriteLock(project.root, () => {
      const held = corpusOf(project).byId.get(claim)!;
      writeProjectFile(project.root, held.path, canonical({ ...held.data!, text: "A narrower claim." }));
    });
    expect(open(project, "takeover.removal")).toEqual([]);
  });

  test("a claim cited again, or retired, is no longer reported", () => {
    const project = taken();
    const target = cites(project, "adair2017")[0]!;
    const claim = chapter(project).claims.find((c) => c.citations.some((x) => x.id === target.id))!.ids[0]!;
    choose(project, { action: "remove", citation: target.id! });
    const path = join(project.root, chapterFile(project).path);
    const without = copy(project);
    writeFileSync(path, without.replace("The toll was paid in salt", "The toll was paid in salt [@brel2001]"));
    expect(open(project, "takeover.removal")).toEqual([]);
    writeFileSync(path, without);
    expect(open(project, "takeover.removal").length).toBe(1);
    withWriteLock(project.root, () => {
      const held = corpusOf(project).byId.get(claim)!;
      writeProjectFile(project.root, held.path, canonical({ ...held.data!, retired: { stamp: { at: "2026-01-07T09:00:00Z", by: { kind: "person", name: "A" } }, reason: "dropped" } }));
    });
    expect(open(project, "takeover.removal")).toEqual([]);
  });

  test("remove of one item leaves the others of its marker as they were, and a listed source comes off the list", () => {
    const project = taken();
    const [corso] = cites(project, "corso1999");
    const brel = cites(project, "brel2001")[0]!;
    const before = copy(project);
    choose(project, { action: "remove", citation: corso!.id! });
    expect(copy(project)).toBe(before.replace(`; @corso1999 id="${corso!.id}"`, ""));
    expect(cites(project, "brel2001")).toMatchObject([{ id: brel.id, prefix: "cf.", locator: { value: "4-5" } }]);

    const eyre = String(source(project, "eyre1988").id);
    const untouched = copy(project);
    const made = choose(project, { action: "remove", source: "eyre1988" });
    expect(made.choices).toMatchObject([{ action: "remove", previous_source: eyre }]);
    expect(corpusOf(project).settings.data!.bibliography_include).not.toContain(eyre);
    expect(copy(project)).toBe(untouched);
    expect(open(project, "bib.uncited").map((r) => r.source)).not.toContain(eyre);
  });

  test("remove of a citation that is all a footnote holds takes the note and its marker with it", () => {
    const project = newProject();
    takeOver(project, "notes.docx", docx([
      text("Toll"), footnoted("The toll rose.", 1), text("It fell (Adair 2017)."), references("Adair, Mary. 2017. Rivers of salt."),
    ].join(""), { 1: "(Adair 2017, 3)" }));
    const inNote = chapter(project).citations.find((c) => c.locator?.value === "3")!;
    choose(project, { action: "remove", citation: inNote.id! });
    expect(copy(project)).not.toContain("[^1]");
    expect(chapter(project).notes).toEqual([]);
    expect(chapter(project).citations.length).toBe(1);
  });

  test("repoint changes the locator, then the source, and leaves the citation record as intake found it", () => {
    const project = taken();
    const target = cites(project, "adair2017")[0]!;
    const found = records(project, "citation").find((c) => c.id === target.id)!;
    const before = copy(project);
    choose(project, { action: "repoint", citation: target.id!, locator: "page=21" });
    expect(copy(project)).toBe(before.replace('page="12"', 'page="21"'));
    const made = choose(project, { action: "repoint", citation: target.id!, source: "brel2001" });
    expect(chapter(project).citations.find((c) => c.id === target.id)).toMatchObject({ key: "brel2001", locator: { value: "21" } });
    expect(records(project, "citation").find((c) => c.id === target.id)).toEqual(found);
    expect(made.choices[0]).toMatchObject({ previous_source: source(project, "adair2017").id, new_source: source(project, "brel2001").id });
    // The new failure is shown with the recheck.
    expect(made.choices[0]!.recheck.some((r) => r.check === "source.held" && r.outcome === "fail")).toBe(true);
    expect(() => plan(project, { action: "repoint", citation: target.id!, source: "brel2001" })).toThrow("nothing to change");
    expect(() => plan(project, { action: "repoint", citation: target.id!, locator: "leaf-of=2" })).toThrow("--locator");
  });

  test("replace needs a source in place of one, and records both", () => {
    const project = taken();
    const unbound = cites(project, "?")[0]!;
    expect(() => plan(project, { action: "replace", citation: unbound.id!, source: "brel2001" })).toThrow("names no one source");
    const made = choose(project, { action: "replace", citation: cites(project, "adair2017")[0]!.id!, source: "corso1999" });
    expect(made.choices[0]).toMatchObject({ action: "replace", previous_source: source(project, "adair2017").id, new_source: source(project, "corso1999").id });
  });

  test("restore_text puts the words back as typed, keeping a narrative author's name once, and causes no removal finding", () => {
    const project = taken();
    const narrative = chapter(project).citations.find((c) => c.mode === "suppress-author")!;
    choose(project, { action: "restore_text", citation: narrative.id! });
    expect(chapter(project).blocks.map((b) => b.text)).toContain("Adair (2017) calls the weir a patched wall.");
    expect(open(project, "takeover.removal")).toEqual([]);

    const brel = cites(project, "brel2001")[0]!;
    const made = choose(project, { action: "restore_text", citation: brel.id! });
    // The whole marker goes, with a record of the choice for each citation it held.
    expect(made.choices.map((c) => c.action)).toEqual(["restore_text", "restore_text"]);
    expect(chapter(project).blocks.map((b) => b.text)).toContain("Others doubt it (cf. Brel 2001: 4-5; Corso 1999).");
    expect(made.retired.length).toBe(2);
    expect(open(project, "takeover.removal")).toEqual([]);
    expect(open(project, "record.valid")).toEqual([]);
  });

  test.each([
    ["prefix", "but compare the opposite view in"],
    ["suffix", "emphasis added"],
  ])("remove and restore_text refuse to drop the words of a marker's %s, and repoint keeps them", (part, words) => {
    const project = taken();
    const target = cites(project, "adair2017")[0]!;
    const path = join(project.root, chapterFile(project).path);
    writeFileSync(path, copy(project).replace('page="12"', `page="12" ${part}="${words}"`));
    const before = everything(project);
    for (const action of ["remove", "restore_text"] as const) {
      expect(() => plan(project, { action, citation: target.id! })).toThrow(`${part} "${words}"`);
      expect(() => plan(project, { action, citation: target.id! })).toThrow(`Then run ${action} again.`);
    }
    expect(everything(project)).toEqual(before);
    choose(project, { action: "repoint", citation: target.id!, source: "brel2001" });
    expect(chapter(project).citations.find((c) => c.id === target.id)).toMatchObject({ key: "brel2001", [part]: words });
  });

  test("remove takes one item of a marker only where that item has no words of its own", () => {
    const project = taken();
    const brel = cites(project, "brel2001")[0]!;
    const corso = cites(project, "corso1999")[0]!;
    expect(brel.prefix).toBe("cf.");
    expect(() => plan(project, { action: "remove", citation: brel.id! })).toThrow('prefix "cf."');
    choose(project, { action: "remove", citation: corso.id! });
    expect(chapter(project).citations.find((c) => c.id === brel.id)!.prefix).toBe("cf.");
  });

  test("a chapter file the reader refuses stops a choice, which says what is wrong and where", () => {
    const project = taken();
    const gate = item(project, "(in 1999)");
    const path = join(project.root, chapterFile(project).path);
    const sound = copy(project);
    const bind = () => plan(project, { action: "bind", item: gate, source: "corso1999", prefix: "in" });
    for (const [written, why] of [
      ["The `gate` was", "code span, which the chapter format does not have"],
      ["The [old] gate was", "`[…]` must be followed by `{…}`"],
    ]) {
      writeFileSync(path, sound.replace("The gate was", written!));
      const line = sound.slice(0, sound.indexOf("The gate was")).split("\n").length;
      expect(bind).toThrow(why!);
      expect(bind).toThrow(`line ${line}, column 5`);
    }
    // Written as text, a backtick or a bracket does not stand in the way, and only the typed words change.
    const literal = sound.replace("The gate was", "The \\`gate\\` \\[old\\] was");
    writeFileSync(path, literal);
    const made = choose(project, { action: "bind", item: gate, source: "corso1999", prefix: "in" });
    expect(copy(project)).toBe(literal.replace("(in 1999)", `[@corso1999 id="${made.choices[0]!.citation}" prefix="in" mode="suppress-author"]`));
  });

  test("a choice is the author's: a model or software actor, a retired citation and a stray option change nothing", () => {
    const project = taken();
    const target = cites(project, "adair2017")[0]!;
    const before = everything(project);
    for (const kind of ["model", "software"] as const) {
      expect(() => plan(project, { action: "remove", citation: target.id!, actor: { kind, name: "M" } })).toThrow("the author's decision");
    }
    expect(() => plan(project, { action: "remove", citation: target.id!, locator: "page=2" })).toThrow("--locator does not go with");
    expect(everything(project)).toEqual(before);
    choose(project, { action: "remove", citation: target.id! });
    expect(() => plan(project, { action: "repoint", citation: target.id!, source: "brel2001" })).toThrow("is retired");
  });

  test("a finding key names the citation it is about", () => {
    const project = taken();
    const found = open(project, "cite.key")[0]!;
    const made = choose(project, { action: "remove", finding: found.finding_key });
    expect(made.choices[0]).toMatchObject({ citation: found.subject, finding_key: found.finding_key });
    // The item that named the citation is settled by the same choice.
    expect(made.choices[0]!.item).toBe(item(project, "(Dune 2010)"));
  });
});

describe("bind and close (US-114)", () => {
  test("binds an unresolved citation only to the source the author names", () => {
    const project = taken();
    const unresolved = item(project, "(Dune 2010)");
    expect(() => plan(project, { action: "bind", item: unresolved })).toThrow("Stemma picks none");
    const before = copy(project);
    const made = choose(project, { action: "bind", item: unresolved, source: "brel2001" });
    expect(copy(project)).toBe(before.replace("[@? id=", "[@brel2001 id="));
    expect(made.choices[0]).toMatchObject({ action: "bind", item: unresolved, new_source: source(project, "brel2001").id });
    expect(() => plan(project, { action: "close", item: unresolved })).toThrow("settled by an earlier choice");
  });

  test("binding a reference-list entry moves its linked citations and retires the source made from it (BR-1525)", () => {
    const project = taken();
    const adair = String(source(project, "adair2017").id);
    const brel = String(source(project, "brel2001").id);
    const linked = cites(project, "adair2017").map((c) => c.id!);
    const made = choose(project, { action: "bind", item: item(project, "Adair, Mary. 2017. Rivers of salt."), source: brel });
    expect(made.moved.sort()).toEqual(linked.sort());
    expect(cites(project, "adair2017")).toEqual([]);
    expect(cites(project, "brel2001").length).toBe(3);
    expect(records(project, "source").find((s) => s.id === adair)!.retired).toMatchObject({ replaced_by: brel });
    const list = corpusOf(project).settings.data!.bibliography_include as string[];
    expect([list.includes(adair), list.filter((id) => id === brel).length]).toEqual([false, 1]);
    expect(open(project, "record.valid")).toEqual([]);
  });

  test("the entry's own source stays where something else rests on it", () => {
    const project = taken();
    const adair = String(source(project, "adair2017").id);
    withWriteLock(project.root, () => writeProjectFile(project.root, "records/notes/nte-aaaaaaaaaaaa.json", canonical({
      schema: "stemma.record/0", kind: "note", id: "nte-aaaaaaaaaaaa", created: { at: "2026-01-05T10:00:00Z", by: { kind: "person", name: "A" } },
      type: "comment", source: adair, body: "Mine.", review: { state: "unreviewed" },
    })));
    const made = choose(project, { action: "bind", item: item(project, "Adair, Mary. 2017. Rivers of salt."), source: "brel2001" });
    expect(made.retired).toEqual([]);
    expect(corpusOf(project).settings.data!.bibliography_include).toContain(adair);
  });

  test("writes the citation for a bracket left as text, and refuses to lose a word of it", () => {
    const project = taken();
    const vague = item(project, "(see the survey of 1999)");
    const before = everything(project);
    expect(() => plan(project, { action: "bind", item: vague, source: "corso1999" })).toThrow("would lose some of them: see, the, survey, of");
    expect(everything(project)).toEqual(before);
    const made = choose(project, { action: "bind", item: vague, source: "corso1999", prefix: "see the survey of" });
    const written = chapter(project).citations.find((c) => c.id === made.choices[0]!.citation)!;
    expect(written).toMatchObject({ key: "corso1999", prefix: "see the survey of", mode: "suppress-author" });
    expect(records(project, "citation").find((c) => c.id === written.id)).toMatchObject({ as_found: "(see the survey of 1999)", chapter: chapter(project).id });
    expect(open(project, "record.valid")).toEqual([]);
    // restore_text takes it back.
    choose(project, { action: "restore_text", citation: written.id! });
    expect(chapter(project).blocks.map((b) => b.text)).toContain("A vague one stands (see the survey of 1999).");
  });

  test("asks which place is meant where typed words stand twice, and takes a note only to one of its candidates", () => {
    const project = taken();
    const brel = String(source(project, "brel2001").id);
    const path = join(project.root, chapterFile(project).path);
    writeFileSync(path, copy(project).replace("The gate was new then (in 1999).", "The gate was new then (in 1999). So was the lock (in 1999)."));
    const gate = item(project, "(in 1999)");
    expect(() => plan(project, { action: "bind", item: gate, source: "corso1999", prefix: "in" })).toThrow("stand in 2 places");
    choose(project, { action: "bind", item: gate, source: "corso1999", prefix: "in", occurrence: 2 });
    expect(copy(project)).toMatch(/then \(in 1999\)\. So was the lock \[@corso1999 /);

    // An item as takeover leaves one for a note it could bind to more than nothing.
    withWriteLock(project.root, () => writeProjectFile(project.root, "records/intake-items/itm-aaaaaaaaaaaa.json", canonical({
      schema: "stemma.record/0", kind: "intake_item", id: "itm-aaaaaaaaaaaa",
      created: { at: "2026-01-05T09:00:00Z", by: { kind: "software", name: "test" }, import: String(records(project, "import_batch")[0]!.id) },
      import: String(records(project, "import_batch")[0]!.id), category: "ambiguous_reference", reason: "note_ibid", as_found: "Ibid., 9.", candidates: [brel],
    })));
    expect(() => plan(project, { action: "bind", item: "itm-aaaaaaaaaaaa", source: "corso1999", locator: "page=9" })).toThrow("one of this item's candidates");
    choose(project, { action: "bind", item: "itm-aaaaaaaaaaaa", source: brel, locator: "page=9" });
    expect(chapter(project).blocks.filter((b) => b.note).map((b) => b.inline.map((e) => e.type))).toEqual([["citations"]]);
  });

  test("close settles an item and changes no finding", () => {
    const project = taken();
    const keys = () => resultsOf(corpusOf(project)).filter((r) => r.open).map((r) => r.finding_key).sort();
    const before = keys();
    const text = copy(project);
    choose(project, { action: "close", item: item(project, "Ibid., 9.") });
    expect([copy(project), keys()]).toEqual([text, before]);
    const status = roundsStatus(corpusOf(project), resultsOf(corpusOf(project)));
    expect([status.made.map((m) => m.action), status.causes.flatMap((c) => c.entries.map((e) => e.as_found))].flat()).not.toContain("Ibid., 9.");
  });

  test("one choice settles exact repeats in one write, or none of them (BR-1526)", () => {
    const project = taken();
    takeOver(project, "locks.docx", docx([
      text("Locks on the Lower Reach", "H1"), text("The lower reach had three locks, each with its keeper (Adair 2017)."),
      references("Adair, Mary. 2017. Rivers of salt."),
    ].join("")));
    const repeated = records(project, "intake_item").filter((i) => i.as_found === "Adair, Mary. 2017. Rivers of salt.").map((i) => String(i.id)).sort();
    const status = roundsStatus(corpusOf(project), resultsOf(corpusOf(project)));
    expect(status.causes.filter((c) => c.repeats).map((c) => c.entries.map((e) => e.id).sort())).toEqual([repeated]);

    // A list entry takes the author's named source; one that cannot be written to fails the whole group.
    withWriteLock(project.root, () => writeProjectFile(project.root, "records/sources/src-bbbbbbbbbbbb.json", canonical({
      schema: "stemma.record/0", kind: "source", id: "src-bbbbbbbbbbbb", created: { at: "2026-01-05T10:00:00Z", by: { kind: "person", name: "A" } },
      type: "book", intake: "raw", admission: "candidate",
    })));
    const before = everything(project);
    expect(() => plan(project, { action: "bind", item: repeated[0]!, source: "src-bbbbbbbbbbbb", repeats: true })).toThrow("nothing was written for any of the 2 repeats");
    expect(everything(project)).toEqual(before);

    const made = choose(project, { action: "bind", item: repeated[0]!, source: "brel2001", repeats: true });
    expect(made.choices.map((c) => c.item).sort()).toEqual(repeated);
    expect(made.choices.every((c) => c.recheck.length > 0)).toBe(true);
    expect(made.moved.length).toBe(3);
    expect(open(project, "record.valid")).toEqual([]);
  });
});

describe("one choice, one write (BR-1515)", () => {
  test("a file changed since it was read stops the whole choice", () => {
    const project = taken();
    const made = plan(project, { action: "remove", citation: cites(project, "adair2017")[0]!.id! });
    const path = join(project.root, chapterFile(project).path);
    writeFileSync(path, `${copy(project)}\nAn edit by hand.\n`);
    const before = everything(project);
    expect(() => withWriteLock(project.root, () => writeStaged(project.root, made.files, made.replacing))).toThrow("manuscript/");
    expect(everything(project)).toEqual(before);
  });

  test("interrupted after its journal was saved, a choice is completed by the next command", () => {
    const project = taken();
    const made = plan(project, { action: "remove", citation: cites(project, "adair2017")[0]!.id! });
    withWriteLock(project.root, () => {
      for (const file of made.files) writeProjectFile(project.root, `.stemma/staging/abcdefgh/${file.path}`, file.text);
      writeProjectFile(project.root, ".stemma/journal.json", JSON.stringify({ token: "abcdefgh", files: made.files.map((f) => f.path) }));
    });
    withWriteLock(project.root, () => {});
    expect(records(project, "round_choice").length).toBe(1);
    expect(copy(project)).toBe(made.files.find((f) => f.path.startsWith("manuscript/"))!.text);
  });
});

describe("the commands", () => {
  test("`rounds status` lists the work, `rounds choose` applies one choice, and the original is never written", () => {
    const project = taken();
    const original = join(temporary(), "weirs.docx");
    writeFileSync(original, CHAPTER);
    const digest = () => createHash("sha256").update(readFileSync(original)).digest("hex");
    const hash = digest();
    const command = (...args: string[]) => {
      const done = spawnSync(process.execPath, ["--no-install", "--no-env-file", NO_CONFIG_FLAG, join(ROOT, "dist/stemma.js"), ...args, "--project", project.root], { encoding: "utf8" });
      return { code: done.status, out: done.stdout, err: done.stderr };
    };
    const listed = command("rounds", "status", "--limit", "2");
    expect([listed.code, listed.err]).toEqual([1, ""]);
    expect(listed.out).toContain("add --offset 2");
    const asked = ["rounds", "choose", "--action", "remove", "--citation", cites(project, "adair2017")[0]!.id!];
    expect(command(...asked).err).toContain("--actor");
    expect(command(...asked, "--actor", "model:M").code).toBe(5);
    const done = command(...asked, "--actor", "person:A");
    expect([done.code, done.err]).toEqual([1, ""]);
    expect(done.out).toContain("before: ");
    expect(done.out).toContain("Claims with no citation after a removal");
    expect(command("check").out).toContain("takeover.removal");
    // A new session sees the same: the choices are in the project files.
    const again = JSON.parse(command("rounds", "status", "--format", "json").out).rounds;
    expect([again.made.length, again.left_uncited.length]).toEqual([1, 1]);
    expect(digest()).toBe(hash);
    expect(existsSync(join(project.root, ".stemma/write.lock"))).toBe(false);
  });
});
