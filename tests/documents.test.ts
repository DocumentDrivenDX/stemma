// The documents view's data (CONTRACT-005 O): each source as a document, with
// its passages and what uses each; the text it shows, from the source views or
// from the files; the served calls; and the view's routes.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  documentFileText, type DocumentPassage, type DocumentText, EvidenceDocuments, excerptText, type GraphRecord, MOST_DOCUMENT_ROWS, type SourceView,
  SourceViews, anchorOf,
} from "@stemma/core";
import { exportGraph } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { canonical, loadCorpus } from "@stemma/records";
import { answersOf } from "@stemma/server";
import { readProject } from "@stemma/workspace";
import { documentsHref, documentsRouteOf } from "../packages/explorer/src/route.ts";
import { ROOT } from "./helpers.ts";

const reefs = () => {
  const corpus = loadCorpus(readProject(join(ROOT, "examples/coral-reefs")));
  const out = exportGraph(corpus, { version: "9.9.9-test", manuscript: (has) => manuscriptView(corpus, [], has) });
  const graph = JSON.parse(out.files.find((f) => f.name === "stemma.graph.json")!.text) as { records: GraphRecord[] };
  return { corpus, out, records: graph.records, documents: new EvidenceDocuments(graph.records, out.manuscript) };
};
const made = reefs();
const views = new Map(Object.entries(made.out.sourceViews));
const viewOf = (id: string) => views.get(id);
/** Every passage of every source, with its source. */
const everyPassage = () => made.documents.page({ limit: MOST_DOCUMENT_ROWS }).sources.flatMap((s) => made.documents.document(s.id)!.passages.map((p) => ({ source: s.id, p })));

describe("each source as a document", () => {
  test("every source is listed once, those the manuscript uses first, and each document holds its passages in text order", () => {
    const sources = made.records.filter((r) => r.type === "Source").map((r) => r.key!).sort();
    const listed = made.documents.page({ limit: MOST_DOCUMENT_ROWS });
    expect(listed.total).toBe(sources.length);
    expect(listed.sources.map((s) => s.id).sort()).toEqual(sources);
    const ranks = listed.sources.map((s) => (s.places > 0 ? 0 : s.used > 0 ? 1 : 2));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(ranks[0]).toBe(0);
    const passages = made.records.filter((r) => r.type === "Passage").length;
    expect(listed.sources.reduce((n, s) => n + s.passages, 0)).toBe(passages);
    for (const s of listed.sources) {
      const document = made.documents.document(s.id)!;
      expect(document.passages.length).toBe(s.passages);
      expect(s.at).toEqual([...s.at].sort((a, b) => a - b));
      for (const at of s.at) expect(at >= 0 && at <= 1).toBe(true);
      const order = document.passages.map((p) => [document.files.findIndex((f) => f.id === p.text), p.anchor[0]?.stream === "notes" ? 1 : 0, p.anchor[0]?.index ?? 0, p.anchor[0]?.start ?? 0]);
      expect(order).toEqual([...order].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]! || a[3]! - b[3]!));
      for (const p of document.passages) expect(made.documents.sourceOf(p.id)).toBe(s.id);
    }
  });

  test("each of the report's quotations is a use of every passage its view names, at the note that gives it", () => {
    const manuscript = made.out.manuscript;
    expect(manuscript.state).toBe("read");
    const uses = everyPassage().flatMap(({ p }) => p.report.map((r) => ({ passage: p.id, ...r })));
    for (const [id, quotation] of Object.entries(manuscript.quotations)) {
      for (const pointer of quotation.view.passages) {
        const use = uses.find((u) => u.quotation === id && u.passage === pointer.passage);
        expect([id, pointer.passage, use !== undefined]).toEqual([id, pointer.passage, true]);
        for (const note of use!.notes) expect(manuscript.notes.some((n) => n.number === note)).toBe(true);
      }
    }
    // Each citation record and each note that names a passage is listed under it, with the claims the note is evidence for.
    const citations = made.records.filter((r) => r.relationship === "citationPassagePassage");
    for (const link of citations) expect(everyPassage().find(({ p }) => p.id === link.target)!.p.citations.some((c) => c.id === link.source)).toBe(true);
  });

  test("a search narrows the list by title, key or ID, whatever the case or marks", () => {
    const first = made.documents.page({ limit: 1 }).sources[0]!;
    const word = (first.title ?? first.id).split(/\s+/).find((w) => w.length > 4)!.toUpperCase();
    const found = made.documents.page({ text: word });
    expect(found.sources.some((s) => s.id === first.id)).toBe(true);
    expect(made.documents.page({ text: first.id }).sources.map((s) => s.id)).toEqual([first.id]);
    expect(made.documents.page({ text: "zzzz-no-such-source" }).total).toBe(0);
    expect(made.documents.page({ limit: 10_000 }).sources.length).toBeLessThanOrEqual(MOST_DOCUMENT_ROWS);
    expect(made.documents.document("src-nosuchsource00000000")).toBeUndefined();
  });

  test("a passage's address is read from the graph as the record gives it", () => {
    expect(anchorOf("index: 2; pageSha256: abc; stream: main; start: 1077; end: 1244")).toEqual({ index: 2, stream: "main", start: 1077, end: 1244 });
    expect(anchorOf("index: 2; stream: elsewhere; start: 1; end: 2")).toBeUndefined();
    expect(anchorOf("index: x; stream: main; start: 1; end: 2")).toBeUndefined();
  });

  test("thousands of sources list a page at a time, and any one opens, at once", () => {
    const at = "2026-01-05T09:00:00Z";
    const records: GraphRecord[] = [];
    for (let n = 0; n < 20_000; n++) {
      const id = `src-${String(n).padStart(20, "0")}`;
      records.push({ type: "Source", key: id, properties: { heading: `Work number ${n}`, citationKey: `work${n}` } });
      const passage = `psg-${String(n).padStart(20, "0")}`;
      records.push({ type: "Passage", key: passage, properties: { anchor: [`index: 0; pageSha256: x; stream: main; start: 0; end: 4`], recordCreatedAt: at } });
      records.push({ relationship: "passageSourceSource", source: passage, target: id });
    }
    const began = performance.now();
    const many = new EvidenceDocuments(records);
    const page = many.page({ text: "number 19999" });
    expect(page.sources.map((s) => s.key)).toEqual(["work19999"]);
    expect(many.page({ offset: 19_950, limit: 100 }).sources.length).toBe(50);
    expect(many.document(`src-${String(12_345).padStart(20, "0")}`)!.passages.length).toBe(1);
    expect(many.sourceOf(`psg-${String(7).padStart(20, "0")}`)).toBe(`src-${String(7).padStart(20, "0")}`);
    expect(performance.now() - began).toBeLessThan(5000);
  });
});

/** Each mark's words are exactly what the passage's own view quotes. */
function marksAreQuoted(text: DocumentText, passages: DocumentPassage[]) {
  let marks = 0;
  for (const part of text.parts) {
    for (const run of part.runs) {
      if ("gap" in run) continue;
      for (const mark of run.marks) {
        const passage = passages.find((p) => p.id === mark.passage)!;
        const segment = viewOf(passage.id)!.segments[passage.anchor.findIndex((a) => a.index === part.index && a.stream === part.stream)]!;
        expect(run.text.slice(mark.from, mark.to)).toBe(segment.quoted);
        marks++;
      }
    }
  }
  return marks;
}

describe("the text a document shows", () => {
  const busiest = made.documents.page({ limit: MOST_DOCUMENT_ROWS }).sources.reduce((a, b) => (b.passages > a.passages ? b : a));
  const document = made.documents.document(busiest.id)!;
  const highlighted = document.passages.filter((p) => viewOf(p.id)?.state === "highlighted");

  test("offline, the source views' stretches of text, joined where they meet, with every highlighted passage marked at its words", () => {
    expect(highlighted.length).toBeGreaterThan(1);
    let marks = 0;
    for (const file of document.files) {
      const text = excerptText(file.id, document.passages, views);
      expect(text.whole).toBe(false);
      marks += marksAreQuoted(text, document.passages);
      for (const part of text.parts) expect(part.runs.filter((r) => !("gap" in r)).length).toBeGreaterThan(0);
    }
    expect(marks).toBe(highlighted.reduce((n, p) => n + p.anchor.length, 0));
  });

  test("a passage whose view does not say highlighted, or is another's, is not marked", () => {
    const [one] = highlighted;
    const changed = new Map(views);
    changed.set(one!.id, { ...viewOf(one!.id)!, state: "changed" });
    const other = new Map(views);
    other.set(one!.id, { ...viewOf(one!.id)!, id: "psg-someoneelse" } as SourceView);
    for (const given of [changed, other]) {
      const text = excerptText(one!.text!, document.passages, given);
      const marked = text.parts.flatMap((p) => p.runs.flatMap((r) => ("gap" in r ? [] : r.marks.map((m) => m.passage))));
      expect(marked).not.toContain(one!.id);
    }
  });

  test("stretches of one part join where they overlap and agree, and say where text is left out", () => {
    const segment = (before: string, quoted: string, after: string, more: Partial<SourceView["segments"][number]> = {}) => ({
      index: 3, place: "page index 3", stream: "main" as const, label_status: "unlabelled", before, quoted, after, quality: { method: "m", level: "l" }, comparisons: [], reviews: [], ...more,
    });
    const view = (id: string, s: ReturnType<typeof segment>): SourceView => ({
      schema: "stemma.sourceview/0", kind: "passage", id, state: "highlighted", why: "", passages: [], segments: [s],
      source_text: { id: "txt-a", method: "m", level: "l", paged: true, coverage: "all" },
    });
    const passage = (id: string, start: number, end: number): DocumentPassage => ({ id, text: "txt-a", anchor: [{ index: 3, stream: "main", start, end }], report: [], chapters: [], citations: [], notes: [] });
    // The page: "Xaaa🙂bbbbCCCCddddEEEEffff…", in code points; the emoji is two UTF-16 units.
    const ps = [passage("psg-1", 5, 9), passage("psg-2", 17, 21), passage("psg-3", 40, 41)];
    const given = new Map<string, SourceView | undefined>([
      ["psg-1", view("psg-1", segment("aaa🙂", "bbbb", "CCCCdd", { trimmed_before: true }))],
      ["psg-2", view("psg-2", segment("CCCCdddd", "EEEE", "ff", { trimmed_after: true }))],
      ["psg-3", view("psg-3", segment("x", "y", "z", { trimmed_before: true, trimmed_after: true }))],
    ]);
    const text = excerptText("txt-a", ps, given);
    expect(text.parts).toHaveLength(1);
    const runs = text.parts[0]!.runs;
    expect(runs.map((r) => ("gap" in r ? r.gap : r.text))).toEqual(["before", "aaa🙂bbbbCCCCddddEEEEff", "between", "xyz", "after"]);
    const joined = runs[1] as { text: string; marks: { passage: string; from: number; to: number }[] };
    expect(joined.marks.map((m) => joined.text.slice(m.from, m.to))).toEqual(["bbbb", "EEEE"]);
    // Where two stretches disagree about the text they share, they are not joined.
    given.set("psg-2", view("psg-2", segment("CCCCdXdd", "EEEE", "ff")));
    expect(excerptText("txt-a", ps, given).parts[0]!.runs.filter((r) => "gap" in r && r.gap === "between")).toHaveLength(2);
  });

  test("served, the whole text of the file, each part, with the same marks, and parts past the limit counted", () => {
    const texts = new SourceViews(made.corpus).texts;
    for (const file of document.files) {
      const whole = documentFileText(made.corpus, file.id, document.passages, viewOf, undefined, texts)!;
      expect(whole.whole).toBe(true);
      expect(whole.parts.length).toBe(texts.view(file.id)!.parts.filter((p) => p.streams.main).length + texts.view(file.id)!.parts.filter((p) => p.streams.notes).length);
      const shown = excerptText(file.id, document.passages, views);
      expect(marksAreQuoted(whole, document.passages)).toBe(marksAreQuoted(shown, document.passages));
      const cut = documentFileText(made.corpus, file.id, document.passages, viewOf, 10, texts)!;
      expect(cut.parts.length + cut.parts_left_out!).toBe(whole.parts.length);
    }
    expect(documentFileText(made.corpus, "txt-nosuchtext000000000", document.passages, viewOf)).toBeUndefined();
  });
});

describe("the served calls", () => {
  const data = (texts?: { text(): DocumentText | null | undefined }) => answersOf({
    data_identity: "i", banner: null, moduleText: made.out.files.find((f) => f.name === "stemma.umf.json")!.text,
    graphText: made.out.files.find((f) => f.name === "stemma.graph.json")!.text, views: made.out.sourceViews, manuscript: made.out.manuscript,
    search: { types: [], entries: [] }, ...(texts ? { texts } : {}),
  });
  const result = async (answer: Promise<{ status: number; body: string }>) => {
    const { status, body } = await answer;
    return { status, json: JSON.parse(body) as { result?: unknown; error?: { code: string } } };
  };

  test("the list, one document by its ID or a passage's, and only a file of that source", async () => {
    const answer = await data({ text: () => ({ text: "x", whole: true, parts: [] }) });
    const page = await result(answer("documents", { offset: 0, limit: 5 }));
    expect(page.status).toBe(200);
    expect(page.json.result).toEqual(made.documents.page({ offset: 0, limit: 5 }));
    const first = made.documents.page({ limit: 1 }).sources[0]!;
    const document = made.documents.document(first.id)!;
    expect((await result(answer("document", { id: first.id }))).json.result).toEqual(document);
    expect((await result(answer("document", { passage: document.passages[0]!.id }))).json.result).toEqual(document);
    expect((await result(answer("document", { id: "src-nosuch" }))).json.result).toBeNull();
    expect((await result(answer("document-text", { source: first.id, text: document.files[0]!.id }))).json.result).toEqual({ text: "x", whole: true, parts: [] });
    // A source file of another source is not read.
    const other = made.documents.page({ limit: MOST_DOCUMENT_ROWS }).sources.map((s) => made.documents.document(s.id)!).find((d) => d.source.id !== first.id && d.files.length > 0)!;
    expect((await result(answer("document-text", { source: first.id, text: other.files[0]!.id }))).json.result).toBeNull();
  });

  test("a request of any other shape is refused, and a change in the files is said", async () => {
    const answer = await data({ text: () => undefined });
    for (const [route, body] of [
      ["documents", { offset: 0, limit: 0 }], ["documents", { offset: 0, limit: MOST_DOCUMENT_ROWS + 1 }], ["documents", { offset: -1, limit: 5 }],
      ["documents", { offset: 0, limit: 5, more: 1 }], ["documents", { offset: 0, limit: 5, text: "x".repeat(201) }],
      ["document", {}], ["document", { id: 1 }], ["document", { id: "a", passage: "b" }], ["document-text", { source: "a" }],
    ] as const) {
      expect([route, body, (await result(answer(route, body))).status]).toEqual([route, body, 400]);
    }
    const first = made.documents.document(made.documents.page({ limit: 1 }).sources[0]!.id)!;
    const stale = await result(answer("document-text", { source: first.source.id, text: first.files[0]!.id }));
    expect([stale.status, stale.json.error?.code]).toEqual([503, "index_stale"]);
    // Without a reader of files, the page shows what the source views hold.
    expect((await result((await data())("document-text", { source: first.source.id, text: first.files[0]!.id }))).json.result).toBeNull();
  });
});

describe("the documents view's routes", () => {
  test("the page opens on the list, and a source, a passage in it, or a passage alone round-trips through its address", () => {
    for (const hash of ["", "#", "#/", "#/documents"]) expect(documentsRouteOf(hash)).toEqual({});
    for (const route of [{}, { source: "src-a b/c" }, { source: "src-a", passage: "psg-x%y" }, { passage: "psg-z" }]) {
      expect(documentsRouteOf(documentsHref(route))).toEqual(route);
    }
    expect(documentsRouteOf("#/explore/stemma/Source")).toBeUndefined();
    expect(documentsRouteOf("#/manuscript")).toBeUndefined();
    expect(documentsRouteOf("#/documents/%E0%A4%A")).toEqual({});
    expect(documentsRouteOf("#/documents/a/b/c/d")).toEqual({});
  });

  test("a project with no source lists none", () => {
    const t = (s: string) => new TextEncoder().encode(s);
    const corpus = loadCorpus({
      settings: { path: "stemma.json", bytes: t(canonical({ schema: "stemma.project/0", project_id: "docs", format: 0 })) },
      records: [], sources: [], manuscript: [], research: [],
    });
    const out = exportGraph(corpus, { version: "9" });
    const graph = JSON.parse(out.files.find((f) => f.name === "stemma.graph.json")!.text) as { records: GraphRecord[] };
    expect(new EvidenceDocuments(graph.records, out.manuscript).page({}).total).toBe(0);
  });
});
