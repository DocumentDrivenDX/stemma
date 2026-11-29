// `build draft` and `build camera-ready` (CONTRACT-002 B and F, CONTRACT-006 G):
// the chapter files typeset into one PDF with its report and build record, under
// build/<mode>/. The PDF is made in a staging directory and put in place whole,
// and an earlier build's output is removed before anything that can fail, so
// that no older PDF is ever left to be taken for this one. No finding stops it.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CITEPROC_VERSION, LOCALE, STYLE } from "@stemma/cite";
import {
  annotate, buildBody, type CheckReport, citeFormatResults, manuscriptOf, placementResults, printable, renderFindings, renderReport, type Result,
  runChecks, uncommittedResults,
} from "@stemma/core";
import { assetDirectory, openPdf } from "@stemma/extract";
import { type Book, buildBook, type BuildMode, compileTypst, literal, obtainTypst, TYPST_VERSION, TypstUnavailable } from "@stemma/publish";
import { canonical, type Corpus, isObject, type Json, type JsonObject, sha256 } from "@stemma/records";
import { checkOutputDirectory, RefusedOutput, type TreeState, treeState } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools } from "./context.ts";

const RECORD_SCHEMA = "stemma.build-record/0";
const OUTPUTS = ["book.pdf", "book.typ", "report.json", "report.txt", "build.json"];

/** What the checks say of a build beside those of `check`. A draft's uncommitted changes are recorded, not reported (FR-39). */
export function buildResults(corpus: Corpus, book: Book, mode: BuildMode, tree: TreeState): Result[] {
  return [
    ...citeFormatResults(corpus, book.citationProblems), ...placementResults(book.figures),
    ...(mode === "camera-ready" ? uncommittedResults(tree) : []),
  ];
}

/**
 * The results `check` gives, and where one of `wanted` is a check only a build
 * runs, those too, as a camera-ready build would give them now, so that a note
 * can be written on one and listed. Nothing is typeset.
 */
export function withBuildResults(corpus: Corpus, root: string, checked: Result[], wanted: (checked: Result[]) => boolean): Result[] {
  if (!wanted(checked)) return checked;
  return [...checked, ...annotate(corpus, buildResults(corpus, buildBook(corpus, "camera-ready"), "camera-ready", treeState(root)))];
}

/** Makes `build/<mode>` free, removing the last build's output and nothing else. */
function clearOutput(root: string, rel: string): void {
  const directory = join(root, rel);
  const refused = (why: string) => new CommandError(5, "output_refused", `Nothing was built. ${rel} cannot be used for the output. ${why}`, [rel]);
  try {
    checkOutputDirectory(root, directory, OUTPUTS);
  } catch (error) {
    if (error instanceof RefusedOutput) throw refused(error.message);
    throw error;
  }
  const kind = (path: string) => lstatSync(path, { throwIfNoEntry: false });
  for (const path of [join(root, "build"), directory]) {
    const found = kind(path);
    if (found && !found.isDirectory()) throw refused("It, or the folder that holds it, is a link or a file.");
  }
  if (!kind(directory)) return;
  const held = readdirSync(directory, { withFileTypes: true });
  let ours = held.length === 0;
  if (held.every((e) => e.isFile() && OUTPUTS.includes(e.name))) {
    try {
      const record: unknown = JSON.parse(readFileSync(join(directory, "build.json"), "utf8"));
      ours ||= isObject(record as Json) && (record as JsonObject).schema === RECORD_SCHEMA;
    } catch {
      // Without a build record these are not known to be a build's.
    }
  }
  if (!ours) throw refused("It holds files that no Stemma build wrote. Move them elsewhere, then build again.");
  rmSync(directory, { recursive: true, force: true });
}

/** The pages of a PDF where a character has no glyph in any face, found by the empty glyph pdf.js reads back. */
async function emptyGlyphPages(pdf: Uint8Array): Promise<number[]> {
  // The library says of the drawing module the plugin does not ship, on the stream a --format json answer has to itself.
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await readEmptyGlyphPages(pdf);
  } finally {
    Object.assign(console, { log, warn });
  }
}

async function readEmptyGlyphPages(pdf: Uint8Array): Promise<number[]> {
  const { pdfjs, task } = await openPdf(pdf, assetDirectory(), true);
  try {
    const document = await task.promise;
    const pages: number[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const operators = await page.getOperatorList();
      const empty = operators.fnArray.some((fn, i) => fn === pdfjs.OPS.showText
        && (operators.argsArray[i][0] as unknown[]).some((g) => isGlyph(g) && g.unicode === "\u0000"));
      if (empty) pages.push(number);
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
const isGlyph = (value: unknown): value is { unicode: string } => typeof value === "object" && value !== null && "unicode" in value;

const named = (char: string): string => `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")} (${char})`;

/**
 * What the typesetter did with the characters, which it does not say itself
 * (BR-812): the characters no built-in face holds, with where they are written,
 * and the faces it used beside the book's own.
 */
async function glyphNotes(corpus: Corpus, book: Book, typst: string, staging: string): Promise<string[]> {
  const pdf = readFileSync(join(staging, "book.pdf"));
  const notes: string[] = [];
  const faces = [...new Set([...pdf.toString("latin1").matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([A-Za-z0-9-]+)/g)].map((m) => m[1]!.replace(/-Identity-H$/, "")))].sort();
  const others = faces.filter((face) => !face.startsWith("LibertinusSerif") && !(book.fixedWidth && face.startsWith("DejaVuSansMono")));
  if (others.length > 0) {
    notes.push(`The PDF also uses the face(s) ${others.join(", ")}: the typesetter took them for characters that the book's own face lacks. Look at how those characters are set.`);
  }
  const empty = await emptyGlyphPages(new Uint8Array(pdf));
  if (empty.length === 0) return notes;
  // Each character beyond ASCII is set alone on a page, to learn which of them come out empty.
  const characters = [...new Set(book.typ)].filter((c) => c.codePointAt(0)! > 126 && !/[\s\p{Cc}\p{Cf}]/u.test(c));
  writeFileSync(join(staging, "glyphs.typ"), [
    '#set page(width: 80pt, height: 80pt, margin: 10pt)', '#set text(font: ("Libertinus Serif", "New Computer Modern"))',
    ...characters.map((c, i) => `${i > 0 ? "#pagebreak()\n" : ""}#${literal(c)};`),
  ].join("\n"));
  compileTypst(typst, staging, join(staging, "glyphs.typ"), join(staging, "glyphs.pdf"));
  const missing = (await emptyGlyphPages(new Uint8Array(readFileSync(join(staging, "glyphs.pdf"))))).map((page) => characters[page - 1]!);
  rmSync(join(staging, "glyphs.typ"));
  rmSync(join(staging, "glyphs.pdf"));
  const chapters = manuscriptOf(corpus).chapters;
  const where = (char: string): string => {
    const found = chapters.flatMap((chapter) => chapter.blocks.filter((b) => b.text.includes(char)).map((b) => `${chapter.path}, line ${b.line}`));
    if (found.length === 0) return "in text a record or the formatter gave";
    return `${found.slice(0, 3).join("; ")}${found.length > 3 ? `; and ${found.length - 3} more places` : ""}`;
  };
  notes.push(
    `MISSING CHARACTERS: the built-in faces do not hold some characters of this book, so the PDF shows an empty box or nothing in their place, on PDF page(s) ${empty.join(", ")}. The text is unchanged in the chapter files. This version bundles no further fonts.`,
    ...missing.slice(0, 50).map((c) => `Missing character ${named(c)}: ${where(c)}.`),
    ...(missing.length > 50 ? [`${missing.length - 50} more characters are missing.`] : []),
  );
  return notes;
}

export async function buildChapters(options: Options, mode: BuildMode): Promise<number> {
  const started = new Date();
  const root = requireProject(options);
  const data = process.env.STEMMA_DATA;
  if (!data) throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
  // Asked before anything is written.
  const tree = treeState(root);
  const rel = `build/${mode}`;
  clearOutput(root, rel);
  const corpus = openCorpus(root);
  const manuscript = manuscriptOf(corpus);
  if (manuscript.problems.length > 0) {
    const said = manuscript.problems.map((p) => `${p.path}, line ${p.line}, column ${p.column}: ${p.detail} (${p.code})`);
    throw new CommandError(3, "manuscript_unreadable", `Nothing was built, and no earlier PDF is left in ${rel}: a chapter file cannot be read.\n${said.map(printable).join("\n")}`, manuscript.problems.map((p) => p.path));
  }
  if (manuscript.chapters.length === 0) {
    throw new CommandError(3, "no_chapters", "Nothing was built: there is no chapter file under manuscript/. A chapter is manuscript/<chapter ID>.md.");
  }
  const book = buildBook(corpus, mode);
  const checked = runChecks(corpus, tools());

  let staging: string | undefined;
  try {
    const typst = await obtainTypst(data, (line) => process.stderr.write(`${line}\n`));
    mkdirSync(join(root, "build"), { recursive: true });
    staging = mkdtempSync(join(root, "build", `.${mode}-`));
    writeFileSync(join(staging, "book.typ"), book.typ);
    compileTypst(typst, staging, join(staging, "book.typ"), join(staging, "book.pdf"));
    const notes = [
      ...await glyphNotes(corpus, book, typst, staging), ...book.notes,
      ...(mode === "draft"
        ? [`This is a draft: every page carries the mark UNVERIFIED DRAFT.${tree.available && tree.commit !== undefined && tree.changed.length === 0 ? "" : " build.json records what git holds; uncommitted changes are a finding only for camera-ready."}`]
        : ["The pages carry no mark. This report and build.json state the status of what they show."]),
    ];
    const body = buildBody(corpus, checked.body, mode, buildResults(corpus, book, mode, tree), {
      citation_style: { id: book.style.id, placement: book.style.placement, ...(book.style.stated === undefined ? {} : { stated: book.style.stated }) },
      style_status: "unverified", notes,
    });
    const report: CheckReport = {
      schema: "stemma.check-report/0", body,
      run: { started: started.toISOString(), duration_ms: Date.now() - started.getTime(), platform: `${process.platform}-${process.arch}` },
    };
    const reportText = canonical(report as never);
    writeFileSync(join(staging, "report.json"), reportText);
    writeFileSync(join(staging, "report.txt"), renderReport(body));
    const record = {
      schema: RECORD_SCHEMA, mode, label: body.label,
      ...(tree.commit === undefined ? {} : { commit: tree.commit }),
      // Absent where git could not be asked.
      ...(tree.available ? { uncommitted: tree.commit === undefined || tree.changed.length > 0 } : {}),
      tools: { ...tools(), typst: TYPST_VERSION, "citeproc-js": CITEPROC_VERSION },
      citation_style: { id: book.style.id, file: STYLE.file, sha256: STYLE.sha256, locale: LOCALE.file, status: "unverified" },
      trim_size: book.trim, counts: book.counts,
      report_sha256: sha256(reportText),
      outputs: Object.fromEntries(["book.pdf", "book.typ", "report.txt"].map((name) => [name, sha256(readFileSync(join(staging!, name)))])),
    };
    writeFileSync(join(staging, "build.json"), canonical(record as never));
    if (existsSync(join(root, rel))) throw new CommandError(5, "output_refused", `Something else put files in ${rel} while the build ran, so nothing was put there.`, [rel]);
    renameSync(staging, join(root, rel));

    const warnings = body.results.filter((r) => r.open && (r.check === "coordinate.stray" || r.check === "takeover.removal"));
    const own = body.results.filter((r) => r.open && ["build.uncommitted", "cite.format", "image.placement"].includes(r.check));
    const open = body.results.filter((r) => r.open).length;
    const label = body.label === "checked_clean"
      ? "CHECKED CLEAN: the checks found nothing open. This does not mean the book is correct, or that the pages look right."
      : `OPEN FINDINGS: ${open} open, ${body.summary.not_implemented} kind(s) of check this version does not run. The PDF is not checked clean. Nothing was blocked.`;
    const lines = [
      // What can disclose or strand something is said first (SD-008, BR-806).
      ...(warnings.length > 0 ? ["WARNINGS", ...renderFindings(warnings), ""] : []),
      `Built ${rel}/book.pdf (${mode}, ${book.trim}) with Typst ${TYPST_VERSION}: ${book.counts.chapters} chapter(s), ${book.counts.footnotes} footnote(s), ${book.counts.endnotes} endnote(s), ${book.counts.bibliography_entries} bibliography entries.`,
      label,
      `${body.unreviewed.length} cited item(s) are unreviewed or not admitted.`,
      "", "About this PDF:", ...notes.map((n) => `   - ${printable(n)}`),
      ...(own.length > 0 ? ["", "Found while building:", ...renderFindings(own)] : []),
      "", `All findings are in ${join(root, rel, "report.txt")} (data: report.json). The build record is build.json.`,
    ];
    emit(options, { mode, label: body.label, summary: body.summary, notes, outputs: OUTPUTS.map((name) => `${rel}/${name}`), report, build: record }, `${lines.join("\n")}\n`);
    if (checked.errors.length > 0) {
      process.stderr.write(`A check failed to run. This is a Stemma defect and no result may be read as a pass.\n${checked.errors.join("\n")}\n`);
      return 70;
    }
    return body.label === "checked_clean" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof TypstUnavailable)) throw error;
    if (error.message.includes("note_numbering_mismatch")) {
      throw new CommandError(70, "note_numbering_mismatch", `Nothing was built: Typst numbered a note differently from the number the citation processor was given, so the citations could be wrong. This is a Stemma defect to report. ${error.message}`);
    }
    throw new CommandError(4, "typst_unavailable", `${error.message} No PDF was built, and no earlier one is left in ${rel}.`);
  } finally {
    if (staging !== undefined) rmSync(staging, { recursive: true, force: true });
  }
}
