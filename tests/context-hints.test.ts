// SD-016 slice 3d: the `ibid` classifier in intake. It builds the NoteContext section 3 describes from a Corpus
// and the claim's note, then classifies the note with ibid() and bindNote: the note before settles an ibid when
// it holds exactly one resolved citation, and every source that note could have cited stands as ambiguous
// candidates otherwise. Slice 3e adds the `pronoun` classifier below: a shown sentence whose subject is a
// pronoun with an attribution verb and no antecedent gives `pronoun`, `antecedent: null`. All text is invented;
// no model is called. These tests do not repeat the bundle tests in support-context.test.ts (which hand hints
// in) nor note-binding's own tests: they cover the classifier and the context it builds over a real chapter.
import { describe, expect, test } from "bun:test";
import { manuscriptOf, prepareContext } from "@stemma/core";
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

/** A project like `corpus`, but with hue1850 carrying a printed family name, for the antecedent rules of 3e. */
function namedCorpus(chapter: string): Corpus {
  const made = content(project({ records: [], sources: [source(VOLUME, "volume1850"), source(HUE, "hue1850", { contributions: [{ as_printed: { family: "Hue" } }] })] }));
  made.manuscript = [{ path: PATH, bytes: bytes(chapter) }];
  return loadCorpus(made);
}

/** A chapter whose paragraph opens with `leading` and closes with the claim's cited sentence; note 2 is not an
 * ibid, so only the pronoun classifier can speak. */
const leadingToClaim = (leading: string) => "# A chapter\n\n"
  + `${leading} [Two stands here.[@hue1850 page="3"][^2]]{.claim ids="${CLAIM}"}\n\n`
  + `[^2]: See also Venn et al., Invented rivers, 2024, 14.\n`;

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
describe("the pronoun classifier (SD-016 slice 3e)", () => {
  test("a pronoun subject with an attribution verb and no antecedent gives a pronoun hint", () => {
    const c = corpus(leadingToClaim("She argues the tide drives it."));
    expect(supportHints(c, CLAIM)).toEqual([{ kind: "pronoun", antecedent: null }]);
  });

  test("a keyed citation in the pronoun sentence or the sentence before settles its antecedent", () => {
    const before = corpus(leadingToClaim(`One study found it.[@volume1850 page="2"] She argues the wind drives it.`));
    expect(supportHints(before, CLAIM)).toEqual([]);
    const inside = corpus(leadingToClaim(`She argues the survey cited.[@volume1850 page="2"] and nothing stands bare.`));
    expect(supportHints(inside, CLAIM)).toEqual([]);
  });

  test("an unbound citation names no source, so it settles no antecedent and the hint still rides", () => {
    const c = corpus(leadingToClaim(`One study found it.[@? id="cit-zzz000000"] She argues the wind drives it.`));
    expect(supportHints(c, CLAIM)).toEqual([{ kind: "pronoun", antecedent: null }]);
  });

  test("a listed family name in the pronoun sentence or the one before settles its antecedent", () => {
    const before = namedCorpus(leadingToClaim("Hue studies the tides. She argues the wind drives it."));
    expect(supportHints(before, CLAIM)).toEqual([]);
    const inside = namedCorpus(leadingToClaim("She argues Hue's tides drive the current."));
    expect(supportHints(inside, CLAIM)).toEqual([]);
  });

  test("a name no record lists settles nothing, so the pronoun hint still rides", () => {
    const c = corpus(leadingToClaim("Zeta studies the tides. She argues the wind drives it."));
    expect(supportHints(c, CLAIM)).toEqual([{ kind: "pronoun", antecedent: null }]);
  });

  test("a pronoun subject without an attribution verb gives no hint", () => {
    const c = corpus(leadingToClaim("She disputed it. She stood by the shore."));
    expect(supportHints(c, CLAIM)).toEqual([]);
  });

  test("the author's own voice is no reference: first person gives no hint", () => {
    const c = corpus(leadingToClaim("We argue the tide drives it."));
    expect(supportHints(c, CLAIM)).toEqual([]);
  });

  test("a pronoun hint rides beside an ibid hint of the same claim", () => {
    const c = corpus("# A chapter\n\n"
      + "She argues the tide drives it. One stands here.[^1] "
      + `[Two stands here.[@hue1850 page="3"][^2]]{.claim ids="${CLAIM}"}\n\n`
      + `[^1]: Venn et al., Invented rivers, 2024, 12.[@volume1850 page="12"]\n[^2]: Ibid., 20.\n`);
    expect(supportHints(c, CLAIM)).toEqual([
      { kind: "ibid", key: "volume1850", locator: { label: "page", value: "20" } },
      { kind: "pronoun", antecedent: null },
    ]);
  });
  test("a hint rides only on a sentence the bundle shows, chosen by core's own side cap (SD-016 slice 3d review)", () => {
    // The far sentence lies 30 + 1 + 386 = 417 code points from the near one, past CONTEXT_BOUNDS.side (400),
    // so core's `sideSentences` keeps the near alone and `before` names it alone. Intake walks exactly those
    // sentences through the same exported function, so the pronoun hint comes for the near sentence alone:
    // the two copies cannot drift (the review of 1d9968aa found intake counting code points its own way).
    const far = "The tide rose over the weir at dawn and the water carried leaves past the stones and gathered them against the old pier where the boats stayed tied until the season turned, and the fishers returned to the lagoon mouth with their nets still wet from the night before, and the gulls followed the boat out past the point and back again across the long shallow water at the edge of the bar.";
    const c = corpus(`# A chapter\n\n${far} She argues the tide drives it. [Two stands here.[@hue1850 page="3"][^2]]{.claim ids="${CLAIM}"}\n\n[^2]: See also Venn et al., Invented rivers, 2024, 14.\n`);
    expect(prepareContext(c, CLAIM).context!.before).toBe("She argues the tide drives it.");
    expect(supportHints(c, CLAIM)).toEqual([{ kind: "pronoun", antecedent: null }]);
  });
});

