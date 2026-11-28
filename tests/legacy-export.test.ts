// US-015 and CONTRACT-003 D, E: exporting edited records, other records, and
// other formats, with what the file cannot hold listed. Every name, title, and
// entry here is invented.
import { describe, expect, test } from "bun:test";
import { exportLibrary, type LossItem } from "../packages/intake/src/legacy-export.ts";
import { importLibrary, parseLibrary } from "../packages/intake/src/legacy-import.ts";
import { mapEntry } from "../packages/intake/src/legacy-map.ts";
import type { LegacyFormat } from "../packages/intake/src/legacy.ts";
import { canonical, isObject, type JsonObject, parseJson, recordPath, validateRecord } from "../packages/records/src/index.ts";
import { information, jsonInformation } from "./legacy-compare.ts";

const FORMATS: LegacyFormat[] = ["biblatex", "csl_json", "ris"];
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : []);

let n = 0;
function load(format: LegacyFormat, text: string, keysInUse: string[] = []) {
  const result = importLibrary(new TextEncoder().encode(text), {
    format, fileName: "library", at: "2026-11-26T10:00:00Z", actor: { kind: "software", name: "test" },
    newId: (prefix) => `${prefix}${String(++n).padStart(20, "0")}`, keysInUse,
  });
  if (result.status !== "imported") throw new Error(JSON.stringify(result));
  const [batch, ...sources] = [result.batch, ...result.sources].map((r) => parseJson(canonical(r)).value as JsonObject);
  return { batch: batch!, sources };
}

/** Records as a project loads them. An edit must still be a valid record. */
const files = (records: JsonObject[]) => records.map((data) => {
  const checked = validateRecord(data, recordPath(String(data.kind), String(data.id)));
  expect(checked.problems).toEqual([]);
  return { data, references: checked.references };
});

function written(format: LegacyFormat, records: JsonObject[], batch?: JsonObject) {
  const result = exportLibrary({ format, records: files(records), ...(batch ? { batch: String(batch.id) } : {}) });
  if (result.status !== "written") throw new Error(JSON.stringify(result));
  return result;
}

/** What a library file says, as the record fields its entries map to. */
const mapped = (format: LegacyFormat, text: string) => parseLibrary(format, text).entries.map((e) => mapEntry(format, e.type, e.fields).record);
const fieldsOf = (format: LegacyFormat, text: string, entry = 0) => parseLibrary(format, text).entries[entry]!.fields.map((f) => [f.name, f.value]);
const keysOf = (format: LegacyFormat, text: string) => parseLibrary(format, text).entries.map((e) => e.key);
const itemsFor = (loss: { records: { record: string; items: LossItem[] }[] }, record: unknown) =>
  loss.records.find((r) => r.record === record)?.items ?? [];
const summary = (items: LossItem[]) => items.map((i) => `${i.class} ${i.path}`).sort();

const LIBRARIES: Record<LegacyFormat, string> = {
  biblatex: String.raw`% Invented library.
@string{ijw = {Invented Journal of Water}}
@article{adair2017,
  author = {Adair, John}, title = {Rivers and \emph{Their} Names},
  journal = ijw, year = 2017, month = mar, pages = {4--9}, x-shelf = {R4},
}
@book{corso2001, title = {Locks}, publisher = {Invented Press}, date = {2001}}
`,
  csl_json: `[
  {"id": "adair2017", "type": "article-journal", "title": "Rivers and Their Names", "author": [{"family": "Adair", "given": "John", "dropping-particle": "of"}],
   "container-title": "Invented Journal of Water", "issued": {"date-parts": [[2017, 3]]}, "page": "4-9", "x-shelf": "R4", "volume": 2.50},
  {"id": "corso2001", "type": "book", "title": "Locks", "publisher": "Invented Press"}
]
`,
  ris: `TY  - JOUR
ID  - adair2017
AU  - Adair, John
TI  - Rivers and Their Names
JO  - Invented Journal of Water
Y1  - 2017/03//
SP  - 4
EP  - 9
Z9  - R4
ER  -

TY  - BOOK
ID  - corso2001
TI  - Locks
PB  - Invented Press
ER  -
`,
};

/** A person's edit: a new title, a second author, a new page range, and a new date. */
function edit(record: JsonObject): JsonObject {
  const bib = list(record.bib).map((b) => (b.name === "page" ? { name: "page", value: { value: "40-57" } } : b));
  return {
    ...record,
    title: { value: "Rivers {of} the North: 50% of A_B & C #1" },
    contributions: [...list(record.contributions), { lid: "n9", role: "author", as_printed: { family: "Brel", given: "Karen", particle: "van der", suffix: "Jr" } }],
    issued: { edtf: "2019-04-02" },
    bib,
  };
}

describe("CONTRACT-003 D: export after edits", () => {
  for (const format of FORMATS) {
    test(`${format}: edited values are written, and every other field stays as it was`, () => {
      const { batch, sources } = load(format, LIBRARIES[format]);
      const [adair, corso] = sources;
      const edited = edit(adair!);
      const { text, loss } = written(format, [batch, edited, corso!], batch);
      const back = mapped(format, text)[0]!;
      expect(back.title).toEqual(edited.title!);
      expect(back.issued).toEqual(edited.issued!);
      expect(list(back.bib).find((b) => b.name === "page")!.value).toEqual({ value: "40-57" });
      expect(list(back.bib).find((b) => b.name === "container-title")!.value).toEqual({ value: "Invented Journal of Water" });
      // RIS has no tag for a name particle, so it stays in the family name and is said.
      if (format === "ris") expect(summary(itemsFor(loss, adair!.id))).toContain("approximated contributions/author");
      else expect(list(back.contributions).map((c) => c.as_printed)).toEqual(list(edited.contributions).map((c) => c.as_printed!));

      // Nothing else of this entry changed, and the other entry is the same information.
      const changed = format === "biblatex" ? ["title", "author", "date", "year", "month", "pages"]
        : format === "ris" ? ["TI", "AU", "Y1", "SP", "EP"] : ["title", "author", "issued", "page"];
      const rest = (source: string) => fieldsOf(format, source).filter(([name]) => !changed.includes(name!)).sort();
      expect(rest(text)).toEqual(rest(LIBRARIES[format]));
      expect(fieldsOf(format, text, 1).sort()).toEqual(fieldsOf(format, LIBRARIES[format], 1).sort());
      expect(text).not.toContain("Rivers and");
    });

    test(`${format}: an unedited batch is the same information, with nothing lost`, () => {
      const { batch, sources } = load(format, LIBRARIES[format]);
      const { text, loss } = written(format, [batch, ...sources], batch);
      expect(information(format, text)).toEqual(information(format, LIBRARIES[format]));
      expect(loss.records).toEqual([]);
    });
  }

  const pandoc = Bun.which("pandoc");
  test.skipIf(!pandoc)("a second reader, Pandoc, reads the generated BibLaTeX values", () => {
    const { batch, sources } = load("biblatex", LIBRARIES.biblatex);
    const { text } = written("biblatex", [batch, edit(sources[0]!), sources[1]!], batch);
    const done = Bun.spawnSync([pandoc!, "-f", "biblatex", "-t", "csljson"], { stdin: new TextEncoder().encode(text) });
    expect(done.exitCode).toBe(0);
    const read = (JSON.parse(done.stdout.toString()) as JsonObject[]).find((item) => item.id === "adair2017")!;
    // Pandoc may mark capitals it protects, so only the words are compared.
    expect(String(read.title).replace(/<[^>]*>/g, "").toLowerCase()).toBe("rivers {of} the north: 50% of a_b & c #1");
    expect(read.author).toMatchObject([{ family: "Adair", given: "John" }, { family: "Brel", given: "Karen", suffix: "Jr" }]);
    expect(read.issued).toEqual({ "date-parts": [[2019, 4, 2]] });
    expect(String(read.page).replace("–", "-")).toBe("40-57");
  });

  test("a value written under another name, and a dropped detail, are said", () => {
    const { batch, sources } = load("biblatex", LIBRARIES.biblatex);
    const [adair] = sources;
    const { text, loss } = written("biblatex", [batch, edit(adair!)], batch);
    // `journal` was not edited, so it keeps its name and its expanded macro.
    expect(fieldsOf("biblatex", text).find(([name]) => name === "journal")![1]).toBe("Invented Journal of Water");
    expect(fieldsOf("biblatex", text).map(([name]) => name)).not.toContain("month");
    expect(summary(itemsFor(loss, adair!.id))).toEqual(expect.arrayContaining([
      "representation_change issued", "approximated title",
    ]));

    const csl = load("csl_json", LIBRARIES.csl_json);
    const names = written("csl_json", [csl.batch, edit(csl.sources[0]!)], csl.batch);
    expect(names.text).not.toContain("dropping-particle\": \"of\"");
    expect(itemsFor(names.loss, csl.sources[0]!.id).filter((i) => i.path === "contributions/author").map((i) => i.class)).toEqual(["approximated"]);
  });

  test("a removed value leaves the file and is listed", () => {
    const { batch, sources } = load("ris", LIBRARIES.ris);
    const record = { ...sources[0]! };
    delete record.title;
    const { text, loss } = written("ris", [batch, record], batch);
    expect(text).not.toContain("Rivers");
    expect(summary(itemsFor(loss, record.id))).toEqual(["unrepresented title"]);
  });

  test("the record wins a preserved field it now fills, and an alternative that stays is reported", () => {
    const original = "@book{a, journaltitle = {First}, journal = {Second}, series = unknownmacro}\n";
    const { batch, sources } = load("biblatex", original);
    const bib = [{ name: "container-title", value: { value: "Edited" } }, { name: "collection-title", value: { value: "A Series" } }];
    const { text, loss } = written("biblatex", [batch, { ...sources[0]!, bib }], batch);
    expect(fieldsOf("biblatex", text)).toEqual([["journaltitle", "Edited"], ["journal", "Second"], ["series", "A Series"]]);
    expect(summary(itemsFor(loss, sources[0]!.id))).toEqual(["approximated legacy/journal", "unrepresented legacy/series"]);
    // No note repeats a value.
    expect(JSON.stringify(loss)).not.toMatch(/Second|unknownmacro|Edited/);
  });

  test("a value with no home in the format is listed, and the stale one is not written", () => {
    const { batch, sources } = load("ris", "TY  - BOOK\nSN  - 1234-567X\nER  - \n");
    const identifiers = [{ scheme: "issn", value: "8765-4321" }, { scheme: "isbn", value: "9780000000002" }, { scheme: "hdl", value: "x/1" }];
    const dates = [{ variable: "original-date", date: { edtf: "1901" } }];
    const { text, loss } = written("ris", [batch, { ...sources[0]!, identifiers, dates }], batch);
    expect(fieldsOf("ris", text)).toEqual([["SN", "8765-4321"]]);
    expect(summary(itemsFor(loss, sources[0]!.id))).toEqual(["unrepresented dates/original-date", "unrepresented identifiers/hdl", "unrepresented identifiers/isbn"]);
  });

  test("a renamed key is written, and an entry that names the old one is reported", () => {
    const { batch, sources } = load("biblatex", "@book{old, title = {Whole}}\n@incollection{part, crossref = {old}, title = {Part}}\n");
    const [whole, part] = sources;
    const { text, loss } = written("biblatex", [batch, { ...whole!, citation_key: "new", key_aliases: ["old"] }, part!], batch);
    expect(keysOf("biblatex", text)).toEqual(["new", "part"]);
    expect(summary(itemsFor(loss, whole!.id))).toEqual(["representation_change citation_key", "unrepresented key_aliases"]);
    expect(summary(itemsFor(loss, part!.id))).toEqual(["approximated legacy/crossref"]);
  });

  test("a changed type is written as the format's own", () => {
    for (const format of FORMATS) {
      const { batch, sources } = load(format, LIBRARIES[format]);
      const { text, loss } = written(format, [batch, sources[0]!, { ...sources[1]!, type: "report" }], batch);
      expect(mapped(format, text)[1]!.type).toBe("report");
      expect(itemsFor(loss, sources[1]!.id)).toEqual([]);
    }
  });

  test.each([
    ["braces } that { do not pair", "approximated"],
    ["a back\\slash, a ~ tilde, and a ^ hat", "approximated"],
    ["dashes -- and --- and ``quotes''", undefined],
    ["line one\nAU  - not a tag\nline three", "approximated"],
  ])("hostile text %j stays one value in every format", (value, tex) => {
    for (const format of FORMATS) {
      const { batch, sources } = load(format, LIBRARIES[format]);
      const { text, loss } = written(format, [batch, { ...sources[1]!, title: { value } }], batch);
      const parsed = parseLibrary(format, text);
      expect([parsed.faults, parsed.entries.length]).toEqual([[], 1]);
      expect(list(mapped(format, text)[0]!.contributions)).toEqual([]);
      const back = mapped(format, text)[0]!.title as JsonObject | undefined;
      // Whatever does not read back as written is said.
      if (back?.value !== value) expect(summary(itemsFor(loss, sources[1]!.id))).toContain("approximated title");
      else expect(itemsFor(loss, sources[1]!.id)).toEqual([]);
      if (format === "csl_json") expect(back).toEqual({ value });
      if (format === "biblatex" && tex === undefined) expect(back).toEqual({ value });
    }
  });

  test.each([
    { family: "van Gogh", given: "Vincent" },
    { family: "Brel", given: "Karen", particle: "van der" },
    { family: "Smith and Sons", given: "A. B." },
    { family: "Adair" },
    { family: "Adair", given: "John", suffix: "III" },
    { literal: "Office of Water, Land, and Air" },
    { literal: "others" },
  ])("the BibLaTeX name %j reads back as the record holds it", (name) => {
    const source = {
      schema: "stemma.record/0", id: "src-00000000000000000001", kind: "source", intake: "parsed", admission: "candidate",
      created: { at: "2026-11-26T10:00:00Z", by: { kind: "person", name: "a" } },
      contributions: [{ lid: "n1", role: "author", as_printed: name }],
    } as JsonObject;
    const { text, loss } = written("biblatex", [source]);
    expect(list(mapped("biblatex", text)[0]!.contributions).map((c) => c.as_printed)).toEqual([name]);
    expect(loss.records).toEqual([]);
  });
});

describe("CONTRACT-003 E: records made in Stemma, other formats, and the loss report", () => {
  const created = { at: "2026-11-26T10:00:00Z", by: { kind: "person", name: "a" } };
  const source: JsonObject = {
    schema: "stemma.record/0", id: "src-00000000000000000001", kind: "source", created, intake: "parsed", admission: "admitted",
    citation_key: "dunmore1998", type: "article-journal", title: { value: "Sluices", lang: "en" },
    contributions: [{ lid: "n1", role: "author", as_printed: { family: "Dunmore", given: "Pia" } }],
    issued: { edtf: "1998-04" }, bib: [{ name: "container-title", value: { value: "Invented Water" } }],
    identifiers: [{ scheme: "doi", value: "10.5555/invented.9" }], tags: ["position:critic"],
  };
  const passage: JsonObject = { schema: "stemma.record/0", id: "psg-00000000000000000001", kind: "passage" };
  const note: JsonObject = { schema: "stemma.record/0", id: "nte-00000000000000000001", kind: "note" };
  const links = [
    { data: passage, references: [{ field: "/source", id: String(source.id) }] },
    { data: note, references: [{ field: "/passages/0", id: String(passage.id) }] },
  ];

  for (const format of FORMATS) {
    test(`${format}: a record no library held is generated and reads back`, () => {
      const result = exportLibrary({ format, records: [...files([source]), ...links], unreadable: ["records/sources/src-bad.json"] });
      if (result.status !== "written") throw new Error(result.status);
      const back = mapped(format, result.text)[0]!;
      expect(back.type).toBe("article-journal");
      expect(back.title).toEqual({ value: "Sluices" });
      expect(back.issued).toEqual(source.issued!);
      expect(back.bib).toEqual(source.bib!);
      expect(back.identifiers).toEqual(source.identifiers!);
      expect(list(back.contributions)).toEqual(list(source.contributions));
      expect(keysOf(format, result.text)).toEqual(["dunmore1998"]);
      expect(summary(itemsFor(result.loss, source.id))).toEqual([
        "unrepresented admission", "unrepresented nte-00000000000000000001", "unrepresented psg-00000000000000000001",
        "unrepresented tags", "unrepresented title/lang",
      ]);
      expect(summary(itemsFor(result.loss, "records/sources/src-bad.json"))).toEqual(["unrepresented "]);
    });
  }

  for (const from of FORMATS) {
    for (const to of FORMATS.filter((f) => f !== from)) {
      test(`${from} to ${to}: what the records hold is carried, and the rest is listed`, () => {
        const { batch, sources } = load(from, LIBRARIES[from]);
        const { text, loss } = written(to, [batch, ...sources], batch);
        const [adair, corso] = mapped(to, text);
        expect(adair!.title).toEqual(sources[0]!.title!);
        expect(adair!.issued).toEqual(sources[0]!.issued!);
        expect(corso!.title).toEqual({ value: "Locks" });
        expect(keysOf(to, text)).toEqual(["adair2017", "corso2001"]);
        const shelf = from === "ris" ? "Z9" : "x-shelf";
        expect(summary(itemsFor(loss, sources[0]!.id))).toContain(`unrepresented legacy/${from}/${shelf}`);
        // No field of the other format is written into this one.
        expect(text).not.toContain(shelf);
        if (from === "biblatex") expect(summary(itemsFor(loss, batch.id))).toEqual(["unrepresented blocks"]);
      });
    }
  }

  test("keyless and colliding records get their record ID, and the key's owner keeps it", () => {
    const first = load("biblatex", "@book{same, title = {One}}\n@book{twice, title = {Two}}\n@book{twice, title = {Three}}\n");
    // Imported again, so every key is in use.
    const second = load("biblatex", "@book{same, title = {Four}}\n", ["same", "twice"]);
    const records = [first.batch, ...first.sources, second.batch, ...second.sources, source];
    const { text, loss } = written("biblatex", records);
    expect(keysOf("biblatex", text)).toEqual(["same", "twice", "twice", String(second.sources[0]!.id), "dunmore1998"]);
    expect(summary(itemsFor(loss, second.sources[0]!.id))).toEqual(["representation_change citation_key"]);
    // The batch alone still has the keys its file had.
    expect(keysOf("biblatex", written("biblatex", records, second.batch).text)).toEqual(["same"]);
  });

  test("a CSL-JSON id that is a number stays a number", () => {
    const original = '[{"id": 7, "type": "book", "title": "Fords"}]\n';
    const { batch, sources } = load("csl_json", original);
    expect(jsonInformation(written("csl_json", [batch, ...sources], batch).text)).toBe(jsonInformation(original));
  });

  test("without a batch, every source not retired is written, with the format's own file content", () => {
    const bib = load("biblatex", LIBRARIES.biblatex);
    const ris = load("ris", "Provider: Invented\n\nTY  - BOOK\nTI  - Weirs\nER  - \n");
    const retired: JsonObject = { ...bib.sources[1]!, retired: { reason: "x", stamp: created } };
    const { text, entries, loss } = written("biblatex", [bib.batch, bib.sources[0]!, retired, ris.batch, ...ris.sources]);
    expect(entries).toBe(2);
    expect(text).toContain("% Invented library.");
    expect(text).toContain("@string{ijw");
    expect(text).not.toContain("Provider");
    expect(mapped("biblatex", text).map((r) => (r.title as JsonObject).value)).toEqual(["Rivers and Their Names", "Weirs"]);
    expect(summary(itemsFor(loss, ris.batch.id))).toEqual(["unrepresented blocks"]);
    expect(summary(itemsFor(loss, retired.id))).toEqual(["unrepresented "]);
  });

  test("a batch that is not a library import is refused", () => {
    expect(exportLibrary({ format: "ris", batch: "imp-nothing", records: [] })).toEqual({ status: "unknown_batch", batch: "imp-nothing" });
    const docx = { data: { kind: "import_batch", id: "imp-00000000000000000009", format: "docx" } as JsonObject, references: [] };
    expect(exportLibrary({ format: "ris", batch: "imp-00000000000000000009", records: [docx] }).status).toBe("unknown_batch");
  });
});
