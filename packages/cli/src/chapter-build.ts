// `build draft` and `build camera-ready` (CONTRACT-002 B and F, CONTRACT-006 G):
// the chapter files typeset into one PDF with its report and build record, under
// build/<mode>/. The PDF is made in a staging directory and put in place whole,
// and an earlier build's output is removed before anything that can fail, so
// that no older PDF is ever left to be taken for this one. No finding stops it.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CITEPROC_VERSION, LOCALE, STYLE } from "@stemma/cite";
import {
  annotate, BUILD_CHECKS, buildBody, carriedMetadataResults, type CheckReport, citeFormatResults, embeddedPictureMetadata, leftOutResults, manuscriptOf,
  metadataReason, type MissingCharacter, missingCharacterResults, placementResults, printable, renderFindings, renderReport, type RestrictedRead,
  type Result, runChecks, toldKinds, uncommittedResults, unconvertedResults, vectorResults, withholdFindings, withholdRestricted, withholdValues,
} from "@stemma/core";
import { assetDirectory, openPdf } from "@stemma/extract";
import {
  type Book, buildBook, builtInFace, type BuildMode, compileTypst, FALLBACK_FAMILIES, familyList, fontRules, installedFamilies, literal, obtainTypst,
  proseFamilies, queryTypst, TypesettingFailed, TYPST_VERSION, TypstUnavailable,
} from "@stemma/publish";
import { canonical, type Corpus, isObject, type Json, type JsonObject, sha256 } from "@stemma/records";
import { checkOutputDirectory, RefusedOutput, type TreeState, treeState } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools } from "./context.ts";
import { storeForChecks } from "./restricted-store.ts";
import { type ImagePlan, imageNotes, imageRecords, planImages, quietly } from "./figure-images.ts";

const RECORD_SCHEMA = "stemma.build-record/0";
const OUTPUTS = ["book.pdf", "book.typ", "report.json", "report.txt", "build.json"];

/**
 * What the checks say of a build beside those of `check`. A draft's uncommitted
 * changes are recorded, not reported (FR-39). Characters are known only from a
 * typeset PDF, so without `glyphs` nothing is said of them.
 */
export function buildResults(corpus: Corpus, book: Book, mode: BuildMode, tree: TreeState, images: ImagePlan, glyphs?: Glyphs): Result[] {
  return [
    ...citeFormatResults(corpus, book.citationProblems), ...placementResults(images.unplaced), ...vectorResults(images.vector),
    ...unconvertedResults(book.unconverted), ...leftOutResults(book.leftOut),
    ...(glyphs ? missingCharacterResults(glyphs.missing, glyphs.unnamed) : []),
    ...(mode === "camera-ready" ? uncommittedResults(tree) : []),
  ];
}

const dataDirectory = (): string => {
  const data = process.env.STEMMA_DATA;
  if (!data) throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
  return data;
};

const fetching = (line: string): void => void process.stderr.write(`${line}\n`);

/**
 * The failure to report for what Typst could not do, or nothing for another
 * error. `after` says what is left. Typst quotes the lines it could not take, so
 * what it said is passed on only where it holds no part of a restricted value.
 */
export function typstFailure(error: unknown, after: string, corpus: Corpus, store: RestrictedRead): CommandError | undefined {
  if (error instanceof TypstUnavailable) return new CommandError(4, "typst_unavailable", `${error.message} ${after}`);
  if (!(error instanceof TypesettingFailed)) return undefined;
  const said = withholdValues(error.message, corpus, store);
  if (error.message.includes("note_numbering_mismatch")) {
    return new CommandError(70, "note_numbering_mismatch", `Typst numbered a note differently from the number the citation processor was given, so the citations could be wrong. This is a Stemma defect to report. ${after} ${said}`);
  }
  return new CommandError(70, "typesetting_failed", `Typst ran and could not typeset the document. This is not a missing tool: either the layout cannot be made as the text stands, or Stemma wrote something Typst does not take, which is a defect to report. ${after} ${said}`);
}

/** The characters of a camera-ready PDF that do not show, from a copy typeset in a temporary folder and thrown away. */
async function typesetNow(corpus: Corpus, images: ImagePlan, store: RestrictedRead): Promise<{ images: ImagePlan; glyphs: Glyphs }> {
  const staging = mkdtempSync(join(tmpdir(), "stemma-glyphs-"));
  try {
    const typst = await obtainTypst(dataDirectory(), fetching);
    return await typesetBook(corpus, images, "camera-ready", typst, staging);
  } catch (error) {
    throw typstFailure(error, "No note was written or compared.", corpus, store) ?? error;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * The results `check` gives, and where one of `wanted` is a check only a build
 * runs, those too, as a camera-ready build would give them now, so that a note
 * can be written on one and listed. A PDF is typeset only where `characters`
 * says the missing characters are asked about, and it is not kept.
 */
export async function withBuildResults(
  corpus: Corpus, root: string, store: RestrictedRead, checked: Result[], wanted: (checked: Result[]) => boolean,
  characters: (found: Result[]) => boolean,
): Promise<Result[]> {
  if (!wanted(checked)) return checked;
  // As a build with no converter named would find them: only a build's command names one.
  const images = await planImages(corpus, root);
  const book = buildBook(corpus, "camera-ready", [], setImages(images));
  const tree = treeState(root);
  // As in a build's report, no result holds a restricted value.
  const added = (placed: ImagePlan, glyphs?: Glyphs) => withholdFindings([...checked, ...annotate(corpus, buildResults(corpus, book, "camera-ready", tree, placed, glyphs))], corpus, store);
  const results = added(images);
  // Characters beyond ASCII are the only ones the built-in faces can lack, and only typesetting shows an image it cannot read.
  if (book.chapterPaths.length === 0 || (!/[^\u0000-\u007f]/.test(book.typ) && images.placed.length === 0) || !characters(results)) return results;
  const typeset = await typesetNow(corpus, images, store);
  return added(typeset.images, typeset.glyphs);
}

const setImages = (images: ImagePlan) => new Map(images.placed.map((p) => [p.key, p]));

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
const emptyGlyphPages = (pdf: Uint8Array): Promise<number[]> => quietly(() => readEmptyGlyphPages(pdf));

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

/** What the typesetter did with the characters, which it does not say itself (BR-812). */
interface Glyphs {
  /** The characters no built-in face holds, each with its pages and chapter lines. */
  missing: MissingCharacter[];
  /** Pages with an empty glyph for which no character was identified. */
  unnamed: number[];
  /** What is only said, since nothing is lost: the faces used beside the book's own. And a summary of what is. */
  notes: string[];
  /** The faces the PDF names, which of them are not Typst's own, and the families asked for that are not installed. */
  fonts: { faces: string[]; from_this_computer: string[]; named: string[]; not_found: string[] };
}

/** The characters of the Typst source that could be missing from a face: those beyond ASCII that show. */
const beyondAscii = (typ: string): string[] => [...new Set(typ)].filter((c) => c.codePointAt(0)! > 126 && !/[\s\p{Cc}\p{Cf}]/u.test(c));

/** The characters that come out empty when each is set alone on a page under these rules. */
async function absentCharacters(characters: string[], rules: string[], system: boolean, typst: string, staging: string): Promise<string[]> {
  if (characters.length === 0) return [];
  writeFileSync(join(staging, "glyphs.typ"), [
    '#set page(width: 80pt, height: 80pt, margin: 10pt)', ...rules,
    ...characters.map((c, i) => `${i > 0 ? "#pagebreak()\n" : ""}#${literal(c)};`),
  ].join("\n"));
  compileTypst(typst, staging, join(staging, "glyphs.typ"), join(staging, "glyphs.pdf"), system);
  const absent = (await emptyGlyphPages(new Uint8Array(readFileSync(join(staging, "glyphs.pdf"))))).map((page) => characters[page - 1]!);
  rmSync(join(staging, "glyphs.typ"));
  rmSync(join(staging, "glyphs.pdf"));
  return absent;
}

/** Whether the book's text faces, asked alone and with no stand-in, lack a character of the book. */
async function lacksCharacters(book: Book, typst: string, staging: string): Promise<boolean> {
  const rules = [`#set text(font: ${familyList(proseFamilies(book.fonts))}, fallback: false)`];
  return (await absentCharacters(beyondAscii(book.typ), rules, book.fonts.system, typst, staging)).length > 0;
}

/** The folder under a build's staging folder that holds the copies of the images while it typesets. It is not kept. */
const ASSETS = "assets";

/** Why the typesetter cannot read each image that it cannot read, asked one at a time. */
function refusedImages(images: ImagePlan, typst: string, staging: string): Map<string, string> {
  const refused = new Map<string, string>();
  const probe = join(staging, "probe.typ");
  for (const image of images.placed) {
    writeFileSync(probe, `#set page(width: 600pt, height: auto)\n#image(${literal(image.asset)}, width: 100pt)\n`);
    try {
      compileTypst(typst, staging, probe, join(staging, "probe.pdf"));
    } catch (error) {
      if (!(error instanceof TypesettingFailed)) throw error;
      refused.set(image.key, /^\s*error: (.*)$/m.exec(error.message.replace(/^Typst could not typeset [^\n]*?: /, ""))?.[1]?.replaceAll(staging, "") ?? "it gave no reason");
    }
  }
  rmSync(probe, { force: true });
  rmSync(join(staging, "probe.pdf"), { force: true });
  return refused;
}

/**
 * Typesets a book into `staging`. Where its text faces lack a character, it is
 * built again with the families this computer has among those Stemma looks for.
 * Nothing is fetched, and a character no face holds is still named. An image the
 * typesetter cannot read becomes a labelled box, so that it stops no build.
 */
async function typesetBook(corpus: Corpus, plan: ImagePlan, mode: BuildMode, typst: string, staging: string): Promise<{ book: Book; images: ImagePlan; added: string[]; glyphs: Glyphs }> {
  let images = plan;
  let added: string[] = [];
  mkdirSync(join(staging, ASSETS), { recursive: true });
  for (const image of images.placed) writeFileSync(join(staging, image.asset), image.bytes);
  let book = buildBook(corpus, mode, added, setImages(images));
  // Asked once, and only where fonts of this computer are in question.
  let installed: Set<string> | undefined;
  const held = (family: string) => (installed ??= new Set(installedFamilies(typst).map((f) => f.toLowerCase()))).has(family.toLowerCase());
  if (await lacksCharacters(book, typst, staging)) {
    added = FALLBACK_FAMILIES.filter(held);
    if (added.length > 0) book = buildBook(corpus, mode, added, setImages(images));
  }
  const typeset = () => {
    writeFileSync(join(staging, "book.typ"), book.typ);
    compileTypst(typst, staging, join(staging, "book.typ"), join(staging, "book.pdf"), book.fonts.system);
  };
  try {
    typeset();
  } catch (error) {
    const refused = error instanceof TypesettingFailed ? refusedImages(images, typst, staging) : new Map<string, string>();
    if (refused.size === 0) throw error;
    const left = images.placed.filter((p) => refused.has(p.key));
    images = {
      ...images,
      placed: images.placed.filter((p) => !refused.has(p.key)),
      unplaced: [...images.unplaced, ...left.map((p) => ({ figure: p.figure, file: p.file, reason: "typesetter_refused" as const, why: `the typesetter said: ${refused.get(p.key)}` }))],
      vector: images.vector.filter((v) => !left.some((p) => p.figure === v.figure)),
    };
    book = buildBook(corpus, mode, added, setImages(images));
    typeset();
  }
  const notFound = book.fonts.named.filter((family) => !held(family));
  return { book, images, added, glyphs: await readGlyphs(corpus, book, notFound, typst, staging) };
}

/** The pictures of a finished PDF that still tell what the build means to leave out. */
function carriedMetadata(staging: string, outputs: string[]): { output: string; kinds: string[] }[] {
  return outputs.flatMap((output) => {
    const told = embeddedPictureMetadata(new Uint8Array(readFileSync(join(staging, output))), true);
    return metadataReason(told) ? [{ output, kinds: toldKinds(told) }] : [];
  });
}

const PAGE_LABEL = "<stemma-glyph>";

/** The PDF pages each character is set on, as Typst says when the book is laid out again with a mark beside each. */
function pagesOf(typst: string, book: Book, characters: string[], staging: string): Map<string, number[]> {
  const set = literal(`[${characters.join("")}]`);
  const input = join(staging, "pages.typ");
  writeFileSync(input, `#show regex(${set}): it => it + context [#metadata((it.text, here().page()))${PAGE_LABEL}]\n${book.typ}`);
  const pages = new Map<string, Set<number>>();
  try {
    for (const found of queryTypst(typst, staging, input, PAGE_LABEL, book.fonts.system)) {
      const [character, page] = found as [string, number];
      if (!pages.has(character)) pages.set(character, new Set());
      pages.get(character)!.add(page);
    }
  } catch (error) {
    // The characters are still named; their pages are said not to be determined.
    if (!(error instanceof TypesettingFailed)) throw error;
  } finally {
    rmSync(input, { force: true });
  }
  return new Map([...pages].map(([character, set]) => [character, [...set].sort((a, b) => a - b)]));
}

/** The lines of the typeset chapter files that hold a character. */
function placesOf(corpus: Corpus, book: Book, character: string): MissingCharacter["places"] {
  return manuscriptOf(corpus).chapters.filter((c) => book.chapterPaths.includes(c.path)).flatMap((chapter) => {
    const bytes = corpus.manuscript.find((f) => f.path === chapter.path)?.bytes;
    const lines = bytes ? new TextDecoder().decode(bytes).split(/\r?\n/) : [];
    const written = lines.flatMap((text, i) => (text.includes(character) ? [{ path: chapter.path, line: i + 1, text }] : []));
    // A character written as an entity or an escape is found in the text as read.
    return written.length > 0 ? written
      : chapter.blocks.filter((b) => b.text.includes(character)).map((b) => ({ path: chapter.path, line: b.line, text: b.text }));
  });
}

async function readGlyphs(corpus: Corpus, book: Book, notFound: string[], typst: string, staging: string): Promise<Glyphs> {
  const pdf = readFileSync(join(staging, "book.pdf"));
  const notes: string[] = [];
  const faces = [...new Set([...pdf.toString("latin1").matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)].map((m) => m[1]!.replace(/-Identity-H$/, "")))].sort();
  // Without this computer's fonts every face is one of Typst's own.
  const fromThisComputer = book.fonts.system ? faces.filter((face) => !builtInFace(face)) : [];
  const others = faces.filter((face) => !fromThisComputer.includes(face) && !face.startsWith("LibertinusSerif") && !(book.fixedWidth && face.startsWith("DejaVuSansMono")));
  if (fromThisComputer.length > 0) {
    notes.push(`FONTS FROM THIS COMPUTER: the PDF uses ${fromThisComputer.join(", ")}, installed here and not part of Stemma or its typesetter. Another computer may lack them or hold other versions, so the same files can give different pages there. Check how those characters are set, and that each font's licence lets you embed it in a PDF you pass on. To choose the fonts, list family names in book_style.fonts in stemma.json: for each character, the first listed family that has it sets it, ahead of the built-in faces.`);
  }
  if (notFound.length > 0) {
    notes.push(`Not installed on this computer, so not used: ${notFound.map((family) => JSON.stringify(family)).join(", ")}, named in book_style.fonts in stemma.json. Other fonts set that text.`);
  }
  if (others.length > 0) {
    notes.push(`The PDF also uses the face(s) ${others.join(", ")}: the typesetter's own, taken for characters that the faces before them lack. Look at how those characters are set.`);
  }
  const fonts = { faces, from_this_computer: fromThisComputer, named: book.fonts.named, not_found: notFound };
  const empty = await emptyGlyphPages(new Uint8Array(pdf));
  if (empty.length === 0) return { missing: [], unnamed: [], notes, fonts };
  // Each character beyond ASCII is set alone on a page, with the book's faces, to learn which of them come out empty.
  const absent = await absentCharacters(beyondAscii(book.typ), fontRules(book.fonts, "10.5pt"), book.fonts.system, typst, staging);
  const pages = absent.length > 0 ? pagesOf(typst, book, absent, staging) : new Map<string, number[]>();
  const missing = absent.map((character) => ({ character, pages: pages.get(character) ?? [], places: placesOf(corpus, book, character) }));
  const named = new Set(missing.flatMap((m) => m.pages));
  // An empty glyph on a page no identified character accounts for is not left unsaid.
  const unnamed = missing.some((m) => m.pages.length === 0) ? [] : empty.filter((page) => !named.has(page));
  notes.push(`MISSING CHARACTERS: no font this build used holds some characters of this book, so the PDF shows an empty box or nothing in their place, on PDF page(s) ${empty.join(", ")}. The text is unchanged in the chapter files. Stemma bundles and fetches no font: install one that has them and name its family in book_style.fonts in stemma.json. Each missing character is a build.missing_character finding, with its pages and chapter lines.`);
  return { missing, unnamed, notes, fonts };
}

export async function buildChapters(options: Options, mode: BuildMode): Promise<number> {
  const started = new Date();
  const root = requireProject(options);
  const data = dataDirectory();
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
  const restricted = storeForChecks(options, root, corpus);
  const checked = runChecks(corpus, tools(), restricted);

  let staging: string | undefined;
  try {
    const typst = await obtainTypst(data, fetching);
    mkdirSync(join(root, "build"), { recursive: true });
    staging = mkdtempSync(join(root, "build", `.${mode}-`));
    const planned = await planImages(corpus, root, {
      ...(options["tiff-converter"] === undefined ? {} : { tiff: options["tiff-converter"] }),
      ...(options["eps-converter"] === undefined ? {} : { eps: options["eps-converter"] }),
    });
    const { book, images, glyphs } = await typesetBook(corpus, planned, mode, typst, staging);
    // The copies were for typesetting: a build's folder holds no picture of its own.
    rmSync(join(staging, ASSETS), { recursive: true, force: true });
    const carried = carriedMetadata(staging, ["book.pdf"]);
    const added = [...buildResults(corpus, book, mode, tree, images, glyphs), ...carriedMetadataResults(carried)];
    const notes = [
      ...glyphs.notes, ...imageNotes(images), ...book.notes,
      ...(mode === "draft"
        ? [`This is a draft: every page carries the mark UNVERIFIED DRAFT.${tree.available && tree.commit !== undefined && tree.changed.length === 0 ? "" : " build.json records what git holds; uncommitted changes are a finding only for camera-ready."}`]
        : ["The pages carry no mark. This report and build.json state the status of what they show."]),
    ];
    const body = withholdRestricted(buildBody(corpus, checked.body, mode, added, {
      citation_style: { id: book.style.id, placement: book.style.placement, ...(book.style.stated === undefined ? {} : { stated: book.style.stated }) },
      style_status: "unverified", notes,
    }), corpus, restricted);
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
      // The index headings, font names and image file paths are the project's own words.
      ...withholdValues({ trim_size: book.trim, layout: book.layout, fonts: glyphs.fonts, images: imageRecords(images) }, corpus, restricted),
      counts: book.counts,
      report_sha256: sha256(reportText),
      outputs: Object.fromEntries(["book.pdf", "book.typ", "report.txt"].map((name) => [name, sha256(readFileSync(join(staging!, name)))])),
    };
    writeFileSync(join(staging, "build.json"), canonical(record as never));
    if (existsSync(join(root, rel))) throw new CommandError(5, "output_refused", `Something else put files in ${rel} while the build ran, so nothing was put there.`, [rel]);
    renameSync(staging, join(root, rel));

    const warnings = body.results.filter((r) => r.open && (r.check === "restricted.leak" || r.check === "coordinate.stray" || r.check === "takeover.removal"));
    const own = body.results.filter((r) => r.open && (BUILD_CHECKS as readonly string[]).includes(r.check));
    const open = body.results.filter((r) => r.open).length;
    const label = body.label === "checked_clean"
      ? "CHECKED CLEAN: the checks found nothing open. This does not mean the book is correct, or that the pages look right."
      : `OPEN FINDINGS: ${open} open, ${body.summary.not_implemented} kind(s) of check this version does not run. The PDF is not checked clean. Nothing was blocked.`;
    // The notes as the report holds them, with what could hold a restricted value withheld.
    const said = body.build!.notes;
    const lines = [
      // What can disclose or strand something is said first (SD-008, BR-806).
      ...(warnings.length > 0 ? ["WARNINGS", ...renderFindings(warnings), ""] : []),
      `Built ${rel}/book.pdf (${mode}, ${book.trim}) with Typst ${TYPST_VERSION}: ${book.counts.chapters} chapter(s), ${book.counts.footnotes} footnote(s), ${book.counts.endnotes} endnote(s), ${book.counts.bibliography_entries} bibliography entries.`,
      label,
      `${body.unreviewed.length} cited item(s) are unreviewed or not admitted.`,
      "", "About this PDF:", ...said.map((n) => `   - ${printable(n)}`),
      ...(own.length > 0 ? ["", "Found while building:", ...renderFindings(own)] : []),
      "", `All findings are in ${join(root, rel, "report.txt")} (data: report.json). The build record is build.json.`,
    ];
    emit(options, { mode, label: body.label, summary: body.summary, notes: said, outputs: OUTPUTS.map((name) => `${rel}/${name}`), report, build: record }, `${lines.join("\n")}\n`);
    if (checked.errors.length > 0) {
      process.stderr.write(`A check failed to run. This is a Stemma defect and no result may be read as a pass.\n${checked.errors.join("\n")}\n`);
      return 70;
    }
    return body.label === "checked_clean" ? 0 : 1;
  } catch (error) {
    throw typstFailure(error, `No PDF was built, and no earlier one is left in ${rel}.`, corpus, restricted) ?? error;
  } finally {
    if (staging !== undefined) rmSync(staging, { recursive: true, force: true });
  }
}
