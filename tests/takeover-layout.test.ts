// What the Stemma copy keeps of a Word chapter's layout (CONTRACT-006 E and F):
// emphasis, right-to-left text, block quotations and lists, what is reported
// when it cannot be kept, and the edit that changes only the bytes it must. All
// text is invented, and no file saved by a real tool is tested.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { planTakeover, readWord } from "../packages/intake/src/index.ts";
import {
  chapterDigest, editChapter, leaves, type OutBlock, readManuscript, type Styling, tidy, verifyChapter, writeChapter,
} from "../packages/manuscript/src/index.ts";
import { randomToken, readProject, withWriteLock, writeStaged } from "../packages/workspace/src/index.ts";
import { ROOT, temporary, zip } from "./helpers.ts";
import { NO_CONFIG_FLAG } from "../packages/cli/src/runtime.ts";

const OOXML = "http://schemas.openxmlformats.org";
const NS = `xmlns:w="${OOXML}/wordprocessingml/2006/main" xmlns:r="${OOXML}/officeDocument/2006/relationships"`;
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r = (text: string, settings = "") => `<w:r>${settings ? `<w:rPr>${settings}</w:rPr>` : ""}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
const i = (text: string) => r(text, "<w:i/>");
const p = (inner: string, settings = "") => `<w:p>${settings ? `<w:pPr>${settings}</w:pPr>` : ""}${inner}</w:p>`;
const style = (id: string) => `<w:pStyle w:val="${id}"/>`;
const num = (id: number, level?: number) => `<w:numPr>${level === undefined ? "" : `<w:ilvl w:val="${level}"/>`}<w:numId w:val="${id}"/></w:numPr>`;
const level = (at: number, format: string, text: string) =>
  `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;

const STYLES = [
  '<w:style w:styleId="H1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>',
  '<w:style w:styleId="Zitat"><w:name w:val="Quote"/><w:rPr><w:i/></w:rPr></w:style>',
  '<w:style w:styleId="Long"><w:name w:val="Long extract"/><w:basedOn w:val="Zitat"/></w:style>',
  '<w:style w:styleId="Cap"><w:name w:val="caption"/></w:style>',
  '<w:style w:styleId="Stress"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>',
  '<w:style w:styleId="Weight"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style>',
  `<w:style w:styleId="Bulleted"><w:name w:val="List Bullet"/><w:pPr>${num(1)}</w:pPr></w:style>`,
].join("");

/** List 1 is bulleted, list 2 is numbered with lettered sub-items, and number 4 starts list 2 again at 5. */
const NUMBERING = `<w:numbering ${NS}>` +
  `<w:abstractNum w:abstractNumId="0">${level(0, "bullet", "•")}${level(1, "bullet", "o")}</w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="1">${level(0, "decimal", "%1.")}${level(1, "lowerLetter", "(%2)")}</w:abstractNum>` +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
  '<w:num w:numId="4"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num></w:numbering>';

function docx(body: string, footnotes: Record<number, string> = {}, numbering: string | null = NUMBERING): Uint8Array {
  const relation = (id: string, target: string) => `<Relationship Id="${id}" Type="${OOXML}/officeDocument/2006/relationships/hyperlink" Target="${target}" TargetMode="External"/>`;
  const part = (kind: string) => `<Relationship Id="p-${kind}" Type="${OOXML}/officeDocument/2006/relationships/${kind}" Target="${kind}.xml"/>`;
  return zip({
    "word/document.xml": `<w:document ${NS}><w:body>${body}</w:body></w:document>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="${OOXML}/package/2006/relationships">${part("styles")}${part("footnotes")}${numbering === null ? "" : part("numbering")}${relation("web", "https://example.org/rolls")}</Relationships>`,
    "word/styles.xml": `<w:styles ${NS}>${STYLES}</w:styles>`,
    "word/footnotes.xml": `<w:footnotes ${NS}>${Object.entries(footnotes).map(([id, inner]) => `<w:footnote w:id="${id}">${inner}</w:footnote>`).join("")}</w:footnotes>`,
    ...(numbering === null ? {} : { "word/numbering.xml": numbering }),
  });
}

const BODY = [
  p(r("The Toll of "), style("H1")),
  p(r("The weir was ") + i("very") + i(" low ") + r("that year, ") + r("and the toll ") + r("doubled", "<w:b/>") + r(" (Adair 2017, 12). ") +
    r("A keeper wrote:") ),
  p(r("We took no salt at all, and the river took the rest. (Brel 2001, 7)"), style("Zitat")),
  p(r("It was a ") + r("hard", '<w:i w:val="0"/>') + r(" winter."), style("Long")),
  p(r("Three things changed:")),
  p(r("The first lock."), num(2, 0)),
  p(r("Its keeper ") + r("alone", '<w:rStyle w:val="Stress"/>') + r(" (Brel 2001, 9)."), num(2, 1)),
  p(r("Its roll."), num(2, 1)),
  p(r("The second lock."), num(2, 0)),
  p(r("An aside between items.")),
  p(r("The third lock."), num(2, 0)),
  p(r("Counted again from five."), num(4, 0)),
  p(r("A rope."), style("Bulleted")),
  p(r("A pole."), style("Bulleted")),
  p(r("A knot."), num(1, 1)),
  p(r("Numbered by a list the file does not define."), num(9, 0)),
  p(r("Struck", "<w:strike/>") + r(" and E = mc") + r("2", '<w:vertAlign w:val="superscript"/>') + r(", ") + r("marked", '<w:u w:val="single"/>') +
    r(", see ") + `<w:hyperlink r:id="web">${r("the rolls")}</w:hyperlink>` + r(". The word ") +
    r("שלום", '<w:rtl/><w:lang w:bidi="he-IL"/>') + r(" is on the gate.")),
  p(r("The weir in spring."), style("Cap")),
  p(r("A footnote follows.") + '<w:r><w:footnoteReference w:id="1"/></w:r>'),
].join("");

const NOTES = {
  1: p(r("Two rolls survive:")) + p(r("the ") + i("Salt Roll") + r(";"), num(1, 0)) + p(r("the toll book."), num(1, 0)),
};

describe("the Word reader's layout", () => {
  const reading = readWord("a.docx", docx(BODY, NOTES));
  const paragraph = (start: string) => reading.document.paragraphs.find((x) => x.text.startsWith(start))!;

  test("italic and bold are those set on the text or its character style, not by the paragraph's style", () => {
    expect(paragraph("The weir was").styles).toEqual([{ style: "emphasis", start: 13, end: 21 }, { style: "strong", start: expect.any(Number), end: expect.any(Number) }]);
    expect(paragraph("Its keeper").styles).toEqual([{ style: "emphasis", start: 11, end: 16 }]);
    expect(paragraph("The Toll of").styles).toBeUndefined();
    expect(paragraph("We took").styles).toBeUndefined();
    expect(paragraph("Struck").styles).toEqual([{ style: "language", dir: "rtl", lang: "he-IL", start: expect.any(Number), end: expect.any(Number) }]);
  });

  test("a character style that sets what the paragraph's style sets turns it off, and that is reported", () => {
    const strong = (inner: string) => r(inner, '<w:rStyle w:val="Stress"/>');
    const made = readWord("a.docx", docx(p(r("It was ") + strong("calm") + r(" water."), style("Zitat")) +
      // Set on the text itself, italic is italic, whatever its character style would toggle.
      p(r("Still ") + r("calm", '<w:rStyle w:val="Stress"/><w:i/>'), style("Zitat")) +
      p(r("A heading ") + r("plain", '<w:rStyle w:val="Weight"/>'), style("H1"))));
    expect(made.unkept.map((u) => [u.kind, made.document.paragraphs[u.place.paragraph!]!.text.slice(u.place.start, u.place.end)])).toEqual([
      ["roman_in_italic", "calm"], ["unbold_in_bold", "plain"],
    ]);
  });

  test("a quotation style, or one based on it, makes a block quotation", () => {
    expect(reading.document.paragraphs.filter((x) => x.quote).map((x) => x.text.slice(0, 8))).toEqual(["We took ", "It was a"]);
  });

  test("list places and numbers come from the numbering definitions, and nothing is assumed without one", () => {
    expect(reading.document.paragraphs.flatMap((x) => (x.list ? [[x.text.slice(0, 9), x.list.level, x.list.ordered ? x.list.number : "-", x.list.label]] : []))).toEqual([
      ["The first", 0, 1, undefined], ["Its keepe", 1, 1, 'lowerLetter "(%2)"'], ["Its roll.", 1, 2, 'lowerLetter "(%2)"'],
      ["The secon", 0, 2, undefined], ["The third", 0, 3, undefined], ["Counted a", 0, 5, undefined],
      ["A rope.", 0, "-", undefined], ["A pole.", 0, "-", undefined], ["A knot.", 1, "-", undefined],
      ["the Salt ", 0, "-", undefined], ["the toll ", 0, "-", undefined],
    ]);
    expect(readWord("a.docx", docx(BODY, NOTES, null)).document.paragraphs.some((x) => x.list)).toBe(false);
    // A numbering part that cannot be read does not stop the file being read.
    expect(readWord("a.docx", docx(BODY, NOTES, "<w:numbering>")).document.paragraphs.some((x) => x.list)).toBe(false);
  });

  test("formatting the copy cannot hold, and a link's target, are reported with their places", () => {
    expect(reading.unkept.map((u) => [u.kind, reading.document.paragraphs[u.place.paragraph!]!.text.slice(u.place.start, u.place.end), u.detail])).toEqual([
      ["roman_in_italic", "hard", undefined], ["strikethrough", "Struck", undefined], ["superscript", "2", undefined],
      ["underline", "marked", undefined], ["link", "the rolls", "https://example.org/rolls"],
    ]);
  });
});

describe("takeover writes the layout into the Stemma copy", () => {
  const root = join(temporary(), "book");
  const command = (...args: string[]) =>
    spawnSync(process.execPath, ["--no-install", "--no-env-file", NO_CONFIG_FLAG, join(ROOT, "dist/stemma.js"), ...args, "--project", root], { encoding: "utf8" });
  expect(command("init").status).toBe(0);
  let n = 0;
  const plan = planTakeover({
    content: readProject(root), file: { name: "weir.docx", bytes: docx(BODY + p(r("References"), style("H1")) + p(r("Adair, Mary. 2017. ") + i("Rivers of salt") + r(".")) + p(r("Brel, K. 2001. Weirs.")), NOTES) },
    actor: { kind: "software", name: "test" }, now: new Date("2026-01-02T00:00:00Z"), token: () => `${randomToken().slice(0, 14)}${String(++n).padStart(6, "0")}`, version: "0",
  });
  if (plan.status !== "imported") throw new Error(plan.status);
  const file = plan.files.find((f) => f.path.startsWith("manuscript/"))!;
  const markdown = file.text.replace(/\]\{\.claim ids="[^"]*"\}/g, "]").replace(/ id="[^"]*"/g, "").replace(/clm-\w+/g, "");
  const report = plan.report.body;
  const read = readManuscript([{ path: file.path, bytes: new TextEncoder().encode(file.text) }]).chapters[0]!;

  test("emphasis, quotes, lists, direction and note layout stand in the markup", () => {
    expect(markdown).toContain("# The Toll of");
    expect(markdown).toContain("*very low* that year, and the toll **doubled**");
    expect(markdown).toMatch(/^> .*We took no salt at all.*\n>\n> It was a hard winter\.$/m);
    expect(markdown).toMatch(/^1\. The first lock\.\n   1\) .*Its keeper \*alone\*.*\n   2\) Its roll\.\n2\. The second lock\.\n\nAn aside between items\.\n\n3\. The third lock\.\n\n5\) Counted again from five\.\n\n- A rope\.\n- A pole\.\n  - A knot\.\n\nNumbered by a list/m);
    expect(markdown).toContain('[שלום]{lang="he-IL" dir="rtl"}');
    expect(markdown).toMatch(/\[\^1\]: Two rolls survive:\n\n  - the \*Salt Roll\*;\n  - the toll book\./);
    expect(report.carried).toEqual({ italic: 3, bold: 1, right_to_left: 1, block_quotes: 1, list_items: 11 });
  });

  test("a block quotation is read as a quotation of the citation in it", () => {
    const quote = read.quotations.find((q) => q.form === "block")!;
    expect(quote.text).toContain("We took no salt at all");
    expect(quote.citation?.key).toBe("brel2001");
    expect(report.counts.quotations.attributed).toBe(1);
  });

  test("every written paragraph keeps its words", () => {
    const written = read.blocks.map((b) => b.text).join(" ");
    for (const word of ["Struck", "mc2", "the rolls", "The weir in spring.", "Counted again from five.", "Numbered by a list the file does not define."]) expect(written).toContain(word);
  });

  test("what is not kept is listed with its places, in the report and the import record", () => {
    const lost = report.not_converted.join("\n");
    for (const expected of [
      /strikethrough: the struck text is written as ordinary text: 1 \(paragraph \d+, characters 0-6\)/, /superscript/, /underlining/,
      /links: the words are written, the targets are not: 1 \(paragraph \d+, characters \d+-\d+ to https:\/\/example\.org\/rolls\)/,
      /roman text set off inside an italic style: 1/, /captions' role.*: 1 \(paragraph \d+\)/, /Word's form lowerLetter "\(%2\)"/,
      // The list that restarts at 5 stands beside another, so its 5. is written 5), and that is said.
      /list numbers followed by another mark than in Word[^:]*: 1 \(paragraph \d+, Word's 5\. written as 5\)\)/,
    ]) expect(lost).toMatch(expected);
    // Numbered paragraphs written as list items are not said to be lost; the one with no definition is.
    expect(lost).toContain("list number: 1, not copied");
    // The reference list is carried as sources, so its formatting is not listed.
    expect(lost).not.toContain("Rivers of salt");
    const batch = plan.files.map((f) => f.text).find((text) => text.includes('"import_batch"'))!;
    expect(batch).toContain("https://example.org/rolls");
  });

  test("the written project is sound", () => {
    withWriteLock(root, () => writeStaged(root, plan.files, new Map(plan.files.some((f) => f.path === "stemma.json") ? [["stemma.json", readProject(root).settings!.bytes!]] : [])));
    expect(readManuscript(readProject(root).manuscript).problems).toEqual([]);
    const checked = JSON.parse(command("check", "--format", "json").stdout).body;
    expect(checked.results.filter((x: any) => x.check === "record.valid" && x.open)).toEqual([]);
  });
});

describe("the writer's structure and formatting read back (CONTRACT-006 E)", () => {
  const pieces = [..."ab C.d, 12) -#>+=|~:*_`[]{}<>@^&!\\\"'“”()/?\n", "word ", " ", " ", "![", "[^1]", ":::", "1. ", "- ", "> ", "\\!", "{.quote}"];
  let seed = 11;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor(seed / 65536) % n;
  };
  let ids = 0;
  const id = (prefix: string) => () => `${prefix}-${String(++ids).padStart(20, "0")}`;
  const [cit, clm] = [id("cit"), id("clm")];
  const text = (): Extract<OutBlock, { kind: "text" }> => {
    const raw = `x${Array.from({ length: random(12) }, () => pieces[random(pieces.length)]).join("")}`;
    const tidied = tidy(raw, Array.from({ length: random(3) }, () => random(raw.length + 1)).sort((a, b) => a - b));
    const styles = Array.from({ length: random(4) }, (): Styling => {
      const [a, b] = [random(tidied.text.length + 1), random(tidied.text.length + 1)];
      const at = { start: Math.min(a, b), end: Math.max(a, b) };
      const kind = random(3);
      return kind === 0 ? { ...at, style: "emphasis" } : kind === 1 ? { ...at, style: "strong" } : { ...at, style: "language", dir: "rtl" };
    });
    return { kind: "text", text: tidied.text, events: tidied.offsets.map((at) => ({ at, cluster: [{ key: "k", id: cit() }] })), styles };
  };
  const tree = (depth: number): OutBlock[] => {
    const out: OutBlock[] = [];
    for (let k = 1 + random(3); k > 0; k--) {
      const kind = depth > 2 ? 0 : random(5);
      if (kind === 1) out.push({ kind: "quote", blocks: tree(depth + 1) });
      else if (kind >= 3) {
        const ordered = kind === 4;
        const before = out.at(-1);
        const usual = ordered ? "." : "-";
        const delimiter = before?.kind === "list" && before.delimiter === usual ? (ordered ? ")" : "*") : usual;
        out.push({
          kind: "list", ordered, ...(ordered ? { start: random(2) ? 1 : random(12) } : {}), delimiter,
          items: Array.from({ length: 1 + random(3) }, (): OutBlock[] => [text(), ...(depth < 2 && random(3) === 0 ? tree(depth + 1).filter((b) => b.kind === "list").slice(0, 1) : [])]),
        });
      } else out.push(text());
    }
    return out;
  };

  test("over 500 seeded chapters of nested quotes, lists, emphasis and markup-like text", () => {
    const failures: string[] = [];
    for (let run = 0; run < 500 && failures.length === 0; run++) {
      const blocks = tree(0);
      const first = leaves(blocks)[0];
      const notes = random(2) && first?.kind === "text" ? [{ label: "1", blocks: tree(1) }] : [];
      if (notes.length && first?.kind === "text") {
        first.events.push({ at: first.text.length, marker: "1" });
      }
      const written = writeChapter({ blocks, notes }, clm);
      const read = readManuscript([{ path: "manuscript/chp-00000000000000000001.md", bytes: new TextEncoder().encode(written.text) }]);
      failures.push(...(read.problems.length ? read.problems.map((x) => x.detail) : verifyChapter(read.chapters[0]!, written)).map((f) => `${f}: ${JSON.stringify(written.text)}`));
      // Whatever becomes of the formatting, the words are the ones given.
      const given = [...leaves(blocks), ...notes.flatMap((note) => leaves(note.blocks))].map((b) => (b.kind === "text" ? b.text : ""));
      expect(read.chapters[0]?.blocks.map((b) => b.text)).toEqual(given);
    }
    expect(failures).toEqual([]);
  });

  test("formatting on whole words is all written, across sentences and claim spans", () => {
    const sentence = 'He said (twice): "No toll." Then “none.” The roll agrees.';
    const styles: Styling[] = [{ style: "emphasis", start: 8, end: 41 }, { style: "strong", start: 17, end: sentence.length }, { style: "language", dir: "rtl", start: 3, end: 38 }];
    const written = writeChapter({ blocks: [{ kind: "text", text: sentence, events: [{ at: 27, cluster: [{ key: "k", id: cit() }] }, { at: sentence.length, cluster: [{ key: "k", id: cit() }] }], styles }], notes: [] }, clm);
    const read = readManuscript([{ path: "manuscript/chp-00000000000000000001.md", bytes: new TextEncoder().encode(written.text) }]);
    expect([written.unwritten, read.problems, verifyChapter(read.chapters[0]!, written)]).toEqual([[], [], []]);
  });

  test("formatting Markdown cannot mark where it stands is left off and given back", () => {
    // Italic punctuation between two letters has no delimiter that opens there.
    const written = writeChapter({ blocks: [{ kind: "text", text: "ab,cd", events: [], styles: [{ style: "emphasis", start: 2, end: 3 }], from: 4 }], notes: [] }, clm);
    expect([written.text, written.unwritten]).toEqual(["ab,cd\n", [{ style: "emphasis", text: ",", from: 4 }]]);
  });

  test("a copy whose emphasis or list differs from what was meant does not pass", () => {
    const written = writeChapter({ blocks: [{ kind: "list", ordered: true, start: 3, delimiter: ".", items: [[{ kind: "text", text: "one two", events: [], styles: [{ style: "emphasis", start: 4, end: 7 }] }]] }], notes: [] }, clm);
    const check = (markup: string) => verifyChapter(readManuscript([{ path: "manuscript/chp-00000000000000000001.md", bytes: new TextEncoder().encode(markup) }]).chapters[0]!, written);
    expect(written.text).toBe("3. one *two*\n");
    expect(check(written.text)).toEqual([]);
    for (const other of ["3. one two\n", "3. *one* two\n", "4. one *two*\n", "- one *two*\n", "> 3. one *two*\n"]) expect(check(other)).not.toEqual([]);
  });
});

describe("a tool's edit changes only the bytes it must (CONTRACT-006 F)", () => {
  const path = "manuscript/chp-00000000000000000001.md";
  const bytes = new TextEncoder().encode('Ünter *one* [@a1].\r\n\r\n>  Oddly   spaced.\r\n\r\n[@b2 page="3"] stays.');
  const text = new TextDecoder().decode(bytes);
  const at = (part: string) => new TextEncoder().encode(text.slice(0, text.indexOf(part))).length;
  const edit = { start: at("a1"), end: at("a1") + 2, text: "c3" };

  test("every other byte stays, odd spacing and line ends included", () => {
    const done = editChapter(path, bytes, chapterDigest(bytes), [edit], readManuscript);
    expect(done.ok && new TextDecoder().decode(done.bytes)).toBe(text.replace("a1", "c3"));
  });

  test("a changed file, a bad range, and a result that does not read are refused", () => {
    const reason = (edits: Parameters<typeof editChapter>[3], digest = chapterDigest(bytes)) => {
      const done = editChapter(path, bytes, digest, edits, readManuscript);
      return done.ok ? "ok" : done.reason;
    };
    expect(reason([edit], chapterDigest(new TextEncoder().encode("other")))).toBe("manuscript_changed");
    // Inside the two bytes of the first letter, between a CR and its LF, past the end, and two that overlap.
    for (const edits of [[{ start: 1, end: 1, text: "" }], [{ start: at("\n"), end: at("\n"), text: "x" }], [{ start: 0, end: bytes.length + 1, text: "" }], [edit, edit]]) {
      expect(reason(edits)).toBe("edit_range");
    }
    expect(reason([{ start: edit.start, end: edit.end, text: "]" }])).toBe("edit_unreadable");
  });
});
