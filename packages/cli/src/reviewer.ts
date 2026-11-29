// `build reviewer` (CONTRACT-002 B and F, E1; FR-46; SD-009 BR-908 to BR-910).
// What it writes under build/reviewer/package/ is meant to leave the author's
// machine, so every part is made through the reviewer allow list and scrub, and
// then searched again. A finding stops nothing: the package is written, labelled
// with its open findings, and the author decides whether to send it.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CITEPROC_VERSION, LOCALE, STYLE } from "@stemma/cite";
import {
  annotationListing, buildBody, carriedMetadataResults, type CheckReport, disclosureOf, EMAIL_WITHHELD, generatedLeakResults, type GeneratedPart,
  leaked, manuscriptOf, type PackagedReport, packagedDisclosure, packagedReport, type PdfPageTexts, pdfLeakResults, prepareScrub, printable,
  renderFindings, renderPackagedDisclosure, renderPackagedReport, renderReport, type ReportBody, RESTRICTED_WARNING, type Result, type RestrictedRead,
  ReviewerScrub, runChecks, stringsOf, uncommittedResults, withholdRestricted, withholdValues, BUILD_CHECKS, PACKAGE_STATEMENTS,
} from "@stemma/core";
import { catalogueWords, type Export, exportGraph, FILES, MANIFEST, PAGE } from "@stemma/graph";
import { obtainTypst, TYPST_VERSION } from "@stemma/publish";
import { canonical, type Corpus, isObject, type Json, type JsonObject, sha256 } from "@stemma/records";
import { checkOutputDirectory, RefusedOutput, treeState } from "@stemma/workspace";
import { ASSETS, buildResults, carriedMetadata, typesetBook, typstFailure } from "./chapter-build.ts";
import { CommandError, emit, openCorpus, type Options, requireProject, tools, VERSION } from "./context.ts";
import { imageNotes, imageRecords, planImages } from "./figure-images.ts";
import { pageTemplate } from "./graph.ts";
import { storeForChecks } from "./restricted-store.ts";
import { pdfText } from "./scan.ts";

const REL = "build/reviewer";
const RECORD_SCHEMA = "stemma.build-record/0";
export const PACKAGE_SCHEMA = "stemma.reviewer-package/0";
const PACKAGE = "package";
const PACKAGE_MANIFEST = "stemma.package.json";
/** What is in the folder the author sends. */
export const PACKAGE_FILES = [
  "README.txt", "book.pdf", PAGE, "report.txt", "report.json", "disclosure.txt", "disclosure.json",
  FILES.module, FILES.graph, FILES.config, FILES.states, MANIFEST, PACKAGE_MANIFEST,
];
/** What stays with the author, beside the package: it is not redacted. */
const OWN_FILES = ["book.typ", "report.json", "report.txt", "build.json"];

/** Whether a check found that something may give a restricted site away, or could not compare. */
export const canDisclose = (results: Result[]): boolean => results.some((r) => r.open && (r.check === "restricted.leak" || r.check === "coordinate.stray"));

/** A picture in the built PDF that still holds data about a place or a person. A search of text finds none of it. */
const inPicture = (r: Result): boolean => r.check === "image.metadata" && r.reason_code === "carried_into_pdf";
export const PICTURE_WARNING = "A picture in book.pdf still holds data inside its file, which can include where it was taken (such as a GPS position) or who made it, though the page does not show it. Whoever is given the package can read it. The image.metadata finding below names the kinds of data.";

/** Makes build/reviewer free, removing an earlier reviewer build's files and nothing else. */
function clearOutput(root: string): void {
  const directory = join(root, REL);
  const refused = (why: string) => new CommandError(5, "output_refused", `Nothing was built. ${REL} cannot be used for the output. ${why}`, [REL]);
  const names = [...OWN_FILES, ...PACKAGE_FILES.map((name) => `${PACKAGE}/${name}`)];
  try {
    checkOutputDirectory(root, directory, names);
  } catch (error) {
    if (error instanceof RefusedOutput) throw refused(error.message);
    throw error;
  }
  for (const path of [join(root, "build"), directory, join(directory, PACKAGE)]) {
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (found && !found.isDirectory()) throw refused("It, or a folder that holds it, is a link or a file.");
  }
  if (!existsSync(directory)) return;
  const top = readdirSync(directory, { withFileTypes: true });
  const inner = existsSync(join(directory, PACKAGE)) ? readdirSync(join(directory, PACKAGE), { withFileTypes: true }) : [];
  let ours = top.length === 0;
  if (top.every((e) => (e.isFile() && OWN_FILES.includes(e.name)) || (e.isDirectory() && e.name === PACKAGE))
    && inner.every((e) => e.isFile() && PACKAGE_FILES.includes(e.name))) {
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

/** The finding keys of the last reviewer build's report, so that `annotate` knows when one is of the PDF. */
export function reviewerBuildKeys(root: string): Set<string> {
  try {
    const report = JSON.parse(readFileSync(join(root, REL, "report.json"), "utf8")) as CheckReport;
    return new Set(report.body.results.map((r) => r.finding_key));
  } catch {
    return new Set();
  }
}

/** The pages of a PDF as text, or nothing where it cannot be read. */
export async function pagesOfPdf(bytes: Uint8Array): Promise<PdfPageTexts> {
  try {
    return (await pdfText(bytes)).map((t) => ({ page: t.page ?? 0, text: t.text }));
  } catch {
    return undefined;
  }
}

/** What the PDF of a package holds that it should not, as far as a search of its text finds. */
export const packagePdfResults = async (corpus: Corpus, scrub: ReviewerScrub, pdf: Uint8Array): Promise<Result[]> =>
  pdfLeakResults({ pages: await pagesOfPdf(pdf), own: catalogueWords(corpus), guard: scrub.guard, matcher: scrub.matcher });

/** Fixed words of Stemma's own, which the second search leaves alone. */
const FIXED = new Set(["message", "why", "suggestions", "statements", "warnings", "limits", "limit", "content_is", "heading", "searchText"]);

function written(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const one of value) written(one, out);
  else if (typeof value === "object" && value !== null) {
    for (const [name, one] of Object.entries(value)) if (!FIXED.has(name)) written(one, out);
  } else stringsOf(value, out);
  return out;
}

/** The parts Stemma writes, as the strings each takes from the project. Headings and search text are made from the same. */
function generatedParts(made: Export, parts: Record<string, unknown>): GeneratedPart[] {
  const graph = JSON.parse(made.files.find((f) => f.name === FILES.graph)!.text) as { records: { properties?: object }[] };
  return [
    { name: FILES.graph, strings: written(graph.records.map((r) => r.properties ?? {})) },
    ...Object.entries(parts).map(([name, value]) => ({ name, strings: written(value) })),
  ];
}

/** What a second search finds in a reviewer export's own files. */
export function exportLeakResults(corpus: Corpus, scrub: ReviewerScrub, made: Export): Result[] {
  return generatedLeakResults(generatedParts(made, {}), catalogueWords(corpus), scrub.guard, scrub.matcher);
}

function readme(report: PackagedReport): string {
  const { body } = report;
  return `${[
    "REVIEWER PACKAGE",
    "",
    ...body.warnings.flatMap((w) => [`WARNING: ${w}`, ""]),
    body.label === "checked_clean"
      ? "The checks found nothing open when this package was built. This does not mean the work is correct."
      : `The work is NOT checked clean: ${body.summary.open} finding(s) were open when this package was built. report.txt lists them.`,
    "",
    "book.pdf        the manuscript, typeset",
    "explorer.html   the claims and what the records link them to; open it in a browser. It needs no network.",
    "report.txt      the check report, redacted (data: report.json)",
    "disclosure.txt  what the project's records show of AI use (data: disclosure.json)",
    "The other files are the data inside explorer.html. No source file is in this package.",
    "",
    "To comment: open explorer.html, add comments to claims, and save the comment file. Nothing is sent anywhere: send that file to the author yourself. Comments not saved to a file can be lost.",
    "",
    ...body.statements.map((s) => `- ${s}`),
  ].join("\n")}\n`;
}

export async function buildReviewer(options: Options): Promise<number> {
  const started = new Date();
  const root = requireProject(options);
  const data = process.env.STEMMA_DATA;
  if (!data) throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
  const template = await pageTemplate();
  // Asked before anything is written.
  const tree = treeState(root);
  clearOutput(root);
  const corpus = openCorpus(root);
  const manuscript = manuscriptOf(corpus);
  if (manuscript.problems.length > 0) {
    const said = manuscript.problems.map((p) => `${p.path}, line ${p.line}, column ${p.column}: ${p.detail} (${p.code})`);
    throw new CommandError(3, "manuscript_unreadable", `Nothing was built, and no earlier package is left in ${REL}: a chapter file cannot be read.\n${said.map(printable).join("\n")}`, manuscript.problems.map((p) => p.path));
  }
  if (manuscript.chapters.length === 0) {
    throw new CommandError(3, "no_chapters", "Nothing was built: there is no chapter file under manuscript/. A chapter is manuscript/<chapter ID>.md.");
  }
  const restricted: RestrictedRead = storeForChecks(options, root, corpus);
  const checked = runChecks(corpus, tools(), restricted);

  let staging: string | undefined;
  try {
    const typst = await obtainTypst(data, (line) => void process.stderr.write(`${line}\n`));
    mkdirSync(join(root, "build"), { recursive: true });
    staging = mkdtempSync(join(root, "build", ".reviewer-"));
    const planned = await planImages(corpus, root, {});
    const { book, images, glyphs } = await typesetBook(corpus, planned, "camera-ready", typst, staging);
    rmSync(join(staging, ASSETS), { recursive: true, force: true });
    const pdf = new Uint8Array(readFileSync(join(staging, "book.pdf")));
    const typ = readFileSync(join(staging, "book.typ"), "utf8");
    const carried = carriedMetadata(staging, ["book.pdf"]);
    // What is left at the top of the folder is the author's; the PDF goes into the package below.
    rmSync(join(staging, "book.pdf"));
    rmSync(join(staging, "book.typ"));

    const scrub = new ReviewerScrub(corpus, restricted);
    const found = await packagePdfResults(corpus, scrub, pdf);
    // A draft's results of the typesetting, and the one of a camera-ready or reviewer build on what git holds (FR-39).
    const added = [...buildResults(corpus, book, "draft", tree, images, glyphs), ...uncommittedResults(tree), ...carriedMetadataResults(carried), ...found];
    const notes = [
      ...glyphs.notes, ...imageNotes(images), ...book.notes,
      "The PDF is the book as a camera-ready build sets it, with no draft mark. No print or archival PDF is made.",
    ];
    const facts = { citation_style: { id: book.style.id, placement: book.style.placement, ...(book.style.stated === undefined ? {} : { stated: book.style.stated }) }, style_status: "unverified" as const, notes };

    /** The report and the disclosure, as the author and as a reviewer see them, for these results. */
    const reports = (results: Result[]) => {
      Object.assign(scrub.withheld, { source_text: 0, paths: 0, restricted: 0, emails: 0 });
      const full: ReportBody = buildBody(corpus, checked.body, "reviewer", results, facts);
      const authors = withholdRestricted(full, corpus, restricted);
      const disclosure = disclosureOf({ corpus, checks: full, annotations: annotationListing(corpus, full.results), stemma: VERSION });
      prepareScrub(scrub, authors, disclosure);
      const discloses = canDisclose(authors.results);
      const copies = leaked(authors.results);
      const exported = exportGraph(corpus, { version: VERSION, template, reviewer: { scrub, canDisclose: discloses } });
      const warnings = [
        ...(discloses ? [RESTRICTED_WARNING] : []),
        ...(authors.results.some((r) => r.open && inPicture(r)) ? [PICTURE_WARNING] : []),
        ...(copies.length > 0 ? [`${copies.length} open package.leak finding(s): this package may hold source text or other material that was meant to be withheld, or part of it could not be searched. The findings below say which part.`] : []),
      ];
      return {
        full: authors, report: packagedReport(authors, scrub, warnings),
        disclosure: packagedDisclosure(withholdValues(disclosure, corpus, restricted), scrub), exported,
      };
    };
    let made = reports(added);
    // The parts Stemma wrote are searched once more. A hit there is a Stemma defect, and is said.
    const left = generatedLeakResults(
      generatedParts(made.exported, { "report.json": made.report.body, "disclosure.json": made.disclosure }),
      catalogueWords(corpus), scrub.guard, scrub.matcher,
    );
    if (left.length > 0) made = reports([...added, ...left]);

    const { full, report, disclosure, exported } = made;
    const files: Record<string, string | Uint8Array> = {
      "book.pdf": pdf,
      "report.json": canonical(report as never),
      "report.txt": renderPackagedReport(report),
      "disclosure.json": canonical(disclosure as never),
      "disclosure.txt": renderPackagedDisclosure(disclosure),
      "README.txt": readme(report),
      ...Object.fromEntries(exported.files.map((f) => [f.name, f.text])),
    };
    const digests = Object.fromEntries(Object.keys(files).sort().map((name) => [name, sha256(files[name]!)]));
    files[PACKAGE_MANIFEST] = canonical({
      schema: PACKAGE_SCHEMA, audience: "reviewer", stemma: VERSION, corpus_digest: exported.manifest.corpus_digest, label: full.label,
      source_files: "none", statements: [...PACKAGE_STATEMENTS], warnings: report.body.warnings, files: digests,
    });
    mkdirSync(join(staging, PACKAGE));
    for (const [name, content] of Object.entries(files)) writeFileSync(join(staging, PACKAGE, name), content);

    const authorsReport: CheckReport = {
      schema: "stemma.check-report/0", body: full,
      run: { started: started.toISOString(), duration_ms: Date.now() - started.getTime(), platform: `${process.platform}-${process.arch}` },
    };
    const reportText = canonical(authorsReport as never);
    writeFileSync(join(staging, "report.json"), reportText);
    writeFileSync(join(staging, "report.txt"), renderReport(full));
    writeFileSync(join(staging, "book.typ"), typ);
    const record = {
      schema: RECORD_SCHEMA, mode: "reviewer", label: full.label,
      ...(tree.commit === undefined ? {} : { commit: tree.commit }),
      ...(tree.available ? { uncommitted: tree.commit === undefined || tree.changed.length > 0 } : {}),
      tools: { ...tools(), typst: TYPST_VERSION, "citeproc-js": CITEPROC_VERSION },
      citation_style: { id: book.style.id, file: STYLE.file, sha256: STYLE.sha256, locale: LOCALE.file, status: "unverified" },
      ...withholdValues({ trim_size: book.trim, layout: book.layout, fonts: glyphs.fonts, images: imageRecords(images) }, corpus, restricted),
      counts: book.counts,
      report_sha256: sha256(reportText),
      outputs: { ...Object.fromEntries(Object.keys(files).sort().map((name) => [`${PACKAGE}/${name}`, sha256(files[name]!)])), "book.typ": sha256(typ), "report.txt": sha256(renderReport(full)) },
    };
    writeFileSync(join(staging, "build.json"), canonical(record as never));
    if (existsSync(join(root, REL))) throw new CommandError(5, "output_refused", `Something else put files in ${REL} while the build ran, so nothing was put there.`, [REL]);
    renameSync(staging, join(root, REL));

    const open = full.results.filter((r) => r.open);
    const warnings = open.filter((r) => r.check === "restricted.leak" || r.check === "coordinate.stray" || inPicture(r) || r.check === "package.leak" || r.check === "takeover.removal");
    const own = open.filter((r) => (BUILD_CHECKS as readonly string[]).includes(r.check) && r.check !== "package.leak");
    const { source_text, paths, restricted: values, emails } = scrub.withheld;
    const lines = [
      ...(warnings.length > 0 ? ["WARNINGS. The package was written; look at these before you send it.", ...renderFindings(warnings), ""] : []),
      `Built the reviewer package in ${join(root, REL, PACKAGE)}. Send only that folder. The other files in ${REL} are yours: their report is not redacted.`,
      full.label === "checked_clean"
        ? "CHECKED CLEAN: the checks found nothing open. This does not mean the book is correct, or that the package holds nothing you did not mean to send."
        : `OPEN FINDINGS: ${open.length} open, ${full.summary.not_implemented} kind(s) of check this version does not run. The package is not checked clean. Nothing was blocked.`,
      `In it: the PDF, the offline explorer file, the check report and the AI-use disclosure. Its explorer shows ${exported.manifest.counts.entities} records.`,
      `It holds no source file and no source text in the report, explorer file or disclosure, not even short excerpts: no excerpt length has been set. This version has no way to include source files. The PDF is your book as typeset, with what it quotes, the quotations a build puts in its notes from your passages included.`,
      `Withheld from text that was kept: ${source_text} copy or copies of source text, ${paths} text(s) with a path or key, ${values} with part of a restricted value, ${emails} email address(es) (shown as ${EMAIL_WITHHELD}).`,
      "The search finds copied letters and digits only: not a paraphrase, a translation, words in a picture, or a place name that gives a site away. The reviewer cannot rerun the checks from the package.",
      ...(own.length > 0 ? ["", "Found while building:", ...renderFindings(own)] : []),
      "", `All findings are in ${join(root, REL, "report.txt")}.`,
    ];
    emit(options, {
      mode: "reviewer", label: full.label, summary: full.summary, package: `${REL}/${PACKAGE}`,
      outputs: [...OWN_FILES, ...Object.keys(files).sort().map((name) => `${PACKAGE}/${name}`)].map((name) => `${REL}/${name}`),
      withheld: scrub.withheld, warnings: report.body.warnings, report: authorsReport, build: record,
    }, `${lines.join("\n")}\n`);
    if (checked.errors.length > 0) {
      process.stderr.write(`A check failed to run. This is a Stemma defect and no result may be read as a pass.\n${checked.errors.join("\n")}\n`);
      return 70;
    }
    return full.label === "checked_clean" ? 0 : 1;
  } catch (error) {
    throw typstFailure(error, `No package was built, and no earlier one is left in ${REL}.`, corpus, restricted) ?? error;
  } finally {
    if (staging !== undefined) rmSync(staging, { recursive: true, force: true });
  }
}
