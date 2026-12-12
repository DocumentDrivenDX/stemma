// `passage link` over an invented chapter taken over from an invented Word file
// (CONTRACT-002 B15), through the built command line: what it links, what it
// leaves and why, that nothing the author wrote changes, and that a second run
// adds nothing. What each link highlights is asked of the source view the
// browser shows.
import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type PassageLinkBody, SourceViews } from "@stemma/core";
import { buildBook, manuscriptView } from "@stemma/publish";
import { canonical } from "@stemma/records";
import { type Citing, corpusOf, type TakenOver, takenOverChapter } from "./passage-link-fixture.ts";
import { ACQUIRED, AUTHOR, bundleCli } from "./sources-book.ts";

bundleCli();

const records = (made: TakenOver, directory: string): Citing[] =>
  made.book.files().filter((f) => f.startsWith(`records/${directory}/`)).map((f) => {
    const record = JSON.parse(made.book.read(f));
    return { id: record.id as string, record };
  });
/** Every file the run may not change: all but the reports it saves, and the records it writes. */
const kept = (made: TakenOver, but: (path: string) => boolean) =>
  Object.fromEntries(made.book.files().filter((f) => !f.startsWith(".stemma/") && !but(f)).map((f) => [f, made.book.read(f)]));
const snapshot = (made: TakenOver) => kept(made, () => false);

const link = (made: TakenOver) => {
  const done = made.book.json("passage", "link");
  expect([0, 1], done.out + done.err).toContain(done.code);
  return { code: done.code, body: done.json.body as PassageLinkBody };
};
const byWords = <T extends { quoted: string[]; key: string }>(rows: T[], words: string, key?: string): T[] =>
  rows.filter((r) => r.quoted.some((q) => q.includes(words)) && (key === undefined || r.key === key));
const chapterCitations = (made: TakenOver) => {
  const corpus = corpusOf(made.book);
  return manuscriptView(corpus, [], () => true).chapters!.notes.flatMap((note) => note.citations);
};

describe("passage link over a taken-over chapter", () => {
  test("a converted project supports takeover, passage linking and rounds", () => {
    const made = takenOverChapter(true);
    made.hold("adair2017");
    const { body } = link(made);
    expect(body.linked.length).toBeGreaterThan(0);
    const source = corpusOf(made.book).texts.values().next().value;
    expect(source?.parts.every((part) => part.path.endsWith("/text.md"))).toBe(true);
    const target = body.linked[0]!.citation!;
    const done = made.book.json("rounds", "choose", "--action", "remove", "--citation", target, ...AUTHOR);
    expect([0, 1], done.out + done.err).toContain(done.code);
    expect(corpusOf(made.book).byId.get(target)?.data?.retired).toBeDefined();
    expect(JSON.stringify(done.json)).toContain("takeover.removal");
    expect(made.book.files().filter((file) => file.startsWith("records/"))).toEqual([]);
  }, 60_000);

  test("links nothing, and says why, while no cited source's text is held", () => {
    const made = takenOverChapter();
    const before = snapshot(made);
    const { code, body } = link(made);
    expect([code, body.counts.linked]).toEqual([1, 0]);
    expect(new Set(body.unlinked.map((r) => r.reason))).toEqual(new Set(["no_source_file", "no_quotation"]));
    expect(snapshot(made)).toEqual(before);
  }, 60_000);

  test("links only quotations in one place that fits the cited page, and the browser highlights each", () => {
    const made = takenOverChapter();
    made.hold("adair2017");
    made.hold("brel2001");
    const before = records(made, "citations");
    // What takeover leaves: a quotation, a place and the text as found, and no passage.
    expect(before.every((c) => c.record.passage === undefined && typeof c.record.as_found === "string")).toBe(true);
    expect(chapterCitations(made).filter((c) => c.view.state === "highlighted")).toEqual([]);
    const untouched = kept(made, (f) => f.startsWith("records/citations/"));

    const { code, body } = link(made);
    expect(code).toBe(1);
    expect(body.counts).toMatchObject({ citations: 13, quoted: 11, linked: 6, passages_made: 5, already_linked: 0, quoted_unlinked: 5, unquoted: 2, quotations_tied_to_no_citation: 0 });
    expect(body.linked.map((r) => [r.key, r.locator, r.quoted.join("|"), r.found.locator])).toEqual([
      ["adair2017", "page 12", "paid in salt at the old landing", "page 12"],
      // A quotation inside a footnote, in its place in the reading order.
      ["brel2001", "page 4", "never rebuilt after the flood", "page 4"],
      ["adair2017", "page 13–14", "The lock books were kept by one family for three generations.", "page 13"],
      ["adair2017", "page 12", "the miller's share", "page 12"],
      ["adair2017", "page 12", "paid in salt at the old landing", "page 12"],
      // A `.quote cite=` span.
      ["adair2017", "page 14", "three iron paddles", "page 14"],
    ]);
    const reasons = Object.fromEntries(body.unlinked.filter((r) => r.quoted.length > 0).map((r) => [r.quoted[0], r.reason]));
    expect(reasons).toEqual({
      "very low": "several_places", "painted red every spring": "other_place", "sank without a trace": "not_found",
      "held nowhere at all": "no_source_file", "toll house": "no_cited_place",
    });
    expect(byWords(body.unlinked, "very low")[0]!.places_found).toBe(2);
    expect(byWords(body.unlinked, "painted red")[0]!.found!.map((f) => f.locator)).toEqual(["page 14"]);

    // Where a passage differs from the chapter, the row says so.
    expect(byWords(body.linked, "miller")[0]!.differs.join(" ")).toContain("the source reads “the miller’s share”");
    expect(byWords(body.linked, "lock books")[0]!.differs.join(" ")).toContain("The chapter cites page 13–14; the passage lies within it, at page 13.");
    // Two citations of the same words at the same place share one passage.
    expect(new Set(byWords(body.linked, "paid in salt").map((r) => r.passage)).size).toBe(1);

    // Only passage records and the six citation records were written; a citation record gains its passage and who changed it.
    const now = records(made, "citations");
    expect(kept(made, (f) => f.startsWith("records/citations/") || f.startsWith("records/passages/"))).toEqual(untouched);
    for (const { id, record } of before) {
      const after = now.find((c) => c.id === id)!.record;
      const row = body.linked.find((r) => r.citation === id);
      if (!row) expect(after).toEqual(record);
      else {
        const { passage, changed, ...rest } = after;
        expect([passage, changed.by, rest]).toEqual([row.passage, { kind: "software", name: "stemma passage link" }, record]);
      }
    }
    const passages = records(made, "passages");
    expect(passages.length).toBe(5);
    expect(passages.every((p) => p.record.created.by.name === "stemma passage link" && p.record.review === undefined)).toBe(true);
    // Copied from the source file: the line-end hyphen and the curly mark are the source's own.
    expect(passages.map((p) => p.record.quote.exact).sort()).toContain("The lock books were kept by one family for three genera-\ntions.");
    expect(passages.map((p) => p.record.quote.exact)).toContain("the miller’s share");

    // The browser's own view of each chapter citation.
    const shown = chapterCitations(made);
    const highlighted = shown.filter((c) => c.view.state === "highlighted");
    expect(highlighted.length).toBe(6);
    const corpus = corpusOf(made.book);
    const views = new SourceViews(corpus);
    for (const one of highlighted) {
      const [pointer] = one.view.passages;
      expect(views.passage(pointer!.passage).segments.map((s) => s.quoted).join("\n")).not.toBe("");
    }
    const ranged = highlighted.find((c) => c.locator === "page 13–14")!;
    expect(ranged.view.why).toContain("the passage lies within it, at page 13");
    expect(shown.filter((c) => c.view.state === "no_passage").length).toBe(7);

    // The author's text already quotes these words, so a build puts no second copy of them in a note.
    const book = buildBook(corpus, "draft");
    expect(book.citationProblems.filter((p) => p.reason === "quotation_not_generated")).toEqual([]);
    expect(book.typ.split("paid in salt at the old landing").length - 1).toBe(2);
    expect(shown.filter((c) => c.note_quotation)).toEqual([]);

    // A second run writes no record and finds the six linked.
    const settled = snapshot(made);
    const again = link(made);
    expect(again.body.counts).toMatchObject({ linked: 0, passages_made: 0, already_linked: 6, quoted_unlinked: 5 });
    expect(snapshot(made)).toEqual(settled);
    const report = JSON.parse(made.book.read(".stemma/reports/passage-link.json"));
    expect([report.schema, report.body.already_linked.length]).toEqual(["stemma.passage-link/0", 6]);
    const printed = made.book.run("passage", "link").out;
    for (const words of ["6 were linked already", "[several_places]", "What to do:", "No record was changed."]) expect(printed).toContain(words);
  }, 60_000);

  test("keeps a link that no longer fits, reuses a passage already captured, and takes a later source", () => {
    const made = takenOverChapter();
    made.hold("brel2001");
    const first = link(made);
    expect(first.body.linked.map((r) => r.quoted[0])).toEqual(["never rebuilt after the flood"]);
    // The author changes the cited page: the link stays as it is, and is reported.
    made.book.write(made.path, made.book.read(made.path).replace(/(id="cit-\w+" page=)"4"(\]\.\]\{\.claim ids="clm-\w+"\}\s*)$/, '$1"5"$2'));
    const moved = link(made);
    const stale = moved.body.unlinked.filter((r) => r.reason === "names_another_passage");
    expect(stale.map((r) => [r.locator, r.detail!.includes("the place the chapter cites is not the passage's")])).toEqual([["page 5", true]]);
    expect(records(made, "passages").length).toBe(1);
    // A wrong link can be taken out; naming one by hand is still refused, since it would overwrite what takeover found.
    const edit = (change: unknown) => made.book.run("record", "edit", stale[0]!.citation!, "--input", made.book.file("edit.json", JSON.stringify(change)), ...AUTHOR);
    const given = edit({ set: { passage: records(made, "passages")[0]!.id } });
    expect([given.code, given.err.includes("`passage link` names the passage")]).toEqual([5, true]);
    expect(edit({ unset: ["passage"] }).code).toBeLessThan(2);
    const record = records(made, "citations").find((c) => c.id === stale[0]!.citation)!.record;
    expect([record.passage, record.quotation, record.locator]).toEqual([undefined, "never rebuilt after the flood", { label: "page", value: "4" }]);
    expect(byWords(link(made).body.unlinked, "never rebuilt").map((r) => r.reason)).toEqual(["other_place"]);
    expect(made.book.run("passage", "link").out).not.toContain("names_another_passage");

    // A person captured the same words first: that record is named, and no second one is made.
    made.hold("adair2017");
    const found = made.book.json("passage", "find", "--source", made.source("adair2017"), "three iron paddles").json.found;
    const mine = made.book.json("passage", "capture", "--address", found[0].address, ...AUTHOR).json.passage;
    const later = link(made);
    const row = byWords(later.body.linked, "three iron paddles")[0]!;
    expect([row.passage, row.reused]).toEqual([mine, true]);
    expect(records(made, "passages").length).toBe(later.body.counts.passages_made + 2);
    expect(byWords(later.body.linked, "never rebuilt")).toEqual([]);
  }, 60_000);

  test("links nothing to a work that has text which could not be searched: it may be the edition meant", () => {
    const made = takenOverChapter();
    made.hold("brel2001");
    const first = made.book.files().filter((f) => f.startsWith("sources/") && f.includes("/pages/"));
    const other = '<!-- stemma:page index="0" label="4" basis="page_image" -->\n<!-- stemma:block role="paragraph" -->\nAnother printing of the weir.';
    const added = made.book.run("source", "convert", "--source", made.source("brel2001"), ...AUTHOR, ...ACQUIRED, "--method", "manual",
      "--held-at", "another invented shelf", "--description", "Another invented printing", "--transcription", made.book.file("other.txt", other));
    expect(added.code, added.out + added.err).toBeLessThan(2);
    // The second copy of the text is damaged, so only the first can be searched.
    const damaged = made.book.files().find((f) => f.startsWith("sources/") && f.includes("/pages/") && !first.includes(f))!;
    made.book.write(damaged, "other words\n");
    const before = snapshot(made);
    const { body } = link(made);
    expect([body.counts.linked, body.counts.passages_made]).toEqual([0, 0]);
    const rows = byWords(body.unlinked, "never rebuilt");
    expect(rows.map((r) => [r.reason, r.not_searched, r.places_found, r.found!.length])).toEqual([["not_all_searched", 1, 1, 1]]);
    expect(snapshot(made)).toEqual(before);
    const said = made.book.run("passage", "link").out;
    expect(said).toContain("some of the source's text could not be searched [not_all_searched]");
    expect(said).toContain("1 source file of the cited work could not be searched.");
  }, 60_000);

  test("writes nothing while another command writes, and nothing for a record it cannot rewrite", () => {
    const made = takenOverChapter();
    made.hold("brel2001");
    made.book.write(".stemma/write.lock", canonical({ pid: process.pid, at: new Date().toISOString() }));
    const before = snapshot(made);
    const busy = made.book.run("passage", "link");
    expect([busy.code, snapshot(made)]).toEqual([3, before]);
    rmSync(join(made.book.project, ".stemma/write.lock"));
    const target = records(made, "citations").find((c) => c.record.quotation === "never rebuilt after the flood")!;
    const file = `records/citations/${target.id}.json`;
    made.book.write(file, canonical({ ...target.record, retired: { stamp: target.record.created, reason: "invented" } }));
    const done = link(made);
    expect(done.body.unlinked.filter((r) => r.citation === target.id).map((r) => r.reason)).toEqual(["unusable_record"]);
    expect([done.body.counts.linked, records(made, "passages").length]).toEqual([0, 0]);
  }, 60_000);
});
