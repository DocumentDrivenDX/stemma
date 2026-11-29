// An invented book for the chapter-build tests, over the project of
// source-view-fixture.ts: two chapters that use every block and inline form of
// CONTRACT-006 E. Nothing here is a real source.
import { type Corpus, canonical, loadCorpus } from "@stemma/records";
import { AT, citation, content, project, type Rec, standard } from "./source-view-fixture.ts";

export const FIRST = "chp-aaaaaaaaaaaa";
export const SECOND = "chp-bbbbbbbbbbbb";
const bytes = (text: string) => new TextEncoder().encode(text);

export const chapterRecord = (id: string, order: number, more: Rec = {}): Rec => ({
  schema: "stemma.record/0", id, kind: "chapter", created: { at: AT, by: { kind: "person", name: "Author" } },
  title: `Chapter ${order}`, order, matter: "body", manuscript_path: `manuscript/${id}.md`, ...more,
});

export const CHAPTER_ONE = [
  "# The Reef {#sec-reef}",
  "",
  "The reef was *old*, and **very *old* indeed**.  ",
  "A second line follows the break[@volume1850 page=\"2\" id=\"cit-onepage00001\"].",
  "",
  "A footnote stands here.[^a] An endnote stands there.[^en-b] Two works agree [@other1850 page=\"4\"] [@volume1850 page=\"3\"].",
  "",
  "[^a]: See [@other1850 page=\"7\" prefix=\"especially\"], which disagrees.",
  "",
  "[^en-b]: The endnote cites [@volume1850 page=\"1\"].",
  "",
  "> A quoted paragraph.",
  "{lang=\"ar\" dir=\"rtl\"}",
  "",
  "A word in Hebrew, [שלום]{lang=\"he\" dir=\"rtl\"}.[^c]",
  "",
  "[^c]: A greeting.",
  "",
  "1. First item[]{.index term=\"reefs\"}",
  "2. Second item",
  "",
  "- A bullet",
  "",
  "    with a second paragraph",
  "",
  "::: figure {#fig-map sha256=\"" + "b".repeat(64) + "\" media=\"image/png\" alt=\"A map of the invented reef\"}",
  "The reef from above.",
  ":::",
  "",
  "::: table {#tbl-depths}",
  "| Place | Depth |",
  "|:--|--:|",
  "| North | 3 |",
  "Depths at two places.",
  ":::",
  "",
  "See Figure [](#fig-map){.ref form=\"number\"} and Table [](#tbl-depths){.ref form=\"number\"} on page [](#sec-reef){.ref form=\"page\"}.",
  "",
].join("\n");

export const CHAPTER_TWO = [
  "# The Lagoon",
  "",
  "::: unconverted {id=\"itm-aaaaaaaaaaaa\"}",
  "| a table | takeover kept |",
  ":::",
  "",
  "::: alternatives {#alt-other}",
  "Another reading is possible.[^en-d]",
  "",
  "[^en-d]: Possibly.",
  ":::",
  "",
].join("\n");

export interface BookChange {
  chapters?: Record<string, string>;
  records?: Rec[];
  settings?: Rec;
}

/** The book, with the standard passages and the one citation record, which names a passage on page 2. */
export function bookCorpus(change: BookChange = {}): Corpus {
  const { one, two, note } = standard();
  const chapters = change.chapters ?? { [FIRST]: CHAPTER_ONE, [SECOND]: CHAPTER_TWO };
  const made = content(project({
    records: [one, two, note, citation("cit-onepage00001", one), ...Object.keys(chapters).map((id, i) => chapterRecord(id, i + 1)), ...change.records ?? []],
  }));
  made.settings = {
    path: "stemma.json",
    bytes: bytes(canonical({ schema: "stemma.project/0", format: 0, project_id: "sourceviewtest", ...change.settings })),
  };
  made.manuscript = Object.entries(chapters).map(([id, text]) => ({ path: `manuscript/${id}.md`, bytes: bytes(text) }));
  return loadCorpus(made);
}

/** A project of the same files, to be written to disk. */
export function bookFiles(change: BookChange = {}): { path: string; bytes: Uint8Array }[] {
  const corpus = bookCorpus(change);
  return [corpus.settings, ...corpus.records.filter((f) => !f.path.startsWith("sources/")), ...corpus.sources, ...corpus.manuscript]
    .map((f) => ({ path: f.path, bytes: f.bytes! }));
}
