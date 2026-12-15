// SD-016 slice 3d: the `ibid` classifier in intake. It builds the NoteContext section 3 describes from a Corpus
// and the claim's note, then classifies the note with ibid() and bindNote: the note before settles an ibid when
// it holds exactly one resolved citation, and every source that note could have cited stands as ambiguous
// candidates otherwise. All text is invented; no model is called. These tests do not repeat the bundle tests in
// support-context.test.ts (which hand hints in) nor note-binding's own tests: they cover the classifier and the
// context it builds over a real chapter.
import { describe, expect, test } from "bun:test";
import { manuscriptOf } from "@stemma/core";
import { type Corpus, loadCorpus } from "@stemma/records";
import { noteContextFor, supportHints } from "../packages/intake/src/index.ts";
import { content, project, source, VOLUME } from "./source-view-fixture.ts";

const CHAPTER = "chp-aaaaaaaaaaaa";
const PATH = `manuscript/${CHAPTER}.md`;
const CLAIM = "clm-lagoon000001";
const HUE = "src-hue000001";
const bytes = (text: string) => new TextEncoder().encode(text);

/** A project holding the volume and a second source, with one chapter under test. */
function corpus(chapter: string): Corpus {
  const made = content(project({ records: [], sources: [source(VOLUME, "volume1850"), source(HUE, "hue1850")] }));
  made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

/** The claim cites hue1850 in its sentence and carries the marker of note 2; note 1 holds what note 2's ibid points at. */
const withFirstNote = (first: string) => "# A chapter\n\n"
  + "One stands here.[^1] "
  + `[Two stands here.[@hue1850 page="3"][^2]]{.claim ids="${CLAIM}"}\n\n`
  + `[^1]: ${first}\n[^2]: Ibid., 20.\n`;

describe("the ibid classifier (SD-016 slice 3d)", () => {
  test("an ibid whose preceding note holds one resolved citation binds to that source", () => {
    const c = corpus(withFirstNote(`Venn et al., Invented rivers, 2024, 12.[@volume1850 page="12"]`));
    expect(supportHints(c, CLAIM)).toEqual([
      { kind: "ibid", key: "volume1850", locator: { label: "page", value: "20" } },
    ]);
  });

  test("an ibid whose preceding note holds two citations stays ambiguous, listing both candidate keys", () => {
    const c = corpus(withFirstNote(`One study.[@volume1850 page="1"] Another study.[@hue1850 page="2"]`));
    expect(supportHints(c, CLAIM)).toEqual([
      { kind: "ibid", ambiguous: true, candidates: ["volume1850", "hue1850"] },
    ]);
  });

  test("a note that is not an ibid gives no hint, and a claim cited nowhere gives none either", () => {
    const plain = corpus(withFirstNote(`Venn et al., Invented rivers, 2024, 12.[@volume1850 page="12"]`)
      .replace("[^2]: Ibid., 20.", "[^2]: See also Venn et al., Invented rivers, 2024, 13."));
    expect(supportHints(plain, CLAIM)).toEqual([]);
    const c = corpus(withFirstNote(`Venn et al., Invented rivers, 2024, 12.[@volume1850 page="12"]`));
    expect(supportHints(c, "clm-nobody000001")).toEqual([]);
  });

  test("the context holds the works, the sources cited earlier, and the one resolved source of the note before", () => {
    const c = corpus(withFirstNote(`Venn et al., Invented rivers, 2024, 12.[@volume1850 page="12"]`));
    const chapter = manuscriptOf(c).chapters.find((one) => one.path === PATH)!;
    const built = noteContextFor(c, chapter, "2");
    expect(built.works.map((w) => w.id).sort()).toEqual([HUE, VOLUME].sort());
    expect([...built.cited].sort()).toEqual([HUE, VOLUME].sort());
    expect(built.previous).toBe(VOLUME);
    expect(built.previousCandidates).toEqual([VOLUME]);
    expect(built.earlierUnbound).toBeUndefined();
  });
});