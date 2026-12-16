// Takeover with reference libraries, typed footnote and endnote binding,
// embedded reference-manager fields, and `--again` (CONTRACT-003 F; SD-015
// BR-1504 to BR-1511 and BR-1519). Every work, name, and file is invented. No
// file saved by Word or by a reference manager is tested.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bindNote, segments } from "../packages/intake/src/note-binding.ts";
import { planTakeover } from "../packages/intake/src/index.ts";
import { compareWorks, describe as described, entryNames, type Work } from "../packages/intake/src/works.ts";
import { readManuscript } from "../packages/manuscript/src/index.ts";
import { readProject } from "../packages/workspace/src/index.ts";
import { ROOT, temporary, zip } from "./helpers.ts";
import { NO_CONFIG_FLAG } from "../packages/cli/src/runtime.ts";

// ---- Invented Word files ----

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r = (text: string) => `<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
const p = (inner: string, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;
const footnote = (id: number) => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;
const endnote = (id: number) => `<w:r><w:endnoteReference w:id="${id}"/></w:r>`;
const fc = (type: string, inner = "") => `<w:r><w:fldChar w:fldCharType="${type}">${inner}</w:fldChar></w:r>`;
const instr = (text: string) => `<w:r><w:instrText xml:space="preserve">${escape(text)}</w:instrText></w:r>`;
const field = (instruction: string, visible: string) => `${fc("begin")}${instr(instruction)}${fc("separate")}${r(visible)}${fc("end")}`;
const control = (tag: string, visible: string) => `<w:sdt><w:sdtPr><w:tag w:val="${tag}"/></w:sdtPr><w:sdtContent>${r(visible)}</w:sdtContent></w:sdt>`;
const base64 = (text: string) => Buffer.from(text).toString("base64");
const list = (...entries: string[]) => p(r("References"), "H1") + entries.map((e) => p(r(e))).join("");

interface Parts { body: string; footnotes?: Record<number, string>; endnotes?: Record<number, string> }

/** A note is its text, or runs already made. */
function docx({ body, footnotes = {}, endnotes = {} }: Parts): Uint8Array {
  const notes = (tag: string, all: Record<number, string>) =>
    `<w:${tag}s ${W}>${Object.entries(all).map(([id, text]) => `<w:${tag} w:id="${id}">${p(text.startsWith("<w:") ? text : r(text))}</w:${tag}>`).join("")}</w:${tag}s>`;
  return zip({
    "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `<w:styles ${W}><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    "word/footnotes.xml": notes("footnote", footnotes),
    "word/endnotes.xml": notes("endnote", endnotes),
  });
}

// ---- Invented libraries ----

const LIBRARY = `
@book{adair-salt, author = {Adair, Mary}, title = {Rivers of Salt}, date = {2017}, publisher = {Heron Press}, location = {Eastham}, doi = {10.5555/salt.17}}
@article{brel-weirs, author = {Brel, Karl}, title = {Weirs of the North}, journaltitle = {Journal of Invented Water}, volume = {4}, number = {2}, pages = {15--30}, date = {2001}}
@book{corso-locks, author = {Corso, Lena}, title = {Locks and Their Keepers}, date = {1999}, publisher = {Heron Press}, location = {Eastham}}
`;

const SALT = { type: "book", title: "Rivers of Salt", author: [{ family: "Adair", given: "Mary" }], issued: { "date-parts": [["2017"]] }, DOI: "10.5555/salt.17" };
const FERRY = { type: "book", title: "The Ferry at Dusk", author: [{ family: "Nisse", given: "Oda" }], issued: { "date-parts": [[1987]] } };
const zotero = (items: { itemData: object; locator?: string; prefix?: string }[], extra = {}) =>
  ` ADDIN ZOTERO_ITEM CSL_CITATION ${JSON.stringify({ citationID: "x1", citationItems: items.map((i, n) => ({ id: n + 1, ...i })), ...extra })} `;

// ---- A project and the command line ----

const command = (project: string, ...args: string[]) => {
  const done = spawnSync(process.execPath, ["--no-install", "--no-env-file", NO_CONFIG_FLAG, join(ROOT, "dist/stemma.js"), ...args, "--project", project], { encoding: "utf8" });
  return { code: done.status, out: done.stdout, err: done.stderr };
};

function project() {
  const dir = temporary();
  const root = join(dir, "book");
  expect(command(root, "init").code).toBe(0);
  const file = (name: string, content: Uint8Array | string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  return { dir, root, file };
}

function tree(root: string, at = ""): Record<string, string> {
  return Object.fromEntries(readdirSync(join(root, at), { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).flatMap((e) => {
    const path = at ? `${at}/${e.name}` : e.name;
    return e.isDirectory() ? Object.entries(tree(root, path)) : [[path, readFileSync(join(root, path), "utf8")]];
  }));
}

const records = (root: string, directory: string): any[] =>
  Object.entries(tree(root)).filter(([path]) => path.startsWith(`records/${directory}/`)).map(([, text]) => JSON.parse(text));
const chapter = (root: string) => {
  const read = readManuscript(readProject(root).manuscript);
  expect(read.problems).toEqual([]);
  return read.chapters[0]!;
};
const copyText = (root: string) => Object.entries(tree(root)).find(([path]) => path.startsWith("manuscript/"))![1];
const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const items = (root: string, reason: string) => records(root, "intake-items").filter((i) => i.reason === reason);
const recordProblems = (root: string) => JSON.parse(command(root, "check", "--format", "json").out).body.results.filter((x: any) => x.check === "record.valid" && x.open);
const titled = (root: string, title: string) => records(root, "sources").filter((s) => s.title?.value === title);

/** Takes over one file and returns the intake report's body. */
function takeover(root: string, ...args: string[]): any {
  const done = command(root, "takeover", ...args, "--format", "json");
  expect([done.err, done.code === 0 || done.code === 1]).toEqual(["", true]);
  return JSON.parse(done.out).body;
}

describe("takeover with a reference library (US-100, BR-1507, BR-1508)", () => {
  const made = project();
  const library = made.file("refs.bib", LIBRARY);
  const original = made.file("weirs.docx", docx({
    body: [
      p(r("The toll was paid in salt (Adair 2017, 12). Others doubt it (Brel 2001; Nisse 1987).")),
      list(
        "Adair, Mary. 2017. Rivers of Salt. Eastham: Heron Press.",
        "Brel, Karl. 2001. “Weirs of the North.” Journal of Invented Water 4: 15–30.",
        "Nisse, Oda. 1987. The Ferry at Dusk.",
        "Corso, Lena. 1999. Locks and Their Keepers and Other Papers.",
      ),
    ].join(""),
  }));
  const before = [digest(original), digest(library)];
  const report = takeover(made.root, original, "--library", library);

  test("binds a list entry on its whole title, and makes one record for each work", () => {
    expect([digest(original), digest(library)]).toEqual(before);
    expect(titled(made.root, "Rivers of Salt")).toHaveLength(1);
    expect(titled(made.root, "Weirs of the North")).toHaveLength(1);
    expect(chapter(made.root).citations.map((c) => c.key)).toEqual(["adair-salt", "brel-weirs", "nisse1987"]);
    expect(report.bindings.list_entries).toEqual({ bound: 2, several: 0, beside_similar: 1 });
    expect(report.counts.sources).toBe(2);
    expect(records(made.root, "sources")).toHaveLength(5);
    expect(JSON.parse(tree(made.root)["stemma.json"]!).bibliography_include).toHaveLength(4);
    // The typed text of a bound entry is kept on the import's record.
    const losses = records(made.root, "imports").find((b) => b.format === "docx").losses.filter((l: any) => l.class === "representation_change");
    expect(losses.map((l: any) => l.note).join(" ")).toContain("Eastham: Heron Press.");
    expect(recordProblems(made.root)).toEqual([]);
  });

  test("a longer title than the library's is not bound, and the library's record is offered", () => {
    const corso = titled(made.root, "Locks and Their Keepers")[0];
    const item = items(made.root, "list_entry").find((i) => i.as_found.startsWith("Corso"));
    expect(item.candidates).toHaveLength(2);
    expect(item.candidates).toContain(corso.id);
  });
});

describe("named attribution candidates in DOCX takeover", () => {
  test("keeps the named prose and offers the listed source for confirmation", () => {
    const made = project();
    const file = made.file("named.docx", docx({
      body: p(r("Venn disagrees with the method.")) + p(r("A bracketed control follows (Venn 2024).")) +
        list("Venn, E. 2024. Quiet Lamps. Vale Press."),
    }));
    takeover(made.root, file);

    expect(chapter(made.root).sentences.map((s) => s.text)).toContain("Venn disagrees with the method.");
    const citations = records(made.root, "citations");
    expect(citations).toHaveLength(2);
    expect(citations.filter((c) => c.source)).toHaveLength(1);
    const named = citations.find((c) => c.as_found === "Venn disagrees with the method.");
    expect(named).toMatchObject({ key: "?", intake: "parsed" });
    expect(named.source).toBeUndefined();
    const candidateItems = items(made.root, "citation_named_attribution");
    expect(candidateItems).toHaveLength(1);
    expect(candidateItems[0]).toMatchObject({ citation: named.id, as_found: "Venn disagrees with the method." });
    expect(candidateItems[0].candidates).toHaveLength(1);
    expect(records(made.root, "sources").map((s) => s.id)).toContain(candidateItems[0].candidates[0]);
    expect(chapter(made.root).citations.map((c) => c.key).sort()).toEqual(["?", "venn2024"].sort());
  });
});

describe("a work already imported gets no second source record", () => {
  test("the same library, imported before, is used as it is", () => {
    const made = project();
    const library = made.file("refs.bib", LIBRARY);
    expect(command(made.root, "import", library, "--kind", "biblatex").code).toBeLessThan(2);
    const held = records(made.root, "sources").map((s) => s.id).sort();
    const report = takeover(made.root, made.file("a.docx", docx({ body: p(r("Salt (Adair 2017).")) + list("Adair, Mary. 2017. Rivers of Salt.") })), "--library", library);
    expect(report.libraries).toMatchObject([{ status: "already_imported", entries: 3 }]);
    expect(records(made.root, "sources").map((s) => s.id).sort()).toEqual(held);
    expect(records(made.root, "imports")).toHaveLength(2);
    expect(chapter(made.root).citations.map((c) => c.key)).toEqual(["adair-salt"]);
  });

  test("a later library makes records only for works not held, and keeps each other entry whole", () => {
    const made = project();
    expect(command(made.root, "import", made.file("refs.bib", LIBRARY), "--kind", "biblatex").code).toBeLessThan(2);
    const ris = made.file("more.ris", [
      "TY  - BOOK", "AU  - Adair, Mary", "TI  - Rivers of salt", "PY  - 2017", "DO  - https://doi.org/10.5555/SALT.17", "N1  - A second copy of the entry", "ER  - ",
      "TY  - BOOK", "AU  - Nisse, Oda", "TI  - The Ferry at Dusk", "PY  - 1987", "ER  - ", "",
    ].join("\n"));
    const report = takeover(made.root, made.file("a.docx", docx({ body: p(r("Salt and a ferry (Adair 2017; Nisse 1987).")) + list("Adair, Mary. 2017. Rivers of Salt.", "Nisse, Oda. 1987. The Ferry at Dusk.") })), "--library", ris);
    expect(report.libraries).toMatchObject([{ status: "imported", entries: 2, added: 1, held: 1 }]);
    expect(records(made.root, "sources")).toHaveLength(4);
    const [item] = items(made.root, "library_entry_in_project");
    expect(item.as_found).toContain("A second copy of the entry");
    expect(item.candidates).toEqual([titled(made.root, "Rivers of Salt")[0].id]);
    expect(report.takeover.groups.map((g: any) => g.reason)).toContain("library_entry_in_project");
    expect(recordProblems(made.root)).toEqual([]);
  });

  test("where two records hold the work, none is chosen and no third is made", () => {
    const made = project();
    const twice = made.file("twice.bib", `${LIBRARY}\n@book{adair-again, author = {Adair, Mary}, title = {Rivers of Salt}, date = {2017}}\n`);
    takeover(made.root, made.file("a.docx", docx({ body: p(r("Salt (Adair 2017).")) + list("Adair, Mary. 2017. Rivers of Salt.") })), "--library", twice);
    expect(titled(made.root, "Rivers of Salt")).toHaveLength(2);
    expect(records(made.root, "sources")).toHaveLength(4);
    expect(chapter(made.root).citations.map((c) => c.key)).toEqual(["?"]);
    expect(items(made.root, "list_entry_several")[0].candidates).toHaveLength(2);
    expect(items(made.root, "citation_list_entry_several")).toHaveLength(1);
  });

  test("a library that cannot be read stops the whole takeover", () => {
    const made = project();
    const kept = tree(made.root);
    const done = command(made.root, "takeover", made.file("a.docx", docx({ body: p(r("Salt.")) })), "--library", made.file("bad.bib", "@book{broken, title = {No end"));
    expect([done.code, done.err]).toEqual([5, expect.stringContaining("bad.bib cannot be read")]);
    expect(tree(made.root)).toEqual(kept);
  });
});

const NOTES: Parts = {
  body: [
    p(r("The toll was paid in salt.") + footnote(1)),
    p(r("The weirs were patched.") + footnote(2) + r(" They still are.") + footnote(3)),
    p(r("The locks had keepers.") + footnote(4) + endnote(1)),
    p(r("The keepers kept books.") + footnote(5)),
    p(r("One book survives.") + footnote(6) + endnote(2)),
    p(r("Nothing else does.") + footnote(7) + footnote(8) + footnote(9) + footnote(10)),
  ].join(""),
  footnotes: {
    1: "Mary Adair, Rivers of Salt (Eastham: Heron Press, 2017), 12.",
    2: "Ibid., 14–15.",
    3: "See Karl Brel, “Weirs of the North,” Journal of Invented Water 4, no. 2 (2001): 17.",
    4: "Adair, Rivers, 20; Brel, “Weirs of the North,” 21.",
    5: "Ibid.",
    6: "Lena Corso, Locks and Their Keepers (Eastham: Heron Press, 1999), which says the opposite.",
    7: "Ibid., 3.",
    8: "Corso, op. cit., 5.",
    9: "Mary Adair, Rivers of Salt and Sand (Eastham: Heron Press, 2017), 12.",
    10: "Mary Adair, Rivers of Salt (Eastham: Heron Press, 2018), 12.",
  },
  endnotes: { 1: "Brel, Weirs, 18.", 2: "Ibid." },
};

describe("typed footnotes and endnotes (US-099-AC12, BR-1508 to BR-1511, BR-1536)", () => {
  const made = project();
  const report = takeover(made.root, made.file("notes.docx", docx(NOTES)), "--library", made.file("refs.bib", LIBRARY));
  const copy = chapter(made.root);
  const text = copyText(made.root);
  const notes = Object.fromEntries(text.split("\n").flatMap((line) => {
    const found = /^\[\^([^\]]+)\]: (.*)$/.exec(line);
    return found ? [[found[1]!, found[2]!.replace(/ id="[^"]+"/g, "")]] : [];
  }));

  test("writes a note as citations only where every word is accounted for", () => {
    expect(notes["1"]).toBe('[@adair-salt page="12"]');
    expect(notes["2"]).toBe('[@adair-salt page="14–15"]');
    expect(notes["3"]).toBe('[@brel-weirs page="17" prefix="See"]');
    expect(notes["4"]).toBe('[@adair-salt page="20"; @brel-weirs page="21"]');
    expect(notes["en-1"]).toBe('[@brel-weirs page="18"]');
    // The endnote before the second endnote holds one citation; the footnotes between do not count.
    expect(notes["en-2"]).toBe("[@brel-weirs]");
  });

  test("keeps each other note exactly as typed, with candidates where a rule found any", () => {
    for (const label of ["5", "6", "7", "8", "9", "10"]) expect(notes[label]!.replace(/\\/g, "")).toBe(NOTES.footnotes![Number(label)]!);
    // `Ibid.` after two citations, and after a note that holds other words.
    expect(items(made.root, "note_ibid").map((i) => i.as_found).sort()).toEqual(["Ibid.", "Ibid., 3."]);
    const [words] = items(made.root, "note_reference_words");
    expect(words.as_found).toContain("which says the opposite");
    expect(words.candidates).toEqual([titled(made.root, "Locks and Their Keepers")[0].id]);
    // `op. cit.`, a longer title, and another year bind nothing.
    expect(items(made.root, "note_without_author_date").map((i) => i.as_found).sort())
      .toEqual([NOTES.footnotes![8], NOTES.footnotes![10], NOTES.footnotes![9]].sort());
    expect(report.bindings).toMatchObject({ notes_written: 6, notes_to_check: 3 });
    expect(report.counts).toMatchObject({ footnotes: 10, endnotes: 2, unclassified: 3 });
  });

  test("each written citation keeps the typed text, its rule, and a claim for its sentence", () => {
    const citations = records(made.root, "citations");
    expect(citations).toHaveLength(copy.citations.length);
    expect(citations.map((c) => c.as_found)).toContain("Mary Adair, Rivers of Salt (Eastham: Heron Press, 2017), 12.");
    expect(report.bindings.rows.map((x: any) => x.rule).sort()).toEqual(["full_reference", "full_reference", "ibid", "ibid", "short_form", "short_form", "short_form"]);
    expect(records(made.root, "claims").map((c) => c.text)).toContain("The toll was paid in salt.");
    expect(recordProblems(made.root)).toEqual([]);
  });

  test("with no library and no titled source, notes are listed and nothing is bound", () => {
    const bare = project();
    const plain = takeover(bare.root, bare.file("notes.docx", docx(NOTES)));
    expect(plain.bindings).toMatchObject({ notes_written: 0, notes_to_check: 0, rows: [] });
    expect(records(bare.root, "citations").filter((c) => c.source)).toEqual([]);
  });
});

const FIELDS: Parts = {
  body: [
    p(r("Salt paid the toll ") + field(zotero([{ itemData: { ...SALT, title: "Rivers of Salt" }, locator: "12" }]), "(Adair 2017, 12)") + r(".")),
    p(r("A ferry ran at dusk ") + control(`MENDELEY_CITATION_v3_${base64(JSON.stringify({ citationItems: [{ id: "a", itemData: FERRY }] }))}`, "(Nisse 1987)") + r(".")),
    p(r("It ran late ") + field(`ADDIN CSL_CITATION ${JSON.stringify({ citationItems: [{ itemData: FERRY, prefix: "see" }] })}`, "(see Nisse 1987)") + r(".")),
    p(r("The weirs held ") + field(`ADDIN EN.CITE <EndNote><Cite><Author>Brel</Author><Year>2001</Year><Pages>17</Pages><record><database path="C:\\Users\\someone\\lib.enl">lib.enl</database><ref-type name="Journal Article">17</ref-type><contributors><authors><author>Brel, Karl</author></authors></contributors><titles><title><style face="normal">Weirs of the North</style></title><secondary-title>Journal of Invented Water</secondary-title></titles><dates><year>2001</year></dates></record></Cite></EndNote>`, "(Brel 2001, 17)") + r(".")),
    p(r("The locks held too ") + `${fc("begin")}${instr("ADDIN EN.CITE ")}${fc("begin", `<w:fldData>${base64("<EndNote><Cite><record><ref-type name=\"Book\">6</ref-type><contributors><authors><author>Corso, Lena</author></authors></contributors><titles><title>Locks and Their Keepers</title></titles><dates><year>1999</year></dates></record></Cite></EndNote>\0")}</w:fldData>`)}${instr(" ADDIN EN.CITE.DATA ")}${fc("end")}${fc("separate")}${r("(Corso 1999)")}${fc("end")}` + r(".")),
    p(r("Someone edited this one ") + field(zotero([{ itemData: SALT }]), "(Adair 2017, 99, and others)") + r(".")),
    p(r("This one cannot be read ") + field("ADDIN ZOTERO_ITEM CSL_CITATION {not json}", "(Dune 2010)") + r(".")),
    p(field("ADDIN ZOTERO_BIBL {} CSL_BIBLIOGRAPHY", "Bibliography follows.")),
    list("Adair, Mary. 2017. Rivers of Salt.", "Nisse, Oda. 1987. The Ferry at Dusk.", "Brel, Karl. 2001. Weirs of the North.", "Corso, Lena. 1999. Locks and Their Keepers.", "Dune, Pat. 2010. Sluices."),
  ].join(""),
};

describe("embedded reference-manager fields (INT-04, BR-1504, BR-1507)", () => {
  const made = project();
  const report = takeover(made.root, made.file("fields.docx", docx(FIELDS)));
  const copy = chapter(made.root);

  test("writes each field whose text and data agree, from its data", () => {
    const written = copy.citations.map((c) => [c.key, c.locator?.value, c.prefix]);
    expect(written.slice(0, 5)).toEqual([
      ["adair2017", "12", undefined], ["nisse1987", undefined, undefined], ["nisse1987", undefined, "see"],
      ["brel2001", "17", undefined], ["corso1999", undefined, undefined],
    ]);
    expect(report.fields.map((f: any) => [f.tool, f.support, f.fields, f.written, f.left]).sort()).toEqual([
      ["endnote", "untested", 1, 1, 0], ["endnote", "untested", 1, 1, 0], ["mendeley", "untested", 1, 1, 0],
      ["mendeley", "untested", 1, 1, 0], ["zotero", "untested", 2, 1, 1],
    ]);
  });

  test("makes one provisional source for each work, which its list entry then binds to", () => {
    expect(report.bindings).toMatchObject({ field_sources: 4, list_entries: { bound: 4, several: 0 } });
    // Four from field data, and one for the list entry no field names.
    expect(records(made.root, "sources")).toHaveLength(5);
    for (const title of ["Rivers of Salt", "The Ferry at Dusk", "Weirs of the North", "Locks and Their Keepers"]) {
      expect(titled(made.root, title)).toMatchObject([{ admission: "candidate", intake: "parsed" }]);
    }
    // A path on someone's computer in the embedded data is copied nowhere.
    expect(Object.values(tree(made.root)).join("")).not.toContain("someone");
    expect(recordProblems(made.root)).toEqual([]);
  });

  test("where text and data disagree, keeps both and writes nothing from the data", () => {
    const [item] = items(made.root, "field_text_differs");
    expect(item.as_found).toBe('In the text: (Adair 2017, 12, and others)\nIn the field\'s data: Mary Adair, 2017, "Rivers of Salt", DOI 10.5555/salt.17'.replace("12, and others", "99, and others"));
    expect(item.candidates).toEqual([titled(made.root, "Rivers of Salt")[0].id]);
    expect(copyText(made.root)).toContain("and others");
  });

  test("lists a field it cannot decode, with why, and reads its text as typed", () => {
    const listed = items(made.root, "reference_field").map((i) => i.as_found).sort();
    expect(listed).toEqual([
      "zotero field: not decoded, because its data is not JSON that can be read",
      "zotero field: the tool's own reference list, whose text is read like any other",
    ]);
    expect(copy.citations.at(-1)!.key).toBe("dune2010");
  });

  test("a library entry takes the field's work by DOI, and a different value is shown, not applied", () => {
    const with_ = project();
    const bib = with_.file("refs.bib", LIBRARY);
    takeover(with_.root, with_.file("a.docx", docx({ body: p(r("Salt ") + field(zotero([{ itemData: { ...SALT, title: "Rivers of salt: a toll" } }]), "(Adair 2017)") + r(".")) })), "--library", bib);
    expect(records(with_.root, "sources")).toHaveLength(3);
    expect(chapter(with_.root).citations.map((c) => c.key)).toEqual(["adair-salt"]);
    expect(items(with_.root, "field_data_differs")[0].as_found).toContain("a toll");
    expect(titled(with_.root, "Rivers of Salt")).toHaveLength(1);
  });

  test("a field that names another work than the list does leaves the citation open", () => {
    const other = project();
    takeover(other.root, other.file("a.docx", docx({
      body: p(r("Salt ") + field(zotero([{ itemData: FERRY }]), "(Adair 2017)") + r(".")) + list("Adair, Mary. 2017. Rivers of Salt."),
    })));
    expect(chapter(other.root).citations.map((c) => c.key)).toEqual(["?"]);
    expect(items(other.root, "field_list_differs")[0].candidates).toHaveLength(2);
    expect(items(other.root, "citation_field_differs")[0].candidates).toHaveLength(2);
  });

  test("a field in running text whose words are part of the sentence is left as typed", () => {
    const narrative = project();
    takeover(narrative.root, narrative.file("a.docx", docx({ body: p(field(zotero([{ itemData: SALT }]), "Adair (2017)") + r(" says the toll was salt.")) })));
    expect(copyText(narrative.root)).toContain("says the toll was salt.");
    expect(copyText(narrative.root)).toContain("Adair (2017)");
    expect(items(narrative.root, "field_text_differs")).toHaveLength(1);
  });

  test("a note-style field that is a whole footnote is written, and ibid. follows it", () => {
    const noted = project();
    takeover(noted.root, noted.file("a.docx", docx({
      body: p(r("Salt.") + footnote(1)) + p(r("More salt.") + footnote(2)),
      footnotes: { 1: field(zotero([{ itemData: { ...SALT, publisher: "Heron Press" }, locator: "5" }]), "Mary Adair, Rivers of Salt (Heron Press, 2017), 5."), 2: "Ibid., 6." },
    })));
    expect(chapter(noted.root).citations.map((c) => [c.key, c.locator?.value])).toEqual([["adair2017", "5"], ["adair2017", "6"]]);
  });
});

describe("takeover --again (BR-1519, US-117-AC15)", () => {
  const made = project();
  const original = made.file("again.docx", docx({
    body: [
      p(r("The toll was paid in salt (Adair 2017, 12).") + footnote(1)),
      p(r("The weirs were patched (Brel 2001).") + footnote(2)),
      list("Adair, Mary. 2017. Rivers of Salt.", "Brel, Karl. 2001. Weirs of the North."),
    ].join(""),
    footnotes: { 1: "Lena Corso, Locks and Their Keepers (Eastham: Heron Press, 1999), 4.", 2: "Ibid., 5." },
  }));
  expect(command(made.root, "takeover", original).code).toBe(1);
  // The author's own work on the copy, and one record they retired.
  const [path] = Object.keys(tree(made.root)).filter((f) => f.startsWith("manuscript/"));
  writeFileSync(join(made.root, path!), tree(made.root)[path!]!.replace("were patched", "were often patched"));
  const kept = tree(made.root);
  const library = made.file("refs.bib", LIBRARY);

  test("without --again, a library is not read and nothing is written", () => {
    const done = command(made.root, "takeover", original, "--library", library);
    expect([done.code, done.out]).toEqual([0, expect.stringContaining("No library was read")]);
    expect(tree(made.root)).toEqual(kept);
  });

  test("adds the library and what the rules now bind, and changes no file it found", () => {
    const done = command(made.root, "takeover", original, "--library", library, "--again", "--format", "json");
    expect([done.code, done.err]).toEqual([1, ""]);
    const now = tree(made.root);
    for (const [file, text] of Object.entries(kept)) expect(now[file]).toBe(text);
    const added = Object.keys(now).filter((f) => !(f in kept));
    expect(added.filter((f) => !/^records\/(imports|sources|intake-items)\//.test(f))).toEqual([]);
    // The two works the takeover made from list entries stand; the library adds only the one it did not hold.
    expect(JSON.parse(done.out).body.libraries).toMatchObject([{ entries: 3, added: 1, held: 2 }]);
    expect(titled(made.root, "Locks and Their Keepers")).toHaveLength(1);
    expect(records(made.root, "sources")).toHaveLength(3);
    const reasons = JSON.parse(done.out).body.added.map((a: any) => a.reason).sort();
    // The full reference binds now, and so does the `ibid.` after it. Neither is written into the chapter.
    expect(reasons).toEqual(["again_citation", "again_citation"]);
    expect(items(made.root, "again_citation").map((i) => i.as_found).sort()).toEqual(["Ibid., 5.", expect.stringContaining("Lena Corso")]);
    expect(items(made.root, "again_citation").flatMap((i) => i.candidates)).toEqual(Array(2).fill(titled(made.root, "Locks and Their Keepers")[0].id));
    expect(recordProblems(made.root)).toEqual([]);
  });

  test("a second run adds nothing", () => {
    const held = tree(made.root);
    const done = command(made.root, "takeover", original, "--library", library, "--again");
    expect([done.code, done.out]).toEqual([0, expect.stringContaining("Nothing new to tell you")]);
    expect(tree(made.root)).toEqual(held);
  });

  test("a source made from a list entry already stands for its work, and another record of it is offered, never swapped in", () => {
    const later = project();
    const file = later.file("a.docx", docx({ body: p(r("Salt (Adair 2017).")) + list("Adair, Mary. 2017. Rivers of Salt.") }));
    takeover(later.root, file);
    const made_ = records(later.root, "sources")[0].id;
    const bib = later.file("refs.bib", "@book{eyre, author = {Eyre, Jo}, title = {Sluices}, date = {1988}}\n@book{adair-salt, author = {Adair, M.}, title = {Rivers of Salt}, date = {2017}}\n");
    const first = JSON.parse(command(later.root, "takeover", file, "--library", bib, "--again", "--format", "json").out).body;
    expect(first.libraries).toMatchObject([{ added: 1, held: 1 }]);
    expect(first.added).toEqual([]);

    // The author then imports another library themselves, which does make a second record.
    expect(command(later.root, "import", later.file("own.bib", "@book{adair-own, author = {Adair, Mary}, title = {Rivers of Salt}, date = {2017}}\n"), "--kind", "biblatex").code).toBeLessThan(2);
    const start = tree(later.root);
    const second = JSON.parse(command(later.root, "takeover", file, "--again", "--format", "json").out).body;
    const other = titled(later.root, "Rivers of Salt")[0].id;
    expect(second.added).toMatchObject([{ reason: "again_list_entry", candidates: [other, made_] }]);
    for (const [name, text] of Object.entries(start)) expect(tree(later.root)[name]).toBe(text);
    expect(chapter(later.root).citations.map((c) => c.key)).toEqual(["adair2017"]);
  });

  test("a citation the author retired is not raised again", () => {
    const retired = project();
    const bib = retired.file("refs.bib", LIBRARY);
    const file = retired.file("a.docx", docx({ body: p(r("Salt.") + footnote(1)), footnotes: { 1: "Mary Adair, Rivers of Salt (Eastham: Heron Press, 2017), 3." } }));
    takeover(retired.root, file, "--library", bib);
    const [citation] = records(retired.root, "citations");
    expect(command(retired.root, "retire", citation.id, "--reason", "Not a citation.", "--actor", "person:A. Writer").code).toBeLessThan(2);
    const held = tree(retired.root);
    expect(command(retired.root, "takeover", file, "--library", bib, "--again").code).toBe(0);
    expect(tree(retired.root)).toEqual(held);
  });

  test("a changed original is still only reported", () => {
    const changed = made.file("again.docx", docx({ body: p(r("Another text altogether.")) }));
    const held = Object.keys(tree(made.root)).length;
    const done = command(made.root, "takeover", changed, "--again", "--library", library);
    expect([done.code, done.out]).toEqual([1, expect.stringContaining("The change is not applied")]);
    expect(Object.keys(tree(made.root)).length).toBe(held + 1);
  });

  test("planning the same bytes again is repeatable apart from the identifiers, and writes no chapter or setting", () => {
    const fields = project();
    takeover(fields.root, fields.file("fields.docx", docx(FIELDS)));
    const plan = () => {
      let n = 0;
      return planTakeover({
        content: readProject(fields.root), file: { name: "fields.docx", bytes: docx(FIELDS) }, again: true,
        actor: { kind: "software", name: "test" }, now: new Date("2026-01-02T03:04:05Z"), token: () => String(++n).padStart(20, "0"), version: "0",
      });
    };
    expect(plan()).toEqual(plan());
    expect(plan()).toMatchObject({ status: "again", files: [] });
  });
});

describe("the binding rules themselves", () => {
  const work = (record: object, id = "src-1"): Work => ({ id, key: id, descriptions: [described(record as any)], entries: [] });
  const salt = {
    type: "book", title: { value: "Rivers of Salt" }, contributions: [{ role: "author", as_printed: { family: "Adair", given: "Mary" } }],
    issued: { edtf: "2017" }, bib: [{ name: "publisher", value: { value: "Heron Press" } }],
  };

  test("a title must stand as a whole part of a list entry", () => {
    const names = (entry: string) => entryNames(entry, "Adair", "2017", described(salt as any));
    expect(names("Adair, Mary. 2017. Rivers of Salt. Heron Press.")).toBe(true);
    expect(names("Adair, Mary. 2017. “Rivers of Salt.” Water 1.")).toBe(true);
    expect(names("Adair, Mary. 2017. Rivers of Salt and Sand.")).toBe(false);
    expect(names("Adair, Mary. 2017. Old Rivers of Salt.")).toBe(false);
    expect(names("Adair, Mary. 2017. Lakes: Rivers of Salt.")).toBe(false);
    expect(names("Adair, Mary. 2017. Rivers of Salt. https://doi.org/10.9999/another.")).toBe(true);
  });

  test("equal identifiers decide, and what conflicts is only possible", () => {
    const base = described(salt as any);
    const chapterOf = described({ ...salt, type: "chapter", title: { value: "Brine" }, identifiers: [{ scheme: "isbn", value: "978-0-00-000000-2" }] } as any);
    const book = described({ ...salt, identifiers: [{ scheme: "isbn", value: "9780000000002" }] } as any);
    expect(compareWorks(chapterOf, book)).toBe("possible");
    expect(compareWorks(base, book)).toBe("same");
    expect(compareWorks(base, described({ ...salt, type: "article-journal" } as any))).toBe("possible");
    expect(compareWorks({ ...base, dois: ["10.1/a"] }, { ...base, dois: ["10.1/b"] })).toBe("different");
    expect(compareWorks(base, described({ ...salt, issued: { edtf: "2018" } } as any))).toBe("different");
  });

  test("a note binds only with every word accounted for, and a short form only to a source cited earlier", () => {
    const context = { works: [work(salt)], cited: new Set<string>(), previousCandidates: [] };
    expect(bindNote("M. Adair, Rivers of Salt (Heron Press, 2017), 9.", context)).toMatchObject({ state: "bound", parts: [{ rule: "full_reference", locator: "9" }] });
    expect(bindNote("Mary Adair, Rivers of Salt (Heron Press, 2017), 9, disputed.", context)).toMatchObject({ state: "ambiguous", reason: "note_reference_words" });
    expect(bindNote("Adair, Rivers, 9.", context)).toMatchObject({ state: "ambiguous", reason: "note_reference_several" });
    expect(bindNote("Adair, Rivers, 9.", { ...context, cited: new Set(["src-1"]) })).toMatchObject({ state: "bound", parts: [{ rule: "short_form", locator: "9" }] });
    expect(bindNote("Adair, Salt, 9.", { ...context, cited: new Set(["src-1"]) })).toEqual({ state: "unclassified" });
    const long = [work({ ...salt, title: { value: "The Rivers of Salt" } })];
    expect(bindNote("Adair, The, 9.", { ...context, works: long, cited: new Set(["src-1"]) })).toEqual({ state: "unclassified" });
    expect(bindNote("ibid, 9", { ...context, previous: "src-1" })).toEqual({ state: "unclassified" });
    expect(bindNote("a.a.O., 9.", { ...context, previous: "src-1" })).toEqual({ state: "unclassified" });
    expect(segments("A, “One; two,” 3; B (x; y), 4.")).toEqual(["A, “One; two,” 3", "B (x; y), 4."]);
  });

  test("a short form names every author or says et al.", () => {
    const authors = (...names: string[]) => names.map((family) => ({ role: "author", as_printed: { family } }));
    const pair = work({ ...salt, title: { value: "History of Weirs" }, contributions: authors("Smith", "Jones") });
    const context = { works: [pair], cited: new Set(["src-1"]), previousCandidates: [] };
    expect(bindNote("Smith, History, 45.", context)).toEqual({ state: "unclassified" });
    expect(bindNote("Smith and Jones, History, 45.", context)).toMatchObject({ state: "bound" });
    expect(bindNote("Smith et al., History, 45.", context)).toMatchObject({ state: "bound" });
  });

  test("where two works fit a short form and an earlier note was left as typed, neither is bound", () => {
    const one = (id: string, title: string) => work({ ...salt, title: { value: title }, contributions: [{ role: "author", as_printed: { family: "Smith" } }] }, id);
    const context = { works: [one("src-1", "History of Weirs"), one("src-2", "History of Locks")], cited: new Set(["src-1"]), previousCandidates: [] };
    expect(bindNote("Smith, History, 45.", context)).toMatchObject({ state: "bound", parts: [{ work: { id: "src-1" } }] });
    expect(bindNote("Smith, History, 45.", { ...context, earlierUnbound: true }))
      .toEqual({ state: "ambiguous", reason: "note_reference_several", candidates: ["src-1", "src-2"] });
    // Where only one work fits, a note left as typed says nothing against it.
    expect(bindNote("Smith, History of Weirs, 45.", { ...context, earlierUnbound: true })).toMatchObject({ state: "bound" });
  });

  test("takeover tells a later short form that a full reference was left as typed", () => {
    const made = project();
    const library = made.file("two.bib", [
      "@book{smith-weirs, author = {Smith, Ann}, title = {History of Weirs}, date = {2001}, publisher = {Heron Press}}",
      "@book{smith-locks, author = {Smith, Ann}, title = {History of Locks}, date = {2002}, publisher = {Heron Press}}",
    ].join("\n"));
    takeover(made.root, made.file("a.docx", docx({
      body: p(r("Weirs.") + footnote(1)) + p(r("Locks.") + footnote(2)) + p(r("Again.") + footnote(3)),
      footnotes: {
        1: "Ann Smith, History of Weirs (Heron Press, 2001), 3.",
        2: "Ann Smith, History of Locks (Heron Press, 2002), 4, a disputed reading.",
        3: "Smith, History, 45.",
      },
    })), "--library", library);
    // The second note stays as typed, its parenthesis listed as unresolved; the third binds nothing.
    expect(chapter(made.root).citations.flatMap((c) => (c.key === "?" ? [] : [[c.key, c.locator?.value]]))).toEqual([["smith-weirs", "3"]]);
    expect(items(made.root, "note_reference_several").map((i) => [i.as_found, i.candidates.length])).toEqual([["Smith, History, 45.", 2]]);
  });
});
