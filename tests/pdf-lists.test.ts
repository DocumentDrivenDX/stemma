// A seeded set for reference lists in PDF manuscripts (SD-015 P4): hanging,
// spaced, split, and run-on layouts of one invented list, with a hand-made list
// of the entry each citation means. No layout may link a citation to any other.
import { describe, expect, test } from "bun:test";
import { FULL, heading, indented, match, readPages, spaced, type Spec } from "./pdf-layout-pages.ts";

/** Each entry as the lines it is printed on. The second and the fourth read as solo works if a line of theirs is taken alone. */
const ENTRIES: string[][] = [
  ["Adair, J. 2017. Rivers of salt, in an invented account whose long title runs over to", "a second line. Leeds."],
  ["Adair, A., and", "Brel, B. 2017. A shared work."],
  ["Brel, B. 2003. A solo work, in an invented account whose long title also runs over to", "a second line, and names", "Corso, L. 1999. Another work."],
  ["Corso, L. 1999. Locks."],
  ["Dunmore, P. 1998. Weirs."],
];
const WHOLE = ENTRIES.map((lines) => lines.join(" "));

/** The entry each citation means, by hand; no entry is the one `(Brel 2017)` means. */
const ANSWERS: Record<string, number | undefined> = {
  "(Adair 2017)": 0, "(Adair and Brel 2017)": 1, "(Brel 2017)": undefined, "(Brel 2003)": 2, "(Corso 1999)": 3, "(Dunmore 1998)": 4,
};

const TEXT: string[] = [
  "The lower reach had three locks.",
  "So (Adair 2017) and (Adair and Brel 2017) and (Brel 2017).",
  "And (Brel 2003), (Corso 1999), (Dunmore 1998).",
];

type Line = string | Spec;
const hanging = (): Line[] => ENTRIES.flatMap(([first, ...rest]) => [first!, ...rest.map(indented)]);

/** Every link made, with any that is not the answer. */
async function links(pages: Line[][]): Promise<{ made: number; wrong: string[] }> {
  const reading = await readPages(pages);
  const result = match(reading);
  const items = result.brackets.flatMap((b) => (b.state === "unlinked" ? [] : b.items.map((item) => ({ bracket: b.text, item }))));
  const linked = items.flatMap(({ bracket, item }) => (item.state === "linked" ? [{ bracket, entry: item.entry.asFound }] : []))
    // A bracket inside an entry that is read as text is not one of the chapter's citations.
    .filter((l) => l.bracket in ANSWERS);
  return {
    made: linked.length,
    wrong: linked.filter((l) => ANSWERS[l.bracket] === undefined || l.entry !== WHOLE[ANSWERS[l.bracket]!]).map((l) => `${l.bracket} -> ${l.entry}`),
  };
}

describe("US-117-AC3 and AC6: a seeded set of list layouts links nothing wrong", () => {
  test("a hanging list on one page links what the answer list gives", async () => {
    expect(await links([[...TEXT, heading("References"), ...hanging()]])).toEqual({ made: 5, wrong: [] });
  });

  test("split across pages before any of its lines", async () => {
    const lines = hanging();
    let made = 0;
    for (let at = 1; at < lines.length; at++) {
      const found = await links([[...TEXT, heading("References"), ...lines.slice(0, at)], lines.slice(at)]);
      expect([at, found.wrong]).toEqual([at, []]);
      made += found.made;
    }
    expect(made).toBeGreaterThan(20);
  });

  test("split before any line, with a running head and page numbers over three pages", async () => {
    const lines = hanging();
    const furniture = (n: number): Spec[] => [{ text: "An invented running head", y: 780 }, { text: String(n), y: 40, x: 300 }];
    for (let at = 1; at < lines.length; at++) {
      const found = await links([
        [...furniture(1), ...TEXT],
        [...furniture(2), heading("References"), ...lines.slice(0, at)],
        [...furniture(3), ...lines.slice(at)],
      ]);
      expect([at, found.wrong]).toEqual([at, []]);
    }
  });

  test("with space between entries only, and with space as well as hanging indents", async () => {
    const flat = ENTRIES.flatMap((lines) => lines.map((text, i): Spec => ({ text, ...(i === 0 ? { space: 14 } : {}) })));
    expect(await links([[...TEXT, heading("References"), ...flat]])).toEqual({ made: 0, wrong: [] });
    const both = ENTRIES.flatMap(([first, ...rest]) => [spaced(first!), ...rest.map(indented)]);
    expect(await links([[...TEXT, heading("References"), ...both]])).toEqual({ made: 5, wrong: [] });
  });

  test("run on into prose with no heading, short and long", async () => {
    expect(await links([[...TEXT, heading("References"), ...hanging(), spaced(FULL), FULL, FULL, "It ends here."]])).toEqual({ made: 0, wrong: [] });
    const short = await links([[...TEXT, heading("References"), ...hanging(), spaced("A closing remark.")]]);
    expect(short.wrong).toEqual([]);
  });

  test("set in two columns, or with its lines written from the bottom up", async () => {
    const lines = hanging() as (string | Spec)[];
    const half = Math.ceil(lines.length / 2);
    const columns = lines.map((line, i): Spec => ({
      ...(typeof line === "string" ? { text: line.slice(0, 30) } : { ...line, text: (line.text as string).slice(0, 30) }),
      y: 560 - (i % half) * 14, ...(i >= half ? { x: 340 } : {}),
    }));
    expect((await links([[...TEXT, heading("References"), ...columns]])).wrong).toEqual([]);
    const upward = lines.map((line, i): Spec => ({ ...(typeof line === "string" ? { text: line } : line), y: 200 + i * 14 }));
    expect((await links([[...TEXT, heading("References"), ...upward]])).wrong).toEqual([]);
  });
});
