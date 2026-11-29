// The chapter files in the manuscript browser (CONTRACT-005 L, "The chapter
// files"): each citation opens a view of what the chapter cites now, and every
// doubt takes the highlight away. All text is invented.
import { describe, expect, test } from "bun:test";
import type { ChapterCitation, ChaptersView, ManuscriptView } from "@stemma/core";
import { type Export, exportGraph, FILES, servedData } from "@stemma/graph";
import { buildBook, manuscriptView } from "@stemma/publish";
import type { Corpus } from "@stemma/records";
import { answersOf } from "@stemma/server";
import { CHAPTER, CLAIM, one, RECORDS, takenOver, TEXT_OF_CHAPTER, two } from "./chapter-view-fixture.ts";
import { OTHER, type Rec, VOLUME } from "./source-view-fixture.ts";

const VERSION = "9.9.9-test";
const port = (corpus: Corpus) => (exported: Parameters<typeof manuscriptView>[2]) => manuscriptView(corpus, [], exported);
const exported = (corpus: Corpus, more: { sourceViewsCap?: number; manuscriptCap?: number } = {}): Export =>
  exportGraph(corpus, { version: VERSION, ...more, manuscript: port(corpus) });
const chaptersOf = (corpus: Corpus): ChaptersView => exported(corpus).manuscript.chapters!;
const all = (view: ChaptersView): ChapterCitation[] => view.notes.flatMap((n) => n.citations);
const of = (view: ChaptersView, id: string): ChapterCitation => all(view).find((c) => c.view.id === id)!;
const words = (citation: ChapterCitation) => (citation.text ?? []).map((r) => r.text).join("");
const change = (id: string, more: Rec): Rec[] => RECORDS.map((r) => (r.id === id ? { ...r, ...more } : r));

describe("each citation opens what the chapter cites now", () => {
  const corpus = takenOver();
  const view = chaptersOf(corpus);

  test("only a citation that agrees with its passage is highlighted, and each other says why", () => {
    expect(view.state).toBe("read");
    expect(view.problems.filter((p) => !p.startsWith("note"))).toEqual([]);
    expect(Object.fromEntries(all(view).map((c) => [c.view.id.startsWith("cit-") ? c.view.id : "typed", c.view.state]))).toEqual({
      "cit-agrees0000001": "highlighted", "cit-bare000000001": "no_passage", "cit-otherwork0001": "citation_differs",
      "cit-otherplace001": "citation_differs", "cit-misquoted0001": "citation_differs", "cit-quoted0000001": "highlighted",
      "cit-unbound000001": "no_passage", "cit-footnote00001": "highlighted", typed: "no_passage",
    });
    expect(of(view, "cit-otherwork0001").view.why).toContain("the chapter's key other1850 names neither the passage's source nor a part of it");
    expect(of(view, "cit-otherwork0001").source).toBe(OTHER);
    expect(of(view, "cit-otherplace001").view.why).toContain("the place the chapter cites is not the passage's");
    expect(of(view, "cit-misquoted0001").view.why).toContain("not in the passage's words");
    expect(of(view, "cit-quoted0000001").quoted).toEqual(["more is known"]);
    expect(of(view, "cit-agrees0000001").view.passages).toEqual([{ passage: one.id }]);
    expect(of(view, "cit-footnote00001").view.passages).toEqual([{ passage: two.id }]);
    for (const citation of all(view)) expect(citation.view.segments).toEqual([]);
  });

  test("the chapter says what is cited: the record's own quotation, key and place are not read", () => {
    const edited = chaptersOf(takenOver({ records: change("cit-agrees0000001", { key: "other1850", quotation: "history", locator: { label: "page", value: "99" } }) }));
    expect(of(edited, "cit-agrees0000001").view.state).toBe("highlighted");
  });

  test("the words a build puts in a note are shown only where the view highlights them", () => {
    expect(of(view, "cit-agrees0000001").note_quotation).toEqual({ text: one.quote.exact });
    expect(of(view, "cit-quoted0000001").note_quotation).toEqual({ text: one.quote.exact });
    for (const id of ["cit-bare000000001", "cit-otherwork0001", "cit-otherplace001", "cit-misquoted0001"]) {
      expect(of(view, id).note_quotation, id).toBeUndefined();
    }
  });

  test("notes are numbered and citations formatted as build draft does both", () => {
    const book = buildBook(corpus, "draft");
    expect({ footnotes: view.notes.filter((n) => !n.endnote).length, endnotes: view.notes.filter((n) => n.endnote).length })
      .toEqual({ footnotes: book.counts.footnotes, endnotes: book.counts.endnotes });
    expect(view.notes.at(-1)).toMatchObject({ label: "[1]", endnote: true, written: true });
    expect(view.chapters[0]!.endnotes).toEqual([view.notes.at(-1)!.number]);
    expect(view.bibliography.length).toBe(book.counts.bibliography_entries);
    // Each stretch of each citation's words is in the typeset text.
    for (const citation of all(view)) {
      for (const run of citation.text ?? []) {
        for (const piece of run.text.split(/https?:\/\/\S+/).filter(Boolean)) expect(book.typ, words(citation)).toContain(JSON.stringify(piece).slice(1, -1));
      }
    }
    expect(words(of(view, "cit-unbound000001"))).toBe("[unbound citation: (Somebody 1850)]");
  });

  test("a bibliography entry lists every place the chapters cite its work", () => {
    const volume = view.bibliography.find((e) => e.source === VOLUME)!;
    const cited = volume.places.map((p) => view.notes[p.note - 1]!.citations[p.citation]!.view.id);
    expect(cited).toEqual(["cit-agrees0000001", "cit-bare000000001", "cit-otherplace001", "cit-misquoted0001", "cit-quoted0000001", "cit-footnote00001"]);
    expect(view.works[VOLUME]).toMatchObject({ key: "volume1850" });
  });

  test("each citing sentence gives the place the records say it stood in the file taken over", () => {
    expect(of(view, "cit-agrees0000001").original).toEqual({ file: "weirs.docx", citation: "paragraph 2, characters 40-59", sentence: "paragraph 2" });
    expect(of(view, "cit-bare000000001").original).toEqual({ file: "weirs.docx", citation: "paragraph 3, characters 1-20", sentence_changed: true });
    expect(all(view).find((c) => !c.view.id.startsWith("cit-"))!.original).toBeUndefined();
    const rewritten = chaptersOf(takenOver({ text: TEXT_OF_CHAPTER.replace("The record says", "The old record says") }));
    expect(of(rewritten, "cit-agrees0000001").original).toMatchObject({ sentence: "paragraph 2", sentence_changed: true });
  });

  test("text is data: markup and addresses in a chapter stay words", () => {
    const parts = JSON.stringify(view.notes.at(-1)!.body);
    expect(parts).toContain("<script>alert(1)</script>");
    expect(JSON.stringify(view.chapters)).toContain("<angles> escaped [so]");
  });
});

describe("what an export may not hold", () => {
  const retired = { at: "2026-02-01T00:00:00Z", by: { kind: "person", name: "Author" }, reason: "invented" };

  test("nothing rests on a retired passage or a retired citation record", () => {
    const gone = chaptersOf(takenOver({ records: change(String(one.id), { retired }) }));
    const citation = of(gone, "cit-agrees0000001");
    expect([citation.view.state, citation.view.passages, citation.note_quotation]).toEqual(["not_exported", [], undefined]);
    const unnamed = chaptersOf(takenOver({ records: change("cit-agrees0000001", { retired }) }));
    expect(of(unnamed, "cit-agrees0000001")).toMatchObject({ view: { state: "no_passage", passages: [] } });
    expect(of(unnamed, "cit-agrees0000001").original).toBeUndefined();
    expect(JSON.stringify(of(unnamed, "cit-agrees0000001"))).not.toContain("paragraph 2");
  });

  test("a path in a chapter or a record is withheld and warned about", () => {
    const out = exported(takenOver({
      records: change("cit-unbound000001", { as_found: "/Users/someone/notes.txt" }),
      text: TEXT_OF_CHAPTER.replace("A note follows.", "A note follows.\n\n/Users/someone/private/draft.docx is where it was.\n"),
    }));
    expect(out.files.find((f) => f.name === FILES.manuscript)!.text).not.toContain("/Users/someone");
    expect(out.manifest.warnings.find((w) => w.code === "manuscript_incomplete")!.records).toContain(`chapter file manuscript/${CHAPTER}.md`);
  });

  test("a chapter file that cannot be read is said, and a project with no chapters has no chapters view", () => {
    const bad = chaptersOf(takenOver({ text: "<div>\n" }));
    expect(bad.state).toBe("unavailable");
    expect(bad.problems.join(" ")).toContain(`manuscript/${CHAPTER}.md, line 1`);
    const none = takenOver();
    expect(exported({ ...none, manuscript: [] }).manuscript).toMatchObject({ state: "none" });
    expect(exported({ ...none, manuscript: [] }).manuscript.chapters).toBeUndefined();
  });

  test("a passage cut by the source views' cap, or chapters over their own cap, highlight nothing", () => {
    const cut = exported(takenOver(), { sourceViewsCap: 10 }).manuscript.chapters!;
    expect(of(cut, "cit-agrees0000001").view.state).toBe("not_exported");
    const over = exported(takenOver(), { manuscriptCap: 400 });
    expect(over.manuscript.chapters).toMatchObject({ state: "unavailable", notes: [] });
    expect(over.manifest.warnings.find((w) => w.code === "manuscript_unavailable")!.message).toContain("`browse` shows them with no size limit");
  });
});

test("the served data holds the chapters, says so at the start, and answers their passages", async () => {
  const corpus = takenOver();
  const data = servedData(corpus, { version: VERSION, manuscript: port(corpus) });
  const answer = await answersOf(data);
  const result = async (route: string, body: unknown) => JSON.parse((await answer(route, body)).body).result;
  expect(await result("boot", {})).toMatchObject({ manuscript_state: "none", chapters: true });
  const view = await result("manuscript", {}) as ManuscriptView;
  expect(of(view.chapters!, "cit-agrees0000001").view.state).toBe("highlighted");
  expect((await result("source-view", { id: one.id })).segments[0].quoted).toBe(one.quote.exact);
  expect(JSON.stringify(view)).not.toContain(`"origins"`);
  expect(view.chapters!.notes[0]!.citations[0]!.original!.sentence).toBe("paragraph 2");
  expect(CLAIM).toStartWith("clm-");
});
