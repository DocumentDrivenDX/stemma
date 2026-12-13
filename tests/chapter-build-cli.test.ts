// `build draft` and `build camera-ready` through the command line, with the
// pinned Typst (CONTRACT-002 F). The PDF's own text is read back to see that
// every word reached the pages. All text is invented.
import { beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assetDirectory, readPdf } from "@stemma/extract";
import { obtainTypst, WATERMARK } from "@stemma/publish";
import { sha256 } from "@stemma/records";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { type BookChange, bookFiles, FIRST } from "./chapter-book.ts";
import { builtCli, ROOT, temporary, zip } from "./helpers.ts";

const DATA = join(ROOT, ".tools");
let cli = "";
beforeAll(async () => {
  cli = await builtCli();
  // Fetched into .tools/ on first use and checked there, as `dev.sh report` does.
  await obtainTypst(DATA, (line) => process.stderr.write(`${line}\n`));
}, 180_000);

function project(change: BookChange = {}): string {
  const root = join(temporary(), "book");
  for (const file of bookFiles(change)) {
    mkdirSync(dirname(join(root, file.path)), { recursive: true });
    writeFileSync(join(root, file.path), file.bytes);
  }
  writeFileSync(join(root, ".gitignore"), "build/\n.stemma/\n");
  return root;
}
const git = (root: string, ...args: string[]) => spawnSync("git", ["-C", root, "-c", "user.name=A", "-c", "user.email=a@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
const run = (root: string, ...args: string[]) => {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, cli, ...args, "--project", root], { stdin: "ignore", env: { ...process.env, STEMMA_DATA: DATA } });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
};
const read = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
interface Found { check: string; open: boolean; reason_code?: string; finding_key: string; evidence: { name: string; value: string }[] }
const openOf = (root: string, directory: string): Found[] => (read(root, `${directory}/report.json`).body.results as Found[])
  .filter((r) => r.open && ["build.chapter_left_out", "build.missing_character", "build.unconverted"].includes(r.check));
const pdfText = async (path: string): Promise<string> => (await readPdf(new Uint8Array(readFileSync(path)), { pages: 100, text_bytes: 1_000_000, milliseconds: 60_000 }, assetDirectory())).pages.join("\n");
const squeezed = (text: string) => text.replace(/\s+/g, "");

describe("build draft and build camera-ready", () => {
  test("both are written with open findings, with their report and build record; only the draft is marked", async () => {
    const root = project();
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-qm", "book");
    const draft = run(root, "build", "draft");
    expect([draft.code, draft.err]).toEqual([1, ""]);
    expect(draft.out).toContain("OPEN FINDINGS");
    expect(draft.out).toContain("This PDF has no author-date form");
    expect(readdirSync(join(root, "build/draft")).sort()).toEqual(["book.pdf", "book.typ", "build.json", "linked.pdf", "report.json", "report.txt", "stemma.sentences.json"]);
    const record = read(root, "build/draft/build.json");
    expect(record).toMatchObject({ schema: "stemma.build-record/0", mode: "draft", label: "open_findings", uncommitted: false, trim_size: "6x9in", tools: { typst: "0.15.1" } });
    expect(record.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(record.report_sha256).toBe(sha256(readFileSync(join(root, "build/draft/report.json"))));
    expect(read(root, "build/draft/report.json").body).toMatchObject({ mode: "draft", label: "open_findings" });

    writeFileSync(join(root, "notes.md"), "uncommitted\n");
    const ready = run(root, "build", "camera-ready", "--format", "json");
    expect(ready.code).toBe(1);
    // One JSON document and nothing else.
    const said = JSON.parse(ready.out);
    expect(said.report.body.results.filter((r: { check: string; outcome: string }) => r.check === "build.uncommitted").map((r: { outcome: string }) => r.outcome)).toEqual(["fail"]);
    expect(said.build.uncommitted).toBe(true);

    const [marked, clean] = await Promise.all([pdfText(join(root, "build/draft/book.pdf")), pdfText(join(root, "build/camera-ready/book.pdf"))]);
    expect(squeezed(marked)).toContain(squeezed(WATERMARK));
    expect(squeezed(clean)).not.toContain("UNVERIFIED");
    for (const words of ["TheReef", "Asecondlinefollowsthebreak", "Twoworksagree", "Anendnotestandsthere", "Aquotedparagraph", "Seconditem",
      "withasecondparagraph", "Figure1isnotinthisPDF", "AmapoftheinventedReef".replace("Reef", "reef"), "Thereeffromabove", "Depthsattwoplaces",
      "SeeFigure1andTable1onpage1", "Theendnotecites", "|atable|takeoverkept|","Anotherreadingispossible", "Bibliography", "nothingmoreisknown", "whichdisagrees"]) {
      expect([words, squeezed(clean).includes(words)]).toEqual([words, true]);
    }

    // Building again replaces the build's own output, and an explanation can be written on a build's finding.
    const finding = said.report.body.results.find((r: { check: string }) => r.check === "image.placement").finding_key;
    expect(run(root, "annotate", "--finding", finding, "--effect", "explain", "--reason", "the map is coming", "--actor", "person:Author").code).toBeLessThan(2);
    expect(run(root, "annotate", "list").out).toContain("applies: the finding it was written on is reported and still open");
    expect(run(root, "build", "camera-ready").out).toContain("explained by person Author");
  }, 120_000);

  test("notes in headings, tables, captions, lists and quotations keep the numbers the processor was given", async () => {
    const chapter = [
      '# Title[@other1850 page="1"]', "", '- item[@other1850 page="2"]', "", '> quoted[@volume1850 page="3"]', "",
      "::: table {#tbl-a}", '| wide heading cell[@other1850 page="3"] | b |', "|---|---|", '| c[@volume1850 page="1"] | d[^a] |', 'Caption[@other1850 page="4"]', ":::", "",
      `::: figure {#fig-a sha256="${"c".repeat(64)}" media="image/png"}`, 'Another caption[@volume1850 page="2"]', ":::", "",
      '[^a]: A note [@other1850 page="9"].', "", "Last.[^en-b]", "", "[^en-b]: End.", "",
    ].join("\n");
    const root = project({ chapters: { [FIRST]: chapter } });
    const done = run(root, "build", "draft");
    expect([done.code, done.err]).toEqual([1, ""]);
    expect(read(root, "build/draft/build.json").counts).toMatchObject({ footnotes: 8, converted_citations: 7, endnotes: 1 });
    expect(read(root, "build/draft/build.json").uncommitted).toBe(true);
  }, 120_000);

  test("a character no built-in face holds is named, with the line that has it", () => {
    // No family Stemma looks for holds cuneiform, so it is missing whatever this computer has installed.
    const root = project({ chapters: { [FIRST]: "# A\n\nA plain line.\n\nA sign \u{12000} in the text.\n" } });
    const done = run(root, "build", "draft");
    expect(done.out).toContain("MISSING CHARACTERS");
    const found = openOf(root, "build/draft");
    expect(found.map((r) => [r.check, r.reason_code])).toContainEqual(["build.missing_character", "no_glyph"]);
    expect(found.find((r) => r.check === "build.missing_character")!.evidence.map((e) => [e.name, e.value])).toEqual([
      ["character", "U+12000 (\u{12000})"], ["pdf_page", "1"], ["manuscript_position", `manuscript/${FIRST}.md, line 5`],
    ]);
  }, 120_000);

  test("quotations in other scripts are set in fonts of this computer, which are named, or their characters are reported missing", async () => {
    const chapter = [
      "# Scripts", "",
      'An Arabic quotation: [مَرْحَبًا بِالْعَالَمِ]{lang="ar" dir="rtl"}.[^a] Hebrew [שָׁלוֹם]{lang="he"}, Greek Ἀθῆναι, and Ṭabarī.', "",
      '> مرحبا بالعالم.[^b]', '{lang="ar" dir="rtl"}', "",
      "[^a]: First note, in English.", "", "[^b]: Second note, in English (see page 2).", "",
    ].join("\n");
    const root = project({ chapters: { [FIRST]: chapter } });
    const done = run(root, "build", "draft");
    expect(done.err).toBe("");
    const record = read(root, "build/draft/build.json").fonts as { faces: string[]; from_this_computer: string[]; named: string[]; not_found: string[] };
    expect([record.named, record.not_found]).toEqual([[], []]);
    // Which fonts a computer has is its own. Each face beyond Typst's is named where one is used, and a character none holds is a finding.
    if (record.from_this_computer.length > 0) {
      expect(done.out).toContain(`FONTS FROM THIS COMPUTER: the PDF uses ${record.from_this_computer.join(", ")}`);
      expect(record.faces).toEqual(expect.arrayContaining(record.from_this_computer));
    } else {
      expect(done.out).not.toContain("FONTS FROM THIS COMPUTER");
      expect(done.out.includes("MISSING CHARACTERS") || done.out.includes("DejaVuSansMono")).toBe(true);
    }
    expect(openOf(root, "build/draft").filter((r) => r.reason_code === "not_identified")).toEqual([]);
    // The notes typed in English read left to right, the one marked inside the Arabic quotation too.
    // The reader of the PDF puts invisible direction characters into text of mixed direction.
    const shown = squeezed(await pdfText(join(root, "build/draft/book.pdf"))).replace(/\p{Cf}/gu, "");
    for (const words of ["Firstnote,inEnglish.", "Secondnote,inEnglish(seepage2).", "Ἀθῆναι"]) expect([words, shown.includes(words)]).toEqual([words, true]);
  }, 120_000);

  test("a family named in the settings is used where installed, and said where it is not; text the built-in faces hold needs no other", () => {
    const root = project({ chapters: { [FIRST]: "# A\n\nPlain text.\n" }, settings: { book_style: { fonts: ["No Such Face 5150"] } } });
    const done = run(root, "build", "draft");
    expect(done.err).toBe("");
    expect(done.out).toContain('Not installed on this computer, so not used: "No Such Face 5150"');
    expect(read(root, "build/draft/build.json").fonts).toMatchObject({ named: ["No Such Face 5150"], not_found: ["No Such Face 5150"], from_this_computer: [] });
    const plain = project({ chapters: { [FIRST]: "# A\n\nPlain text.\n" } });
    expect(run(plain, "build", "draft").out).not.toContain("this computer");
    expect(read(plain, "build/draft/build.json").fonts.from_this_computer).toEqual([]);
  }, 120_000);

  test("a missing character, or an unconverted block, keeps either mode from checked clean until a person dismisses it", () => {
    const root = join(temporary(), "glyphs");
    mkdirSync(root, { recursive: true });
    expect(run(root, "init").code).toBe(0);
    // Two characters on two pages, one of them also in a note, and a block takeover left as it was.
    writeFileSync(join(root, `manuscript/${FIRST}.md`),
      `# A harbour\n\nA sign \u{12000} here.\n\n::: unconverted {id="itm-aaaaaaaaaaaa"}\n| a | b |\n:::\n`);
    writeFileSync(join(root, `manuscript/chp-bbbbbbbbbbbb.md`), "# Another\n\nAn old sign \u{13000} here.[^a]\n\n[^a]: Again \u{12000} in a note.\n");
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-qm", "book");
    for (const mode of ["draft", "camera-ready"]) {
      const done = run(root, "build", mode);
      expect([done.code, done.err]).toEqual([1, ""]);
      expect(done.out).not.toContain("CHECKED CLEAN:");
      const own = openOf(root, `build/${mode}`);
      expect(own.map((r) => r.check).sort()).toEqual(["build.missing_character", "build.missing_character", "build.unconverted"]);
      const said = own.map((r) => r.evidence.map((e) => `${e.name}=${e.value}`).join("; ")).sort();
      expect(said).toEqual([
        `character=U+12000 (\u{12000}); pdf_page=1; pdf_page=2; manuscript_position=manuscript/${FIRST}.md, line 3; manuscript_position=manuscript/chp-bbbbbbbbbbbb.md, line 5`,
        `character=U+13000 (\u{13000}); pdf_page=2; manuscript_position=manuscript/chp-bbbbbbbbbbbb.md, line 3`,
        `manuscript_position=manuscript/${FIRST}.md, line 5; block=itm-aaaaaaaaaaaa`,
      ]);
    }
    // The typesetter writes no PDF/A with a character no face holds, which is a finding of its own.
    const archival = (read(root, "build/camera-ready/report.json").body.results as Found[]).filter((r) => r.open && r.check === "build.archival_pdf");
    expect(archival.map((r) => r.reason_code)).toEqual(["tool_limit"]);
    expect(existsSync(join(root, "build/camera-ready/archival-a2b.pdf"))).toBe(false);
    const notices: string[] = [];
    for (const finding of [...openOf(root, "build/camera-ready"), ...archival]) {
      const noted = run(root, "annotate", "--finding", finding.finding_key, "--effect", "dismiss", "--reason", "set by hand", "--actor", "person:Author");
      expect(noted.code, noted.out + noted.err).toBe(0);
      if (noted.err) notices.push(noted.err);
    }
    // The second write sees the first uncommitted legacy annotation and says why conversion did not run once.
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Automatic storage conversion did not run");
    expect(run(root, "annotate", "list").out).toContain("4 annotation(s), 4 applying");
    git(root, "add", ".");
    git(root, "commit", "-qm", "notes");
    const after = run(root, "build", "camera-ready");
    expect([after.code, after.err]).toEqual([0, ""]);
    // A dismissal is of the lines it was written on: the character in a new line is open again.
    writeFileSync(join(root, `manuscript/${FIRST}.md`), "# A harbour\n\nAnother \u{12000} line.\n");
    expect(run(root, "build", "camera-ready").code).toBe(1);
    expect(openOf(root, "build/camera-ready").map((r) => r.check)).toContain("build.missing_character");
  }, 180_000);

  test("with nothing open and everything committed, camera-ready is labelled checked clean, with invisible characters kept quiet", () => {
    const root = join(temporary(), "clean");
    mkdirSync(root, { recursive: true });
    expect(run(root, "init").code).toBe(0);
    writeFileSync(join(root, `manuscript/${FIRST}.md`), "# A harbour\n\nNothing here cites anything: co­operation, a joined pair, — dashes, ‎zero‍width marks, and Ἀθῆναι.\n");
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-qm", "clean");
    const done = run(root, "build", "camera-ready");
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("CHECKED CLEAN");
    expect(done.out).not.toContain("MISSING CHARACTERS");
    expect(done.out).not.toContain("also uses the face");
    expect(read(root, "build/camera-ready/build.json")).toMatchObject({ label: "checked_clean", uncommitted: false });
    // The build's own output is not an uncommitted change.
    expect(run(root, "build", "camera-ready").code).toBe(0);
  }, 120_000);

  test("a chapter taken over from a Word file builds, with its author-date citations as notes", async () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const p = (text: string, style = "", note = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text}</w:t></w:r>${note}</w:p>`;
    const root = join(temporary(), "taken");
    mkdirSync(root, { recursive: true });
    expect(run(root, "init").code).toBe(0);
    const file = join(temporary(), "weirs.docx");
    writeFileSync(file, zip({
      "word/document.xml": `<w:document ${W}><w:body>${[
        p("The Weirs of an Invented River", "H1"),
        p("The toll was paid in salt (Adair 2017, 12). Adair (2017) says no more.", "", '<w:r><w:footnoteReference w:id="2"/></w:r>'),
        p("A missing work is cited here (Dune 2010)."),
        p("References", "H1"), p("Adair, Mary. 2017. Rivers of salt."),
      ].join("")}</w:body></w:document>`,
      "word/styles.xml": `<w:styles ${W}><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>`,
      "word/footnotes.xml": `<w:footnotes ${W}><w:footnote w:id="2">${p(" A discursive note about locks.")}</w:footnote></w:footnotes>`,
    }));
    expect(run(root, "takeover", file).code).toBe(1);
    const done = run(root, "build", "camera-ready");
    expect([done.code, done.err]).toEqual([1, ""]);
    expect(done.out).toContain("This PDF has no author-date form");
    const shown = squeezed(await pdfText(join(root, "build/camera-ready/book.pdf")));
    for (const words of ["Thetollwaspaidinsalt.", "saysnomore.", "Adiscursivenoteaboutlocks.", "[unboundcitation:(Dune2010)]", "Adair,(2017),12.", "Bibliography"]) {
      expect([words, shown.includes(words)]).toEqual([words, true]);
    }
  }, 120_000);

  test("a chapter that cannot be read stops the build, and no earlier PDF stays", () => {
    const root = project({ chapters: { [FIRST]: "# A\n\nText.\n" } });
    run(root, "build", "draft");
    expect(existsSync(join(root, "build/draft/book.pdf"))).toBe(true);
    writeFileSync(join(root, `manuscript/${FIRST}.md`), "# A\n\n<div>raw</div>\n");
    const done = run(root, "build", "draft");
    expect(done.code).toBe(3);
    expect(done.err).toContain(`manuscript/${FIRST}.md, line 3, column 1`);
    expect(existsSync(join(root, "build/draft"))).toBe(false);
  }, 120_000);

  test("files a build did not write are never removed or overwritten", () => {
    const root = project({ chapters: { [FIRST]: "# A\n\nText.\n" } });
    mkdirSync(join(root, "build/draft"), { recursive: true });
    writeFileSync(join(root, "build/draft/book.pdf"), "the author's own file");
    const done = run(root, "build", "draft");
    expect(done.code).toBe(5);
    expect(readFileSync(join(root, "build/draft/book.pdf"), "utf8")).toBe("the author's own file");
  }, 120_000);

  test("a project with no chapter file is said to have none", () => {
    expect(run(project({ chapters: {} }), "build", "draft").code).toBe(3);
  }, 120_000);
});
