// What a reader's marks do to the reference lists and the author-date matcher
// (CONTRACT-003 I; SD-015 BR-1529 to BR-1532), over hand-made documents. All
// names, titles, and sentences are invented.
import { describe, expect, test } from "bun:test";
import { type AuthorDateResult, type Bracket, type Document, matchAuthorDate, type Paragraph } from "../packages/intake/src/index.ts";

/**
 * A paragraph with its marks typed in: `|` is a seam, and `~` is a line-end
 * hyphen, written as the hyphen kept there.
 */
function marked(typed: string, more: Partial<Paragraph> = {}): Paragraph {
  let text = "";
  const seams: number[] = [];
  const hyphens: number[] = [];
  for (const c of typed) {
    if (c === "|") seams.push(text.length);
    else if (c === "~") hyphens.push((text += "-").length);
    else text += c;
  }
  return { text, location: "body", ...(seams.length > 0 ? { seams } : {}), ...(hyphens.length > 0 ? { hyphens } : {}), ...more };
}

const heading = (text: string): Paragraph => ({ text, location: "body", headingLevel: 1 });
const doc = (text: string[], entries: string[], more: Partial<Document> = {}): Document => ({
  file: "chapter.pdf", paragraphs: [...text.map((t) => marked(t)), heading("References"), ...entries.map((t) => marked(t))], ...more,
});

const outcome = (b: Bracket): string => (b.state === "unlinked" ? `${b.text} => unlinked ${b.reason}`
  : `${b.text} => ${b.items.map((i) => (i.state === "linked" ? `linked ${i.entry.asFound}` : `unresolved ${i.reason}`)).join(" | ")}`);
const outcomes = (d: Document) => matchAuthorDate([d]).brackets.map(outcome);
const statuses = (d: Document) => matchAuthorDate([d]).lists.flatMap((l) => l.entries.map((e) => (e.status === "read" ? "read" : e.why)));

const ADAIR = "Adair, J. 2017. Rivers.";
const BREL = "Brel, B. 2017. A solo work.";

describe("entries (CONTRACT-003 I, Entries and Hyphens in entries)", () => {
  test("a seam anywhere in an entry, either end included, makes it unread", () => {
    for (const entry of [`|${BREL}`, `Brel, B. |2017. A solo work.`, `${BREL}|`]) {
      const d = doc(["As said (Brel 2017)."], [ADAIR, entry]);
      expect(statuses(d)).toEqual(["read", "uncertain_boundary"]);
      expect(outcomes(d)).toEqual(["(Brel 2017) => unresolved unread_entry"]);
    }
  });

  test("what is searched joins the doubtful entry with the one before and the one after", () => {
    const d = doc(["As said (Brel 2017)."], [BREL, "Adair, A., and Brel,", "|B. 2017. A shared work."]);
    expect(outcomes(d)).toEqual(["(Brel 2017) => unresolved unread_entry"]);
    const far = doc(["As said (Brel 2017)."], [BREL, "Corso, L. 1999. Locks.", "Dunmore, P. 1998. Weirs.", "|Eyre, J. 1988. Fords."]);
    expect(outcomes(far)).toEqual([`(Brel 2017) => linked ${BREL}`]);
  });

  test("an entry read differently with its hyphens kept and removed is unread, and both readings are searched", () => {
    const d = doc(["(Mont-rose 2001) and (Montrose 2001)."], ["Mont~rose, K. 2001. Weirs."]);
    expect(statuses(d)).toEqual(["uncertain_hyphen"]);
    expect(outcomes(d)).toEqual(["(Mont-rose 2001) => unresolved unread_entry", "(Montrose 2001) => unresolved unread_entry"]);
  });

  test("a hyphen in a title changes nothing", () => {
    const d = doc(["(Adair 2017)"], ["Adair, J. 2017. A reef~building coast."]);
    expect(statuses(d)).toEqual(["read"]);
    expect(outcomes(d)).toEqual(["(Adair 2017) => linked Adair, J. 2017. A reef-building coast."]);
  });

  test("a mark that takes one of two matching entries away does not leave the other to be linked", () => {
    const two = ["Adair, John. 2017. Rivers.", "Adair, Mary. 2017. Fords."];
    for (const text of ["(Adair 2017)", "As John Adair (2017) said."]) {
      const d = doc([text], [two[0]!, "Corso, L. 1999. Locks.", `|${two[1]!}`]);
      expect(matchAuthorDate([d]).brackets[0]!.state).toBe("unresolved");
    }
  });
});

describe("citations (CONTRACT-003 I, Citations)", () => {
  const CORSO = "Corso, L. 2001. Locks.";
  const run = (...text: string[]) => outcomes(doc(text, [CORSO]));
  const withheld = (bracket: string) => [`${bracket} => unlinked uncertain_layout`];

  test("a seam inside the brackets withholds them", () => {
    expect(run("So it was (Corso |2001).")).toEqual(withheld("(Corso 2001)"));
    expect(run("So it was |(Corso 2001)|.")).toEqual([`(Corso 2001) => linked ${CORSO}`]);
  });

  test("a narrative form is withheld by a seam from the end of the word before the names to the brackets", () => {
    for (const text of ["As Adair and |Corso (2001) said.", "As| Corso (2001) said.", "As Corso |(2001) said.", "|Corso (2001) said."]) {
      expect(run(text)).toEqual(withheld("(2001)"));
    }
    for (const text of ["|As Corso (2001) said.", "As Corso (2001) |said."]) expect(run(text)).toEqual([`(2001) => linked ${CORSO}`]);
  });

  test("a hyphen that would change the names, year, or locator withholds the brackets", () => {
    // Both names are listed, so the text as kept would link the hyphenated one.
    const both = (text: string) => outcomes(doc([text], [CORSO, "Cor-so, L. 2001. Weirs."]));
    expect(both("As Cor~so (2001) said.")).toEqual(withheld("(2001)"));
    expect(both("So (Cor~so 2001).")).toEqual(withheld("(Cor-so 2001)"));
    expect(run("So (Corso 2001, 12~13).")).toEqual(withheld("(Corso 2001, 12-13)"));
    // Only removing the hyphen would give a link, and the text as kept makes none: it keeps its own reason.
    expect(run("As Cor~so (2001) said.")).toEqual(["(2001) => unlinked no_author_form"]);
    expect(run("So (Cor~so 2001).")).toEqual(withheld("(Cor-so 2001)"));
  });

  test("a hyphen that changes no link leaves it", () => {
    expect(run("A well~known point (Corso 2001).")).toEqual([`(Corso 2001) => linked ${CORSO}`]);
  });

  test("a pair that is left unlinked anyway keeps its own reason", () => {
    expect(run("A range (1516|–1850) of years.")).toEqual(["(1516–1850) => unlinked year_range"]);
  });

  test("the counts still add up", () => {
    const result = matchAuthorDate([doc(["(Corso |2001) and (Corso 2001) and (1516–1850)."], [CORSO])]);
    expect(result.counts).toMatchObject({ examined: 3, linked: 1, unresolved: 0, unlinked: 2, unlinkedByReason: { uncertain_layout: 1, year_range: 1 } });
  });
});

describe("incomplete lists (CONTRACT-003 I, Incomplete lists)", () => {
  const pages = (d: Document, of: number[]): Document => ({
    ...d, paragraphs: d.paragraphs.map((p, i) => ({ ...p, lines: [{ page: of[i]!, line: 1, box: { x0: 0, y0: 0, x1: 1, y1: 1 }, start: 0, end: p.text.length }] })),
  });

  test.each([[1, false], [2, true], [3, true], [5, true], [6, false]])("an unread page %i, for text on page 2 and a list that ends on page 4", (unread, incomplete) => {
    const d = pages(doc(["(Adair 2017)"], [ADAIR], { unreadPages: [unread] }), [2, 4, 4]);
    expect(outcomes(d)).toEqual([incomplete ? "(Adair 2017) => unresolved list_incomplete" : `(Adair 2017) => linked ${ADAIR}`]);
  });

  test("where the pages cannot be told, any unread page makes the list incomplete", () => {
    expect(outcomes(doc(["(Adair 2017)"], [ADAIR], { unreadPages: [9] }))).toEqual(["(Adair 2017) => unresolved list_incomplete"]);
  });

  test("the reason comes after no_list and before every other, with the candidates listed", () => {
    const d = pages(doc(["(Adair 2017) (Nobody 1900)"], [ADAIR, "Adair, J. 2017. Fords."], { unreadPages: [2] }), [1, 1, 1, 1]);
    const items = matchAuthorDate([d]).brackets.flatMap((x) => (x.state === "unlinked" ? [] : x.items));
    expect(items.map((i) => [i.state === "unresolved" && i.reason, i.candidates.length])).toEqual([["list_incomplete", 2], ["list_incomplete", 0]]);
  });

  test("an unseparated list has no entries, and nothing in its text or that it serves links, beside another list that is whole", () => {
    const paragraphs: Paragraph[] = [
      marked("(Adair 2017)"), heading("References"), marked(ADAIR), marked("Brel, B. 2017. See (Corso 2001)."),
      heading("A second chapter"), marked("(Corso 2001)"), heading("References"), marked("Corso, L. 2001. Locks."),
    ];
    const d: Document = { file: "two.pdf", paragraphs, unseparatedLists: [1] };
    expect(outcomes(d)).toEqual([
      "(Adair 2017) => unresolved list_incomplete", "(Corso 2001) => unresolved list_incomplete", "(Corso 2001) => linked Corso, L. 2001. Locks.",
    ]);
    expect(matchAuthorDate([d]).lists[0]).toMatchObject({ start: 1, end: 2, entries: [], incomplete: "not_separable" });
  });
});

describe("a document without marks (BR-1529)", () => {
  test("is matched as before, and says nothing of incompleteness", () => {
    const result = matchAuthorDate([doc(["(Adair 2017)"], [ADAIR])]);
    expect(result.lists[0]).not.toHaveProperty("incomplete");
    expect(outcomes(doc(["(Adair 2017)"], [ADAIR]))).toEqual([`(Adair 2017) => linked ${ADAIR}`]);
  });
});

describe("a mark never adds a link (BR-1529)", () => {
  /** A small generator that gives the same numbers on every run. */
  const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

  const TEXT = [
    "As Adair (2017) and John Adair (2017) wrote, so (Brel 1999; 2003, 4-5) and (cf. Mont-rose 2001).",
    "Corso and Brel (2001) agree (Corso et al. 2001; Leeds 1850) as in (Office of Land 2004).",
    "A range (1516–1850) and then (Brel 2003) and Dun-more (1998; 1999).",
    "(Adair 2017) (Eyre 1988) (Nobody 1900)",
  ];
  const FIRST = [
    "Adair, John. 2017. Rivers.", "Brel, K. 1999. Weirs.", "Brel, K. 2003. Locks.", "———. 2001. More.",
    "Mont-rose, K. 2001. A reef-building coast.", "Corso, L., and K. Brel. 2001. Tolls.", "Office of Land. 2004. Account.",
  ];
  const SECOND = [
    "Adair, John. 2017. Rivers.", "Adair, Mary. 2018. Fords.", "Brel, K. 2003. Locks.", "Dun-more, P. 1998. Salt.",
    "Corso, L. et al. 2001. Tolls.", "Eyre, J. Undated by hand.", "and printed again, 1988.",
  ];
  const base = (): Document => {
    const body = (all: string[]) => all.map((text): Paragraph => ({ text, location: "body" }));
    return {
      file: "seeded.pdf",
      paragraphs: [...body(TEXT.slice(0, 2)), heading("References"), ...body(FIRST), heading("More"), ...body(TEXT), heading("References"), ...body(SECOND)],
    };
  };

  const links = (r: AuthorDateResult): Set<string> => new Set(r.brackets.flatMap((b) => (b.state === "unlinked" ? []
    : b.items.flatMap((item, n) => (item.state === "linked" ? [`${b.paragraph}:${b.start}:${n}:${item.entry.paragraph}`] : [])))));

  test("over 600 seeded sets of marks, every link under marks is one the unmarked document made", () => {
    const plain = links(matchAuthorDate([base()]));
    expect(plain.size).toBeGreaterThan(8);
    const next = random(7);
    const pick = (n: number) => Math.floor(next() * n);
    const added: string[] = [];
    let withdrawn = 0;
    for (let round = 0; round < 600; round++) {
      const document = base();
      for (let mark = pick(3); mark >= 0; mark--) {
        const index = pick(document.paragraphs.length);
        const paragraph = document.paragraphs[index]!;
        const hyphens = [...paragraph.text.matchAll(/-/g)].map((m) => m.index + 1);
        const kind = pick(5);
        if (kind === 0) (paragraph.seams ??= []).push(pick(paragraph.text.length + 1));
        else if (kind === 1 && hyphens.length > 0) paragraph.hyphens = [...new Set([...paragraph.hyphens ?? [], hyphens[pick(hyphens.length)]!])];
        else if (kind === 2) document.unreadPages = [1 + pick(4)];
        else if (kind === 3 && paragraph.text === "References") (document.unseparatedLists ??= []).push(index);
        else (paragraph.seams ??= []).push(0);
      }
      const made = links(matchAuthorDate([document]));
      added.push(...[...made].filter((l) => !plain.has(l)).map((l) => `${round} ${l} ${JSON.stringify(document)}`));
      withdrawn += plain.size - made.size;
    }
    expect(added).toEqual([]);
    expect(withdrawn).toBeGreaterThan(500);
  });
});
